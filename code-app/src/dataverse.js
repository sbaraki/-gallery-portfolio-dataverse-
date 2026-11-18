/* Dataverse -> portfolio payload for the code app. Reads the four timeline tables through the
 * Power Apps SDK data client (connection reference ram2_dataverse, power.config.json
 * databaseReferences["default.cds"]) and maps rows to the same shape app/data/portfolio.json has,
 * so app/src/model.js renders live data unchanged. Column names come from schema/model.json.
 *
 * Pure apart from the injected client: Node tests drive it with a fake client. */

/** dataSourcesInfo for getClient(): keyed by entity set, as `pac code add-data-source` generates. */
export const DATA_SOURCES_INFO = {
  muse_locations: { tableId: "", version: "", primaryKey: "muse_locationid", dataSourceType: "Dataverse", apis: {} },
  muse_galleries: { tableId: "", version: "", primaryKey: "muse_galleryid", dataSourceType: "Dataverse", apis: {} },
  muse_projects: { tableId: "", version: "", primaryKey: "muse_projectid", dataSourceType: "Dataverse", apis: {} },
  muse_gates: { tableId: "", version: "", primaryKey: "muse_gateid", dataSourceType: "Dataverse", apis: {} }
};

const ACTIVE = "statecode eq 0";

/** One query per table: only the columns the timeline renders, active rows, stable order. */
export const QUERIES = {
  locations: {
    table: "muse_locations",
    select: ["muse_locationid", "muse_name", "muse_code", "muse_colorhex", "muse_status", "muse_start", "muse_end", "muse_progress"],
    orderBy: ["muse_start asc", "muse_name asc"]
  },
  galleries: {
    table: "muse_galleries",
    select: ["muse_galleryid", "muse_name", "_muse_locationid_value", "muse_status", "muse_start", "muse_end",
      "muse_baselinestart", "muse_baselineend", "muse_progress"],
    orderBy: ["muse_start asc", "muse_name asc"]
  },
  projects: {
    table: "muse_projects",
    select: ["muse_projectid", "muse_name", "_muse_galleryid_value", "muse_status", "muse_start", "muse_end",
      "muse_baselinestart", "muse_baselineend", "muse_progress", "muse_budgetapproved"],
    orderBy: ["muse_start asc", "muse_name asc"]
  },
  gates: {
    table: "muse_gates",
    select: ["muse_gateid", "muse_name", "muse_label", "_muse_galleryid_value", "muse_scheduledate", "muse_gatestatus",
      "muse_readiness", "muse_gatedecision", "muse_decisiondate", "muse_decisionby", "muse_forum", "muse_criterianote"],
    orderBy: ["muse_scheduledate asc", "muse_name asc"]
  }
};

const MAX_PAGES = 50; // 500 rows/page default -> 25k rows per table before we stop paging

/* Dataverse returns DateOnly columns as "YYYY-MM-DD"; tolerate a full timestamp too. */
const date = (v) => (typeof v === "string" && v.length >= 10 ? v.slice(0, 10) : undefined);
const text = (v) => (typeof v === "string" && v !== "" ? v : undefined);
const int = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const id = (v) => (typeof v === "string" ? v.toLowerCase() : "");

