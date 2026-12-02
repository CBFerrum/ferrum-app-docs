//! Docs against a real PostgreSQL (`FERRUM_DOCS_TEST_DATABASE_URL`, default
//! `postgres://ferrum:ferrum@localhost:5432/ferrum_docs_test`; the database is reset), with Drive:
//! the templates a workspace starts with, documents made from them (named, in a folder, with the
//! caller's access), templates made from documents (read with the creator's access), and who may
//! do what.

use async_trait::async_trait;
use ferrum_kernel::query::Filter;
use ferrum_kernel::tenant::NewTenant;
use ferrum_kernel::{Ctx, Db, DbConfig, Doc, Error, HookRegistry, Kernel, KernelSettings, ListQuery};
use ferrum_meta::Catalog;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

/// The platform's object storage, in memory.
#[derive(Default)]
struct MemStore(Mutex<HashMap<String, Vec<u8>>>);

#[async_trait]
impl ferrum_kernel::files::FileStore for MemStore {
    async fn put(&self, key: &str, data: &[u8]) -> ferrum_kernel::Result<()> {
        self.0.lock().unwrap().insert(key.to_string(), data.to_vec());
        Ok(())
    }
    async fn get(&self, key: &str) -> ferrum_kernel::Result<Vec<u8>> {
        self.0.lock().unwrap().get(key).cloned().ok_or_else(|| Error::NotFound("object".into()))
    }
    async fn delete(&self, key: &str) -> ferrum_kernel::Result<()> {
        self.0.lock().unwrap().remove(key);
        Ok(())
    }
}

fn obj(v: Value) -> Doc {
    v.as_object().cloned().unwrap()
}

fn uid(v: &Value) -> Uuid {
    v["id"].as_str().unwrap_or_else(|| panic!("no id in {v}")).parse().unwrap()
}

#[derive(Clone)]
struct T {
    k: Arc<Kernel>,
    tenant: Uuid,
    admin: Ctx,
}

impl T {
    async fn person(&self, email: &str, roles: &[&str]) -> Ctx {
        let roles: Vec<String> = roles.iter().map(|r| r.to_string()).collect();
        let id = self.k.create_user(&self.admin, email, &email.replace("@acme.test", ""), Some("Correct-Horse-9"), &roles, false).await.expect("user");
        self.k.load_ctx(self.tenant, id, None, "it".into()).await.expect("ctx")
    }

    /// The person's Drive space, as the web app opens it.
    async fn space(&self, ctx: &Ctx) -> Uuid {
        let site = self.k.hooks.site("drive").unwrap().clone();
        let req = ferrum_kernel::SiteRequest {
            tenant: self.tenant,
            user: Some(ctx.clone()),
            method: "GET".into(),
            path: "space".into(),
            query: Default::default(),
            headers: Default::default(),
            body: Vec::new(),
            client_ip: "127.0.0.1".into(),
        };
        let res = site.handle(&self.k, req).await.expect("space");
        serde_json::from_slice::<Value>(&res.body).unwrap()["id"].as_str().unwrap().parse().unwrap()
    }

    async fn drive(&self, ctx: &Ctx, action: &str, params: Value) -> ferrum_kernel::Result<Value> {
        let space = self.space(ctx).await;
        self.k.run_action(ctx, "DriveSpace", space, action, params).await
    }

    async fn template(&self, name: &str) -> Uuid {
        let q = ListQuery { filters: vec![Filter::eq("name", name)], ..Default::default() };
        let rows = self.k.list(&self.admin, "DocsTemplate", &q).await.unwrap().rows;
        uid(&Value::Object(rows.first().unwrap_or_else(|| panic!("no template {name}")).clone()))
    }
}

#[test]
fn docs_end_to_end() {
    // Same runtime shape as the server: unoptimized async hook chains need more than 2 MiB.
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().thread_stack_size(16 << 20).build().unwrap();
    rt.block_on(async { tokio::spawn(scenario()).await.unwrap() });
}

