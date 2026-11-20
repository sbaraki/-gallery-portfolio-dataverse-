/* Dataverse adapter for the code app. Reads every muse_ table through the Power Apps SDK
 * data client (native Dataverse, power.config.json databaseReferences["default.cds"]) and maps
 * rows to the portfolio.json shape so app/src renders live data unchanged; writes go back through
 * createRecordAsync / updateRecordAsync / deleteRecordAsync (app/src/store.js adapter contract).
 * Column names come from schema/model.json.
 *
 * Pure apart from the injected client: Node tests drive it with a fake client. */

/** dataSourcesInfo for getClient(): keyed by entity set, as `pac code add-data-source` generates. */
export const DATA_SOURCES_INFO = {
  muse_locations: { tableId: "", version: "", primaryKey: "muse_locationid", dataSourceType: "Dataverse", apis: {} },
  muse_galleries: { tableId: "", version: "", primaryKey: "muse_galleryid", dataSourceType: "Dataverse", apis: {} },
  muse_phases: { tableId: "", version: "", primaryKey: "muse_phaseid", dataSourceType: "Dataverse", apis: {} },
  muse_gatecriterions: { tableId: "", version: "", primaryKey: "muse_gatecriterionid", dataSourceType: "Dataverse", apis: {} },
  muse_gatedecisionlogs: { tableId: "", version: "", primaryKey: "muse_gatedecisionlogid", dataSourceType: "Dataverse", apis: {} },
  muse_projects: { tableId: "", version: "", primaryKey: "muse_projectid", dataSourceType: "Dataverse", apis: {} },
  muse_gates: { tableId: "", version: "", primaryKey: "muse_gateid", dataSourceType: "Dataverse", apis: {} },
  muse_raiditems: { tableId: "", version: "", primaryKey: "muse_raiditemid", dataSourceType: "Dataverse", apis: {} },
  muse_expenses: { tableId: "", version: "", primaryKey: "muse_expenseid", dataSourceType: "Dataverse", apis: {} },
  muse_expenselines: { tableId: "", version: "", primaryKey: "muse_expenselineid", dataSourceType: "Dataverse", apis: {} },
  muse_keydates: { tableId: "", version: "", primaryKey: "muse_keydateid", dataSourceType: "Dataverse", apis: {} },
  muse_milestones: { tableId: "", version: "", primaryKey: "muse_milestoneid", dataSourceType: "Dataverse", apis: {} },
  muse_plantemplates: { tableId: "", version: "", primaryKey: "muse_plantemplateid", dataSourceType: "Dataverse", apis: {} },
  /** The environment's own user directory (M365), for assignee pickers. Add with `pac code add-data-source systemusers`. */
  systemusers: { tableId: "", version: "", primaryKey: "systemuserid", dataSourceType: "Dataverse", apis: {} }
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
  phases: {
    table: "muse_phases",
    select: ["muse_phaseid", "muse_name", "_muse_projectid_value", "muse_phasetype", "muse_sequence", "muse_start", "muse_end",
      "muse_baselinestart", "muse_baselineend", "muse_status"],
    orderBy: ["muse_sequence asc", "muse_start asc"]
  },
  projects: {
    table: "muse_projects",
    select: ["muse_projectid", "muse_name", "_muse_galleryid_value", "muse_projecttype", "muse_status", "muse_start", "muse_end",
      "muse_baselinestart", "muse_baselineend", "muse_progress", "muse_budgetapproved", "muse_opening", "muse_closing"],
    orderBy: ["muse_start asc", "muse_name asc"]
  },
  gates: {
    table: "muse_gates",
    select: ["muse_gateid", "muse_name", "muse_label", "_muse_projectid_value", "_muse_phaseid_value", "muse_scheduledate", "muse_gatestatus",
      "muse_readiness", "muse_gatedecision", "muse_decisiondate", "muse_decisionby", "muse_forum", "muse_criterianote"],
    orderBy: ["muse_scheduledate asc", "muse_name asc"]
  },
  gateCriteria: {
    table: "muse_gatecriterions",
    select: ["muse_gatecriterionid", "muse_name", "_muse_gateid_value", "muse_sequence", "muse_criterionstatus", "muse_evidence"],
    orderBy: ["muse_sequence asc", "muse_name asc"]
  },
  gateDecisions: {
    table: "muse_gatedecisionlogs",
    select: ["muse_gatedecisionlogid", "muse_name", "_muse_gateid_value", "muse_decision", "muse_decisiondate", "muse_decidedby", "muse_rationale"],
    orderBy: ["muse_decisiondate asc", "createdon asc"]
  },
  raidItems: {
    table: "muse_raiditems",
    select: ["muse_raiditemid", "muse_name", "_muse_projectid_value", "muse_raidtype", "muse_priority", "muse_raidstatus",
      "muse_duedate", "muse_details", "muse_assignee"],
    orderBy: ["muse_duedate asc", "muse_name asc"]
  },
  expenses: {
    table: "muse_expenses",
    select: ["muse_expenseid", "muse_name", "_muse_projectid_value", "muse_vendor", "muse_budgetline", "muse_amount",
      "muse_expensedate", "muse_expensestatus", "muse_approvalstep", "muse_justification", "muse_assignee", "muse_decisiondate", "muse_decisionby"],
    orderBy: ["muse_expensedate asc", "muse_name asc"]
  },
  expenseLines: {
    table: "muse_expenselines",
    select: ["muse_expenselineid", "muse_name", "_muse_expenseid_value", "muse_lineamount",
      "muse_expensedate", "muse_vendor", "muse_reference", "muse_notes", "muse_assignee"],
    orderBy: ["muse_expensedate asc", "muse_name asc"]
  },
  keyDates: {
    table: "muse_keydates",
    select: ["muse_keydateid", "muse_name", "muse_keydatetype", "muse_start", "muse_end"],
    orderBy: ["muse_start asc", "muse_name asc"]
  },
  milestones: {
    table: "muse_milestones",
    select: ["muse_milestoneid", "muse_name", "_muse_phaseid_value", "muse_date", "muse_status"],
    orderBy: ["muse_date asc", "muse_name asc"]
  },
  templates: {
    table: "muse_plantemplates",
    select: ["muse_plantemplateid", "muse_name", "muse_definition"],
    orderBy: ["muse_name asc"]
  }
};

