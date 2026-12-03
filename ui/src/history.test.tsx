// @vitest-environment jsdom
// The history page drawn once, from the data it would have fetched: the two ways to restore a version. (The route table
// is built inside mountApp and cannot be imported, so the page is drawn at its own path.)

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "@ferrum/client";
import { toast } from "@ferrum/kit";
import { HistoryPage } from "./History";
import type { Version } from "./versions";

// The dialog says yes at once and the toast is watched; everything else of the kit is the kit's own.
vi.mock("@ferrum/kit", async (original) => ({ ...(await original<typeof import("@ferrum/kit")>()), confirmDialog: vi.fn(async () => true), toast: vi.fn() }));

const version = (n: number, current = false): Version => ({ id: `id${n}`, version: n, size: 100, author: "ana@acme.test", comment: null, created_at: "2026-11-01T10:00:00Z", current });
const VERSIONS = [version(7, true), version(5), version(4)];
const EMPTY = { type: "doc", content: [] };

const ITEM = (permission: string) => ({ id: "f1", name: "Plan.fdoc", kind: "file", parent: "root", modified_at: "2026-11-01T10:00:00Z", permission });

/** The client the page would have after its first visit: the versions answer is the object Drive's list_versions gives. */
function seeded(permission: string, liveSeen: number | null): QueryClient {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["drive", "item", "f1"], ITEM(permission));
  qc.setQueryData(["drive", "space"], { id: "sp", root_folder: "root" });
  qc.setQueryData(["people"], { users: [{ id: "u1", email: "ana@acme.test", full_name: "Ana Rao" }] });
  qc.setQueryData(["docs", "versions", "f1"], { versions: VERSIONS, live_seen: liveSeen });
  for (const which of [4, 5, 7, "current"]) qc.setQueryData(["docs", "version-text", "f1", which], { json: EMPTY, styles: [] });
  return qc;
}

const page = (qc: QueryClient, at: number) => (
  <QueryClientProvider client={qc}>
    <MemoryRouter initialEntries={[`/d/f1/history?v=${at}`]}>
      <Routes>
        <Route path="d/:file/history" element={<HistoryPage />} />
        <Route path="d/:file" element={<p>the document</p>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>
);

function draw(permission: string, at: number): string {
  return renderToString(page(seeded(permission, 7), at)).replace(/<!-- -->/g, "");
}

/** The opening tag of the button whose text is `label`. */
function button(html: string, label: string): string {
  const at = html.indexOf(`>${label}</button>`);
  expect(at, `no "${label}" button in the page`).toBeGreaterThan(-1);
  return html.slice(html.lastIndexOf("<button", at), at + 1);
}

describe("restoring a version", () => {
  it("the_history_page_offers_both_restores", () => {
    const edit = draw("Edit", 5);
    expect(button(edit, "Restore this version")).not.toContain("disabled");
    expect(button(edit, "Restore as a copy")).not.toContain("disabled");
    const view = draw("View", 5);
    const place = button(view, "Restore this version");
    expect(place).toContain("disabled");
    expect(place).toContain("Restoring needs permission to edit the document");
    expect(button(view, "Restore as a copy")).toContain("disabled");
  });

  it("the_current_version_cannot_be_restored_over_itself", () => {
    const html = draw("Edit", 7);
    const place = button(html, "Restore this version");
    expect(place).toContain("disabled");
    expect(place).toContain("The document already reads as this version");
    expect(button(html, "Restore as a copy")).not.toContain("disabled");
  });
});

describe("restoring in place, as Drive asks for it", () => {
  const url = "/api/app/drive/list_versions";
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(toast).mockClear();
    document.body.replaceChildren();
  });

  /** The page drawn for real: what it fetches again on arrival is answered from `answers`, as Drive would. */
  async function open(liveSeen: number | null, answers: () => unknown = () => ({ versions: VERSIONS, live_seen: liveSeen })) {
    const qc = seeded("Edit", liveSeen);
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === url) return answers() as never;
      if (path === "/api/app/drive/item_info") return ITEM("Edit") as never;
      if (path === "/api/app/drive/space") return { id: "sp", root_folder: "root" } as never;
      throw new Error(`unexpected read of ${path}`);
    });
    const host = document.createElement("div");
    document.body.append(host);
    flushSync(() => createRoot(host).render(page(qc, 5)));
    const here = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Restore this version") as HTMLButtonElement | undefined;
    await vi.waitFor(() => expect(here()?.disabled).toBe(false));
    return { qc, press: () => here()!.click() };
  }

  it("restore_sends_live_seen_from_the_list", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({ unchanged: false } as never);
    const { press } = await open(7);
    press();
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![0]).toBe("/api/v1/DriveSpace/sp/actions/restore_version");
    expect(post.mock.calls[0]![1]).toEqual({ file: "f1", version: 5, in_place: true, seen: 7 });
  });

  it("a_document_nobody_opened_live_sends_seen_zero", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({ unchanged: false } as never);
    const { press } = await open(null);
    press();
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]![1]).toMatchObject({ seen: 0 });
  });

  it("a_conflict_shows_the_servers_words_and_asks_for_the_list_again", async () => {
    const words = "the document changed since you looked at it (change 9 is newer than 7): look at it again before putting a version back";
    vi.spyOn(api, "post").mockRejectedValue(new ApiError(409, "conflict", words));
    const { qc, press } = await open(7);
    const again = vi.spyOn(qc, "invalidateQueries");
    press();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(words, "error"));
    expect(again).toHaveBeenCalledWith({ queryKey: ["docs", "versions", "f1"] });
  });
});
