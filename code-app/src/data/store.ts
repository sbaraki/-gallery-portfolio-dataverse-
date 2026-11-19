/**
 * App state: the portfolio, its save state, undo. Changes are applied optimistically and written through the adapter
 * one record at a time; a failed write rolls the whole change back and says what failed.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { WRITE_MAP, type DataAdapter } from "../dataverse.js";
import { normalizePortfolio, type Collection, type Portfolio } from "../domain/types.ts";
import type { Changes, Patch, Removal } from "../domain/stageGate.ts";

export type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; label: string } | { kind: "error"; message: string };

interface Applied { label: string; patches: Patch[]; creates: { collection: Collection; record: Record<string, unknown> }[] }
/** What undoing an applied change deletes: its created records, children first (they were created parent-first). */
const createdOf = (a: Applied) => a.creates.map((c) => ({ collection: c.collection, id: String(c.record.id) })).reverse();

/** Undo history is the user's safety net, so it survives a reload — sample mode only: the sample
 *  store's edits also live in this browser, so the inverse patches stay valid. Live Dataverse edits
 *  can be changed by others behind the reload; applying stale undo would silently revert them. */
const isApplied = (x: unknown): x is Applied => {
  const a = x as Applied;
  return !!a && typeof a.label === "string" && Array.isArray(a.patches) && Array.isArray(a.creates);
};
const UNDO_KEY = "gp-undo-sample";

function readPersistedUndo(): Applied[] {
  try {
    const raw = localStorage.getItem(UNDO_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isApplied).slice(-49) : [];
  } catch { return []; }
}

/** Nothing left to undo: called when the sample data itself is reset, so the journal can't
 *  apply a previous session's edits to the fresh rows (ids recur across resets). */
export function clearPersistedUndo(): void {
  try { localStorage.removeItem(UNDO_KEY); } catch { /* no storage: nothing persisted anyway */ }
}

type Rows = Record<string, Array<Record<string, unknown>>>;

function applyLocal(data: Portfolio, patches: Patch[], creates: { collection: Collection; record: Record<string, unknown> }[], removes: { collection: Collection; id: string }[] = []): Portfolio {
  const next = { ...data } as unknown as Rows;
  const touched = new Set<string>();
  const copy = (c: string) => { if (!touched.has(c)) { next[c] = [...next[c]]; touched.add(c); } return next[c]; };
  for (const p of patches) {
    const rows = copy(p.collection);
    const i = rows.findIndex((r) => r.id === p.id);
    if (i < 0) continue;
    const row = { ...rows[i] };
    for (const [k, v] of Object.entries(p.set)) if (v === undefined) delete row[k]; else row[k] = v;
    rows[i] = row;
  }
  for (const c of creates) copy(c.collection).push(c.record);
  for (const r of removes) { const rows = copy(r.collection); const i = rows.findIndex((x) => x.id === r.id); if (i >= 0) rows.splice(i, 1); }
  return next as unknown as Portfolio;
}

/** undefined -> null so the adapter clears the column. */
const forWrite = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === undefined ? null : v]));

