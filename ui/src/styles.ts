// Named paragraph styles: a look many paragraphs share, kept in the shared document as a Yjs map `styles` beside `page`
// (the pattern of page.ts: every value cleaned when read, written in one change). A paragraph or heading names one in
// its attribute `styleId`; the look is one generated stylesheet rule per style, so changing a style restyles every
// paragraph that names it with no change to the text, and direct formatting on a paragraph still wins. Stored format 4
// (compat.ts). Nothing in the database: this is typing's path, the shared document over `/ws/docs`.

import { type Editor, Extension } from "@tiptap/core";
import { yUndoPluginKey, ySyncPluginKey } from "@tiptap/y-tiptap";
import { useEffect, useRef, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { stamp } from "./compat";
import { INDENT_STEP, cleanColor, cleanFontFamily, cleanFontSize, cleanIndent, cleanLineHeight, cleanSpace, cleanStyleId, fontStack } from "./format";

export { cleanStyleId };

export const MAX_STYLES = 50;
export const MAX_NAME = 60;
/** The stored format a document with styles needs. */
export const STYLES_FORMAT = 4;

const BASES = ["p", "h1", "h2", "h3", "h4", "h5", "h6"] as const;
const ALIGNS = ["left", "center", "right", "justify"] as const;

export interface DocStyle {
  /** `[a-z0-9-]{1,40}`; never one of p, title, subtitle, h1 … h6. */
  id: string;
  /** 1 to 60 characters, trimmed; unique in the document, compared without case. */
  name: string;
  base: (typeof BASES)[number];
  font?: string;
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: (typeof ALIGNS)[number];
  lineHeight?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  indent?: number;
}

/** What a style says apart from who it is. */
export type StyleLook = Omit<DocStyle, "id" | "name">;

export const stylesMap = (doc: Y.Doc) => doc.getMap<unknown>("styles");

/** The style a stored value describes, each value that fails a check left out of it; null where it is not a style (no
 *  valid id, name or base). */
export function cleanStyle(id: unknown, raw: unknown): DocStyle | null {
  const key = cleanStyleId(id);
  if (!key || !raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  const base = BASES.find((b) => b === r.base);
  if (!name || name.length > MAX_NAME || !base) return null;
  const s: DocStyle = { id: key, name, base };
  const font = cleanFontFamily(r.font);
  if (font) s.font = font;
  const size = cleanFontSize(r.size);
  if (size !== null) s.size = size;
  const color = cleanColor(r.color);
  if (color) s.color = color;
  if (r.bold === true) s.bold = true;
  if (r.italic === true) s.italic = true;
  if (r.underline === true) s.underline = true;
  const align = ALIGNS.find((a) => a === r.align);
  if (align) s.align = align;
  const lineHeight = cleanLineHeight(r.lineHeight);
  if (lineHeight !== null) s.lineHeight = lineHeight;
  const before = cleanSpace(r.spaceBefore);
  if (before !== null) s.spaceBefore = before;
  const after = cleanSpace(r.spaceAfter);
  if (after !== null) s.spaceAfter = after;
  const indent = cleanIndent(r.indent);
  if (indent !== null) s.indent = indent;
  return s;
}

/** The document's styles, cleaned, by name, at most [`MAX_STYLES`]; a second style of a name already taken is not listed. */
export function readStyles(doc: Y.Doc): DocStyle[] {
  const seen = new Set<string>();
  const out: DocStyle[] = [];
  const all = [...stylesMap(doc).entries()].map(([id, raw]) => cleanStyle(id, raw)).filter((s): s is DocStyle => s !== null);
  for (const s of all.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))) {
    const folded = s.name.toLowerCase();
    if (seen.has(folded)) continue;
    seen.add(folded);
    out.push(s);
  }
  return out.slice(0, MAX_STYLES);
}

/** Why a style cannot be written, or null: the name is empty or too long or taken by another style, or the document has
 *  as many styles as it may. */
export function refusal(styles: DocStyle[], s: Pick<DocStyle, "id" | "name">): "name" | "taken" | "full" | null {
  const name = s.name.trim();
  if (!name || name.length > MAX_NAME) return "name";
  if (styles.some((o) => o.id !== s.id && o.name.toLowerCase() === name.toLowerCase())) return "taken";
  if (!styles.some((o) => o.id === s.id) && styles.length >= MAX_STYLES) return "full";
  return null;
}

