// An equation in the text, or on a line of its own: stored as the LaTeX source in one attribute of an atom node (as a date chip stores
// its date), drawn as MathML by temml. The source is what people edit and what search, an agent and every exporter read; the drawn
// form is never stored. Drawing writes nothing to the document and never reaches the page through `innerHTML`.

import { type CommandProps, Extension, Node, mergeAttributes } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import temml from "temml";
import { t } from "@ferrum/client";
import { insertBreak } from "./pages";
import { suggestKey, suggestingRefuses } from "./suggest";

export const MAX_TEX = 2000;

/** LaTeX as stored: text of 1 to 2,000 characters without control characters; else null. */
export function cleanTex(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  // eslint-disable-next-line no-control-regex
  return s.length === 0 || s.length > MAX_TEX || /[\u0000-\u001f]/.test(s) ? null : s;
}

/** Draws `tex` in `el` and answers null, or leaves the source in a `<code>` with the reason and answers the reason. Untrusted
 *  commands (`\href`, `\url`, `\includegraphics`, class and id) and runaway macros are errors, never links, pictures or a hung page. */
export function drawMath(el: HTMLElement, tex: unknown, block: boolean): string | null {
  el.replaceChildren();
  el.classList.remove("doc-math-error");
  for (const a of ["title", "aria-label", "role"]) el.removeAttribute(a);
  const clean = cleanTex(tex);
  const fail = (why: string) => {
    const code = document.createElement("code");
    code.textContent = clean ?? (typeof tex === "string" ? tex.slice(0, MAX_TEX) : "");
    el.replaceChildren(code);
    el.classList.add("doc-math-error");
    el.title = t("This equation cannot be drawn: {why}", { why });
    return why;
  };
  if (!clean) return fail(t("The source must be 1 to {max} characters", { max: MAX_TEX }));
  try {
    // A new options object each time: temml writes into it.
    temml.render(clean, el, { displayMode: block, throwOnError: true, trust: false, maxExpand: 1000, maxSize: [10, 10] });
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  el.setAttribute("role", "math");
  el.setAttribute("aria-label", t("Equation: {tex}", { tex: clean }));
  return null;
}

/** The view of an equation: plain DOM, redrawn only when its source changed, writing nothing to the document. */
function mathView(node: PMNode, block: boolean) {
  const dom = document.createElement(block ? "div" : "span");
  dom.className = block ? "doc-math-block" : "doc-math";
  let tex: unknown = node.attrs.tex;
  drawMath(dom, tex, block);
  return {
    dom,
    update(next: PMNode) {
      if (next.type !== node.type) return false;
      if (next.attrs.tex !== tex) {
        tex = next.attrs.tex;
        drawMath(dom, tex, block);
      }
      return true;
    },
  };
}

/** For a view that is not a tiptap editor (the pages of the history). */
export const mathNodeViews = {
  mathInline: (node: PMNode) => mathView(node, false),
  mathBlock: (node: PMNode) => mathView(node, true),
};

export const isMath = (n: PMNode) => n.type.name === "mathInline" || n.type.name === "mathBlock";

/** The equation that is selected as a whole, if one is. */
export function selectedMath(editor: Editor): PMNode | null {
  const sel = editor.state.selection;
  return sel instanceof NodeSelection && isMath(sel.node) ? sel.node : null;
}

/** Editors whose bar should take the keyboard into its field the next time it shows (after an insert, or Enter on the equation). */
export const wantsEdit = new WeakSet<Editor>();

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    math: {
      /** Puts an equation at the caret, selected, its source `x` unless given. */
      insertMath: (block: boolean, tex?: string) => ReturnType;
      /** Changes the source of the selected equation. */
      setMath: (tex: string) => ReturnType;
    };
  }
}

const attributes = () => ({
  tex: {
    default: null,
    parseHTML: (el: HTMLElement) => cleanTex(el.getAttribute("data-tex")),
    renderHTML: (a: Record<string, unknown>) => (cleanTex(a.tex) ? { "data-tex": cleanTex(a.tex)! } : {}),
  },
});

export const MathInline = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: attributes,
  parseHTML() {
    return [{ tag: "span[data-math]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const tex = cleanTex(node.attrs.tex);
    return ["span", mergeAttributes(HTMLAttributes, { "data-math": "", class: "doc-math" }), tex ? `$${tex}$` : ""];
  },
  renderText({ node }) {
    const tex = cleanTex(node.attrs.tex);
    return tex ? `$${tex}$` : "";
  },
  addNodeView() {
    return ({ node }) => mathView(node, false);
  },
});

export const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: attributes,
  parseHTML() {
    return [{ tag: "div[data-math]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const tex = cleanTex(node.attrs.tex);
    return ["div", mergeAttributes(HTMLAttributes, { "data-math": "", class: "doc-math-block" }), tex ? `$$${tex}$$` : ""];
  },
  renderText({ node }) {
    const tex = cleanTex(node.attrs.tex);
    return tex ? `$$${tex}$$` : "";
  },
  addNodeView() {
    return ({ node }) => mathView(node, true);
  },
});

function insertInline(props: CommandProps, tex: string): boolean {
  const { tr, dispatch, state, editor } = props;
  if (dispatch && suggestingRefuses(editor)) return false;
  if (dispatch) {
    const node = state.schema.nodes.mathInline!.create({ tex });
    tr.replaceSelectionWith(node, false);
    tr.setSelection(NodeSelection.create(tr.doc, tr.selection.from - node.nodeSize));
    wantsEdit.add(editor);
    tr.scrollIntoView();
  }
  return true;
}

/** The commands and the Enter key of both nodes. */
export const MathCommands = Extension.create({
  name: "mathCommands",
  addCommands() {
    return {
      insertMath:
        (block, tex) =>
        (props) => {
          const clean = cleanTex(tex) ?? "x";
          if (!block) return insertInline(props, clean);
          const done = insertBreak("mathBlock", props, { tex: clean }, true);
          if (done && props.dispatch) wantsEdit.add(props.editor);
          return done;
        },
      setMath:
        (tex) =>
        ({ state, tr, dispatch }) => {
          const sel = state.selection;
          const clean = cleanTex(tex);
          if (!clean || !(sel instanceof NodeSelection) || !isMath(sel.node)) return false;
          if (dispatch) tr.setNodeMarkup(sel.from, undefined, { ...sel.node.attrs, tex: clean });
          return true;
        },
    };
  },
  addKeyboardShortcuts() {
    return {
      // Enter on a selected equation takes the keyboard into the bar's field.
      Enter: ({ editor }) => {
        if (!editor.isEditable || suggestKey.getState(editor.state)?.on || !selectedMath(editor)) return false;
        wantsEdit.add(editor);
        editor.view.dispatch(editor.state.tr.setMeta("docMathEdit", true));
        return true;
      },
    };
  },
});

export const MathNodes = [MathInline, MathBlock, MathCommands];
