// The history page drawn once, from the data it would have fetched: the two ways to restore a version. (The route table
// is built inside mountApp and cannot be imported, so the page is drawn at its own path.)

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { HistoryPage } from "./History";
import type { Version } from "./versions";

const version = (n: number, current = false): Version => ({ id: `id${n}`, version: n, size: 100, author: "ana@acme.test", comment: null, created_at: "2026-11-01T10:00:00Z", current });
const VERSIONS = [version(7, true), version(5), version(4)];
const EMPTY = { type: "doc", content: [] };

function draw(permission: string, at: number): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["drive", "item", "f1"], { id: "f1", name: "Plan.fdoc", kind: "file", parent: "root", modified_at: "2026-11-01T10:00:00Z", permission });
  qc.setQueryData(["drive", "space"], { id: "sp", root_folder: "root" });
  qc.setQueryData(["people"], { users: [{ id: "u1", email: "ana@acme.test", full_name: "Ana Rao" }] });
  qc.setQueryData(["docs", "versions", "f1"], VERSIONS);
  for (const which of [4, 5, 7, "current"]) qc.setQueryData(["docs", "version-text", "f1", which], { json: EMPTY, styles: [] });
  return renderToString(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/d/f1/history?v=${at}`]}>
        <Routes>
          <Route path="d/:file/history" element={<HistoryPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, "");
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
