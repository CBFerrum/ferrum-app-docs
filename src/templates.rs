//! Templates: what a new document starts from (Markdown). `create_document` on a template makes a
//! Drive document from it for the caller, in their space or a folder they may edit. A template
//! made with a `source_document` and no content copies that document's content, read with the
//! creator's own access. Everything goes through Drive's declared operations (`uses` in the
//! package), called through the platform's gate as Docs, for the person, in the caller's own
//! transaction.

use async_trait::async_trait;
use ferrum_kernel::capability::Invocation;
use ferrum_kernel::{Doc, DocHook, Error, HookCtx, Result};
use serde_json::{Value, json};
use uuid::Uuid;

pub struct TemplateHook;

/// Drive's operations Docs uses: each declared in `packages/docs/package.yaml` with the versions it was built for.
const LIST: &str = "drive.drive_space.list";
const CREATE: &str = "drive.drive_space.create";
const READ: &str = "drive.drive_space.read_document";
const CREATE_DOC: &str = "drive.drive_space.create_document";

fn text<'a>(doc: &'a Doc, key: &str) -> Option<&'a str> {
    doc.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

/// Drive's operation `capability` on `input`, as Docs, for the caller, in the caller's transaction: its result.
async fn drive(hc: &mut HookCtx<'_>, capability: &str, input: Value, key: Option<String>) -> Result<Value> {
    let mut inv = Invocation::new(capability, input);
    if let Some(key) = key {
        inv = inv.key(key);
    }
    Ok(hc.kernel.call_tx(&crate::keys::handle()?, hc.ctx, hc.tx, &inv).await?.result)
}

/// The id of the first record a list's answer holds.
fn first(list: &Value) -> Option<Uuid> {
    list.as_array()?.first()?["id"].as_str()?.parse().ok()
}

/// The caller's Drive space (made on first use).
async fn space(hc: &mut HookCtx<'_>) -> Result<Uuid> {
    let email = hc.ctx.email.trim().to_lowercase();
    if email.is_empty() {
        return Err(Error::Forbidden("a document is made for a person".into()));
    }
    let mine = json!({"filters": [["owner", "eq", email]], "limit": 1});
    if let Some(id) = first(&drive(hc, LIST, mine.clone(), None).await?) {
        return Ok(id);
    }
    let key = format!("space:{}", hc.ctx.user);
    match drive(hc, CREATE, json!({"values": {"owner": email}}), Some(key)).await {
        Ok(made) => made["id"].as_str().and_then(|s| s.parse().ok()).ok_or_else(|| Error::internal("Drive made no space")),
        // Another request made it first: it is there now.
        Err(Error::Conflict(c)) => first(&drive(hc, LIST, mine, None).await?).ok_or(Error::Conflict(c)),
        Err(e) => Err(e),
    }
}

#[async_trait]
impl DocHook for TemplateHook {
    async fn before_validate(&self, hc: &mut HookCtx<'_>, doc: &mut Doc) -> Result<()> {
        let new = !doc.contains_key("created_at");
        if new
            && text(doc, "content").is_none()
            && let Some(source) = text(doc, "source_document")
        {
            let file: Uuid = source.parse().map_err(|_| Error::field("source_document", "is not a document's id"))?;
            let space = space(hc).await?;
            // A key although it reads: Drive logs the read as a download, so the gate asks one; one per run.
            let read = drive(hc, READ, json!({"id": space, "params": {"file": file}}), Some(format!("read:{file}:{}", Uuid::now_v7()))).await?;
            doc.insert("content".into(), read["content"].clone());
            doc.insert("source_document".into(), json!(file));
        }
        if text(doc, "content").is_none() {
            return Err(Error::field("content", "is required, or a source document to take it from"));
        }
        Ok(())
    }

    async fn action(&self, hc: &mut HookCtx<'_>, name: &str, doc: &Doc, params: &Value) -> Result<Option<Value>> {
        if name != "create_document" {
            return Ok(None);
        }
        if matches!(doc.get("is_active"), Some(Value::Bool(false))) || doc.get("is_active").and_then(Value::as_i64) == Some(0) {
            return Err(Error::invalid("this template is no longer in use"));
        }
        let title = params.get("title").and_then(Value::as_str).map(str::trim).filter(|t| !t.is_empty()).or_else(|| text(doc, "name")).unwrap_or("Untitled");
        let mut create = json!({"title": title, "markdown": text(doc, "content").unwrap_or_default()});
        if let Some(folder) = params.get("folder").filter(|f| !f.is_null() && f.as_str() != Some("")) {
            create["folder"] = folder.clone();
        }
        let space = space(hc).await?;
        // One key per run on purpose: the effect is this press of New Document, and two presses are two documents.
        let key = format!("new:{}:{}", doc.get("id").and_then(Value::as_str).unwrap_or_default(), Uuid::now_v7());
        Ok(Some(drive(hc, CREATE_DOC, json!({"id": space, "params": create}), Some(key)).await?))
    }
}