/** Tables added after the first deployment: an environment whose schema predates them still loads, without them. */
export const OPTIONAL_TABLES = new Set(["keyDates", "milestones", "templates"]);

/**
 * App field -> Dataverse column, per collection (the inverse of toPortfolio). Lookups bind through
 * the navigation property (lookupSchemaName in schema/model.json) to the parent entity set.
 */
export const WRITE_MAP = {
  locations: { table: "muse_locations", pk: "muse_locationid",
    fields: { name: "muse_name", code: "muse_code", color: "muse_colorhex", status: "muse_status", start: "muse_start", end: "muse_end", progress: "muse_progress" } },
  galleries: { table: "muse_galleries", pk: "muse_galleryid",
    fields: { name: "muse_name", status: "muse_status", start: "muse_start", end: "muse_end", baselineStart: "muse_baselinestart", baselineEnd: "muse_baselineend", progress: "muse_progress" },
    lookups: { locationId: ["muse_LocationId", "muse_locations"] } },
  phases: { table: "muse_phases", pk: "muse_phaseid",
    fields: { name: "muse_name", type: "muse_phasetype", sequence: "muse_sequence", start: "muse_start", end: "muse_end", baselineStart: "muse_baselinestart", baselineEnd: "muse_baselineend", status: "muse_status" },
    lookups: { projectId: ["muse_ProjectId", "muse_projects"] } },
  projects: { table: "muse_projects", pk: "muse_projectid",
    fields: { name: "muse_name", type: "muse_projecttype", status: "muse_status", start: "muse_start", end: "muse_end", baselineStart: "muse_baselinestart", baselineEnd: "muse_baselineend", progress: "muse_progress", budget: "muse_budgetapproved", opening: "muse_opening", closing: "muse_closing" },
    lookups: { galleryId: ["muse_GalleryId", "muse_galleries"] } },
  gates: { table: "muse_gates", pk: "muse_gateid",
    fields: { name: "muse_name", label: "muse_label", due: "muse_scheduledate", status: "muse_gatestatus", readiness: "muse_readiness", decision: "muse_gatedecision", decisionDate: "muse_decisiondate", decisionBy: "muse_decisionby", forum: "muse_forum", criteriaNote: "muse_criterianote" },
    lookups: { projectId: ["muse_ProjectId", "muse_projects"], phaseId: ["muse_PhaseId", "muse_phases"] } },
  gateCriteria: { table: "muse_gatecriterions", pk: "muse_gatecriterionid",
    fields: { name: "muse_name", sequence: "muse_sequence", status: "muse_criterionstatus", evidence: "muse_evidence" },
    lookups: { gateId: ["muse_GateId", "muse_gates"] } },
  gateDecisions: { table: "muse_gatedecisionlogs", pk: "muse_gatedecisionlogid",
    fields: { name: "muse_name", decision: "muse_decision", date: "muse_decisiondate", by: "muse_decidedby", rationale: "muse_rationale" },
    lookups: { gateId: ["muse_GateId", "muse_gates"] } },
  raidItems: { table: "muse_raiditems", pk: "muse_raiditemid",
    fields: { name: "muse_name", type: "muse_raidtype", priority: "muse_priority", status: "muse_raidstatus", due: "muse_duedate", details: "muse_details", assignee: "muse_assignee" },
    lookups: { projectId: ["muse_ProjectId", "muse_projects"] } },
  expenses: { table: "muse_expenses", pk: "muse_expenseid",
    fields: { name: "muse_name", vendor: "muse_vendor", budgetLine: "muse_budgetline", amount: "muse_amount", date: "muse_expensedate", status: "muse_expensestatus", step: "muse_approvalstep", justification: "muse_justification", assignee: "muse_assignee", decisionDate: "muse_decisiondate", decisionBy: "muse_decisionby" },
    lookups: { projectId: ["muse_ProjectId", "muse_projects"] } },
  expenseLines: { table: "muse_expenselines", pk: "muse_expenselineid",
    fields: { name: "muse_name", amount: "muse_lineamount", date: "muse_expensedate", vendor: "muse_vendor", reference: "muse_reference", notes: "muse_notes", assignee: "muse_assignee" },
    lookups: { expenseId: ["muse_ExpenseId", "muse_expenses"] } },
  keyDates: { table: "muse_keydates", pk: "muse_keydateid",
    fields: { name: "muse_name", type: "muse_keydatetype", start: "muse_start", end: "muse_end" } },
  milestones: { table: "muse_milestones", pk: "muse_milestoneid",
    fields: { name: "muse_name", date: "muse_date", status: "muse_status" },
    lookups: { phaseId: ["muse_PhaseId", "muse_phases"] } },
  templates: { table: "muse_plantemplates", pk: "muse_plantemplateid",
    fields: { name: "muse_name", body: "muse_definition" } }
};