async fn scenario() {
    let url = std::env::var("FERRUM_DOCS_TEST_DATABASE_URL").unwrap_or_else(|_| "postgres://ferrum:ferrum@localhost:5432/ferrum_docs_test".into());
    let db = Db::connect(DbConfig { url: url.clone(), max_connections: 20, ..Default::default() }).await.expect("connect");
    sqlx::raw_sql("drop schema if exists vault cascade; drop schema if exists public cascade; create schema public;").execute(&db.pool).await.expect("reset");
    ferrum_kernel::vault::open(&db, opener(&url), false).await.expect("the vault");
    let mut packages = ferrum_domain::packages().expect("platform packages");
    packages.extend(ferrum_app_drive::packages().expect("drive packages"));
    packages.extend(ferrum_app_docs::packages().expect("docs packages"));
    let catalog = Catalog::from_packages(packages).expect("catalog");
    let mut hooks = HookRegistry::default();
    ferrum_domain::register(&mut hooks);
    hooks.app("drive", &[], ferrum_app_drive::register);
    let docs_packages: Vec<String> = ferrum_app_docs::packages().unwrap().iter().map(|p| p.name().to_string()).collect();
    hooks.app("docs", &docs_packages, ferrum_app_docs::register);
    hooks.own("docs", &docs_packages);
    let k = Kernel::boot(db, catalog, hooks, KernelSettings::default(), None).await.expect("boot");
    k.set_file_store(Arc::new(MemStore::default()));
    ferrum_domain::maintenance(&k).await.expect("partitions");
    let tenant = k
        .create_tenant(NewTenant {
            slug: "acme".into(),
            name: "Acme".into(),
            admin_email: "admin@acme.test".into(),
            admin_password: "Correct-Horse-9".into(),
            admin_name: None,
            packages: vec!["drive".into(), "docs".into()],
            settings: None,
        })
        .await
        .expect("tenant");
    let session = k.login("acme", "admin@acme.test", "Correct-Horse-9").await.expect("login");
    let admin = k.load_ctx(tenant, session.user, Some(session.token_version), "it".into()).await.expect("ctx");
    let t = T { k: k.clone(), tenant, admin };
    let alice = t.person("alice@acme.test", &["Docs User"]).await;
    let bob = t.person("bob@acme.test", &["Docs User"]).await;
    let carol = t.person("carol@acme.test", &["Docs User", "Docs Manager"]).await;
    let dave = t.person("dave@acme.test", &[]).await;

    // ── the templates every workspace starts with, in gallery order ──
    let q = ListQuery { sort: Some("sort_order asc".into()), ..Default::default() };
    let listed: Vec<String> = k.list(&alice, "DocsTemplate", &q).await.unwrap().rows.iter().map(|r| r["name"].as_str().unwrap().to_string()).collect();
    assert_eq!(listed, ["Meeting notes", "Project brief", "Weekly update", "Decision record", "Product requirements", "One-on-one"]);
    assert_eq!(k.list(&dave, "DocsTemplate", &q).await.unwrap_err().code(), "forbidden", "no Docs role");

    // ── a document from a template: named after it or as asked, numbered on a clash ──
    let notes = t.template("Meeting notes").await;
    let made = k.run_action(&alice, "DocsTemplate", notes, "create_document", json!({"title": "Standup, 30 October"})).await.unwrap();
    assert_eq!((made["name"].as_str(), made["content_type"].as_str()), (Some("Standup, 30 October.fdoc"), Some("application/vnd.ferrum.doc")));
    let standup = uid(&made);
    let read = t.drive(&alice, "read_document", json!({"file": standup})).await.unwrap();
    let md = read["content"].as_str().unwrap();
    assert!(md.starts_with("# Meeting notes\n\n**Date:** *when* · **Attendees:** *who*\n\n## Agenda\n\n1. *Topic*\n2. *Topic*"), "{md}");
    assert!(md.contains("- [ ] *Task*, *owner*, by *date*"), "{md}");
    let first = k.run_action(&alice, "DocsTemplate", notes, "create_document", json!({})).await.unwrap();
    let second = k.run_action(&alice, "DocsTemplate", notes, "create_document", json!({"title": "  "})).await.unwrap();
    assert_eq!((first["name"].as_str(), second["name"].as_str()), (Some("Meeting notes.fdoc"), Some("Meeting notes (2).fdoc")));
    // In a folder of hers; not in someone else's.
    let projects = t.drive(&alice, "create_folder", json!({"name": "Projects"})).await.unwrap();
    let brief = t.template("Project brief").await;
    let placed = k.run_action(&alice, "DocsTemplate", brief, "create_document", json!({"folder": uid(&projects)})).await.unwrap();
    assert_eq!(placed["parent"], projects["id"]);
    let e = k.run_action(&bob, "DocsTemplate", brief, "create_document", json!({"folder": uid(&projects)})).await.unwrap_err();
    assert_eq!(e.to_string(), "Drive item not found", "bob may not write into alice's folder");
    assert_eq!(k.run_action(&dave, "DocsTemplate", brief, "create_document", json!({})).await.unwrap_err().code(), "forbidden");
    // Found by what it says, in the documents-only views.
    let found = t.drive(&alice, "search", json!({"query": "Attendees", "live": true})).await.unwrap();
    assert!(found["items"].as_array().unwrap().iter().any(|i| uid(i) == standup), "{found}");

    // ── a template from a document: its content, read with the creator's access ──
    let e = k.insert(&carol, "DocsTemplate", obj(json!({"name": "Standup", "source_document": standup.to_string()}))).await.unwrap_err();
    assert_eq!(e.to_string(), "Drive item not found", "carol may not read alice's document yet");
    t.drive(&alice, "share", json!({"item": standup, "email": "carol@acme.test", "permission": "View"})).await.unwrap();
    t.drive(&alice, "append_to_document", json!({"file": standup, "markdown": "## Blockers\n\n- *None so far*"})).await.unwrap();
    let made = k.insert(&carol, "DocsTemplate", obj(json!({"name": "Standup", "category": "Meetings", "source_document": standup.to_string()}))).await.unwrap();
    let content = made["content"].as_str().unwrap();
    assert!(content.starts_with("# Meeting notes") && content.ends_with("## Blockers\n\n- *None so far*\n"), "as alice left it: {content}");
    let from_doc = uid(&Value::Object(made));
    let copy = k.run_action(&bob, "DocsTemplate", from_doc, "create_document", json!({})).await.unwrap();
    assert_eq!(copy["name"], "Standup.fdoc");
    let e = k.insert(&carol, "DocsTemplate", obj(json!({"name": "Empty"}))).await.unwrap_err();
    assert!(format!("{e:?}").contains("is required, or a source document"), "{e:?}");
    let e = k.insert(&carol, "DocsTemplate", obj(json!({"name": "Bad", "source_document": "not-an-id"}))).await.unwrap_err();
    assert!(format!("{e:?}").contains("not a document's id"), "{e:?}");
    assert_eq!(k.insert(&alice, "DocsTemplate", obj(json!({"name": "Mine", "content": "# Mine"}))).await.unwrap_err().code(), "forbidden", "only managers");

    // ── a retired template makes no more documents ──
    let mut off = Doc::new();
    off.insert("is_active".into(), json!(false));
    k.update(&carol, "DocsTemplate", from_doc, off, None).await.unwrap();
    let e = k.run_action(&bob, "DocsTemplate", from_doc, "create_document", json!({})).await.unwrap_err();
    assert!(e.to_string().contains("no longer in use"), "{e}");

    // ── Docs reaches Drive through the gate (each check is named, so a failure says which) ──
    let mut failed = Vec::new();
    named(&mut failed, "docs_calls_drive_through_the_gate", docs_calls_drive_through_the_gate(t.clone(), alice.clone(), notes)).await;
    named(&mut failed, "a_refused_template_leaves_nothing_of_its_read", a_refused_template_leaves_nothing_of_its_read(t.clone(), carol.clone(), standup)).await;
    named(&mut failed, "a_first_document_makes_the_persons_space_once", a_first_document_makes_the_persons_space_once(t.clone(), notes)).await;
    named(&mut failed, "two_first_documents_at_once_make_one_space", two_first_documents_at_once_make_one_space(t.clone(), notes)).await;
    named(&mut failed, "create_document_is_offered_as_an_action", create_document_is_offered_as_an_action(t.clone(), alice.clone())).await;
    assert!(failed.is_empty(), "checks that failed: {failed:?}");
}

