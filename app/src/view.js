/* Pure view helpers: filtering, CSV export, shareable URL state, record patching.
 * No DOM here, so Node tests exercise exactly what the UI does. */

import { buildRows } from "./model.js";
import { RECORD_STATUS } from "./choices.js";

/**
 * Rows visible under a name search and/or status filter: matches plus their whole
 * subtree plus their ancestors (so context is never lost).
 * @param {Array} rows output of buildRows()
 * @param {{ q?: string, status?: number }} filter
 */
export function applyFilters(rows, filter) {
  const q = (filter.q ?? "").trim().toLowerCase();
  const status = filter.status;
  if (!q && status === undefined) return rows;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const children = new Map();
  for (const r of rows) {
    if (r.parentId) {
      if (!children.has(r.parentId)) children.set(r.parentId, []);
      children.get(r.parentId).push(r);
    }
  }
  const matches = (r) =>
    (status === undefined || r.status === status) && (!q || r.name.toLowerCase().includes(q));
  const keep = new Set();
  const walkUp = (r) => { let cur = r; while (cur) { keep.add(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined; } };
  const walkDown = (r) => { keep.add(r.id); for (const c of children.get(r.id) ?? []) walkDown(c); };
  for (const r of rows) {
    if (matches(r)) { walkUp(r); walkDown(r); }
  }
  return rows.filter((r) => keep.has(r.id));
}

/**
 * Ids of rows that match the filter themselves rather than being kept only as context.
 * A name match covers its descendants (searching a gallery means its projects too);
 * a status filter is judged row by row.
 */
export function matchingIds(rows, filter) {
  const q = (filter.q ?? "").trim().toLowerCase();
  const status = filter.status;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const nameHit = (r) => {
    for (let cur = r; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
      if (cur.name.toLowerCase().includes(q)) return true;
    }
    return false;
  };
  const out = new Set();
  for (const r of rows) {
    if ((status === undefined || r.status === status) && (!q || nameHit(r))) out.add(r.id);
  }
  return out;
}

/** Lifecycle order for status chips (choice values, never labels). */
const LIFECYCLE = [100000000, 100000004, 100000001, 100000002, 100000003];

/** Status values present in the data, in lifecycle order, with row counts, for the filter chips. */
export function statusesInUse(rows) {
  const count = new Map();
  for (const r of rows) {
    if (r.status !== undefined && RECORD_STATUS[r.status]) count.set(r.status, (count.get(r.status) ?? 0) + 1);
  }
  const rank = (v) => { const i = LIFECYCLE.indexOf(v); return i < 0 ? LIFECYCLE.length : i; };
  return [...count.keys()].sort((a, b) => rank(a) - rank(b) || a - b).map((value) => {
    const meta = RECORD_STATUS[value];
    return { value, label: meta.label, color: meta.color, bg: meta.bg, cls: meta.cls, count: count.get(value) };
  });
}

/** Short gallery code for gate chips: "Gallery 205 · Modern" -> "205", "Study Gallery A" -> "SGA". */
export function galleryCode(gallery) {
  if (!gallery) return "";
  if (gallery.code) return String(gallery.code);
  const m = /^Gallery\s+([^\s·]+)/i.exec(gallery.name ?? "");
  if (m) return m[1];
  return (gallery.name ?? "").split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase()).join("").slice(0, 4);
}

/**
 * Assign gate chips to tiers so chips that would overlap horizontally stack instead.
 * @param {Array<{ id: string, x: number, w: number }>} items sorted by x
 * @param {number} gap minimum horizontal gap in px
 * @returns {Map<string, number>} id -> tier (0-based)
 */
export function stackTiers(items, gap = 4) {
  const ends = [];
  const out = new Map();
  for (const it of [...items].sort((a, b) => a.x - b.x)) {
    const left = it.x - it.w / 2;
    let tier = ends.findIndex((e) => e + gap <= left);
    if (tier < 0) { tier = ends.length; ends.push(0); }
    ends[tier] = it.x + it.w / 2;
    out.set(it.id, tier);
  }
  return out;
}