/** App record/patch -> Dataverse body. Cleared fields (null) are sent as null; unknown keys are dropped. */
export function toDataverse(collection, patch) {
  const m = WRITE_MAP[collection];
  if (!m) throw new Error("Unknown collection " + collection);
  const body = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (m.fields[k]) body[m.fields[k]] = v === "" ? null : v;
    else if (m.lookups && m.lookups[k]) {
      const [nav, set] = m.lookups[k];
      if (v === null || v === "") body[nav + "@odata.bind"] = null;
      else body[nav + "@odata.bind"] = "/" + set + "(" + v + ")";
    }
  }
  return body;
}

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
    id: id(r.muse_projectid), name: text(r.muse_name) ?? "(unnamed project)", galleryId: id(r._muse_galleryid_value), type: int(r.muse_projecttype),
    status: int(r.muse_status), start: date(r.muse_start), end: date(r.muse_end),
    baselineStart: date(r.muse_baselinestart), baselineEnd: date(r.muse_baselineend), progress: int(r.muse_progress),
    budget: int(r.muse_budgetapproved), opening: date(r.muse_opening), closing: date(r.muse_closing)
  })).filter((p) => galIds.has(p.galleryId));
  const prjIds = new Set(projects.map((p) => p.id));
  const phases = (raw.phases ?? []).map((r) => ({
    id: id(r.muse_phaseid), name: text(r.muse_name) ?? "(unnamed phase)", projectId: id(r._muse_projectid_value),
    type: int(r.muse_phasetype), sequence: int(r.muse_sequence), start: date(r.muse_start), end: date(r.muse_end),
    baselineStart: date(r.muse_baselinestart), baselineEnd: date(r.muse_baselineend), status: int(r.muse_status)
  })).filter((p) => prjIds.has(p.projectId));
  const phIds = new Set(phases.map((p) => p.id));
  const milestones = (raw.milestones ?? []).map((r) => ({
    id: id(r.muse_milestoneid), name: text(r.muse_name) ?? "(unnamed milestone)", phaseId: id(r._muse_phaseid_value),
    date: date(r.muse_date), status: int(r.muse_status)
  })).filter((m) => phIds.has(m.phaseId));
  const gates = (raw.gates ?? []).map((r) => ({
    id: id(r.muse_gateid), name: text(r.muse_name) ?? "(unnamed gate)", label: text(r.muse_label),
    projectId: id(r._muse_projectid_value), phaseId: phIds.has(id(r._muse_phaseid_value)) ? id(r._muse_phaseid_value) : undefined,
    due: date(r.muse_scheduledate), status: int(r.muse_gatestatus),
    readiness: int(r.muse_readiness), decision: int(r.muse_gatedecision), decisionDate: date(r.muse_decisiondate),
    decisionBy: text(r.muse_decisionby), forum: text(r.muse_forum), criteriaNote: text(r.muse_criterianote)
  })).filter((g) => prjIds.has(g.projectId)); // orphans only: an undated gate is a decision waiting for its date, and the app asks for one
  const gateIds = new Set(gates.map((g) => g.id));
  const gateCriteria = (raw.gateCriteria ?? []).map((r) => ({
    id: id(r.muse_gatecriterionid), name: text(r.muse_name) ?? "(unnamed requirement)", gateId: id(r._muse_gateid_value),
    sequence: int(r.muse_sequence), status: int(r.muse_criterionstatus), evidence: text(r.muse_evidence)
  })).filter((c) => gateIds.has(c.gateId));
  const gateDecisions = (raw.gateDecisions ?? []).map((r) => ({
    id: id(r.muse_gatedecisionlogid), name: text(r.muse_name) ?? "(decision)", gateId: id(r._muse_gateid_value),
    decision: int(r.muse_decision), date: date(r.muse_decisiondate), by: text(r.muse_decidedby), rationale: text(r.muse_rationale)
  })).filter((l) => gateIds.has(l.gateId));
  const raidItems = (raw.raidItems ?? []).map((r) => ({
    id: id(r.muse_raiditemid), name: text(r.muse_name) ?? "(untitled item)", projectId: id(r._muse_projectid_value),
    type: int(r.muse_raidtype), priority: int(r.muse_priority), status: int(r.muse_raidstatus),
    due: date(r.muse_duedate), details: text(r.muse_details), assignee: text(r.muse_assignee)
  })).filter((r) => prjIds.has(r.projectId));
  const expenses = (raw.expenses ?? []).map((r) => ({
    id: id(r.muse_expenseid), name: text(r.muse_name) ?? "(untitled expense)", projectId: id(r._muse_projectid_value),
    vendor: text(r.muse_vendor), budgetLine: int(r.muse_budgetline), amount: int(r.muse_amount), date: date(r.muse_expensedate),
    status: int(r.muse_expensestatus), step: int(r.muse_approvalstep), justification: text(r.muse_justification), assignee: text(r.muse_assignee),
    decisionDate: date(r.muse_decisiondate), decisionBy: text(r.muse_decisionby)
  })).filter((e) => prjIds.has(e.projectId));
  const expIds = new Set(expenses.map((e) => e.id));
  const expenseLines = (raw.expenseLines ?? []).map((r) => ({
    id: id(r.muse_expenselineid), name: text(r.muse_name) ?? "(untitled line)", expenseId: id(r._muse_expenseid_value),
    amount: int(r.muse_lineamount), date: date(r.muse_expensedate), vendor: text(r.muse_vendor),
    reference: text(r.muse_reference), notes: text(r.muse_notes), assignee: text(r.muse_assignee)
  })).filter((l) => expIds.has(l.expenseId));
  const keyDates = (raw.keyDates ?? []).map((r) => ({
    id: id(r.muse_keydateid), name: text(r.muse_name) ?? "(unnamed date)", type: int(r.muse_keydatetype),
    start: date(r.muse_start), end: date(r.muse_end)
  }));
  const templates = (raw.templates ?? []).map((r) => ({
    id: id(r.muse_plantemplateid), name: text(r.muse_name) ?? "(unnamed template)", body: text(r.muse_definition)
  }));
  const dropped = (raw.galleries?.length ?? 0) - galleries.length + (raw.phases?.length ?? 0) - phases.length +
    (raw.gateCriteria?.length ?? 0) - gateCriteria.length + (raw.gateDecisions?.length ?? 0) - gateDecisions.length + (raw.projects?.length ?? 0) - projects.length +
    (raw.gates?.length ?? 0) - gates.length + (raw.raidItems?.length ?? 0) - raidItems.length +
    (raw.expenses?.length ?? 0) - expenses.length + (raw.expenseLines?.length ?? 0) - expenseLines.length;
  return { locations, galleries, phases, milestones, projects, gates, gateCriteria, gateDecisions, raidItems, expenses, expenseLines, keyDates, templates, dropped };
}

