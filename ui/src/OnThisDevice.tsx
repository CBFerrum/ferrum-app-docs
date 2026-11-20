// On Docs' home: the documents this device keeps, which open without a connection. Shown only when there are some.

import { useEffect, useId, useState } from "react";
import { Link } from "react-router";
import { errorMessage, relativeTime, t, isolate } from "@ferrum/client";
import { Button, toast } from "@ferrum/kit";
import { type DeviceStore, MAX_KEPT, deviceStore } from "./kept";
import { docTitle } from "./livedocs";

type Row = { id: string; title: string; at: number };

export function OnThisDevice({ store = deviceStore() }: { store?: DeviceStore | null }) {
  const id = useId();
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    let live = true;
    void store?.list().then((r) => live && setRows(r), () => undefined);
    return () => {
      live = false;
    };
  }, [store]);
  if (!store || rows.length === 0) return null;
  const letGo = async (row: Row) => {
    try {
      await store.drop(row.id);
      setRows((r) => r.filter((x) => x.id !== row.id));
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };
  return (
    <section aria-labelledby={`${id}-kept`} className="docs-kept">
      <h2 id={`${id}-kept`} className="docs-heading">
        {t("On this device")} <span className="faint">{t("{n} of {max}", { n: rows.length, max: MAX_KEPT })}</span>
      </h2>
      <p className="muted">{t("These open without a connection. They are forgotten when you sign out.")}</p>
      <ul className="docs-kept-list">
        {rows.map((row) => (
          <li key={row.id}>
            <Link to={`/d/${row.id}`}>{isolate(docTitle(row.title))}</Link>
            <span className="faint"> {isolate(relativeTime(new Date(row.at).toISOString()))}</span>
            <Button size="sm" variant="ghost" onClick={() => void letGo(row)} aria-label={t("Let go of {title} on this device", { title: docTitle(row.title) })}>
              {t("Let go")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
