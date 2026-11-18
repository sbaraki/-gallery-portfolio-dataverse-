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

/** Status values present in the data, for the filter chips. */
export function statusesInUse(rows) {
  const seen = new Map();
  for (const r of rows) {
    if (r.status !== undefined && RECORD_STATUS[r.status]) seen.set(r.status, RECORD_STATUS[r.status]);
  }
  return [...seen.entries()].map(([value, meta]) => ({ value, label: meta.label, color: meta.color, bg: meta.bg, cls: meta.cls }));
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
export function encodeState(state) {
  const p = new URLSearchParams();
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

/**
 * Return a new data object with one record patched. sel = { type: "row", id } or { type: "gate", id }.
 * changes = { status?, start?, end?, progress?, budget?, due?, readiness?, label?, name? }
 */
export function patchRecord(data, sel, changes) {
  const clone = {
    locations: data.locations.map((r) => ({ ...r })),
    galleries: data.galleries.map((r) => ({ ...r })),
    projects: data.projects.map((r) => ({ ...r })),
    gates: data.gates.map((r) => ({ ...r }))
  };
  const groups = { location: "locations", gallery: "galleries", project: "projects" };
  if (sel.type === "gate") {
    const g = clone.gates.find((x) => x.id === sel.id);
    if (!g) throw new Error("gate not found: " + sel.id);
    Object.assign(g, changes);
    return clone;
  }
  const row = buildRows(data, new Set()).find((r) => r.id === sel.id);
  if (!row) throw new Error("record not found: " + sel.id);
  const g = clone[groups[row.kind]].find((x) => x.id === sel.id);
  Object.assign(g, changes);
  return clone;
}