/** Turn an SDK error (Error, PowerDataRuntimeHttpError, or plugin reject args) into one readable line. */
export function describeError(err) {
  const e = Array.isArray(err) ? err[0] : err;
  if (!e) return "unknown error";
  const status = e.status ?? e.statusCode ?? e.response?.status;
  const msg = e.message ?? e.error?.message ?? (typeof e === "string" ? e : JSON.stringify(e));
  if (status === 401 || status === 403) {
    return "access denied (" + status + ") — your account needs a security role with access to the muse_ tables";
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

/**
 * The environment's user directory (M365 systemusers): the list assignee pickers
 * choose from. Active interactive users only. If the systemusers data source isn't
 * wired yet the caller treats the failure as an empty directory, not an app error.
 */
export async function listSystemUsers(client, { timeoutMs = 30000 } = {}) {
  const q = {
    table: "systemusers",
    select: ["systemuserid", "fullname", "title", "isdisabled", "accessmode"],
    orderBy: ["fullname asc"]
  };
  const rows = await readAll(client, q, timeoutMs);
  return rows
    .filter((r) => !(r.isdisabled ?? false) && (r.accessmode ?? 0) === 0)
    .map((r) => ({ id: id(r.systemuserid), name: text(r.fullname) ?? "(unnamed user)", title: text(r.title) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Read every table in parallel and map them. */
export async function loadPortfolio(client, { timeoutMs = 90000 } = {}) {
  const keys = Object.keys(QUERIES);
  const results = await Promise.all(keys.map((k) => readAll(client, QUERIES[k], timeoutMs).catch((err) => {
    if (!OPTIONAL_TABLES.has(k)) throw err;
    console.warn("[gallery-portfolio] " + err.message + " — carrying on without " + QUERIES[k].table + " (deploy the schema to add it)");
    return [];
  })));
  const raw = Object.fromEntries(keys.map((k, i) => [k, results[i]]));
  return toPortfolio(raw);
}

async function write(what, promise, timeoutMs) {
  let res;
  try {
    res = await withTimeout(promise, timeoutMs, what);
  } catch (err) {
    throw new Error(what + " failed: " + describeError(err));
  }
  if (!res || res.success === false) throw new Error(what + " failed: " + describeError(res && res.error));
  return res;
}

/**
 * The app's data adapter (app/src/store.js contract) backed by Dataverse.
 * @param {{ retrieveMultipleRecordsAsync: Function, createRecordAsync: Function,
 *   updateRecordAsync: Function, deleteRecordAsync: Function }} client Power Apps SDK data client
 */
export function createDataverseAdapter(client, { timeoutMs = 90000, before } = {}) {
  const ready = async () => { if (before) await before(); };
  return {
    kind: "dataverse",
    label: "Live · Dataverse",
    async load() {
      await ready();
      const data = await loadPortfolio(client, { timeoutMs });
      if (data.dropped) console.warn("[gallery-portfolio] skipped " + data.dropped + " row(s) whose parent record is inactive or not readable");
      return data;
    },
    async create(collection, record) {
      await ready();
      const m = WRITE_MAP[collection];
      const res = await write("Creating the " + collection.replace(/s$/, ""), client.createRecordAsync(m.table, toDataverse(collection, record)), timeoutMs);
      const newId = res.data && (res.data[m.pk] ?? res.data.id);
      return newId ? { id: String(newId).toLowerCase() } : null;
    },
    async update(collection, recordId, patch) {
      await ready();
      const m = WRITE_MAP[collection];
      const body = toDataverse(collection, patch);
      if (!Object.keys(body).length) return;
      await write("Saving the " + collection.replace(/s$/, ""), client.updateRecordAsync(m.table, recordId, body), timeoutMs);
    },
    async remove(collection, recordId) {
      await ready();
      const m = WRITE_MAP[collection];
      await write("Deleting the " + collection.replace(/s$/, ""), client.deleteRecordAsync(m.table, recordId), timeoutMs);
    }
  };
}
