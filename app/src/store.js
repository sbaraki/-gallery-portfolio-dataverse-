/* Data layer: one place that knows how records relate, how a change is applied, validated and
 * undone, and how it is persisted. The UI never writes state.data directly — it sends an op
 * through app.mutate(), which applies it optimistically and hands it to an adapter:
 *
 *   - createLocalAdapter (here): sample data/portfolio.json + a change journal kept in the
 *     browser (localStorage), for offline demos and tests;
 *   - the Dataverse adapter (code-app/src/dataverse.js): the same four calls against Dataverse
 *     through the Power Apps SDK, used when the app runs inside Power Apps.
 *
 * Adapter contract: { kind, label, load(): payload, create(collection, record): { id } | null,
 *   update(collection, id, patch), remove(collection, id) }. Ops are plain objects:
 *   { type: "create", collection, record } | { type: "update", collection, id, patch } |
 *   { type: "delete", collection, id }.  No DOM here. */

/** Collections, their parent lookup and the children that cascade on delete (as in Dataverse). */
export const COLLECTIONS = {
  locations: { label: "Location", parent: null, children: [["galleries", "locationId"]] },
  galleries: { label: "Gallery", parent: ["locationId", "locations"], children: [["projects", "galleryId"], ["gates", "galleryId"]] },
  projects: { label: "Project", parent: ["galleryId", "galleries"], children: [["raidItems", "projectId"], ["expenses", "projectId"]] },
  gates: { label: "Gate", parent: ["galleryId", "galleries"], children: [] },
  raidItems: { label: "RAID item", parent: ["projectId", "projects"], children: [] },
  expenses: { label: "Expense", parent: ["projectId", "projects"], children: [["expenseLines", "expenseId"]] },
  expenseLines: { label: "Expense line", parent: ["expenseId", "expenses"], children: [] }
};

/** Lower-case noun for a collection in running text ("RAID item" keeps its acronym). */
export function noun(collection, n = 1) {
  const l = COLLECTIONS[collection].label;
  const base = l.startsWith("RAID") ? l : l.toLowerCase();
  return n === 1 ? base : base.endsWith("y") ? base.slice(0, -1) + "ies" : base + "s";
}

/** Writable fields per collection with their kind, used for validation and form defaults. */
export const FIELDS = {
  locations: { name: "text", code: "text", color: "color", status: "choice", start: "date", end: "date", progress: "percent" },
  galleries: { name: "text", locationId: "lookup", status: "choice", start: "date", end: "date", baselineStart: "date", baselineEnd: "date", progress: "percent" },
  projects: { name: "text", galleryId: "lookup", status: "choice", start: "date", end: "date", baselineStart: "date", baselineEnd: "date", progress: "percent", budget: "money" },
  gates: { name: "text", label: "text", galleryId: "lookup", due: "date", status: "choice", readiness: "percent", decision: "choice", decisionDate: "date", decisionBy: "text", forum: "text", criteriaNote: "memo" },
  raidItems: { name: "text", projectId: "lookup", type: "choice", priority: "choice", status: "choice", due: "date", details: "memo" },
  expenses: { name: "text", projectId: "lookup", vendor: "text", budgetLine: "choice", amount: "money", date: "date", status: "choice", step: "int", justification: "memo" },
  expenseLines: { name: "text", expenseId: "lookup", amount: "money" }
};

/** Max lengths from schema/model.json (Dataverse rejects longer values). */
const MAX_LEN = { name: 200, code: 20, color: 7, label: 10, decisionBy: 200, forum: 200, vendor: 100, criteriaNote: 4000, details: 2000, justification: 2000 };