/** Runs `fn` as one change the editor's undo takes back whole: the styles map and the paragraphs that name them move together
 *  (the shared document's undo tracks what the editor's own sync writes). */
export function together(doc: Y.Doc, fn: () => void): void {
  doc.transact(fn, ySyncPluginKey);
}

/** Makes the editor's undo take back changes to the styles map too (it covers the text alone otherwise), so that undoing the
 *  deletion of a style brings the style back with the paragraphs that name it. Does nothing for an editor not bound to a shared document. */
export function undoStylesToo(editor: Editor, doc: Y.Doc): void {
  const manager = yUndoPluginKey.getState(editor.state)?.undoManager;
  manager?.addToScope(stylesMap(doc));
}

/** Writes one style (one change, so one undo step and one message to the others) and raises the document to format 4. */
export function writeStyle(doc: Y.Doc, s: DocStyle): void {
  const clean = cleanStyle(s.id, { ...s });
  if (!clean) throw new Error("not a style");
  const why = refusal(readStyles(doc), clean);
  if (why) throw new Error(`style refused: ${why}`);
  const { id, ...value } = clean;
  doc.transact(() => {
    stylesMap(doc).set(id, value);
    stamp(doc, STYLES_FORMAT);
  });
}

export function removeStyle(doc: Y.Doc, id: string): void {
  stylesMap(doc).delete(id);
}

/** Calls `fn` with the styles now and whenever they change; returns the way to stop. */
export function watchStyles(doc: Y.Doc, fn: (s: DocStyle[]) => void): () => void {
  const run = () => fn(readStyles(doc));
  stylesMap(doc).observe(run);
  run();
  return () => stylesMap(doc).unobserve(run);
}

const RESERVED_ID = "style";

/** An id for a new style named `name`: the name lower-cased, anything outside `[a-z0-9]` a dash, trimmed of dashes, cut to
 *  40, made unique among `taken` (and not a built-in's) with `-2`, `-3`; an empty one is `style`. */
export function idFromName(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "") || RESERVED_ID;
  const free = (id: string) => cleanStyleId(id) !== null && !used.has(id);
  if (free(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const id = base.slice(0, 40 - suffix.length).replace(/-+$/g, "") + suffix;
    if (free(id)) return id;
  }
}

/** The stylesheet for `styles`, every rule under `scope`: `${scope} [data-style="id"]{…}`. Only cleaned values reach it
 *  (ids are matched against `[a-z0-9-]`, fonts become their stack, colours hex), so a stored value cannot add a rule, a
 *  `url()` or close the block. */
export function styleCss(styles: DocStyle[], scope: string): string {
  return styles
    .map((raw) => cleanStyle(raw.id, raw))
    .filter((s): s is DocStyle => s !== null)
    .map((s) => {
      const rules: string[] = [];
      const stack = s.font ? fontStack(s.font) : null;
      if (stack) rules.push(`font-family: ${stack}`);
      if (s.size !== undefined) rules.push(`font-size: ${s.size}pt`);
      if (s.color) rules.push(`color: ${s.color}`);
      if (s.bold) rules.push("font-weight: 700");
      if (s.italic) rules.push("font-style: italic");
      if (s.underline) rules.push("text-decoration: underline");
      if (s.align) rules.push(`text-align: ${s.align}`);
      if (s.lineHeight !== undefined) rules.push(`line-height: ${s.lineHeight}`);
      if (s.spaceBefore !== undefined) rules.push(`margin-block-start: ${s.spaceBefore}pt`);
      if (s.spaceAfter !== undefined) rules.push(`margin-block-end: ${s.spaceAfter}pt`);
      if (s.indent !== undefined) rules.push(`margin-inline-start: ${s.indent * INDENT_STEP}pt`);
      return `${scope} [data-style="${s.id}"]{${rules.join("; ")}}`;
    })
    .join("\n");
}