/// Runs one check of the scenario; a panic is reported by its name and the others still run.
async fn named(failed: &mut Vec<&'static str>, name: &'static str, check: impl std::future::Future<Output = ()> + Send + 'static) {
    if tokio::spawn(check).await.is_err() {
        failed.push(name);
    }
}

/// The calls Docs made of Drive are receipts named as Docs'.
async fn docs_calls_drive_through_the_gate(t: T, alice: Ctx, notes: Uuid) {
    t.k.run_action(&alice, "DocsTemplate", notes, "create_document", json!({"title": "Through the gate"})).await.unwrap();
    // The receipts are the workspace's: read inside its own transaction, as row security asks.
    let mut tx = t.k.db.tenant_tx(t.tenant).await.unwrap();
    let by_docs: i64 = sqlx::query_scalar("select count(*) from logic_effect where capability = 'drive.drive_space.create_document' and caller = 'docs'")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert!(by_docs >= 1, "no receipt of Drive's create_document names Docs as its caller");
}

/// How many times the document was read (Drive logs each read of a document as a download).
async fn downloads(t: &T, file: Uuid) -> usize {
    let q = ListQuery { filters: vec![Filter::eq("action", "Download"), Filter::eq("file", file.to_string())], ..Default::default() };
    t.k.list(&t.admin, "DriveActivity", &q).await.unwrap().rows.len()
}

