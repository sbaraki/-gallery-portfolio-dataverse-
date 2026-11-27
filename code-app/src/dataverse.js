/* Dataverse adapter for the code app. Reads every muse_ table through the Power Apps SDK data client
 * (native Dataverse, power.config.json databaseReferences["default.cds"]) as the signed-in user, maps rows
 * to the portfolio shape (domain/types.ts), and writes back through create/update/delete.
 *
 * One spec per table (TABLES) drives everything: the columns read, the row -> record mapping, the
 * record -> body mapping and how orphans are handled, so reads and writes can't drift apart. Column names
 * come from schema/model.json (tests check every one).
 *
 * Resilience: transient failures (throttling 429, 502/503/504, timeouts) are retried with backoff — reads
 * always, writes only on 429, when Dataverse guarantees nothing ran. Every row carries its modifiedon stamp
 * so the store can refuse to overwrite someone else's newer change (versions()).
 *
 * Pure apart from the injected client: Node tests drive it with a fake client. */

/* ------------------------------------------------------------------ table spec */

/** Column kinds: text (empty -> undefined), int/num (finite numbers), date (DateOnly "YYYY-MM-DD"). */
const text = (v) => (typeof v === "string" && v !== "" ? v : undefined);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const date = (v) => (typeof v === "string" && v.length >= 10 ? v.slice(0, 10) : undefined);
const id = (v) => (typeof v === "string" ? v.toLowerCase() : "");
const READ = { text, int: num, num, date };

/**
 * Per collection: entity (logical name; the key is <entity>id), entity set, sort order, the fallback name,
 * fields { appField: [column, kind] } (`name` is always muse_name), and lookups
 * { appField: [navigationProperty, parentCollection, orphan] } where orphan says what a row whose parent is
 * missing (inactive or unreadable) becomes: "drop" the row, "clear" the link, or "keep" it (parent not loaded).
 * Parents are listed before their children.
 */