const REQUIRED = {
  locations: ["name"], galleries: ["name", "locationId"], projects: ["name", "galleryId"],
  gates: ["name", "galleryId", "due"], raidItems: ["name", "projectId", "type"],
  expenses: ["name", "projectId"], expenseLines: ["name", "expenseId"]
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Today as YYYY-MM-DD in the viewer's local calendar. */
export function todayIso(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return now.getFullYear() + "-" + p(now.getMonth() + 1) + "-" + p(now.getDate());
}

/** Shift an ISO date by n days. */
export function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

let seq = 0;
/** Temporary id for an optimistic create; replaced by the adapter's id once saved. */
export function tempId(collection) {
  seq += 1;
  return "tmp-" + collection + "-" + Date.now().toString(36) + "-" + seq;
}
export const isTempId = (id) => typeof id === "string" && id.startsWith("tmp-");

/**
 * Field-level validation. Returns { field: message } (empty when valid). `data` lets lookups be
 * checked against existing records.
 */
export function validateRecord(collection, rec, data) {
  const errors = {};
  const kinds = FIELDS[collection] ?? {};
  for (const k of REQUIRED[collection] ?? []) {
    const v = rec[k];
    if (v === undefined || v === null || (typeof v === "string" && !v.trim())) errors[k] = "Required";
  }
  for (const [k, kind] of Object.entries(kinds)) {
    const v = rec[k];
    if (v === undefined || v === null || v === "" || errors[k]) continue;
    if (typeof v === "string" && MAX_LEN[k] && v.length > MAX_LEN[k]) errors[k] = "Keep it under " + MAX_LEN[k] + " characters";
    else if (kind === "date" && !ISO.test(v)) errors[k] = "Use a valid date";
    else if (kind === "percent" && (!Number.isFinite(v) || v < 0 || v > 100)) errors[k] = "Enter 0 to 100";
    else if (kind === "money" && (!Number.isFinite(v) || v < 0)) errors[k] = "Enter an amount of 0 or more";
    else if (kind === "int" && (!Number.isInteger(v) || v < 0 || v > 4)) errors[k] = "Enter 0 to 4";
    else if (kind === "color" && !/^#[0-9a-fA-F]{6}$/.test(v)) errors[k] = "Use a colour like #3E85D6";
    else if (kind === "lookup" && data) {
      const target = COLLECTIONS[collection].parent?.[1];
      if (target && !data[target].some((r) => r.id === v)) errors[k] = "Pick an existing " + noun(target);
    }
  }
  const pairs = [["start", "end", "Finish"], ["baselineStart", "baselineEnd", "Baseline finish"]];
  for (const [a, b, label] of pairs) {
    if (rec[a] && rec[b] && !errors[a] && !errors[b] && rec[b] < rec[a]) errors[b] = label + " can't be before the start";
  }
  return errors;
}

/** Every record that a delete of (collection, id) takes with it, children first. */
export function descendants(data, collection, id) {
  const out = [];
  for (const [child, key] of COLLECTIONS[collection].children) {
    for (const r of data[child].filter((x) => x[key] === id)) {
      out.push(...descendants(data, child, r.id), { collection: child, id: r.id });
    }
  }
  return out;
}

/** Apply one op immutably (unchanged collections are shared). Deletes cascade like Dataverse. */
export function applyOp(data, op) {
  const next = { ...data };
  if (op.type === "create") {
    next[op.collection] = [...data[op.collection], { ...op.record }];
  } else if (op.type === "update") {
    next[op.collection] = data[op.collection].map((r) => (r.id === op.id ? clean({ ...r, ...op.patch }) : r));
  } else if (op.type === "delete") {
    const gone = new Map();
    for (const d of [...descendants(data, op.collection, op.id), { collection: op.collection, id: op.id }]) {
      if (!gone.has(d.collection)) gone.set(d.collection, new Set());
      gone.get(d.collection).add(d.id);
    }
    for (const [c, ids] of gone) next[c] = data[c].filter((r) => !ids.has(r.id));
  }
  return next;
}

/** Drop keys explicitly cleared to undefined/null so records keep the normalized shape. */
function clean(r) {
  for (const k of Object.keys(r)) if (r[k] === undefined || r[k] === null) delete r[k];
  return r;
}

/** The op that undoes `op` against the data it was applied to (null for deletes: not undoable). */
export function inverseOp(data, op) {
  if (op.type === "create") return { type: "delete", collection: op.collection, id: op.record.id };
  if (op.type === "update") {
    const cur = data[op.collection].find((r) => r.id === op.id);
    if (!cur) return null;
    const patch = {};
    for (const k of Object.keys(op.patch)) patch[k] = cur[k] === undefined ? null : cur[k];
    return { type: "update", collection: op.collection, id: op.id, patch };
  }
  return null;
}

/** Swap a temporary id for the saved one everywhere (record ids and lookups). */
export function replaceId(data, collection, from, to) {
  const next = { ...data };
  next[collection] = data[collection].map((r) => (r.id === from ? { ...r, id: to } : r));
  for (const [child, key] of COLLECTIONS[collection].children) {
    next[child] = data[child].map((r) => (r[key] === from ? { ...r, [key]: to } : r));
  }
  return next;
}

/** Keep only fields that changed between `before` and `after` (null marks a cleared field). */
export function diff(before, after) {
  const patch = {};
  for (const k of new Set([...Object.keys(before ?? {}), ...Object.keys(after)])) {
    if (k === "id") continue;
    const a = before?.[k], b = after[k];
    if (a === b || (a === undefined && (b === undefined || b === null || b === ""))) continue;
    patch[k] = b === undefined || b === "" ? null : b;
  }
  return patch;
}

/* ---------------- local adapter ---------------- */

const STORAGE_KEY = "gallery-portfolio:changes:v1";

/**
 * Sample data + a change journal in browser storage, so edits survive reloads on this device.
 * Storage failures (private mode, blocked) degrade to in-memory editing.
 */
export function createLocalAdapter({ fetchImpl = (u) => fetch(u), dataUrl = "./data/portfolio.json", storage, storageKey = STORAGE_KEY } = {}) {
  const store = storage === undefined ? safeLocalStorage() : storage;
  const readJournal = () => {
    try { return JSON.parse(store?.getItem(storageKey) ?? "[]"); } catch { return []; }
  };
  const writeJournal = (j) => {
    try { store?.setItem(storageKey, JSON.stringify(j)); } catch { /* storage full or blocked: keep in memory */ }
  };
  let journal = readJournal();
  let n = 0;
  const record = (op) => { journal = [...journal, op]; writeJournal(journal); };
  return {
    kind: "local",
    label: "Sample data",
    get pendingChanges() { return journal.length; },
    async load() {
      const res = await fetchImpl(dataUrl);
      if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "?") + " loading " + dataUrl);
      let data = await res.json();
      journal = readJournal();
      for (const op of journal) {
        try { data = applyOp(withAll(data), op); } catch { /* skip ops that no longer apply */ }
      }
      return data;
    },
    async create(collection, rec) {
      n += 1;
      const id = "local-" + collection.slice(0, 3) + "-" + Date.now().toString(36) + n;
      record({ type: "create", collection, record: { ...rec, id } });
      return { id };
    },
    async update(collection, id, patch) { record({ type: "update", collection, id, patch }); },
    async remove(collection, id) { record({ type: "delete", collection, id }); },
    /** Forget local edits and go back to the shipped sample data. */
    reset() { journal = []; try { store?.removeItem(storageKey); } catch { /* ignore */ } }
  };
}

function withAll(d) {
  const out = { ...d };
  for (const c of Object.keys(COLLECTIONS)) if (!Array.isArray(out[c])) out[c] = [];
  return out;
}

function safeLocalStorage() {
  try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; }
}
