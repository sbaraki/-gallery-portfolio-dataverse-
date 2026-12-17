/**
 * App state: the portfolio, its save state, undo. Changes are applied optimistically and written through the adapter
 * one record at a time; a failed write rolls the whole change back and says what failed.
 *
 * Many people edit the same data, so in live mode every row carries the stamp Dataverse gave it (modifiedon).
 * Before a change is written, the rows it updates or deletes are checked: if someone else changed or deleted one
 * since we read it, nothing is written, the change is rolled back and the latest data is loaded, so nobody
 * silently overwrites a colleague. The data also refreshes when the tab comes back into view, and every few minutes.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { WRITE_MAP, type DataAdapter, type Versions } from "../dataverse.ts";
import type { LoadDiagnostics } from "../domain/dataHealth.ts";
import { normalizePortfolio, type Collection, type Portfolio } from "../domain/types.ts";
import type { Changes, Patch, Removal } from "../domain/stageGate.ts";

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; label: string }
  | { kind: "error"; message: string; conflict?: boolean };

const EMPTY_DIAGNOSTICS: LoadDiagnostics = { dropped: 0, missingFields: {}, skippedTables: [] };

export function extractDiagnostics(d: { dropped?: number; missing?: Partial<Record<Collection, Set<string>>>; skippedTables?: Collection[] }): LoadDiagnostics {
  const missingFields: Partial<Record<Collection, string[]>> = {};
  for (const [k, set] of Object.entries(d.missing ?? {})) {
    if (set && set.size) missingFields[k as Collection] = [...set].sort();
  }
  return {
    dropped: d.dropped ?? 0,
    missingFields,
    skippedTables: [...(d.skippedTables ?? [])].sort()
  };
}

interface Applied { label: string; patches: Patch[]; creates: { collection: Collection; record: Record<string, unknown> }[] }
/** What undoing an applied change deletes: its created records, children first (they were created parent-first).
 *  Each carries its full record so a failed undo can put the row back under the same id. */
const createdOf = (a: Applied) => a.creates.map((c) => ({ collection: c.collection, id: String(c.record.id), record: c.record })).reverse();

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

/** Background refresh: when the tab is shown again after this long, and at most this often while it stays open. */
const REFRESH_AFTER_MS = 60_000;
const REFRESH_EVERY_MS = 5 * 60_000;

type Rows = Record<string, Array<Record<string, unknown>>>;

function applyLocal(
  data: Portfolio,
  patches: Patch[],
  creates: { collection: Collection; record: Record<string, unknown> }[],
  removes: { collection: Collection; id: string }[] = [],
  real: (id: string) => string = (id) => id
): Portfolio {
  const next = { ...data } as unknown as Rows;
  const touched = new Set<string>();
  const copy = (c: string) => { if (!touched.has(c)) { next[c] = [...next[c]]; touched.add(c); } return next[c]; };
  for (const p of patches) {
    const rows = copy(p.collection);
    const pid = real(p.id);
    const i = rows.findIndex((r) => r.id === pid);
    if (i < 0) continue;
    const row = { ...rows[i] };
    for (const [k, v] of Object.entries(p.set)) if (v === undefined) delete row[k]; else row[k] = v;
    rows[i] = row;
  }
  for (const c of creates) copy(c.collection).push({ ...c.record });
  for (const r of removes) { const rows = copy(r.collection); const rid = real(r.id); const i = rows.findIndex((x) => x.id === rid); if (i >= 0) rows.splice(i, 1); }
  return next as unknown as Portfolio;
}

/** undefined -> null so the adapter clears the column. */
const forWrite = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === undefined ? null : v]));

type Ref = { collection: Collection; id: string };
/** A removal with the row's full record captured before the delete, so a failed change can restore it. */
type RemovalRow = Ref & { record?: Record<string, unknown> };

/** Rows whose stamp moved since we read them (someone else's change), or that are gone (deleted). Rows we hold no
 *  stamp for (created this session and not yet re-read, or sample data) can't be checked and are skipped. */
export function staleRows(known: Versions, current: Versions, rows: Ref[]): (Ref & { deleted: boolean })[] {
  return rows.filter((r) => known[r.collection]?.[r.id] !== undefined && current[r.collection]?.[r.id] !== known[r.collection]?.[r.id])
    .map((r) => ({ ...r, deleted: current[r.collection]?.[r.id] === undefined }));
}

