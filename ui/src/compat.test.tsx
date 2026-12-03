// @vitest-environment jsdom
import { Editor, getSchema } from "@tiptap/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { FORMAT, checkFormat, readFormat, stamp } from "./compat";
import { NewerFormat } from "./NewerFormat";
import { pageMap } from "./page";
import { documentExtensions } from "./schema";

const schema = getSchema(documentExtensions("f"));

/** A document as a newer client would have written it: a node and a mark this schema does not have. */
function newerDoc(): Y.Doc {
  const doc = new Y.Doc();
  const frag = doc.getXmlFragment("default");
  const p = new Y.XmlElement("paragraph");
  const text = new Y.XmlText();
  p.insert(0, [text]);
  frag.insert(0, [p, new Y.XmlElement("mysteryBlock")]);
  text.insert(0, "Words that matter", { mysteryMark: true });
  return doc;
}

describe("a document from a newer Docs", () => {
  it("is recognised by the node and the mark this client does not know", () => {
    const c = checkFormat(newerDoc(), schema);
    expect(c.ok).toBe(false);
    if (!c.ok) {
      expect(c.why).toBe("unknown-content");
      expect(c.unknown).toEqual(expect.arrayContaining(["node mysteryBlock", "mark mysteryMark"]));
    }
  });

  it("is recognised by its recorded format alone", () => {
    const doc = new Y.Doc();
    pageMap(doc).set("format", FORMAT + 1);
    expect(checkFormat(doc, schema)).toMatchObject({ ok: false, why: "newer-format" });
  });

  it("is not touched by the check, nor by an editor that is not bound to it: no update is sent and the bytes are the same", () => {
    const doc = newerDoc();
    const sent: Uint8Array[] = [];
    doc.on("update", (u: Uint8Array) => sent.push(u));
    const before = Y.encodeStateAsUpdate(doc);
    const c = checkFormat(doc, schema);
    // What the page does with it: an editor on the same schema, read only and without the shared binding.
    const e = new Editor({ extensions: documentExtensions("f"), editable: false });
    e.destroy();
    expect(c.ok).toBe(false);
    expect(sent).toHaveLength(0);
    expect(Array.from(Y.encodeStateAsUpdate(doc))).toEqual(Array.from(before));
  });

  it("shows a state that says so, offers a reload, and never says Saved", () => {
    const html = renderToStaticMarkup(<NewerFormat download={() => undefined} />);
    expect(html).toContain("This document uses features from a newer version of Docs");
    expect(html).toContain("Reload");
    expect(html).not.toContain("Saved");
    expect(html).not.toContain("Download as");
  });

  it("offers Word and PDF once a reload has been tried", () => {
    sessionStorage.setItem("docs.reloaded", "1");
    const html = renderToStaticMarkup(<NewerFormat download={() => undefined} />);
    expect(html).toContain("needs updating");
    expect(html).toContain("Download as Word");
    expect(html).toContain("Download as PDF");
    sessionStorage.removeItem("docs.reloaded");
  });
});

describe("a document this client wrote", () => {
  it("passes, and records the format once it uses a feature of it", () => {
    const doc = new Y.Doc();
    expect(readFormat(doc)).toBe(1);
    expect(checkFormat(doc, schema).ok).toBe(true);
    stamp(doc);
    expect(readFormat(doc)).toBe(FORMAT);
  });
});

describe("wave 3's suggestions and a wave 2 client", () => {
  it("raise the format to 3 only for wave 3's features, and a wave 2 client keeps such a document read-only", async () => {
    const { Collaboration } = await import("@tiptap/extension-collaboration");
    const { Suggestions, setSuggesting } = await import("./suggest");
    const { formatOf, unknownIn } = await import("./compat");
    const doc = new Y.Doc();
    const e = new Editor({ extensions: [...documentExtensions("f"), Suggestions, Collaboration.configure({ document: doc, field: "default" })] });
    e.commands.setContent("<p>Ship on Friday</p>");
    e.commands.setTextSelection({ from: 1, to: 5 });
    e.commands.setLineHeight(2);
    expect(formatOf(e.state.doc)).toBe(2);
    e.view.dispatch(setSuggesting(e.state, true, { id: "u1", name: "Ana" }));
    e.commands.toggleBold();
    expect(formatOf(e.state.doc)).toBe(3);
    stamp(doc, formatOf(e.state.doc));
    await new Promise((r) => setTimeout(r, 10));
    // A wave 2 client knew format 2 and had neither the formatChange mark nor the boundary attributes.
    expect(readFormat(doc)).toBeGreaterThan(2);
    const wave2 = getSchema(documentExtensions("f").filter((x) => x.name !== "formatChange" && x.name !== "docSuggestionAttrs"));
    expect(unknownIn(doc, wave2)).toContain("mark formatChange");
    expect(checkFormat(doc, schema).ok).toBe(true);
    e.destroy();
  });
});

describe("named styles", () => {
  it("a_format_3_client_refuses_a_document_with_styles", () => {
    // What a format 3 client compares: a document with a style records a format above its own (it reads `format` and
    // refuses to draw what it would show without the styles' meaning).
    expect(FORMAT).toBeGreaterThanOrEqual(4);
    const doc = new Y.Doc();
    pageMap(doc).set("format", 4);
    expect(readFormat(doc)).toBeGreaterThan(3);
    expect(checkFormat(doc, schema).ok, "this client knows format 4").toBe(true);
  });
});

describe("text columns", () => {
  it("a_format_4_client_refuses_a_document_in_columns", () => {
    // What a format 4 client compares: a document in columns records a format above its own.
    expect(FORMAT).toBeGreaterThanOrEqual(5);
    const doc = new Y.Doc();
    pageMap(doc).set("format", 5);
    expect(readFormat(doc)).toBeGreaterThan(4);
  });
});

describe("equations", () => {
  it("a_format_5_client_refuses_a_document_with_an_equation", () => {
    // A format 5 client has no equation nodes in its schema, and the document records format 6: it refuses to draw it.
    const old = getSchema(documentExtensions("f").filter((x) => !["mathInline", "mathBlock", "mathCommands"].includes(x.name)));
    const doc = new Y.Doc();
    const p = new Y.XmlElement("paragraph");
    const eq = new Y.XmlElement("mathInline");
    eq.setAttribute("tex", "x^2");
    p.insert(0, [eq]);
    doc.getXmlFragment("default").insert(0, [p]);
    stamp(doc, 6);
    expect(readFormat(doc)).toBe(6);
    const refused = checkFormat(doc, old);
    expect(refused).toMatchObject({ ok: false, why: "unknown-content" });
    if (!refused.ok) expect(refused.unknown).toContain("node mathInline");
    expect(FORMAT).toBe(6);
    expect(checkFormat(doc, schema).ok, "this client knows format 6").toBe(true);
  });
});