/// A template refused after its source was read leaves nothing of that read: it was one transaction.
async fn a_refused_template_leaves_nothing_of_its_read(t: T, carol: Ctx, standup: Uuid) {
    let before = downloads(&t, standup).await;
    // "Standup" is taken: the template is refused after its source has been read.
    let e = t.k.insert(&carol, "DocsTemplate", obj(json!({"name": "Standup", "source_document": standup.to_string()}))).await.unwrap_err();
    assert!(!matches!(e, Error::Forbidden(_)), "refused for the wrong reason: {e:?}");
    assert_eq!(downloads(&t, standup).await, before, "the read of the source stayed although the template was refused");
}

async fn spaces_of(t: &T, email: &str) -> usize {
    let q = ListQuery { filters: vec![Filter::eq("owner", email)], ..Default::default() };
    t.k.list(&t.admin, "DriveSpace", &q).await.unwrap().rows.len()
}

/// A person with no space yet gets one, once, however many documents they start.
async fn a_first_document_makes_the_persons_space_once(t: T, notes: Uuid) {
    let erin = t.person("erin@acme.test", &["Docs User"]).await;
    assert_eq!(spaces_of(&t, "erin@acme.test").await, 0);
    let first = t.k.run_action(&erin, "DocsTemplate", notes, "create_document", json!({})).await.unwrap();
    let second = t.k.run_action(&erin, "DocsTemplate", notes, "create_document", json!({})).await.unwrap();
    assert_eq!((first["name"].as_str(), second["name"].as_str()), (Some("Meeting notes.fdoc"), Some("Meeting notes (2).fdoc")));
    assert_eq!(spaces_of(&t, "erin@acme.test").await, 1);
}

/// The other request makes the space first (held open until this one is seen blocked on it): this one uses it.
async fn two_first_documents_at_once_make_one_space(t: T, notes: Uuid) {
    let frank = t.person("frank@acme.test", &["Docs User"]).await;
    let mut first = t.k.db.tenant_tx(t.tenant).await.unwrap();
    t.k.insert_tx(&frank, &mut first, "DriveSpace", obj(json!({}))).await.unwrap();
    let holder: i32 = sqlx::query_scalar("select pg_backend_pid()").fetch_one(&mut *first).await.unwrap();
    let run = tokio::spawn({
        let (k, frank) = (t.k.clone(), frank.clone());
        async move { k.run_action(&frank, "DocsTemplate", notes, "create_document", json!({})).await }
    });
    let mut waited = 0;
    loop {
        // Seen blocked by the open transaction, and by nothing else.
        let blocked: i64 = sqlx::query_scalar("select count(*) from pg_stat_activity where datname = current_database() and $1 = any(pg_blocking_pids(pid))")
            .bind(holder)
            .fetch_one(&t.k.db.pool)
            .await
            .unwrap();
        if blocked > 0 {
            break;
        }
        waited += 1;
        assert!(waited < 600, "the second request never waited on the first one's space");
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    first.commit().await.unwrap();
    let made = run.await.unwrap().expect("the second request uses the space the first made");
    assert_eq!(made["name"], "Meeting notes.fdoc");
    assert_eq!(spaces_of(&t, "frank@acme.test").await, 1);
}

/// It makes a document, so the catalog offers it as an action and not as a query.
async fn create_document_is_offered_as_an_action(t: T, alice: Ctx) {
    let cap = t.k.capability(&alice, "docs.docs_template.create_document").expect("offered");
    assert_eq!(serde_json::to_value(cap.effect).unwrap(), json!("transactional_action"));
}

/// What opens the test's vault: the database password of `url`, with Argon2id kept cheap for tests.
fn opener(url: &str) -> ferrum_kernel::vault::Opener {
    ferrum_kernel::vault::Opener {
        database_url: url.to_string(),
        file: "/nonexistent/root.key".into(),
        kdf: ferrum_kernel::vault::Kdf { m_kib: 64, t: 1, p: 1 },
        ..Default::default()
    }
}
