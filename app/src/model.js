/* Pure data -> row model. No DOM here, so Node tests exercise the exact logic the UI renders. */

import { DAY, dt, snapRange, defaultRange } from "./timelineMath.js";

export const EMPTY_DATA = {
  locations: [], galleries: [], projects: [], gates: [], raidItems: [], expenses: [], expenseLines: []
};

/** Coerce a raw portfolio.json payload into the normalized shape; ignores unknown fields. */
export function normalizeData(raw) {
  const pick = (list, fn) => Array.isArray(list) ? list.map(fn) : [];
  return {
    locations: pick(raw?.locations, (r) => ({
      id: String(r.id), name: String(r.name ?? ""), code: str(r.code), color: str(r.color),
      status: num(r.status), start: str(r.start), end: str(r.end), progress: num(r.progress)
    })),
    galleries: pick(raw?.galleries, (r) => ({
      id: String(r.id), name: String(r.name ?? ""), locationId: str(r.locationId) ?? "",
      status: num(r.status), start: str(r.start), end: str(r.end),
      baselineStart: str(r.baselineStart), baselineEnd: str(r.baselineEnd), progress: num(r.progress)
    })),
    projects: pick(raw?.projects, (r) => ({
      id: String(r.id), name: String(r.name ?? ""), galleryId: str(r.galleryId) ?? "",
      status: num(r.status), start: str(r.start), end: str(r.end),
      baselineStart: str(r.baselineStart), baselineEnd: str(r.baselineEnd),
      progress: num(r.progress), budget: num(r.budget)
    })),
    gates: pick(raw?.gates, (r) => ({
      id: String(r.id), name: String(r.name ?? ""), label: str(r.label), projectId: str(r.projectId) ?? "",
      due: str(r.due) ?? "", status: num(r.status), readiness: num(r.readiness),
      decision: num(r.decision), decisionDate: str(r.decisionDate), decisionBy: str(r.decisionBy),
      forum: str(r.forum), criteriaNote: str(r.criteriaNote)
    })),
    raidItems: pick(raw?.raidItems, (r) => ({
      id: String(r.id), name: String(r.name ?? ""), projectId: str(r.projectId) ?? "",
      type: num(r.type), priority: num(r.priority), status: num(r.status),
      due: str(r.due), details: str(r.details)
    })),
    expenses: pick(raw?.expenses, (r) => ({
      id: String(r.id), name: String(r.name ?? ""), projectId: str(r.projectId) ?? "",
      vendor: str(r.vendor), budgetLine: num(r.budgetLine), amount: num(r.amount),
      date: str(r.date), status: num(r.status), step: num(r.step), justification: str(r.justification),
      decisionDate: str(r.decisionDate), decisionBy: str(r.decisionBy)
    })),
    expenseLines: pick(raw?.expenseLines, (r) => ({
      id: String(r.id), name: String(r.name ?? ""), expenseId: str(r.expenseId) ?? "", amount: num(r.amount)
    }))
  };
}

function str(v) { return typeof v === "string" && v !== "" ? v : undefined; }
function num(v) { return typeof v === "number" ? v : undefined; }

/** Throws an Error listing every integrity problem found (ids unique, lookups resolve). */
export function validateData(data) {
  const problems = [];
  const ids = new Set();
  for (const group of ["locations", "galleries", "projects", "gates", "raidItems", "expenses", "expenseLines"]) {
    for (const r of data[group]) {
      if (!r.id) problems.push(group + ": record without id");
      else if (ids.has(r.id)) problems.push("duplicate id " + r.id);
      else ids.add(r.id);
      if (!r.name) problems.push(group + " " + r.id + ": missing name");
    }
  }
  const locIds = new Set(data.locations.map((l) => l.id));
  const galIds = new Set(data.galleries.map((g) => g.id));
  const prjIds = new Set(data.projects.map((p) => p.id));
  for (const g of data.galleries) if (g.locationId && !locIds.has(g.locationId)) problems.push("gallery " + g.id + " -> unknown location " + g.locationId);
  for (const p of data.projects) if (p.galleryId && !galIds.has(p.galleryId)) problems.push("project " + p.id + " -> unknown gallery " + p.galleryId);
  for (const g of data.gates) if (g.projectId && !prjIds.has(g.projectId)) problems.push("gate " + g.id + " -> unknown project " + g.projectId);
  for (const g of data.gates) if (!g.due) problems.push("gate " + g.id + ": missing due date");
  const expIds = new Set(data.expenses.map((e) => e.id));
  for (const r of data.raidItems) if (!prjIds.has(r.projectId)) problems.push("raid item " + r.id + " -> unknown project " + r.projectId);
  for (const e of data.expenses) if (!prjIds.has(e.projectId)) problems.push("expense " + e.id + " -> unknown project " + e.projectId);
  for (const l of data.expenseLines) if (!expIds.has(l.expenseId)) problems.push("expense line " + l.id + " -> unknown expense " + l.expenseId);
  if (problems.length) throw new Error("Invalid portfolio data: " + problems.join("; "));
  return data;
}