export function useStore(adapter: DataAdapter) {
  const [data, setData] = useState<Portfolio | undefined>();
  const [loadError, setLoadError] = useState<(Error & { hint?: string }) | undefined>();
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const persistUndo = adapter.kind === "sample" && typeof localStorage !== "undefined";
  const [undoStack, setUndoStack] = useState<Applied[]>(() => (adapter.kind === "sample" ? readPersistedUndo() : []));
  const dataRef = useRef(data);
  dataRef.current = data;
  const queue = useRef(Promise.resolve());
  /** Temporary id -> the id Dataverse issued. Kept for the session so a screen still holding a temporary id
   *  (a route, an open dialog, a queued edit) reaches the real row. */
  const aliases = useRef(new Map<string, string>());
  const real = useCallback((id: string) => aliases.current.get(id) ?? id, []);

  useEffect(() => {
    if (!persistUndo) return;
    try { localStorage.setItem(UNDO_KEY, JSON.stringify(undoStack)); } catch { /* quota: undo stays in memory */ }
  }, [undoStack, persistUndo]);

  const load = useCallback(async () => {
    setLoadError(undefined);
    try {
      const d = await adapter.load();
      setData(normalizePortfolio(d as never));
    } catch (e) {
      setLoadError(e as Error);
    }
  }, [adapter]);

  useEffect(() => { void load(); }, [load]);

  const write = useCallback((label: string, patches: Patch[], creates: { collection: Collection; record: Record<string, unknown> }[], removes: { collection: Collection; id: string }[], onDone: (ok: boolean) => void) => {
    queue.current = queue.current.then(async () => {
      setSave({ kind: "saving" });
      /** What already reached the server, so a later failure in the same change can be compensated
       *  instead of leaving the live tables half-applied while the UI rolls back. */
      const updated: { collection: Collection; id: string; prev: Record<string, unknown> }[] = [];
      const created: { collection: Collection; id: string }[] = [];
      try {
        for (const r of removes) await adapter.remove(r.collection, real(r.id));
        for (const p of patches) {
          await adapter.update(p.collection, real(p.id), forWrite(p.set as Record<string, unknown>));
          updated.push({ collection: p.collection, id: real(p.id), prev: p.prev as Record<string, unknown> });
        }
        for (const c of creates) {
          // A parent created earlier in this change (or before it) has its real id by now: point at it.
          remapForeignKeys(c.collection, c.record, aliases.current);
          const { id, ...rest } = c.record;
          const res = await adapter.create(c.collection, adapter.kind === "sample" ? c.record : rest);
          // Dataverse issues its own key: swap the temporary id so later edits and undo target the real row.
          if (res?.id && res.id !== id) {
            aliases.current.set(String(id), res.id);
            setData((d) => d && swapId(d, c.collection, String(id), res.id));
            c.record.id = res.id;
          }
          created.push({ collection: c.collection, id: String(c.record.id) });
        }
        setSave({ kind: "saved", label });
        onDone(true);
      } catch (e) {
        // Compensate what got applied — newest first — before the local rollback, so the server matches.
        try {
          for (const c of created.reverse()) await adapter.remove(c.collection, c.id);
          for (const u of updated.reverse()) await adapter.update(u.collection, u.id, forWrite(u.prev));
        } catch { /* best effort: the error below still tells the user the save failed */ }
        setSave({ kind: "error", message: (e as Error).message });
        onDone(false);
      }
    });
  }, [adapter, real]);

  /** Apply an outcome from the stage-gate rules. Returns false when nothing was applied. */
  const apply = useCallback((label: string, change: Changes) => {
    const d = dataRef.current;
    if (!d) return false;
    const creates = change.creates.map((c) => ({ collection: c.collection as Collection, record: c.record }));
    const removes: Removal[] = (change.removes ?? []).map((r) => ({ collection: r.collection, id: real(r.id) }));
    const removedRows = removes.map((r) => ({ r, row: rowOf(d, r) })).filter((x) => x.row);
    setData(applyLocal(d, change.patches, creates, removes));
    const entry: Applied = { label, patches: change.patches, creates };
    write(label, change.patches, creates, removes, (ok) => {
      if (ok && !removes.length) setUndoStack((s) => [...s.slice(-49), entry]);
      // A delete can't be undone, and older steps that touch deleted rows would fail: drop them.
      else if (ok) {
        const gone = new Set(removes.map((r) => r.id));
        setUndoStack((s) => s.filter((a) => !a.patches.some((p) => gone.has(real(p.id))) && !a.creates.some((c) => gone.has(String(c.record.id)))));
      } else {
        setData((cur) => {
          if (!cur) return cur;
          const back = applyLocal(cur, change.patches.map(invert), [], createdOf(entry));
          // Put back what the failed change removed (removes run first, so none or some reached the server; reload to be sure).
          return applyLocal(back, [], removedRows.map((x) => ({ collection: x.r.collection, record: x.row! })));
        });
        if (removes.length) void load();
      }
    });
    return true;
  }, [write, real, load]);

  const undo = useCallback(() => {
    const last = undoStack[undoStack.length - 1];
    const d = dataRef.current;
    if (!last || !d) return;
    setUndoStack((s) => s.slice(0, -1));
    const inverse = [...last.patches].reverse().map(invert);
    setData(applyLocal(d, inverse, [], createdOf(last)));
    write(`Undid: ${last.label}`, inverse, [], createdOf(last), (ok) => {
      if (!ok) { setData((cur) => cur && applyLocal(cur, last.patches, last.creates)); setUndoStack((s) => [...s, last]); }
    });
  }, [undoStack, write]);

  return { data, loadError, load, save, apply, undo, resolveId: real, canUndo: undoStack.length > 0, undoLabel: undoStack[undoStack.length - 1]?.label };
}

function rowOf(d: Portfolio, r: Removal): Record<string, unknown> | undefined {
  return (d as unknown as Rows)[r.collection]?.find((x) => x.id === r.id);
}

const invert = (p: Patch): Patch => ({ ...p, set: p.prev, prev: p.set });

/** Children that carry an FK to a collection: the inverse of WRITE_MAP's lookups, derived so the
 *  two can never drift apart. */
const CHILD_KEYS = Object.fromEntries(Object.entries(WRITE_MAP).map(([parent, m]) => [
  parent,
  Object.entries(WRITE_MAP).flatMap(([child, cm]) =>
    Object.entries(cm.lookups ?? {}).filter(([, t]) => t[1] === m.table).map(([f]) => [child, f] as const))
])) as unknown as Record<Collection, readonly (readonly [Collection, string])[]>;

/** FK fields per collection (WRITE_MAP's lookups), rewritten from temporary to real ids before a create. */
const FK_FIELDS = Object.fromEntries(Object.entries(WRITE_MAP).map(([c, m]) => [c, Object.keys(m.lookups ?? {})])) as Record<string, string[]>;

/** Point a record's FK fields at real ids where a temporary parent id has been swapped. Mutates and returns it. */
export function remapForeignKeys(collection: string, record: Record<string, unknown>, aliases: Map<string, string>): Record<string, unknown> {
  for (const f of FK_FIELDS[collection] ?? []) {
    const v = record[f];
    if (typeof v === "string" && aliases.has(v)) record[f] = aliases.get(v);
  }
  return record;
}

function swapId(d: Portfolio, c: Collection, from: string, to: string): Portfolio {
  const next = { ...(d as unknown as Rows), [c]: (d as unknown as Rows)[c].map((r) => (r.id === from ? { ...r, id: to } : r)) };
  // A child created in the same change still points at the temporary id: follow the swap.
  for (const [child, field] of CHILD_KEYS[c] ?? []) {
    next[child] = next[child].map((r) => (r[field] === from ? { ...r, [field]: to } : r));
  }
  return next as unknown as Portfolio;
}

let seq = 0;
export const tempId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
