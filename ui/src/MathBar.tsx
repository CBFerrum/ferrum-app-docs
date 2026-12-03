// The small bar over a selected equation: its LaTeX source in a field, a preview drawn as the person types (after a pause of
// 150 ms), and Done (Enter) or Cancel (Escape). Done writes the source to the equation; an empty field removes it. Nothing is
// written to the document while typing. The bar opens with the keyboard in its field after an insert, and on Enter over an
// equation that is selected; arrowing across equations leaves the keyboard in the text.

import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { Sigma } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NodeSelection } from "@tiptap/pm/state";
import { t } from "@ferrum/client";
import { Button } from "@ferrum/kit";
import { Bar, usePlace } from "./ContextBars";
import { MAX_TEX, cleanTex, drawMath, isMath, selectedMath, wantsEdit } from "./math";

const mathElement = (e: Editor) => {
  const sel = e.state.selection;
  return sel instanceof NodeSelection && isMath(sel.node) ? (e.view.nodeDOM(sel.from) as HTMLElement | null) : null;
};

/** The pause between the last key and the preview. */
export const PREVIEW_MS = 150;

export function MathBar({ editor }: { editor: Editor }) {
  const place = usePlace(editor, mathElement);
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const node = selectedMath(e);
      return node ? { tex: cleanTex(node.attrs.tex) ?? "", block: node.type.name === "mathBlock", at: e.state.selection.from, ask: wantsEdit.has(e) } : null;
    },
  });
  if (!place || !s) return null;
  return (
    <Bar place={place} label={t("Equation")}>
      {/* A new key for each equation: the field starts from its source. */}
      <MathEditor key={s.at} editor={editor} tex={s.tex} block={s.block} ask={s.ask} />
    </Bar>
  );
}

export function MathEditor({ editor, tex, block, ask }: { editor: Editor; tex: string; block: boolean; ask: boolean }) {
  const [draft, setDraft] = useState(tex);
  const [shown, setShown] = useState(tex);
  const [why, setWhy] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const id = setTimeout(() => setShown(draft), PREVIEW_MS);
    return () => clearTimeout(id);
  }, [draft]);
  useEffect(() => {
    if (preview.current) setWhy(drawMath(preview.current, shown, block));
  }, [shown, block]);
  useEffect(() => {
    if (!ask) return;
    wantsEdit.delete(editor);
    field.current?.focus();
    field.current?.select();
  }, [ask, editor]);
  const done = () => {
    if (cleanTex(draft)) editor.chain().focus().setMath(draft).run();
    else editor.chain().focus().deleteSelection().run();
  };
  const cancel = () => {
    setDraft(tex);
    editor.commands.focus();
  };
  return (
    <>
      <Sigma size={16} aria-hidden className="doc-bar-icon" />
      <label className="sr-only" htmlFor="doc-math-source">
        {t("LaTeX")}
      </label>
      <input
        id="doc-math-source"
        ref={field}
        type="text"
        dir="ltr"
        spellCheck={false}
        autoComplete="off"
        className="input input-sm doc-math-field"
        maxLength={MAX_TEX}
        value={draft}
        placeholder={t("Write an equation in LaTeX, such as x^2 + y^2 = z^2")}
        aria-invalid={why !== null}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            done();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }
        }}
      />
      <span ref={preview} className="doc-math-preview" />
      {why && (
        <span className="faint doc-math-why" role="status">
          {t("This equation cannot be drawn: {why}", { why })}
        </span>
      )}
      <Button size="sm" variant="primary" onClick={done}>
        {t("Done")}
      </Button>
      <Button size="sm" onClick={cancel}>
        {t("Cancel")}
      </Button>
    </>
  );
}