/**
 * Phone agenda: gates still to decide (soonest first), at-risk rows, and decided gates (latest first).
 * @param {{ gates: Array, galleries: Array }} data
 * @param {Array} gates gates to consider (already filtered)
 * @param {Array} rows rows to consider (already filtered)
 * @param {number} todayMs UTC ms for today
 */
export function agenda(data, gates, rows, todayMs) {
  const DAYMS = 86400000;
  const dueMs = (g) => { const p = (g.due ?? "").slice(0, 10).split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); };
  const decided = (g) => g.status === 100000002 || g.status === 100000003;
  const withMeta = gates.filter((g) => g.due).map((g) => ({
    gate: g,
    gallery: data.galleries.find((x) => x.id === g.galleryId),
    days: Math.round((dueMs(g) - todayMs) / DAYMS)
  }));
  return {
    next: withMeta.filter((x) => !decided(x.gate)).sort((a, b) => a.days - b.days),
    atRisk: rows.filter((r) => r.status === 100000002),
    decided: withMeta.filter((x) => decided(x.gate)).sort((a, b) => b.days - a.days)
  };
}

/** Relative due text for an agenda item; open gates past due read as overdue. */
export function relDays(days, decided = false) {
  const n = Math.abs(days) + (Math.abs(days) === 1 ? " day" : " days");
  if (days === 0) return decided ? "today" : "due today";
  if (days > 0) return "in " + n;
  return decided ? n + " ago" : "overdue by " + n;
}

function csvCell(v) {
  const s = v === undefined || v === null ? "" : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** One CSV covering portfolio rows and gates; dates as YYYY-MM-DD (end inclusive). */
export function toCSV(data) {
  const rows = buildRows(data, new Set());
  const head = ["type", "name", "parent", "status", "start", "end", "baseline_start", "baseline_end", "progress", "budget", "due", "readiness", "label"];
  const lines = [head.join(",")];
  const parentName = (r) => {
    const p = r.parentId ? rows.find((x) => x.id === r.parentId) : undefined;
    return p ? p.name : "";
  };
  for (const r of rows) {
    const rec = r.kind === "location"
      ? data.locations.find((x) => x.id === r.id)
      : r.kind === "gallery"
        ? data.galleries.find((x) => x.id === r.id)
        : data.projects.find((x) => x.id === r.id);
    lines.push([
      r.kind, r.name, parentName(r), r.status ?? "",
      rec?.start ?? "", rec?.end ?? "", rec?.baselineStart ?? "", rec?.baselineEnd ?? "",
      r.progress ?? "", rec?.budget ?? "", "", "", ""
    ].map(csvCell).join(","));
  }
  for (const g of data.gates) {
    const gal = data.galleries.find((x) => x.id === g.galleryId);
    lines.push([
      "gate", g.name, gal ? gal.name : g.galleryId, g.status ?? "",
      "", "", "", "", "", "", g.due, g.readiness ?? "", g.label ?? ""
    ].map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

/** Shareable URL state: ?zoom=months&q=408&status=100000002&c=loc-main,gal-408 */
/** URL query for the view state. Params the app doesn't own (e.g. a host's, or ?source=) are kept from `base`. */
export function encodeState(state, base) {
  const p = new URLSearchParams(base || "");
  for (const k of ["zoom", "q", "status", "c"]) p.delete(k);
  if (state.zoom && state.zoom !== "quarters") p.set("zoom", state.zoom);
  if (state.q) p.set("q", state.q);
  if (state.status !== undefined && state.status !== null) p.set("status", String(state.status));
  if (state.collapsed && state.collapsed.size) p.set("c", [...state.collapsed].join(","));
  const s = p.toString();
  return s ? "?" + s : "";
}

export function decodeState(search) {
  const p = new URLSearchParams(search || "");
  const out = {};
  const zoom = p.get("zoom");
  if (zoom === "quarters" || zoom === "months" || zoom === "weeks") out.zoom = zoom;
  const q = p.get("q");
  if (q) out.q = q;
  const status = p.get("status");
  if (status !== null && /^\d+$/.test(status)) out.status = Number(status);
  const c = p.get("c");
  if (c) out.collapsed = new Set(c.split(",").filter(Boolean));
  return out;
}