/** After a refresh, keep only undo steps whose rows nobody else has touched: undoing the rest would revert a colleague. */
export function pruneUndo<T extends { patches: { collection: Collection; id: string }[]; creates?: { collection: Collection; record: Record<string, unknown> }[] }>(
  stack: T[], before: Versions, after: Versions, real: (id: string) => string
): T[] {
  return stack.filter((a) =>
    a.patches.every((p) => {
      const id = real(p.id);
      return before[p.collection]?.[id] === after[p.collection]?.[id];
    }) &&
    (a.creates ?? []).every((c) => {
      const id = real(String(c.record.id));
      return before[c.collection]?.[id] === after[c.collection]?.[id];
    })
  );
}

export class ConflictError extends Error {
  constructor(message: string) { super(message); this.name = "ConflictError"; }
}

export function useStore(adapter: DataAdapter) {
  const [data, setData] = useState<Portfolio | undefined>();
  const [loadError, setLoadError] = useState<(Error & { hint?: string }) | undefined>();
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [refreshing, setRefreshing] = useState(false);
  const [lastLoadedAt, setLastLoadedAt] = useState<number>();
  const [diagnostics, setDiagnostics] = useState<LoadDiagnostics>(EMPTY_DIAGNOSTICS);
  const persistUndo = adapter.kind === "sample" && typeof localStorage !== "undefined";
  const [undoStack, setUndoStack] = useState<Applied[]>(() => (adapter.kind === "sample" ? readPersistedUndo() : []));
  const dataRef = useRef(data);
  dataRef.current = data;
  /** Set the data now, not at the next render: a second change applied before React renders (a send, then its
   *  bookkeeping) must start from the first one, or it would draw over it. */
  const put = useCallback((next: Portfolio) => { dataRef.current = next; setData(next); }, []);
  const queue = useRef(Promise.resolve());
  /** Writes queued or running: a background refresh waits for none. */
  const pending = useRef(0);
  const loadedAt = useRef(0);
  /** Bumped by every local change: a background read that started before one is stale when it lands. */
  const changes = useRef(0);
  /** modifiedon per row, as last read or written by us (live mode only). */
  const versions = useRef<Versions>({});
  /** Temporary id -> the id Dataverse issued. Kept for the session so a screen still holding a temporary id
   *  (a route, an open dialog, a queued edit) reaches the real row. */
  const aliases = useRef(new Map<string, string>());
  const real = useCallback((id: string) => aliases.current.get(id) ?? id, []);

  useEffect(() => {
    if (!persistUndo) return;
    try { localStorage.setItem(UNDO_KEY, JSON.stringify(undoStack)); } catch { /* quota: undo stays in memory */ }
  }, [undoStack, persistUndo]);

  /** Load (or reload) everything. A background reload keeps the current screen if it fails. */
  const load = useCallback(async (background = false): Promise<{ ok: boolean; message?: string }> => {
    if (!background) setLoadError(undefined);
    const startedAt = changes.current;
    try {
      const d = await adapter.load();
      // A change made while this read was in flight isn't in it: showing it would hide that change until the next
      // refresh. Drop it; the next refresh (or the change's own write) brings the screen up to date.
      if (background && startedAt !== changes.current) return { ok: true };
      const before = versions.current;
      versions.current = d.versions ?? {};
      loadedAt.current = Date.now();
      setLastLoadedAt(loadedAt.current);
      setDiagnostics(extractDiagnostics(d));
      if (Object.keys(before).length) setUndoStack((s) => pruneUndo(s, before, versions.current, real));
      put(normalizePortfolio(d as never));
      return { ok: true };
    } catch (e) {
      const msg = (e as Error).message;
      if (background) console.warn("[exhibitions-roadmap] background refresh failed: " + msg);
      else setLoadError(e as Error);
      return { ok: false, message: msg };
    }
  }, [adapter, real, put]);

  /** Explicit user refresh: waits until no save is in flight and never blanks the visible screen if it fails. */
  const refresh = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    if (pending.current > 0) return { ok: false, message: "Wait for changes to finish saving." };
    setRefreshing(true);
    try {
      return await load(true);
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  const dismissError = useCallback(() => {
    setSave((s) => (s.kind === "error" ? { kind: "idle" } : s));
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Stay current with colleagues' changes: refresh when the tab comes back, and every few minutes while open.
  useEffect(() => {
    if (adapter.kind !== "dataverse") return;
    const maybe = (minAge: number) => {
      if (document.visibilityState !== "visible" || pending.current > 0 || !dataRef.current) return;
      if (Date.now() - loadedAt.current >= minAge) void load(true);
    };
    const onVisible = () => maybe(REFRESH_AFTER_MS);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => maybe(REFRESH_EVERY_MS), 30_000);
    return () => { document.removeEventListener("visibilitychange", onVisible); clearInterval(timer); };
  }, [adapter, load]);

  /** Refuse to write over rows someone else changed (or deleted) since we read them. */
  const checkFresh = useCallback(async (rows: Ref[]) => {
    if (!adapter.versions) return;
    const byCollection = new Map<Collection, string[]>();
    for (const r of rows) if (versions.current[r.collection]?.[r.id] !== undefined) byCollection.set(r.collection, [...(byCollection.get(r.collection) ?? []), r.id]);
    const current: Versions = {};
    for (const [c, ids] of byCollection) current[c] = await adapter.versions(c, [...new Set(ids)]);
    const stale = staleRows(versions.current, current, rows);
    if (!stale.length) return;
    const s = stale[0];
    const row = (dataRef.current as unknown as Rows | undefined)?.[s.collection]?.find((x) => x.id === s.id);
    const what = row?.name ? `“${String(row.name)}”` : "Something you changed";
    throw new ConflictError(`${what} was ${s.deleted ? "deleted" : "changed"} by someone else since you opened it. You're now seeing the latest: make your change again if it's still needed.`);
  }, [adapter]);

  /** Record the stamps of rows we just wrote, so our own next change isn't mistaken for a conflict. */
  const restamp = useCallback(async (rows: Ref[], removed: Ref[]) => {
    for (const r of removed) delete versions.current[r.collection]?.[r.id];
    if (!adapter.versions) return;
    const byCollection = new Map<Collection, string[]>();
    for (const r of rows) byCollection.set(r.collection, [...(byCollection.get(r.collection) ?? []), r.id]);
    for (const [c, ids] of byCollection) {
      try {
        const now = await adapter.versions(c, [...new Set(ids)]);
        versions.current[c] = { ...versions.current[c], ...now };
      } catch {
        // Unknown stamp: forget it, so the next change to these rows is written without a check rather than refused.
        for (const id of ids) delete versions.current[c]?.[id];
      }
    }
  }, [adapter]);

  const write = useCallback((label: string, patches: Patch[], creates: { collection: Collection; record: Record<string, unknown> }[], removes: RemovalRow[], onDone: (ok: boolean) => void, unchecked = false) => {
    pending.current++;
    queue.current = queue.current.then(async () => {
      setSave({ kind: "saving" });
      /** What already reached the server, so a later failure in the same change can be compensated
       *  instead of leaving the live tables half-applied while the UI rolls back. */
      const updated: { collection: Collection; id: string; prev: Record<string, unknown> }[] = [];
      const created: { collection: Collection; id: string }[] = [];
      const removedDone: RemovalRow[] = [];
      try {
        if (!unchecked) await checkFresh([...patches.map((p) => ({ collection: p.collection, id: real(p.id) })), ...removes.map((r) => ({ collection: r.collection, id: real(r.id) }))]);
        for (const r of removes) { await adapter.remove(r.collection, real(r.id)); if (r.record) removedDone.push(r); }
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
            if (dataRef.current) put(swapId(dataRef.current, c.collection, String(id), res.id));
            c.record.id = res.id;
          }
          created.push({ collection: c.collection, id: String(c.record.id) });
        }
        await restamp([...updated, ...created], removes.map((r) => ({ collection: r.collection, id: real(r.id) })));
        loadedAt.current = Date.now();
        setLastLoadedAt(loadedAt.current);
        setSave({ kind: "saved", label });
        onDone(true);
      } catch (e) {
        // Compensate what got applied — newest first — before the local rollback, so the server matches.
        let compFailed = false;
        try {
          for (const c of created.reverse()) await adapter.remove(c.collection, c.id);
          for (const u of updated.reverse()) await adapter.update(u.collection, u.id, forWrite(u.prev));
          // Put back what this change deleted: removes ran children-first, so restore in reverse (parents
          // first), each under its original id so every reference stays valid. A host that won't reuse the
          // id fails the restore loudly and the reload below shows the truth.
          for (const r of removedDone.reverse()) {
            const record = remapForeignKeys(r.collection, { ...r.record! }, aliases.current);
            await adapter.restore(r.collection, record);
            // The re-created row carries a fresh stamp: forget ours so the next change isn't refused as a conflict.
            delete versions.current[r.collection]?.[real(r.id)];
          }
          if (updated.length) await restamp(updated, []);
        } catch { compFailed = true; }
        setSave({ kind: "error", message: (e as Error).message, conflict: e instanceof ConflictError });
        onDone(false);
        if (e instanceof ConflictError || compFailed) await load(true);
      } finally {
        pending.current--;
      }
    });
  }, [adapter, real, checkFresh, restamp, load, put]);

  /** Apply an outcome from the rules. Returns false when nothing was applied. `final` changes (an approval whose
   *  record goes out by email) don't join the undo stack; `onDone` hears whether the write reached the server. */
  const apply = useCallback((label: string, change: Changes, opts?: { final?: boolean; unchecked?: boolean; onDone?(ok: boolean): void }) => {
    const d = dataRef.current;
    if (!d) { opts?.onDone?.(false); return false; }
    const creates = change.creates.map((c) => ({
      collection: c.collection as Collection,
      record: remapForeignKeys(c.collection, { ...c.record }, aliases.current)
    }));
    const removes: RemovalRow[] = (change.removes ?? []).map((r) => {
      const id = real(r.id);
      const row = rowOf(d, { collection: r.collection, id });
      // Capture the full row now: by the time the queued write runs, the local copy is already gone.
      return row ? { collection: r.collection, id, record: row } : { collection: r.collection, id };
    });
    const removedRows = removes.filter((r) => r.record).map((r) => ({ r, row: r.record! }));
    changes.current++;
    put(applyLocal(d, change.patches, creates, removes, real));
    const entry: Applied = { label, patches: change.patches, creates };
    write(label, change.patches, creates, removes, (ok) => {
      opts?.onDone?.(ok);
      if (ok && opts?.final) return;
      if (ok && !removes.length) setUndoStack((s) => [...s.slice(-49), entry]);
      // A delete can't be undone, and older steps that touch deleted rows would fail: drop them.
      else if (ok) {
        const gone = new Set(removes.map((r) => r.id));
        setUndoStack((s) => s.filter((a) => !a.patches.some((p) => gone.has(real(p.id))) && !a.creates.some((c) => gone.has(String(c.record.id)))));
      } else {
        const cur = dataRef.current;
        if (cur) put((() => {
          const back = applyLocal(cur, change.patches.map(invert), [], createdOf(entry), real);
          // Put back what the failed change removed (removes run first, so none or some reached the server; reload to be sure).
          return applyLocal(back, [], removedRows.map((x) => ({ collection: x.r.collection, record: x.row! })), [], real);
        })());
        if (removes.length) void load(true);
      }
    }, opts?.unchecked);
    return true;
  }, [write, real, load, put]);

  const undoRef = useRef<Applied[]>(undoStack);
  undoRef.current = undoStack;
  const undo = useCallback(() => {
    const stack = undoRef.current;
    const last = stack[stack.length - 1];
    const d = dataRef.current;
    if (!last || !d) return;
    undoRef.current = stack.slice(0, -1);
    setUndoStack(undoRef.current);
    const inverse = [...last.patches].reverse().map(invert);
    changes.current++;
    put(applyLocal(d, inverse, [], createdOf(last), real));
    write(`Undid: ${last.label}`, inverse, [], createdOf(last), (ok) => {
      if (!ok) {
        if (dataRef.current) put(applyLocal(dataRef.current, last.patches, last.creates, [], real));
        setUndoStack((s) => [...s, last]);
        if (last.creates.length) void load(true);
      }
    });
  }, [write, real, load, put]);

  return { data, loadError, load, refresh, refreshing, lastLoadedAt, diagnostics, save, dismissError, apply, undo, resolveId: real, canUndo: undoStack.length > 0, undoLabel: undoStack[undoStack.length - 1]?.label };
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

/** FK fields per collection (WRITE_MAP's lookups plus polymorphic comments.targetId), rewritten from temporary to real ids before a create. */
const FK_FIELDS: Record<string, string[]> = {
  ...Object.fromEntries(Object.entries(WRITE_MAP).map(([c, m]) => [c, Object.keys(m.lookups ?? {})])),
  comments: [...Object.keys(WRITE_MAP.comments.lookups ?? {}), "targetId"]
};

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
  if (next.comments) {
    next.comments = next.comments.map((r) => (r.targetId === from ? { ...r, targetId: to } : r));
  }
  return next as unknown as Portfolio;
}

let seq = 0;
export const tempId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
