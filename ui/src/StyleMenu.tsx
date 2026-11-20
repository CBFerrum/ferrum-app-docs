// The paragraph style menu's named styles and their two dialogs (styles.ts): making a style from the paragraph the cursor is
// in, updating one to match it, renaming and deleting. Styles are changed while editing, not while suggesting.

import type { Editor } from "@tiptap/core";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import type * as Y from "yjs";
import { isolate, t } from "@ferrum/client";
import { Button, Dialog, Field, confirmDialog, toast } from "@ferrum/kit";
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioItem, DropdownMenuSeparator } from "@ferrum/kit/primitives";
import { type DocStyle, MAX_NAME, MAX_STYLES, captureStyle, idFromName, refusal, removeStyle, together, writeStyle } from "./styles";

/** The radio value of a named style (built-in ones are `p`, `title`, `h1` …). */
export const namedValue = (id: string) => `named:${id}`;

const reasons = () => ({
  name: t("Give the style a name of up to {n} characters", { n: MAX_NAME }),
  taken: t("A style with this name exists"),
  full: t("A document has at most {n} styles", { n: MAX_STYLES }),
});

/** Styles are made, updated and deleted while editing; while suggesting they are refused. */
const mayChange = (suggesting: boolean) => {
  if (suggesting) toast(t("Styles are changed while editing, not while suggesting"), "error");
  return !suggesting;
};

/** The menu's part after the built-in styles: the document's own, then the commands. `current` is the style the paragraph names. */
export function NamedStyleItems({
  styles,
  current,
  suggesting,
  doc,
  editor,
  onDialog,
}: {
  styles: DocStyle[];
  current: string | null;
  suggesting: boolean;
  doc: Y.Doc;
  editor: Editor;
  onDialog: (d: "new" | "manage") => void;
}) {
  const named = styles.find((s) => s.id === current);
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t("Styles of this document")}</DropdownMenuLabel>
      {styles.map((s) => (
        <DropdownMenuRadioItem key={s.id} value={namedValue(s.id)}>
          {isolate(s.name)}
        </DropdownMenuRadioItem>
      ))}
      {styles.length === 0 && <DropdownMenuItem disabled>{t("This document has no styles of its own yet")}</DropdownMenuItem>}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => mayChange(suggesting) && onDialog("new")}>{t("New style from this paragraph…")}</DropdownMenuItem>
      {named && (
        <DropdownMenuItem
          onSelect={() => {
            if (!mayChange(suggesting)) return;
            together(doc, () => {
              writeStyle(doc, { ...captureStyle(editor), id: named.id, name: named.name });
              editor.commands.setNamedStyle(named.id);
            });
          }}
        >
          {t("Update “{name}” to match", { name: isolate(named.name) })}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={() => mayChange(suggesting) && onDialog("manage")}>{t("Manage styles…")}</DropdownMenuItem>
    </>
  );
}

/** Asks the name of a new style, made from the paragraph the cursor is in, and applies it to that paragraph. */
export function NewStyleDialog({ editor, doc, styles, onClose }: { editor: Editor; doc: Y.Doc; styles: DocStyle[]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [why, setWhy] = useState<keyof ReturnType<typeof reasons> | null>(null);
  const form = useId();
  const save = (e: FormEvent) => {
    e.preventDefault();
    const id = idFromName(name, styles.map((s) => s.id));
    const refused = refusal(styles, { id, name });
    if (refused) return setWhy(refused);
    // One change: the style and the paragraph's use of it.
    together(doc, () => {
      writeStyle(doc, { ...captureStyle(editor), id, name: name.trim() });
      editor.commands.setNamedStyle(id);
    });
    onClose();
  };
  const footer: ReactNode = (
    <>
      <Button onClick={onClose}>{t("Cancel")}</Button>
      <Button variant="primary" type="submit" form={form}>
        {t("Create")}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} title={t("New style")} footer={footer}>
      <form id={form} onSubmit={save} className="stack">
        <Field label={t("Style name")} htmlFor={`${form}-name`} error={why ? reasons()[why] : undefined}>
          <input id={`${form}-name`} className="input" value={name} maxLength={MAX_NAME} onChange={(e) => (setName(e.target.value), setWhy(null))} data-autofocus />
        </Field>
      </form>
    </Dialog>
  );
}

/** The document's styles: rename, delete. */
export function ManageStylesDialog({ editor, doc, styles, onClose }: { editor: Editor; doc: Y.Doc; styles: DocStyle[]; onClose: () => void }) {
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [why, setWhy] = useState<keyof ReturnType<typeof reasons> | null>(null);
  const rename = (e: FormEvent) => {
    e.preventDefault();
    const style = styles.find((s) => s.id === editing?.id);
    if (!style || !editing) return;
    const refused = refusal(styles, { id: style.id, name: editing.name });
    if (refused) return setWhy(refused);
    together(doc, () => writeStyle(doc, { ...style, name: editing.name.trim() }));
    setEditing(null);
  };
  const remove = async (s: DocStyle) => {
    const ok = await confirmDialog({
      title: t("Delete the style “{name}”?", { name: s.name }),
      message: t("Paragraphs in this style keep their text and go back to plain {base}.", { base: s.base === "p" ? t("text") : t("heading {n}", { n: s.base.slice(1) }) }),
      confirmLabel: t("Delete"),
      danger: true,
    });
    if (!ok) return;
    // One change, so one undo step brings the style and every paragraph's use of it back.
    together(doc, () => {
      editor.commands.clearNamedStyle(s.id);
      removeStyle(doc, s.id);
    });
  };
  return (
    <Dialog open onClose={onClose} title={t("Manage styles")} footer={<Button onClick={onClose}>{t("Close")}</Button>}>
      {styles.length === 0 ? (
        <p className="muted">{t("This document has no styles of its own yet")}</p>
      ) : (
        <ul className="doc-style-list">
          {styles.map((s) => (
            <li key={s.id}>
              {editing?.id === s.id ? (
                <form onSubmit={rename} className="doc-style-rename">
                  <Field label={t("Style name")} htmlFor={`doc-style-${s.id}`} error={why ? reasons()[why] : undefined}>
                    <input id={`doc-style-${s.id}`} className="input" value={editing.name} maxLength={MAX_NAME} onChange={(e) => (setEditing({ id: s.id, name: e.target.value }), setWhy(null))} data-autofocus />
                  </Field>
                  <Button type="submit" variant="primary" size="sm">
                    {t("Rename")}
                  </Button>
                  <Button size="sm" onClick={() => (setEditing(null), setWhy(null))}>
                    {t("Cancel")}
                  </Button>
                </form>
              ) : (
                <>
                  <span>{isolate(s.name)}</span>
                  <Button size="sm" onClick={() => setEditing({ id: s.id, name: s.name })}>
                    {t("Rename")}
                  </Button>
                  <Button size="sm" onClick={() => void remove(s)} aria-label={t("Delete the style “{name}”?", { name: s.name })}>
                    {t("Delete")}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