/** Map raw Dataverse rows (per table) to the portfolio payload shape (see app/src/model.js). */
export function toPortfolio(raw) {
  // Orphaned children (parent inactive or not readable) are dropped instead of failing validation.
  const locations = (raw.locations ?? []).map((r) => ({
    id: id(r.muse_locationid), name: text(r.muse_name) ?? "(unnamed location)", code: text(r.muse_code),
    color: text(r.muse_colorhex), status: int(r.muse_status), start: date(r.muse_start), end: date(r.muse_end),
    progress: int(r.muse_progress)
  }));
  const locIds = new Set(locations.map((l) => l.id));
  const galleries = (raw.galleries ?? []).map((r) => ({
    id: id(r.muse_galleryid), name: text(r.muse_name) ?? "(unnamed gallery)", locationId: id(r._muse_locationid_value),
    status: int(r.muse_status), start: date(r.muse_start), end: date(r.muse_end),
    baselineStart: date(r.muse_baselinestart), baselineEnd: date(r.muse_baselineend), progress: int(r.muse_progress)
  })).filter((g) => locIds.has(g.locationId));
  const galIds = new Set(galleries.map((g) => g.id));
  const projects = (raw.projects ?? []).map((r) => ({
    id: id(r.muse_projectid), name: text(r.muse_name) ?? "(unnamed project)", galleryId: id(r._muse_galleryid_value),
    status: int(r.muse_status), start: date(r.muse_start), end: date(r.muse_end),
    baselineStart: date(r.muse_baselinestart), baselineEnd: date(r.muse_baselineend),
    progress: int(r.muse_progress), budget: int(r.muse_budgetapproved)
  })).filter((p) => galIds.has(p.galleryId));
  const gates = (raw.gates ?? []).map((r) => ({
    id: id(r.muse_gateid), name: text(r.muse_name) ?? "(unnamed gate)", label: text(r.muse_label),
    galleryId: id(r._muse_galleryid_value), due: date(r.muse_scheduledate), status: int(r.muse_gatestatus),
    readiness: int(r.muse_readiness), decision: int(r.muse_gatedecision), decisionDate: date(r.muse_decisiondate),
    decisionBy: text(r.muse_decisionby), forum: text(r.muse_forum), criteriaNote: text(r.muse_criterianote)
  })).filter((g) => galIds.has(g.galleryId) && g.due); // a gate without a date can't be placed
  const dropped = (raw.galleries?.length ?? 0) - galleries.length + (raw.projects?.length ?? 0) - projects.length +
    (raw.gates?.length ?? 0) - gates.length;
  return { locations, galleries, projects, gates, dropped };
}

/** Turn an SDK error (Error, PowerDataRuntimeHttpError, or plugin reject args) into one readable line. */
export function describeError(err) {
  const e = Array.isArray(err) ? err[0] : err;
  if (!e) return "unknown error";
  const status = e.status ?? e.statusCode ?? e.response?.status;
  const msg = e.message ?? e.error?.message ?? (typeof e === "string" ? e : JSON.stringify(e));
  if (status === 401 || status === 403) {
    return "access denied (" + status + ") — your account needs a security role with read access to the muse_ tables";
  }
  return (status ? "HTTP " + status + ": " : "") + msg;
}

/** Wraps a promise with a timeout so a missing host bridge can't hang the UI forever. */
export function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(what + " timed out after " + Math.round(ms / 1000) + "s")), ms); })
  ]);
}

async function readAll(client, q, timeoutMs) {
  const rows = [];
  let nextLink;
  for (let page = 0; page < MAX_PAGES; page++) {
    const opts = nextLink ? { nextLink } : { select: q.select, filter: ACTIVE, orderBy: q.orderBy };
    let res;
    try {
      res = await withTimeout(client.retrieveMultipleRecordsAsync(q.table, opts), timeoutMs, "the request");
    } catch (err) {
      const e = new Error("Reading " + q.table + " failed: " + describeError(err));
      if (/timed out/.test(e.message)) {
        e.hint = "if Power Apps asked you to allow access to Microsoft Dataverse, choose Allow, then press Try again.";
      }
      throw e;
    }
    if (!res || !res.success) throw new Error("Reading " + q.table + " failed: " + describeError(res && res.error));
    rows.push(...(res.data ?? []));
    nextLink = res.nextLink;
    if (!nextLink) break;
  }
  return rows;
}

/** Read all four tables in parallel and map them. */
export async function loadPortfolio(client, { timeoutMs = 90000 } = {}) {
  const keys = Object.keys(QUERIES);
  const results = await Promise.all(keys.map((k) => readAll(client, QUERIES[k], timeoutMs)));
  const raw = Object.fromEntries(keys.map((k, i) => [k, results[i]]));
  return toPortfolio(raw);
}
