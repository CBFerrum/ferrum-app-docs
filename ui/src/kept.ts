// Documents a person keeps on this device (Ferrum docs/offline.md), so that they open without a connection: the
// document's Yjs state, who the person was in it and what they could do, and what Drive said of the file, one
// IndexedDB database per document under the policy's cache name (`cacheName`: the workspace's, this app's and the
// person's sign-in). Signing out, another person signing in or the lease ending forgets them all (the client's
// `sweep` and `forgetCached` find them by that name); what the person typed and the server has not stored is a
// different thing, work not sent, and stays for them under `pendingName` (coedit.ts, `browserKeeper`).

import { cacheName, offlineEnv, renewOfflineLease, sweep } from "@ferrum/client";
import type { Access, Person } from "./coedit";
import type { ItemInfo } from "./livedocs";

/** How many documents a device keeps. */
export const MAX_KEPT = 50;

/** What a device keeps of one document. */
export interface DeviceCopy {
  /** The document as the last visit saw it (a Yjs update), with what was typed here since. */
  state: Uint8Array;
  access: Access;
  me: Person;
  /** What Drive said of the file: its name and what the person could do, for the page's bar. */
  info: ItemInfo;
  /** When it was last refreshed (milliseconds since 1970). */
  at: number;
}

export interface DeviceStore {
  load(id: string): Promise<DeviceCopy | null>;
  /** Refreshes a kept document, or keeps a new one: refused with [`KeptFull`] at [`MAX_KEPT`]. */
  save(id: string, copy: DeviceCopy): Promise<void>;
  drop(id: string): Promise<void>;
  /** The documents kept, newest refreshed first. */
  list(): Promise<{ id: string; title: string; at: number }[]>;
}

/** The device already keeps as many documents as it may. */
export class KeptFull extends Error {
  constructor() {
    super("kept full");
  }
}

const STORE = "copy";
const KEY = "doc";

function done(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = t.onabort = () => reject(t.error);
  });
}

function open(database: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(database, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}

async function read(database: string): Promise<DeviceCopy | null> {
  const db = await open(database);
  try {
    const got = await new Promise<DeviceCopy | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result as DeviceCopy | undefined);
      req.onerror = () => reject(req.error);
    });
    return got ?? null;
  } finally {
    db.close();
  }
}

/** The browser's IndexedDB as a [`DeviceStore`]; null where there is none, or where nothing may be kept now (no lease,
 *  or a workspace that turned it off). `names` is where its databases' names come from (tests give their own). */
export function deviceStore(names: (suffix: string) => string | null = (s) => cacheName(offlineEnv(), "docs", s)): DeviceStore | null {
  if (typeof indexedDB === "undefined" || !names("doc.x")) return null;
  const nameOf = (id: string) => names(`doc.${id}`);
  const prefix = names("doc.") ?? "";
  const all = async (): Promise<string[]> => {
    const listed = typeof indexedDB.databases === "function" ? await indexedDB.databases() : [];
    return listed.map((d) => d.name ?? "").filter((n) => prefix && n.startsWith(prefix));
  };
  return {
    async load(id) {
      const name = nameOf(id);
      if (!name || !(await all()).includes(name)) return null;
      return read(name);
    },
    async save(id, copy) {
      const name = nameOf(id);
      if (!name) throw new Error("nothing may be kept on this device now");
      const there = await all();
      if (!there.includes(name) && there.length >= MAX_KEPT) throw new KeptFull();
      const db = await open(name);
      try {
        const t = db.transaction(STORE, "readwrite");
        t.objectStore(STORE).put(copy, KEY);
        await done(t);
      } finally {
        db.close();
      }
    },
    async drop(id) {
      const name = nameOf(id);
      if (!name) return;
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    },
    async list() {
      const out: { id: string; title: string; at: number }[] = [];
      for (const name of await all()) {
        const copy = await read(name).catch(() => null);
        if (copy) out.push({ id: name.slice(prefix.length), title: copy.info.name, at: copy.at });
      }
      return out.sort((a, b) => b.at - a.at);
    },
  };
}

/** What a page opened without the server shows: the device's copy, or the words that it needs a connection. `copy` is
 *  undefined while the device has not been asked yet. */
export function openedFrom(info: { data?: unknown; paused: boolean; networkError: boolean }, copy: DeviceCopy | null | undefined): "server" | "device" | "needs connection" | "waiting" {
  if (info.data) return "server";
  if (!info.paused && !info.networkError) return "waiting";
  if (copy === undefined) return "waiting";
  return copy ? "device" : "needs connection";
}

/** At start: forgets what the lease no longer covers, then renews the lease every hour while the page is open (the
 *  documents kept stay usable as long as the lease runs). */
export function keepToTheLease(every = 3_600_000): () => void {
  const forget = () => void sweep(offlineEnv(), typeof indexedDB === "undefined" ? undefined : indexedDB, Date.now(), typeof caches === "undefined" ? undefined : caches);
  forget();
  const timer = setInterval(() => void renewOfflineLease().then(forget), every);
  return () => clearInterval(timer);
}