/**
 * Flatten locations -> galleries -> projects into render rows, honoring collapsed ids.
 * End dates are inclusive in the data, exclusive in pixels (+1 day), matching the PCF.
 * @returns {Array<Row>}
 * @typedef {{ kind: "location"|"gallery"|"project", id: string, name: string, depth: number,
 *   entity: string, parentId?: string, startMs?: number, endMs?: number, baselineStartMs?: number,
 *   baselineEndMs?: number, progress?: number, status?: number, color?: string, collapsible: boolean }} Row
 */
export function buildRows(data, collapsed) {
  const list = [];
  for (const loc of data.locations) {
    const gals = data.galleries.filter((g) => g.locationId === loc.id);
    const galRows = gals.map((g) => {
      const prjRows = data.projects.filter((p) => p.galleryId === g.id).map((p) => projectRow(p, g.id));
      const sp = spanOf(prjRows);
      return {
        kind: "gallery", id: g.id, name: g.name, depth: 1, entity: "muse_gallery", parentId: loc.id,
        startMs: dt(g.start) ?? sp.start,
        endMs: dt(g.end) === undefined ? sp.end : dt(g.end) + DAY,
        baselineStartMs: dt(g.baselineStart),
        baselineEndMs: dt(g.baselineEnd) === undefined ? undefined : dt(g.baselineEnd) + DAY,
        progress: g.progress, status: g.status, collapsible: prjRows.length > 0
      };
    });
    const sp = spanOf(galRows);
    list.push({
      kind: "location", id: loc.id, name: loc.name, depth: 0, entity: "muse_location", parentId: undefined,
      startMs: dt(loc.start) ?? sp.start,
      endMs: dt(loc.end) === undefined ? sp.end : dt(loc.end) + DAY,
      progress: loc.progress, status: loc.status, color: loc.color, collapsible: galRows.length > 0
    });
    if (collapsed.has(loc.id)) continue;
    for (const g of galRows) {
      list.push(g);
      if (!collapsed.has(g.id)) {
        list.push(...data.projects.filter((p) => p.galleryId === g.id).map((p) => projectRow(p, g.id)));
      }
    }
  }
  return list;
}

function projectRow(p, galleryId) {
  return {
    kind: "project", id: p.id, name: p.name, depth: 2, entity: "muse_project", parentId: galleryId,
    startMs: dt(p.start),
    endMs: dt(p.end) === undefined ? undefined : dt(p.end) + DAY,
    baselineStartMs: dt(p.baselineStart),
    baselineEndMs: dt(p.baselineEnd) === undefined ? undefined : dt(p.baselineEnd) + DAY,
    progress: p.progress, status: p.status, collapsible: false
  };
}

function spanOf(rows) {
  const starts = rows.map((r) => r.startMs).filter((v) => v !== undefined);
  const ends = rows.map((r) => r.endMs).filter((v) => v !== undefined);
  return {
    start: starts.length ? Math.min(...starts) : undefined,
    end: ends.length ? Math.max(...ends) : undefined
  };
}

/** Timeline window: month-snapped span of all row bars and gate dates, or a default around now. */
export function computeRange(rows, gates, now) {
  const all = [];
  for (const r of rows) {
    if (r.startMs !== undefined) all.push(r.startMs);
    if (r.endMs !== undefined) all.push(r.endMs);
  }
  for (const g of gates) {
    const t = dt(g.due);
    if (t !== undefined) { all.push(t); all.push(t + DAY); }
  }
  if (!all.length) return defaultRange(now);
  return snapRange(Math.min(...all), Math.max(...all));
}

/** Human-readable date span for a row, e.g. "Mar 2, 2026 to May 29, 2026". */
export function rowDates(r) {
  if (r.startMs === undefined || r.endMs === undefined) return "";
  const s = new Date(r.startMs).toISOString().slice(0, 10);
  const e = new Date(r.endMs - DAY).toISOString().slice(0, 10);
  return fmt(s) + " to " + fmt(e);
}

function fmt(iso) {
  const t = dt(iso);
  const d = new Date(t);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return months[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear();
}
