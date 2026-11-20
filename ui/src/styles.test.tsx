// @vitest-environment jsdom
// The style menu's part for the document's own styles, drawn once. (The route table is built inside mountApp and cannot be
// imported, so the menu's items are drawn on their own. The toolbar is not drawn for a reader at all, so there is no
// disabled menu to draw: a person who may not edit never reaches these items.)

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Editor } from "@tiptap/core";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuTrigger } from "@ferrum/kit/primitives";
import { NamedStyleItems } from "./StyleMenu";
import { documentExtensions } from "./schema";
import { formatLabel } from "./SuggestionList";
import type { DocStyle } from "./styles";

const styles: DocStyle[] = [{ id: "clause", name: "Legal clause", base: "p" }, { id: "note", name: "Note", base: "h3" }];

function draw(list: DocStyle[], current: string | null): string {
  const e = new Editor({ extensions: documentExtensions("f") });
  const html = renderToStaticMarkup(
    <DropdownMenu open>
      <DropdownMenuTrigger>x</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value="p">
          <NamedStyleItems styles={list} current={current} suggesting={false} doc={new Y.Doc()} editor={e} onDialog={() => undefined} />
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  e.destroy();
  return html;
}

describe("the style menu", () => {
  it("draws_the_documents_styles_and_the_three_commands", () => {
    const html = draw(styles, "clause");
    for (const word of ["Styles of this document", "Legal clause", "Note", "New style from this paragraph", "Manage styles", "Update “Legal clause” to match"]) expect(html, word).toContain(word);
  });
  it("says_so_when_the_document_has_no_styles_of_its_own", () => {
    const html = draw([], null);
    expect(html).toContain("This document has no styles of its own yet");
    expect(html).not.toContain("to match");
  });
  it("a_suggested_style_change_is_named", () => {
    expect(formatLabel("styleId")).toBe("Paragraph style");
  });
});
