// @vitest-environment jsdom
// Equations: the source is what is stored, cleaned both ways; what is drawn is temml's MathML and never a link, a picture or a
// hung page. The edit bar's own test is MathBar.test.tsx.

import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { FORMAT, formatOf } from "./compat";
import { MAX_TEX, cleanTex, drawMath, selectedMath } from "./math";
import { documentExtensions } from "./schema";
import { type Refusal, Suggestions, setSuggesting } from "./suggest";

const make = (html = "<p>Area </p>", extra: Editor["options"]["extensions"] = []) => new Editor({ extensions: [...documentExtensions("f"), ...extra], content: html });
const span = () => document.createElement("span");

describe("an equation", () => {
  it("tex_is_cleaned", () => {
    expect(cleanTex("  x^2 ")).toBe("x^2");
    expect([cleanTex(""), cleanTex("   "), cleanTex("a".repeat(MAX_TEX + 1)), cleanTex("a\u0000b"), cleanTex("a\nb"), cleanTex(42), cleanTex(null)]).toEqual([null, null, null, null, null, null, null]);
    expect(cleanTex("a".repeat(MAX_TEX))).toHaveLength(MAX_TEX);
  });

  it("an_equation_is_an_atom_with_its_source", () => {
    const e = make();
    e.commands.setTextSelection(6);
    expect(e.commands.insertMath(false, "x^2")).toBe(true);
    const inline = e.getJSON().content![0]!.content!.find((n) => n.type === "mathInline");
    expect(inline).toMatchObject({ type: "mathInline", attrs: { tex: "x^2" } });
    // What search, a copy as text and an agent read is the source between dollars.
    expect(e.getText()).toContain("$x^2$");
    // It is selected, ready to be changed, and drawn as mathematics.
    expect(selectedMath(e)?.attrs.tex).toBe("x^2");
    expect(e.view.dom.querySelector(".doc-math math")).not.toBeNull();
    // Stored and read back through its HTML.
    const html = e.getHTML();
    expect(html).toContain('data-tex="x^2"');
    const back = make(html);
    expect(back.getJSON().content![0]!.content!.find((n) => n.type === "mathInline")).toMatchObject({ attrs: { tex: "x^2" } });

    const b = make();
    b.commands.setTextSelection(6);
    expect(b.commands.insertMath(true, "\\frac{a}{b}")).toBe(true);
    expect(b.getJSON().content!.find((n) => n.type === "mathBlock")).toMatchObject({ attrs: { tex: "\\frac{a}{b}" } });
    expect(b.getText()).toContain("$$\\frac{a}{b}$$");
    expect(selectedMath(b)?.type.name).toBe("mathBlock");
    // Changing it writes the new source to the same equation; what cannot be stored is refused.
    expect(b.commands.setMath("y^3")).toBe(true);
    expect(selectedMath(b)?.attrs.tex).toBe("y^3");
    expect(b.commands.setMath("  ")).toBe(false);
    expect(selectedMath(b)?.attrs.tex).toBe("y^3");
    for (const x of [e, back, b]) x.destroy();
  });

  it("a_stored_equation_that_is_not_clean_draws_as_nothing_harmful", () => {
    // Another client's value, and a pasted `data-tex`, both go through cleanTex.
    const e = make(`<p>a<span data-math data-tex="${"a".repeat(5000)}"></span></p>`);
    const node = e.getJSON().content![0]!.content!.find((n) => n.type === "mathInline");
    expect(node).toBeDefined();
    expect(node!.attrs?.tex ?? null).toBeNull();
    expect(e.view.dom.querySelector(".doc-math-error code")).not.toBeNull();
    expect(e.view.dom.querySelector("math")).toBeNull();
    const el = span();
    expect(drawMath(el, "a".repeat(5000), false)).not.toBeNull();
    expect(el.classList.contains("doc-math-error")).toBe(true);
    expect(el.querySelector("code")?.textContent?.length).toBeLessThanOrEqual(MAX_TEX);
    expect(el.title).toContain("cannot be drawn");
    e.destroy();
  });

  it("links_and_images_are_not_drawn", () => {
    const el = span();
    expect(drawMath(el, "x^2", false)).toBeNull();
    expect(el.querySelector("math")).not.toBeNull();
    expect(el.getAttribute("role")).toBe("math");
    expect(el.getAttribute("aria-label")).toBe("Equation: x^2");
    for (const tex of ["\\href{javascript:alert(1)}{x}", "\\url{http://x.test/}", "\\includegraphics{http://x.test/y.png}", "\\class{a}{x}", "\\id{a}{x}"]) {
      drawMath(el, tex, false);
      expect(el.querySelector("a, img, [href], [src], mglyph, .a, #a"), tex).toBeNull();
    }
  });

  it("runaway_macros_stop", () => {
    const el = span();
    const t0 = Date.now();
    const why = drawMath(el, "\\def\\x{\\x\\x}\\x", false);
    expect(why).not.toBeNull();
    expect(el.classList.contains("doc-math-error")).toBe(true);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("inserting_is_refused_while_suggesting", () => {
    const refused: Refusal[] = [];
    const e = make("<p>Area </p>", [Suggestions.configure({ onRefused: (w) => refused.push(w) })]);
    e.commands.setTextSelection(6);
    e.view.dispatch(setSuggesting(e.state, true, { id: "u-ana", name: "Ana Rao" }));
    expect(e.commands.insertMath(false, "x")).toBe(false);
    expect(e.commands.insertMath(true, "x")).toBe(false);
    expect(refused).toEqual(["block", "block"]);
    expect(e.getJSON().content!.some((n) => n.type === "mathBlock" || n.content?.some((c) => c.type === "mathInline"))).toBe(false);
    e.destroy();
  });

  it("an_equation_is_format_6", () => {
    expect(FORMAT).toBe(6);
    const e = make();
    expect(formatOf(e.state.doc)).toBe(1);
    e.commands.setTextSelection(6);
    e.commands.insertMath(false, "x");
    expect(formatOf(e.state.doc)).toBe(6);
    const b = make();
    b.commands.insertMath(true, "x");
    expect(formatOf(b.state.doc)).toBe(6);
    e.destroy();
    b.destroy();
  });
});