/** The document's styles, current (the same array until they change). */
export function useStyleList(doc: Y.Doc): DocStyle[] {
  const cache = useRef<{ key: string; value: DocStyle[] } | null>(null);
  const get = () => {
    const value = readStyles(doc);
    const key = JSON.stringify(value);
    if (cache.current?.key !== key) cache.current = { key, value };
    return cache.current.value;
  };
  return useSyncExternalStore(
    (fn) => {
      stylesMap(doc).observe(fn);
      return () => stylesMap(doc).unobserve(fn);
    },
    get,
  );
}

/** Keeps one `<style>` element in the page with the document's styles under `scope` while it is open (or `styles`, when a
 *  version of the document brings its own). */
export function useDocStyles(doc: Y.Doc | null, scope: string, styles?: DocStyle[]): void {
  useEffect(() => {
    const el = document.createElement("style");
    el.dataset.docStyles = scope;
    document.head.append(el);
    const set = (list: DocStyle[]) => void (el.textContent = styleCss(list, scope));
    const stop = styles ? (set(styles), () => undefined) : doc ? watchStyles(doc, set) : () => undefined;
    return () => {
      stop();
      el.remove();
    };
  }, [doc, scope, styles]);
}

/** What the paragraph the selection starts in looks like, as a style's look: its type, its spacing and alignment, and the
 *  character formatting at the start of the selection. */
export function captureStyle(editor: Editor): StyleLook {
  const block = editor.state.selection.$from.parent;
  const heading = block.type.name === "heading";
  const level = heading ? Number(block.attrs.level) : 0;
  const look: StyleLook = { base: heading && level >= 1 && level <= 6 ? (`h${level}` as DocStyle["base"]) : "p" };
  const a = block.attrs as Record<string, unknown>;
  const text = editor.getAttributes("textStyle");
  const set = <K extends keyof StyleLook>(k: K, v: StyleLook[K] | null) => {
    if (v !== null && v !== undefined) look[k] = v;
  };
  set("font", cleanFontFamily(text.fontFamily));
  set("size", cleanFontSize(text.fontSize));
  set("color", cleanColor(text.color));
  if (editor.isActive("bold")) look.bold = true;
  if (editor.isActive("italic")) look.italic = true;
  if (editor.isActive("underline")) look.underline = true;
  set("align", ALIGNS.find((x) => x === a.textAlign) ?? null);
  set("lineHeight", cleanLineHeight(a.lineHeight));
  set("spaceBefore", cleanSpace(a.spaceBefore));
  set("spaceAfter", cleanSpace(a.spaceAfter));
  set("indent", cleanIndent(a.indent));
  return look;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    docNamedStyles: {
      /** Makes the block the style's: its base, its `styleId`, its own spacing and alignment cleared so that the style
       *  shows. `null` takes the style off. False for an id the document has no style for. */
      setNamedStyle: (id: string | null) => ReturnType;
      /** Takes the style off every block that names it, in one transaction. */
      clearNamedStyle: (id: string) => ReturnType;
    };
  }
}

const OWN = { lineHeight: null, spaceBefore: null, spaceAfter: null, indent: null, textAlign: null } as const;

/** The commands that apply and clear named styles; `styles` says which exist now (the shared document's map). */
export const namedStyleCommands = (styles: () => DocStyle[]) =>
  Extension.create({
    name: "docNamedStyles",
    addCommands() {
      return {
        setNamedStyle:
          (id) =>
          ({ chain }) => {
            if (id === null) {
              // Off every block the selection touches.
              return chain()
                .command(({ tr, state }) => {
                  state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
                    if (node.isTextblock && node.attrs.styleId != null) tr.setNodeMarkup(pos, undefined, { ...node.attrs, styleId: null });
                  });
                  return true;
                })
                .run();
            }
            const style = styles().find((s) => s.id === id);
            if (!style) return false;
            const own = { ...OWN, styleId: id };
            if (style.base === "p") return chain().setParagraph().updateAttributes("paragraph", { ...own, role: null }).run();
            return chain()
              .setHeading({ level: Number(style.base.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6 })
              .updateAttributes("heading", own)
              .run();
          },
        clearNamedStyle:
          (id) =>
          ({ tr, state }) => {
            state.doc.descendants((node, pos) => {
              if (node.attrs.styleId === id) tr.setNodeMarkup(pos, undefined, { ...node.attrs, styleId: null });
            });
            return true;
          },
      };
    },
  });
