// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { Collaboration } from "@tiptap/extension-collaboration";
import { describe, expect, it } from "vitest";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { formatOf, readFormat } from "./compat";
import { documentExtensions } from "./schema";
import { type DocStyle, MAX_STYLES, cleanStyle, cleanStyleId, idFromName, namedStyleCommands, readStyles, refusal, removeStyle, stylesMap, styleCss, together, undoStylesToo, writeStyle } from "./styles";

const style = (id: string, name: string, more: Partial<DocStyle> = {}): DocStyle => ({ id, name, base: "p", ...more });

/** An editor bound to a shared document, with the commands for the styles the document has. */
function edit(html: string) {
  const doc = new Y.Doc();
  const e = new Editor({ extensions: [...documentExtensions("f"), namedStyleCommands(() => readStyles(doc)), Collaboration.configure({ document: doc, field: "default" })] });
  e.commands.setContent(html);
  undoStylesToo(e, doc);
  return { doc, e };
}

describe("named styles in the shared document", () => {
  it("a_style_is_cleaned_when_read", () => {
    const doc = new Y.Doc();
    stylesMap(doc).set("legal", { name: "Legal", base: "p", size: "900", color: "red;}body{display:none", font: "Comic<script>", sneaky: "x", bold: true, spaceAfter: 6 });
    stylesMap(doc).set("nameless", { base: "p" });
    stylesMap(doc).set("Bad Id", { name: "x", base: "p" });
    stylesMap(doc).set("title", { name: "Title again", base: "p" });
    expect(readStyles(doc)).toEqual([{ id: "legal", name: "Legal", base: "p", bold: true, spaceAfter: 6 }]);
    expect(cleanStyle("legal", { name: "x".repeat(61), base: "p" })).toBeNull();
    expect(cleanStyle("legal", { name: "x", base: "h9" })).toBeNull();
  });

  it("the_stylesheet_holds_only_cleaned_values", () => {
    const hostile: DocStyle = { id: "a", name: "A", base: "p", font: 'a"; x:y', size: 9999, color: "url(https://x.test/a)", align: "left}" as never, lineHeight: 99, indent: 1e9 };
    const css = styleCss([hostile, style("ok", "OK", { size: 12, color: "#1F2A44", bold: true, italic: true, underline: true, align: "center", lineHeight: 1.5, spaceBefore: 6, spaceAfter: 8, indent: 1 })], ".doc-sheet");
    expect(css).not.toMatch(/url\(|</);
    expect(css.split("}").length - 1, "one closing brace per rule").toBe(2);
    expect(css).toContain('.doc-sheet [data-style="ok"]{font-size: 12pt; color: #1f2a44; font-weight: 700; font-style: italic; text-decoration: underline; text-align: center; line-height: 1.5; margin-block-start: 6pt; margin-block-end: 8pt; margin-inline-start: 36pt}');
  });

  it("ids_are_made_from_names_and_stay_unique", () => {
    expect(idFromName("Legal clause", [])).toBe("legal-clause");
    expect(idFromName("Legal clause", ["legal-clause"])).toBe("legal-clause-2");
    expect(idFromName("Legal clause", ["legal-clause", "legal-clause-2"])).toBe("legal-clause-3");
    expect(idFromName("", [])).toBe("style");
    expect(idFromName("Title", []), "a built-in's id is never taken").toBe("title-2");
    expect(idFromName("  --Ünïcode & spaces!!  ", [])).toBe("n-code-spaces");
    expect(cleanStyleId(idFromName("x".repeat(80), []))).toHaveLength(40);
  });

  it("fifty_styles_and_no_more", () => {
    const doc = new Y.Doc();
    for (let i = 0; i < MAX_STYLES; i++) writeStyle(doc, style(`s${i}`, `Style ${i}`));
    expect(readStyles(doc)).toHaveLength(MAX_STYLES);
    expect(refusal(readStyles(doc), { id: "extra", name: "One more" })).toBe("full");
    expect(() => writeStyle(doc, style("extra", "One more"))).toThrow(/full/);
    // One that exists may still change.
    writeStyle(doc, style("s3", "Style 3", { bold: true }));
    expect(readStyles(doc).find((s) => s.id === "s3")?.bold).toBe(true);
    expect(refusal(readStyles(doc), { id: "other", name: "style 4" }), "a name is taken whatever its case").toBe("taken");
  });

  it("a_document_with_a_style_is_format_4", () => {
    const doc = new Y.Doc();
    expect(readFormat(doc)).toBe(1);
    writeStyle(doc, style("a", "A"));
    expect(readFormat(doc)).toBe(4);
    const { e } = edit("<p>one</p><p>two</p>");
    expect(formatOf(e.state.doc)).toBe(1);
    e.commands.setNamedStyle("missing");
    expect(formatOf(e.state.doc), "a style that does not exist is not applied").toBe(1);
    e.destroy();
  });
});

describe("applying and deleting styles", () => {
  it("applying_a_style_sets_the_base_and_clears_the_paragraphs_own_spacing", async () => {
    const { doc, e } = edit("<p>Plain text</p>");
    e.commands.setLineHeight(2);
    e.commands.setParagraphSpace({ before: 12, after: 12 });
    e.commands.indentMore();
    expect(e.getAttributes("paragraph")).toMatchObject({ lineHeight: 2, spaceBefore: 12, indent: 1 });
    writeStyle(doc, style("clause", "Clause", { base: "h2", bold: true }));
    expect(e.commands.setNamedStyle("clause")).toBe(true);
    expect(e.isActive("heading", { level: 2 })).toBe(true);
    expect(e.getAttributes("heading")).toMatchObject({ styleId: "clause", lineHeight: null, spaceBefore: null, spaceAfter: null, indent: null });
    expect(e.getHTML()).toContain('data-style="clause"');
    expect(e.commands.setNamedStyle(null)).toBe(true);
    expect(e.getAttributes("heading").styleId).toBeNull();
    e.destroy();
  });

  it("deleting_a_style_clears_it_from_every_paragraph_in_one_step", async () => {
    const { doc, e } = edit("<p>one</p><p>two</p><p>three</p>");
    writeStyle(doc, style("note", "Note", { italic: true }));
    e.commands.selectAll();
    e.commands.setNamedStyle("note");
    const named = () => {
      let n = 0;
      e.state.doc.descendants((node) => void (node.attrs.styleId === "note" && n++));
      return n;
    };
    expect(named()).toBe(3);
    // Not merged with what was just typed into the one step the undo takes back.
    yUndoPluginKey.getState(e.state)!.undoManager.stopCapturing();
    together(doc, () => {
      e.commands.clearNamedStyle("note");
      removeStyle(doc, "note");
    });
    expect(named()).toBe(0);
    expect(readStyles(doc)).toEqual([]);
    expect(e.getText()).toContain("three");
    // One undo brings the style and every paragraph's use of it back.
    e.commands.undo();
    expect(named()).toBe(3);
    expect(readStyles(doc).map((s) => s.id)).toEqual(["note"]);
    e.destroy();
  });

  it("a_stored_style_id_cannot_reach_the_page_unchecked", () => {
    const doc = new Y.Doc();
    const e = new Editor({ extensions: [...documentExtensions("f"), Collaboration.configure({ document: doc, field: "default" })] });
    const p = new Y.XmlElement("paragraph");
    p.setAttribute("styleId", 'x" onmouseover="alert(1)' as never);
    doc.getXmlFragment("default").insert(0, [p]);
    expect(e.getHTML()).not.toMatch(/onmouseover|data-style/);
    e.destroy();
  });
});
