// @vitest-environment jsdom
// The equation's edit bar, drawn on its own with a real editor (the route table cannot be imported, ui/src/main.tsx).

import { Editor } from "@tiptap/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MathEditor, PREVIEW_MS } from "./MathBar";
import { MAX_TEX, selectedMath } from "./math";
import { documentExtensions } from "./schema";

const make = () => new Editor({ extensions: documentExtensions("f"), content: "<p>Area </p>" });

describe("the equation's bar", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });
  const typeInto = (input: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const press = (host: HTMLElement, label: string) => act(() => void [...host.querySelectorAll("button")].find((b) => b.textContent === label)!.click());

  async function open(tex = "x^2") {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    const e = make();
    e.commands.setTextSelection(6);
    e.commands.insertMath(false, tex);
    const host = document.createElement("div");
    document.body.append(host);
    await act(async () => createRoot(host).render(<MathEditor editor={e} tex={tex} block={false} ask={false} />));
    const input = host.querySelector("input")!;
    const wait = () => act(async () => void vi.advanceTimersByTime(PREVIEW_MS + 1));
    return { e, host, input, wait };
  }

  it("the_bar_holds_the_source_says_why_and_removes_on_empty", async () => {
    const { e, host, input, wait } = await open();
    expect(input.value).toBe("x^2");
    expect(input.maxLength).toBe(MAX_TEX);
    expect(input.dir).toBe("ltr");
    await wait();
    expect(host.querySelector(".doc-math-preview math")).not.toBeNull();
    expect(host.querySelector('[role="status"]')).toBeNull();
    // A source that cannot be drawn says why, once the typing pauses; nothing is written to the document meanwhile.
    typeInto(input, "\\def\\x{\\x\\x}\\x");
    expect(host.querySelector('[role="status"]')).toBeNull();
    await wait();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("This equation cannot be drawn:");
    expect(host.querySelector(".doc-math-preview.doc-math-error, .doc-math-preview .doc-math-error, .doc-math-preview code")).not.toBeNull();
    expect(selectedMath(e)?.attrs.tex).toBe("x^2");
    // Done writes the source to the equation.
    typeInto(input, "y^3");
    press(host, "Done");
    expect(selectedMath(e)?.attrs.tex).toBe("y^3");
    // An empty field with Done removes the equation.
    typeInto(input, "");
    press(host, "Done");
    expect(e.getJSON().content![0]!.content!.some((n) => n.type === "mathInline")).toBe(false);
    e.destroy();
  });

  it("cancel_puts_back_the_source_and_leaves_the_equation", async () => {
    const { e, host, input } = await open();
    typeInto(input, "z");
    act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector("input")!.value).toBe("x^2");
    expect(selectedMath(e)?.attrs.tex).toBe("x^2");
    e.destroy();
  });
});