export const TABLES = {
  locations: { entity: "muse_location", set: "muse_locations", order: ["muse_start asc", "muse_name asc"], unnamed: "(unnamed location)",
    fields: { code: ["muse_code", "text"], color: ["muse_colorhex", "text"], status: ["muse_status", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"], progress: ["muse_progress", "int"] } },
  galleries: { entity: "muse_gallery", set: "muse_galleries", order: ["muse_start asc", "muse_name asc"], unnamed: "(unnamed gallery)",
    fields: { status: ["muse_status", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"], baselineStart: ["muse_baselinestart", "date"], baselineEnd: ["muse_baselineend", "date"], progress: ["muse_progress", "int"] },
    lookups: { locationId: ["muse_LocationId", "locations", "drop"] } },
  projects: { entity: "muse_project", set: "muse_projects", order: ["muse_start asc", "muse_name asc"], unnamed: "(unnamed project)",
    fields: { type: ["muse_projecttype", "int"], status: ["muse_status", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"], baselineStart: ["muse_baselinestart", "date"], baselineEnd: ["muse_baselineend", "date"],
      progress: ["muse_progress", "int"], budget: ["muse_budgetapproved", "num"], opening: ["muse_opening", "date"], closing: ["muse_closing", "date"],
      libraryUrl: ["muse_documentlibraryurl", "text"], code: ["muse_projectcode", "text"] },
    lookups: { galleryId: ["muse_GalleryId", "galleries", "drop"] },
    // The SharePoint library link (backlog 2.1) and the project code: an environment whose schema predates them still loads.
    optional: ["libraryUrl", "code"] },
  phases: { entity: "muse_phase", set: "muse_phases", order: ["muse_sequence asc", "muse_start asc"], unnamed: "(unnamed phase)",
    fields: { type: ["muse_phasetype", "int"], sequence: ["muse_sequence", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"], baselineStart: ["muse_baselinestart", "date"], baselineEnd: ["muse_baselineend", "date"], status: ["muse_status", "int"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"] } },
  milestones: { entity: "muse_milestone", set: "muse_milestones", order: ["muse_date asc", "muse_name asc"], unnamed: "(unnamed milestone)",
    fields: { date: ["muse_date", "date"], status: ["muse_status", "int"], assignee: ["muse_assignee", "text"] },
    lookups: { phaseId: ["muse_PhaseId", "phases", "drop"] } },
  // An undated gate on a live project is kept: it is a decision waiting for its date, and the app asks for one.
  gates: { entity: "muse_gate", set: "muse_gates", order: ["muse_scheduledate asc", "muse_name asc"], unnamed: "(unnamed gate)",
    fields: { label: ["muse_label", "text"], due: ["muse_scheduledate", "date"], status: ["muse_gatestatus", "int"], readiness: ["muse_readiness", "int"], decision: ["muse_gatedecision", "int"],
      decisionDate: ["muse_decisiondate", "date"], decisionBy: ["muse_decisionby", "text"], forum: ["muse_forum", "text"], criteriaNote: ["muse_criterianote", "text"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"], phaseId: ["muse_PhaseId", "phases", "clear"] } },
  gateCriteria: { entity: "muse_gatecriterion", set: "muse_gatecriterions", order: ["muse_sequence asc", "muse_name asc"], unnamed: "(unnamed requirement)",
    fields: { sequence: ["muse_sequence", "int"], status: ["muse_criterionstatus", "int"], evidence: ["muse_evidence", "text"], assignee: ["muse_assignee", "text"],
      description: ["muse_description", "text"], documentUrl: ["muse_documenturl", "text"], submittedOn: ["muse_submittedon", "date"], submittedBy: ["muse_submittedby", "text"],
      reviewedOn: ["muse_reviewedon", "date"], reviewedBy: ["muse_reviewedby", "text"] },
    lookups: { gateId: ["muse_GateId", "gates", "drop"] },
    // Requirements as deliverables (2026-11-25): an environment whose schema predates them still loads.
    optional: ["description", "documentUrl", "submittedOn", "submittedBy", "reviewedOn", "reviewedBy"] },
  /** What a requirement's deliverable must include: the reviewer checks each one (domain/requirements.ts). */
  acceptanceCriteria: { entity: "muse_requirementcriterion", set: "muse_requirementcriterions", order: ["muse_sequence asc", "muse_name asc"], unnamed: "(unnamed checklist item)",
    fields: { sequence: ["muse_sequence", "int"], status: ["muse_checkstatus", "int"], note: ["muse_note", "text"], documentUrl: ["muse_documenturl", "text"] },
    lookups: { requirementId: ["muse_RequirementId", "gateCriteria", "drop"] },
    // Reference links on checklist items (2026-11-25): an environment whose schema predates them still loads.
    optional: ["documentUrl"] },
  gateDecisions: { entity: "muse_gatedecisionlog", set: "muse_gatedecisionlogs", order: ["muse_decisiondate asc", "createdon asc"], unnamed: "(decision)",
    fields: { decision: ["muse_decision", "int"], date: ["muse_decisiondate", "date"], by: ["muse_decidedby", "text"], rationale: ["muse_rationale", "text"] },
    lookups: { gateId: ["muse_GateId", "gates", "drop"] } },
  raidItems: { entity: "muse_raiditem", set: "muse_raiditems", order: ["muse_duedate asc", "muse_name asc"], unnamed: "(untitled item)",
    fields: { type: ["muse_raidtype", "int"], priority: ["muse_priority", "int"], status: ["muse_raidstatus", "int"], due: ["muse_duedate", "date"], details: ["muse_details", "text"], assignee: ["muse_assignee", "text"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"] } },
  expenses: { entity: "muse_expense", set: "muse_expenses", order: ["muse_expensedate asc", "muse_name asc"], unnamed: "(untitled expense)",
    fields: { vendor: ["muse_vendor", "text"], budgetLine: ["muse_budgetline", "int"], amount: ["muse_amount", "num"], date: ["muse_expensedate", "date"], status: ["muse_expensestatus", "int"], step: ["muse_approvalstep", "int"],
      justification: ["muse_justification", "text"], assignee: ["muse_assignee", "text"], decisionDate: ["muse_decisiondate", "date"], decisionBy: ["muse_decisionby", "text"],
      paymentMethod: ["muse_paymentmethod", "int"], sourceOfFunds: ["muse_sourceoffunds", "text"], approvedOn: ["muse_approvedon", "text"],
      budgetReference: ["muse_budgetreference", "text"], decisionNote: ["muse_decisionnote", "text"], approvalCc: ["muse_approvalcc", "text"],
      recordStatus: ["muse_approvalrecordstatus", "int"], recordSentAt: ["muse_recordsentat", "text"], fiscalYear: ["muse_fiscalyear", "int"],
      sentToEoAt: ["muse_senttoeoat", "text"], eoReplyId: ["muse_eoreplyid", "text"], recordedBy: ["muse_recordedby", "text"],
      eoReplyAt: ["muse_eoreplyat", "text"], eoReplyFrom: ["muse_eoreplyfrom", "text"], eoReplyText: ["muse_eoreplytext", "text"],
      reference: ["muse_requestreference", "text"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"], ownerId: ["muse_SpendOwner", null, "keep"], requestedById: ["muse_RequestedBy", null, "keep"], approvedById: ["muse_ApprovedBy", null, "keep"] },
    /** When the row was created: the day the request was first submitted, for the approval record. */
    created: "submittedOn",
    // The approval template's columns (docs/backlog.md 1.2): an environment whose schema predates them still loads.
    optional: ["paymentMethod", "sourceOfFunds", "approvedOn", "budgetReference", "decisionNote", "approvalCc", "recordStatus", "recordSentAt", "ownerId", "requestedById", "approvedById", "fiscalYear",
      "sentToEoAt", "eoReplyId", "recordedBy", "reference", "eoReplyAt", "eoReplyFrom", "eoReplyText"] },
  expenseLines: { entity: "muse_expenseline", set: "muse_expenselines", order: ["muse_expensedate asc", "muse_name asc"], unnamed: "(untitled line)",
    fields: { amount: ["muse_lineamount", "num"], date: ["muse_expensedate", "date"], vendor: ["muse_vendor", "text"], reference: ["muse_reference", "text"], notes: ["muse_notes", "text"], assignee: ["muse_assignee", "text"],
      fiscalYear: ["muse_fiscalyear", "int"] },
    lookups: { expenseId: ["muse_ExpenseId", "expenses", "drop"] },
    // The fiscal year (2026-11-21): an environment whose schema predates it still loads.
    optional: ["fiscalYear"] },
  keyDates: { entity: "muse_keydate", set: "muse_keydates", order: ["muse_start asc", "muse_name asc"], unnamed: "(unnamed date)",
    fields: { type: ["muse_keydatetype", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"] } },
  templates: { entity: "muse_plantemplate", set: "muse_plantemplates", order: ["muse_name asc"], unnamed: "(unnamed template)",
    fields: { body: ["muse_definition", "text"] } },
  /** Who is assigned to which project: members edit only their projects' work. */
  projectMembers: { entity: "muse_projectmember", set: "muse_projectmembers", order: ["muse_name asc"], unnamed: "(unnamed person)",
    fields: {},
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"], userId: ["muse_UserId", null, "keep"] } },
  /** App settings by key (muse_name), e.g. the EO's address for spending approvals (domain/emailApproval.ts). */
  settings: { entity: "muse_setting", set: "muse_settings", order: ["muse_name asc"], unnamed: "(unnamed setting)",
    fields: { value: ["muse_value", "text"] } }
};

/** Tables added after the first deployment: an environment whose schema predates them still loads, without them. */
export const OPTIONAL_TABLES = new Set(["keyDates", "milestones", "templates", "projectMembers", "settings", "acceptanceCriteria"]);

/** Readable only by admins (schema/security.json adminProbeTable): whether this user can read it decides Admin vs Member. */
export const ADMIN_PROBE = "templates";

const lookupColumn = (nav) => "_" + nav.toLowerCase() + "_value";
const pkOf = (t) => t.entity + "id";
const setOf = (parent) => (parent ? TABLES[parent].set : "systemusers");

/** The columns one table reads, leaving out the app fields in `skip` (columns the environment doesn't have yet). */
function selectOf(t, skip = new Set()) {
  return [pkOf(t), "muse_name",
    ...Object.entries(t.fields).filter(([f]) => !skip.has(f)).map(([, [c]]) => c),
    ...Object.entries(t.lookups ?? {}).filter(([f]) => !skip.has(f)).map(([, [nav]]) => lookupColumn(nav)),
    ...(t.created ? ["createdon"] : []), "modifiedon"];
}

/** One query per table: the key first, then every mapped column, then lookups and the change stamps. */
export const QUERIES = Object.fromEntries(Object.entries(TABLES).map(([k, t]) => [k, { table: t.set, select: selectOf(t), orderBy: t.order }]));

/** App field -> Dataverse column, per collection; lookups bind through the navigation property to the parent's entity set. */
export const WRITE_MAP = Object.fromEntries(Object.entries(TABLES).map(([k, t]) => [k, {
  table: t.set, pk: pkOf(t),
  fields: { name: "muse_name", ...Object.fromEntries(Object.entries(t.fields).map(([f, [c]]) => [f, c])) },
  ...(t.lookups ? { lookups: Object.fromEntries(Object.entries(t.lookups).map(([f, [nav, parent]]) => [f, [nav, setOf(parent)]])) } : {})
}]));

/** dataSourcesInfo for getClient(): keyed by entity set, as `pa app add data-source` generates. */
export const DATA_SOURCES_INFO = Object.fromEntries([
  ...Object.values(TABLES).map((t) => [t.set, { tableId: "", version: "", primaryKey: pkOf(t), dataSourceType: "Dataverse", apis: {} }]),
  /** The environment's own user directory (M365), for assignee pickers and assigning people to projects. */
  ["systemusers", { tableId: "", version: "", primaryKey: "systemuserid", dataSourceType: "Dataverse", apis: {} }]
]);

/** App record/patch -> Dataverse body. Cleared fields (null or "") are sent as null; unknown keys are dropped, and so
 *  are fields in `skip` (columns this environment doesn't have yet). */
export function toDataverse(collection, patch, skip) {
  const m = WRITE_MAP[collection];
  if (!m) throw new Error("Unknown collection " + collection);
  const body = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || skip?.has(k)) continue;
    if (m.fields[k]) body[m.fields[k]] = v === "" ? null : v;
    else if (m.lookups && m.lookups[k]) {
      const [nav, set] = m.lookups[k];
      body[nav + "@odata.bind"] = v === null || v === "" ? null : "/" + set + "(" + v + ")";
    }
  }
  return body;
}

/** Map raw Dataverse rows (per collection) to the portfolio. Orphans are dropped or unlinked per the spec;
 *  `versions` holds each row's modifiedon stamp ({ collection: { id: stamp } }) for conflict checks. */
export function toPortfolio(raw) {
  const out = { dropped: 0, versions: {} };
  const kept = {};
  for (const [k, t] of Object.entries(TABLES)) {
    const list = [];
    const stamps = {};
    for (const r of raw[k] ?? []) {
      const rec = { id: id(r[pkOf(t)]), name: text(r.muse_name) ?? t.unnamed };
      for (const [f, [c, kind]] of Object.entries(t.fields)) rec[f] = READ[kind](r[c]);
      let orphan = false;
      for (const [f, [nav, parent, mode]] of Object.entries(t.lookups ?? {})) {
        const v = id(r[lookupColumn(nav)]);
        const known = !parent || kept[parent].has(v);
        if (mode === "drop" && !known) orphan = true;
        rec[f] = v && known ? v : undefined;
      }
      if (orphan) { out.dropped++; continue; }
      if (t.created) rec[t.created] = date(r.createdon);
      if (typeof r.modifiedon === "string") stamps[rec.id] = r.modifiedon;
      list.push(rec);
    }
    out[k] = list;
    out.versions[k] = stamps;
    kept[k] = new Set(list.map((x) => x.id));
  }
  return out;
}

/* ------------------------------------------------------------------ errors, timeouts, retries */

const first = (err) => (Array.isArray(err) ? err[0] : err);
const statusOf = (err) => { const e = first(err); return e?.status ?? e?.statusCode ?? e?.response?.status; };

/** Dataverse's "missing privilege" errors, however the host reports them. */
/** Dataverse takes a file's name in an HTTP header, which only carries plain characters: "–" or "·" fail the upload.
 *  Dashes and dots become "-", accents are dropped, anything else outside printable ASCII goes. */
export function storedFileName(name) {
  return String(name)
    .replace(/[‐-―−·•]/g, "-")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ").trim() || "file";
}

export function isAccessDenied(err) {
  const e = first(err);
  const s = statusOf(err);
  const msg = String(e?.message ?? e?.error?.message ?? "");
  return s === 401 || s === 403 || /prv(Read|Write|Create|Delete|Append)|missing .*privilege|0x80040220|-2147220960/i.test(msg);
}

/** Turn an SDK error (Error, PowerDataRuntimeHttpError, or plugin reject args) into one readable line. */
export function describeError(err) {
  const e = first(err);
  if (!e) return "unknown error";
  const status = statusOf(err);
  if (isAccessDenied(err)) return "access denied" + (status ? " (" + status + ")" : "") + " — your Exhibitions Roadmap role doesn't allow this";
  if (status === 429) return "Dataverse is busy (too many requests) — try again in a minute";
  const msg = e.message ?? e.error?.message ?? (typeof e === "string" ? e : JSON.stringify(e));
  return (status ? "HTTP " + status + ": " : "") + msg;
}

/** Wraps a promise with a timeout so a missing host bridge can't hang the UI forever. */
export function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(what + " timed out after " + Math.round(ms / 1000) + "s"), { timeout: true })), ms); })
  ]);
}

const TRANSIENT = new Set([429, 502, 503, 504]);
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Run one SDK call, retrying only what is safe to retry: reads on throttling, gateway errors and timeouts;
 * writes only on 429 (service protection refuses a request before running it). A failed result
 * ({ success: false }) and a throw share one path. The final error says what failed and why.
 */
async function call(fn, { what, timeoutMs, write = false, retries = 3, sleep = realSleep }) {
  for (let attempt = 0; ; attempt++) {
    let err;
    try {
      const res = await withTimeout(Promise.resolve().then(fn), timeoutMs, what);
      if (res && res.success !== false) return res;
      err = res ? res.error ?? new Error("no details") : new Error("no response");
    } catch (e) { err = e; }
    const status = statusOf(err);
    const retryable = write ? status === 429 : TRANSIENT.has(status) || err?.timeout === true;
    if (!retryable || attempt >= retries) {
      const e = new Error(what + " failed: " + (err?.timeout ? err.message : describeError(err)));
      e.status = status;
      e.accessDenied = isAccessDenied(err);
      if (err?.timeout && !write) e.hint = "if Power Apps asked you to allow access to Microsoft Dataverse, choose Allow, then press Try again.";
      throw e;
    }
    const retryAfter = Number(first(err)?.retryAfter);
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt);
  }
}

/* ------------------------------------------------------------------ reads */

const ACTIVE = "statecode eq 0";
const MAX_PAGES = 200;

async function readAll(client, q, opts) {
  const rows = [];
  let nextLink;
  for (let page = 0; page < MAX_PAGES; page++) {
    const o = nextLink ? { nextLink } : { select: q.select, filter: q.filter ?? ACTIVE, orderBy: q.orderBy, ...(q.top ? { top: q.top } : {}) };
    const res = await call(() => client.retrieveMultipleRecordsAsync(q.table, o), { what: "Reading " + q.table, ...opts });
    rows.push(...(res.data ?? []));
    nextLink = res.nextLink;
    if (!nextLink || q.top) return rows;
  }
  // Never show part of a table as if it were all of it.
  throw new Error("Reading " + q.table + " stopped after " + MAX_PAGES + " pages: too many rows to load at once.");
}

/**
 * The environment's user directory (M365 systemusers): who can be assigned. Active interactive users only.
 * If the systemusers data source isn't wired the caller treats the failure as an empty directory.
 */
export async function listSystemUsers(client, { timeoutMs = 30000, sleep } = {}) {
  const q = { table: "systemusers", select: ["systemuserid", "fullname", "title", "internalemailaddress", "isdisabled", "accessmode", "azureactivedirectoryobjectid"], orderBy: ["fullname asc"], filter: "isdisabled eq false" };
  const rows = await readAll(client, q, { timeoutMs, sleep });
  return rows
    .filter((r) => !(r.isdisabled ?? false) && (r.accessmode ?? 0) === 0)
    .map((r) => ({ id: id(r.systemuserid), name: text(r.fullname) ?? "(unnamed user)", title: text(r.title), email: text(r.internalemailaddress), objectId: id(r.azureactivedirectoryobjectid) || undefined }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Read every table in parallel and map them. `missing` lists, per collection, the optional fields this environment
 *  doesn't have yet: a table with newer columns that fails to read is read again without them. */
export async function loadPortfolio(client, { timeoutMs = 90000, sleep } = {}) {
  const keys = Object.keys(QUERIES);
  const missing = {};
  const skippedTables = [];
  const read = (k) => readAll(client, QUERIES[k], { timeoutMs, sleep }).catch((err) => {
    const optional = TABLES[k].optional;
    if (!optional?.length || err.accessDenied) throw err;
    const skip = new Set(optional);
    return readAll(client, { ...QUERIES[k], select: selectOf(TABLES[k], skip) }, { timeoutMs, sleep }).then((rows) => {
      missing[k] = skip;
      console.warn("[gallery-portfolio] " + QUERIES[k].table + ": reading without its newer columns (deploy the schema to add them)");
      return rows;
    }, () => { throw err; });
  });
  const results = await Promise.all(keys.map((k) => read(k).catch((err) => {
    if (!OPTIONAL_TABLES.has(k)) throw err;
    // Admin-only and not-yet-deployed tables both land here; neither stops the portfolio loading.
    if (!err.accessDenied) {
      skippedTables.push(k);
      console.warn("[gallery-portfolio] " + err.message + " — carrying on without " + QUERIES[k].table + " (deploy the schema to add it)");
    }
    return [];
  })));
  return Object.assign(toPortfolio(Object.fromEntries(keys.map((k, i) => [k, results[i]]))), { missing, skippedTables });
}

/**
 * Is the signed-in user an admin? Dataverse decides, not the app: only the Admin role (and system
 * administrators) can read the probe table. "member" on access denied; any other failure throws (the
 * caller keeps the safer Member view).
 */
export async function probeRole(client, { timeoutMs = 30000, sleep } = {}) {
  const t = TABLES[ADMIN_PROBE];
  try {
    await readAll(client, { table: t.set, select: [pkOf(t)], orderBy: [], top: 1 }, { timeoutMs, sleep });
    return "admin";
  } catch (e) {
    if (e.accessDenied) return "member";
    throw e;
  }
}

/** Current modifiedon stamps for some rows ({ id: stamp }); a row missing from the answer was deleted. */
export async function readVersions(client, collection, ids, { timeoutMs = 30000, sleep } = {}) {
  const t = TABLES[collection];
  if (!t) throw new Error("Unknown collection " + collection);
  const out = {};
  for (let i = 0; i < ids.length; i += 15) {
    const filter = ids.slice(i, i + 15).map((x) => pkOf(t) + " eq " + x).join(" or ");
    // Deactivated rows still count as present: what matters is whether the row changed underneath us.
    const rows = await readAll(client, { table: t.set, select: [pkOf(t), "modifiedon"], orderBy: [], filter }, { timeoutMs, sleep });
    for (const r of rows) out[id(r[pkOf(t)])] = r.modifiedon;
  }
  return out;
}

/* ------------------------------------------------------------------ adapter */

/**
 * The app's data adapter backed by Dataverse.
 * @param {{ retrieveMultipleRecordsAsync: Function, createRecordAsync: Function,
 *   updateRecordAsync: Function, deleteRecordAsync: Function }} client Power Apps SDK data client
 */
export function createDataverseAdapter(client, { timeoutMs = 90000, before, sleep } = {}) {
  const ready = async () => { if (before) await before(); };
  /** Columns the last load found missing: writes leave them out rather than fail. */
  let missing = {};
  /** "gateCriteria" -> "gate criteria", "projects" -> "project" for messages. */
  // Said in people's words: a requirement's checklist item, not its table's name.
  const NOUNS = { acceptanceCriteria: "checklist item", gateCriteria: "requirement" };
  const noun = (collection) => NOUNS[collection] ?? collection.replace(/ies$/, "y").replace(/s$/, "").replace(/([A-Z])/g, " $1").toLowerCase();
  return {
    kind: "dataverse",
    label: "Live · Dataverse",
    async load() {
      await ready();
      const data = await loadPortfolio(client, { timeoutMs, sleep });
      missing = data.missing;
      if (data.dropped) console.warn("[gallery-portfolio] skipped " + data.dropped + " row(s) whose parent record is inactive or not readable");
      return data;
    },
    async create(collection, record) {
      await ready();
      const m = WRITE_MAP[collection];
      const res = await call(() => client.createRecordAsync(m.table, toDataverse(collection, record, missing[collection])), { what: "Creating the " + noun(collection), timeoutMs, write: true, sleep });
      const newId = res.data && (res.data[m.pk] ?? res.data.id);
      return newId ? { id: String(newId).toLowerCase() } : null;
    },
    async update(collection, recordId, patch) {
      await ready();
      const m = WRITE_MAP[collection];
      const body = toDataverse(collection, patch, missing[collection]);
      if (!Object.keys(body).length) return;
      await call(() => client.updateRecordAsync(m.table, recordId, body), { what: "Saving the " + noun(collection), timeoutMs, write: true, sleep });
    },
    async remove(collection, recordId) {
      await ready();
      const m = WRITE_MAP[collection];
      await call(() => client.deleteRecordAsync(m.table, recordId), { what: "Deleting the " + noun(collection), timeoutMs, write: true, sleep });
    },
    async versions(collection, ids) {
      await ready();
      return ids.length ? readVersions(client, collection, ids, { timeoutMs, sleep }) : {};
    },
    hasField(collection, field) {
      return !missing[collection]?.has(field);
    },
    async saveFile(collection, recordId, column, fileName, data) {
      await ready();
      if (!client.uploadFileToRecord) throw new Error("This version of Power Apps can't save files.");
      const stored = storedFileName(fileName);
      await call(() => client.uploadFileToRecord(WRITE_MAP[collection].table, recordId, column, stored, data), { what: "Saving the file", timeoutMs, write: true, sleep });
    },
    async readFile(collection, recordId, column) {
      await ready();
      if (!client.downloadFileFromRecord) throw new Error("This version of Power Apps can't read files.");
      try {
        const res = await call(() => client.downloadFileFromRecord(WRITE_MAP[collection].table, recordId, column), { what: "Reading the file", timeoutMs, sleep });
        const d = res.data;
        return d instanceof Uint8Array && d.length ? d : d instanceof ArrayBuffer && d.byteLength ? new Uint8Array(d) : undefined;
      } catch (e) {
        if (e.status === 404) return undefined; // an empty file column
        throw e;
      }
    }
  };
}
