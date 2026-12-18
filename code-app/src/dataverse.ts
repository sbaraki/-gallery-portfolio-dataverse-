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

import { PROJECT_ROLE_LABEL, roleValueOf } from "./domain/choices.ts";
import type { Collection, Portfolio, User } from "./domain/types.ts";

/** The Power Apps SDK data client, as the adapter calls it. Results are checked loosely here; the SDK's shapes vary by host version. */
export interface SdkClient {
  retrieveMultipleRecordsAsync(table: string, opts: unknown): Promise<unknown>;
  createRecordAsync(table: string, body: unknown): Promise<unknown>;
  updateRecordAsync(table: string, id: string, body: unknown): Promise<unknown>;
  deleteRecordAsync(table: string, id: string): Promise<unknown>;
  /** File columns (the approval record PDF). */
  uploadFileToRecord?(table: string, id: string, column: string, fileName: string, data: Uint8Array): Promise<unknown>;
  downloadFileFromRecord?(table: string, id: string, column: string): Promise<unknown>;
}

/** modifiedon stamps per collection and row id. */
export type Versions = Partial<Record<Collection, Record<string, string>>>;
/** Per collection (by key), the optional app fields this environment's schema doesn't have yet. */
export type Missing = Record<string, Set<string>>;
/** How the SDK surfaces an error, whichever wrapper it arrives in. */
interface SdkError { status?: number; statusCode?: number; response?: { status?: number }; message?: string; error?: { message?: string }; retryAfter?: number }
type Opts = { timeoutMs?: number; sleep?: (ms: number) => Promise<void> };

/** One spec per collection: logical name, entity set, order, fields [column, kind], lookups [nav, parent, orphan rule],
 *  the optional fields an older schema may lack, and the app field fed by createdon. */
export interface TableSpec {
  entity: string; set: string; order: string[]; unnamed: string;
  fields: Record<string, [string, "text" | "int" | "num" | "date" | "datetime" | "role" | "bool"]>;
  lookups?: Record<string, [string, Collection | null, "drop" | "clear" | "keep"]>;
  optional?: string[];
  created?: string;
  createdFull?: boolean;
}

/** What one SDK call answers (success or a checked failure). */
interface CallResult { success?: boolean; data?: unknown; nextLink?: string; error?: unknown }
/** One read query as the SDK takes it. */
interface Query { table: string; select: string[]; orderBy: string[]; filter?: string; top?: number }

/** What the app writes through: one adapter behind live Dataverse and the sample. */
export interface DataAdapter {
  kind: string;
  label: string;
  load(): Promise<Portfolio & { dropped?: number; versions?: Versions; missing?: Missing }>;
  create(collection: string, record: Record<string, unknown>): Promise<{ id: string } | null>;
  update(collection: string, id: string, patch: Record<string, unknown>): Promise<void>;
  remove(collection: string, id: string): Promise<void>;
  /** Re-create a row a failed change deleted, under its ORIGINAL id so every reference to it stays valid.
   *  Returns the id it was restored under, or throws (a host that won't reuse the id fails loudly, never silently). */
  restore(collection: string, record: Record<string, unknown>): Promise<{ id: string }>;
  /** Current change stamps for some rows (live only); a row missing from the answer was deleted. */
  versions?(collection: Collection, ids: string[]): Promise<Record<string, string>>;
  /** A file column on one row (live only): save replaces it, read gives undefined when it is empty. */
  saveFile?(collection: Collection, id: string, column: string, fileName: string, data: Uint8Array): Promise<void>;
  readFile?(collection: Collection, id: string, column: string): Promise<Uint8Array | undefined>;
  /** Whether this environment has a field's column (false for an optional column the schema doesn't have yet). */
  hasField?(collection: Collection, field: string): boolean;
}

export type Loaded = Portfolio & { dropped: number; versions: Versions };

/** How one app collection maps to its Dataverse table: columns, primary key, and FK lookups
 *  (app field -> [navigation property, parent entity set]). */
export interface WriteMapEntry {
  table: string;
  pk: string;
  fields: Record<string, string>;
  lookups?: Record<string, [string, string]>;
}

/* ------------------------------------------------------------------ table spec */

/** Column kinds: text (empty -> undefined), int/num (finite numbers), date (DateOnly "YYYY-MM-DD"). */
const text = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const date = (v: unknown) => (typeof v === "string" && v.length >= 10 ? v.slice(0, 10) : undefined);
const datetime = (v: unknown) => text(v);
const id = (v: unknown): string => (typeof v === "string" ? v.toLowerCase() : "");
const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const role = (v: unknown) => (typeof v === "number" ? PROJECT_ROLE_LABEL[v] : text(v));
const READ: Record<"text" | "int" | "num" | "date" | "datetime" | "role" | "bool", (v: unknown) => unknown> = { text, int: num, num, date, datetime, role, bool };

/**
 * Per collection: entity (logical name; the key is <entity>id), entity set, sort order, the fallback name,
 * fields { appField: [column, kind] } (`name` is always muse_name), and lookups
 * { appField: [navigationProperty, parentCollection, orphan] } where orphan says what a row whose parent is
 * missing (inactive or unreadable) becomes: "drop" the row, "clear" the link, or "keep" it (parent not loaded).
 * Parents are listed before their children.
 */
export const TABLES: Record<Collection, TableSpec> = {
  locations: { entity: "muse_location", set: "muse_locations", order: ["muse_start asc", "muse_name asc"], unnamed: "(unnamed location)",
    fields: { code: ["muse_code", "text"], color: ["muse_colorhex", "text"], status: ["muse_status", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"], progress: ["muse_progress", "int"] } },
  galleries: { entity: "muse_gallery", set: "muse_galleries", order: ["muse_start asc", "muse_name asc"], unnamed: "(unnamed gallery)",
    fields: { status: ["muse_status", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"], baselineStart: ["muse_baselinestart", "date"], baselineEnd: ["muse_baselineend", "date"], progress: ["muse_progress", "int"] },
    lookups: { locationId: ["muse_LocationId", "locations", "drop"] } },
  projects: { entity: "muse_project", set: "muse_projects", order: ["muse_start asc", "muse_name asc"], unnamed: "(unnamed project)",
    fields: { type: ["muse_projecttype", "int"], status: ["muse_status", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"], baselineStart: ["muse_baselinestart", "date"], baselineEnd: ["muse_baselineend", "date"],
      progress: ["muse_progress", "int"], budget: ["muse_budgetapproved", "num"], opening: ["muse_opening", "date"], closing: ["muse_closing", "date"],
      libraryUrl: ["muse_documentlibraryurl", "text"], code: ["muse_projectcode", "text"],
      budgetAllocations: ["muse_budgetallocations", "text"] },
    lookups: { galleryId: ["muse_GalleryId", "galleries", "drop"] },
    // Additive columns: an environment whose schema predates them still loads.
    optional: ["libraryUrl", "code", "budgetAllocations"] },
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
  gateCriteria: { entity: "muse_gatecriterion", set: "muse_gatecriterions", order: ["muse_sequence asc", "muse_name asc"], unnamed: "(unnamed checklist item)",
    fields: { sequence: ["muse_sequence", "int"], status: ["muse_criterionstatus", "int"], evidence: ["muse_evidence", "text"], assignee: ["muse_assignee", "text"],
      description: ["muse_description", "text"], documentUrl: ["muse_documenturl", "text"], submittedOn: ["muse_submittedon", "date"], submittedBy: ["muse_submittedby", "text"],
      reviewedOn: ["muse_reviewedon", "date"], reviewedBy: ["muse_reviewedby", "text"],
      due: ["muse_duedate", "date"], category: ["muse_category", "text"], waitingOnExternal: ["muse_waitingonexternal", "bool"],
      code: ["muse_itemcode", "text"], buildRoute: ["muse_buildroute", "int"], estimate: ["muse_estimate", "num"], targetFy: ["muse_targetfy", "int"],
      budgetLine: ["muse_budgetline", "int"], deliverableStatus: ["muse_deliverablestatus", "int"] },
    lookups: { gateId: ["muse_GateId", "gates", "drop"] },
    // Additive columns: an environment whose schema predates them still loads.
    optional: ["description", "documentUrl", "submittedOn", "submittedBy", "reviewedOn", "reviewedBy", "due", "category", "waitingOnExternal", "code", "buildRoute", "estimate", "targetFy", "budgetLine", "deliverableStatus"] },
  /** Subtasks under a Scope deliverable (muse_requirementcriterion): checkbox, task, assignee, due, optional phase tag. */
  acceptanceCriteria: { entity: "muse_requirementcriterion", set: "muse_requirementcriterions", order: ["muse_sequence asc", "muse_name asc"], unnamed: "(unnamed subtask)",
    fields: { sequence: ["muse_sequence", "int"], status: ["muse_checkstatus", "int"], note: ["muse_note", "text"], documentUrl: ["muse_documenturl", "text"],
      assignee: ["muse_assignee", "text"], due: ["muse_duedate", "date"] },
    lookups: { requirementId: ["muse_RequirementId", "gateCriteria", "drop"], phaseId: ["muse_PhaseId", "phases", "clear"] },
    // Additive columns: an environment whose schema predates them still loads.
    optional: ["documentUrl", "assignee", "due", "phaseId"] },
  gateDecisions: { entity: "muse_gatedecisionlog", set: "muse_gatedecisionlogs", order: ["muse_decisiondate asc", "createdon asc"], unnamed: "(decision)",
    fields: { decision: ["muse_decision", "int"], date: ["muse_decisiondate", "date"], by: ["muse_decidedby", "text"], rationale: ["muse_rationale", "text"] },
    lookups: { gateId: ["muse_GateId", "gates", "drop"] } },
  raidItems: { entity: "muse_raiditem", set: "muse_raiditems", order: ["muse_duedate asc", "muse_name asc"], unnamed: "(untitled item)",
    fields: { type: ["muse_raidtype", "int"], priority: ["muse_priority", "int"], status: ["muse_raidstatus", "int"], due: ["muse_duedate", "date"], details: ["muse_details", "text"], assignee: ["muse_assignee", "text"],
      waitingOnExternal: ["muse_waitingonexternal", "bool"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"], criterionId: ["muse_CriterionId", "gateCriteria", "clear"] },
    optional: ["waitingOnExternal", "criterionId"] },
  expenses: { entity: "muse_expense", set: "muse_expenses", order: ["muse_expensedate asc", "muse_name asc"], unnamed: "(untitled expense)",
    fields: { vendor: ["muse_vendor", "text"], budgetLine: ["muse_budgetline", "int"], amount: ["muse_amount", "num"], date: ["muse_expensedate", "date"], status: ["muse_expensestatus", "int"], step: ["muse_approvalstep", "int"],
      justification: ["muse_justification", "text"], assignee: ["muse_assignee", "text"], decisionDate: ["muse_decisiondate", "date"], decisionBy: ["muse_decisionby", "text"],
      paymentMethod: ["muse_paymentmethod", "int"], sourceOfFunds: ["muse_sourceoffunds", "text"], approvedOn: ["muse_approvedon", "text"],
      budgetReference: ["muse_budgetreference", "text"], decisionNote: ["muse_decisionnote", "text"], approvalCc: ["muse_approvalcc", "text"],
      fiscalYear: ["muse_fiscalyear", "int"],
      sentToEoAt: ["muse_senttoeoat", "text"], recordedBy: ["muse_recordedby", "text"],
      approvalFileName: ["muse_eoapprovalname", "text"],
      reference: ["muse_requestreference", "text"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"], ownerId: ["muse_SpendOwner", null, "keep"], requestedById: ["muse_RequestedBy", null, "keep"], approvedById: ["muse_ApprovedBy", null, "keep"], criterionId: ["muse_CriterionId", "gateCriteria", "clear"] },
    /** When the row was created: the day the request was first submitted, for the approval record. */
    created: "submittedOn",
    // The approval template's columns : an environment whose schema predates them still loads.
    optional: ["paymentMethod", "sourceOfFunds", "approvedOn", "budgetReference", "decisionNote", "approvalCc", "ownerId", "requestedById", "approvedById", "fiscalYear",
      "sentToEoAt", "recordedBy", "approvalFileName", "reference", "criterionId"] },
  expenseLines: { entity: "muse_expenseline", set: "muse_expenselines", order: ["muse_expensedate asc", "muse_name asc"], unnamed: "(untitled line)",
    fields: { amount: ["muse_lineamount", "num"], date: ["muse_expensedate", "date"], vendor: ["muse_vendor", "text"], reference: ["muse_reference", "text"], notes: ["muse_notes", "text"], assignee: ["muse_assignee", "text"],
      fiscalYear: ["muse_fiscalyear", "int"] },
    lookups: { expenseId: ["muse_ExpenseId", "expenses", "drop"] },
    // The fiscal year (2026-11-21): an environment whose schema predates it still loads.
    optional: ["fiscalYear"] },
  keyDates: { entity: "muse_keydate", set: "muse_keydates", order: ["muse_start asc", "muse_name asc"], unnamed: "(unnamed date)",
    fields: { type: ["muse_keydatetype", "int"], start: ["muse_start", "date"], end: ["muse_end", "date"] } },
  /** Who is assigned to which project (and in what exhibition role): members edit only their projects' work. */
  projectMembers: { entity: "muse_projectmember", set: "muse_projectmembers", order: ["muse_name asc"], unnamed: "(unnamed person)",
    fields: { role: ["ram2_role", "role"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"], userId: ["muse_UserId", null, "keep"] },
    optional: ["role"] },
  /** App settings by key (muse_name), e.g. the EO's address for spending approvals (domain/emailApproval.ts). */
  settings: { entity: "muse_setting", set: "muse_settings", order: ["muse_name asc"], unnamed: "(unnamed setting)",
    fields: { value: ["muse_value", "text"] } },
  /** Comments on work items (gates, requirements, milestones, RAID items, spending requests). */
  comments: { entity: "muse_comment", set: "muse_comments", order: ["createdon asc"], unnamed: "(comment)",
    fields: { body: ["muse_body", "text"], targetType: ["muse_targettype", "int"], targetId: ["muse_targetid", "text"],
      author: ["muse_author", "text"], authorId: ["muse_authorid", "text"], editedOn: ["muse_editedon", "datetime"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "drop"] },
    created: "createdOn", createdFull: true },
  /** Private per-user tasks in My hub (User-level Dataverse security: each user sees only their own rows). */
  personalTasks: { entity: "muse_personaltask", set: "muse_personaltasks", order: ["muse_due asc", "createdon desc"], unnamed: "(untitled task)",
    fields: { due: ["muse_due", "date"], done: ["muse_done", "bool"], pinned: ["muse_pinned", "bool"],
      notes: ["muse_notes", "text"], doneOn: ["muse_doneon", "date"] },
    lookups: { projectId: ["muse_ProjectId", "projects", "clear"] },
    created: "createdOn", createdFull: true }
};

/** Tables added after the first deployment: an environment whose schema predates them still loads, without them. */
export const OPTIONAL_TABLES = new Set(["keyDates", "milestones", "projectMembers", "settings", "acceptanceCriteria", "comments", "personalTasks"]);
/** Retired tables parked in schema/model.json for safe PROD upgrades: never fetched or written by the code app. */
export const PARKED_TABLES = new Set<Collection>(["milestones", "personalTasks"]);

/** The admin/member role probe (schema/security.json adminProbeTable). muse_plantemplate is the one table the Member
 *  role cannot read, so whether this user can read it decides Admin vs Member. The plan-template feature is retired:
 *  the table stays in schema/model.json purely as this probe — never fetched into the portfolio, never written. */
export const ADMIN_PROBE = { entity: "muse_plantemplate", set: "muse_plantemplates" } as const;

const lookupColumn = (nav: string): string => "_" + nav.toLowerCase() + "_value";
const pkOf = (t: TableSpec): string => t.entity + "id";
const setOf = (parent: Collection | null): string => (parent ? TABLES[parent].set : "systemusers");

/** The columns one table reads, leaving out the app fields in `skip` (columns the environment doesn't have yet). */
function selectOf(t: TableSpec, skip: Set<string> = new Set()): string[] {
  return [pkOf(t), "muse_name",
    ...Object.entries(t.fields).filter(([f]) => !skip.has(f)).map(([, [c]]) => c),
    ...Object.entries(t.lookups ?? {}).filter(([f]) => !skip.has(f)).map(([, l]) => lookupColumn(l[0])),
    ...(t.created ? ["createdon"] : []), "modifiedon"];
}

/** One query per table: the key first, then every mapped column, then lookups and the change stamps. */
export const QUERIES = Object.fromEntries(Object.entries(TABLES).map(([k, t]) => [k, { table: t.set, select: selectOf(t), orderBy: t.order }])) as Record<string, Query>;

/** App field -> Dataverse column, per collection; lookups bind through the navigation property to the parent's entity set. */
export const WRITE_MAP = Object.fromEntries(Object.entries(TABLES).map(([k, t]) => [k, {
  table: t.set, pk: pkOf(t),
  fields: { name: "muse_name", ...Object.fromEntries(Object.entries(t.fields).map(([f, c]) => [f, c[0]])) },
  ...(t.lookups ? { lookups: Object.fromEntries(Object.entries(t.lookups).map(([f, l]) => [f, [l[0], setOf(l[1])]])) } : {})
}])) as unknown as Record<string, WriteMapEntry>;

/** dataSourcesInfo for getClient(): keyed by entity set, as `pa app add data-source` generates. */
export const DATA_SOURCES_INFO = Object.fromEntries([
  ...Object.values(TABLES).map((t) => [t.set, { tableId: "", version: "", primaryKey: pkOf(t), dataSourceType: "Dataverse", apis: {} }]),
  /** The environment's own user directory (M365), for assignee pickers and assigning people to projects. */
  ["systemusers", { tableId: "", version: "", primaryKey: "systemuserid", dataSourceType: "Dataverse", apis: {} }],
  /** The role-probe table (ADMIN_PROBE), which is not in TABLES. The SDK resolves tables only from this registry:
   *  unregistered, the probe read throws DataSourceNotFound — not an access denial — so every user silently falls
   *  back to the member view (read-only unless assigned to a project). */
  [ADMIN_PROBE.set, { tableId: "", version: "", primaryKey: ADMIN_PROBE.entity + "id", dataSourceType: "Dataverse", apis: {} }]
]) as Record<string, unknown>;

/** The write contract both adapters hold: a column takes a plain value (text, number, true/false, or null to clear)
 *  and a link takes a record id (or null to clear). Anything else (an object, a function, a UI event that slipped
 *  into a form's state) is refused here with a readable reason, before it can reach Dataverse as a broken request. */
export function assertWritable(collection: string, patch: Record<string, unknown>): void {
  const m = WRITE_MAP[collection];
  if (!m) throw new Error("Unknown collection " + collection);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) continue;
    if (m.lookups?.[k]) {
      if (typeof v !== "string" || /[()/\s]/.test(v)) throw new Error(`the ${k} link isn't a record id (got ${typeof v})`);
    } else if (k === "id" || m.fields[k]) {
      if (typeof v !== "string" && typeof v !== "boolean" && !(typeof v === "number" && Number.isFinite(v))) {
        throw new Error(`the ${k} field isn't a plain value (got ${typeof v})`);
      }
    }
  }
}

/** App record/patch -> Dataverse body. Cleared fields (null or "") are sent as null; unknown keys are dropped, and so
 *  are fields in `skip` (columns this environment doesn't have yet). A cleared LINK (null or "") nulls the FK column
 *  on an update so the disassociation actually persists; on a create the link is simply left absent.
 *  `creating` distinguishes the two: creates skip cleared links, updates clear them. */
export function toDataverse(collection: string, patch: Record<string, unknown>, skip?: Set<string>, creating = false): Record<string, unknown> {
  const m = WRITE_MAP[collection];
  if (!m) throw new Error("Unknown collection " + collection);
  assertWritable(collection, patch);
  const body: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || skip?.has(k)) continue;
    if (m.fields[k]) {
      body[m.fields[k]] = collection === "projectMembers" && k === "role"
        ? (v === "" || v === null ? null : typeof v === "string" ? (roleValueOf(v) ?? null) : v)
        : (v === "" ? null : v);
    }
    else if (m.lookups && m.lookups[k]) {
      const [nav, set] = m.lookups[k];
      if (v === null || v === "") {
        if (!creating) body[lookupColumn(nav)] = null;
        continue;
      }
      body[nav + "@odata.bind"] = "/" + set + "(" + v + ")";
    }
  }
  return body;
}

/** Map raw Dataverse rows (per collection) to the portfolio. Orphans are dropped or unlinked per the spec;
 *  `versions` holds each row's modifiedon stamp ({ collection: { id: stamp } }) for conflict checks. */
export function toPortfolio(raw: Record<string, Record<string, unknown>[]>): Loaded {
  const out = { dropped: 0, versions: {} } as Record<string, unknown> & { dropped: number; versions: Record<string, Record<string, string>> };
  const kept: Record<string, Set<string>> = {};
  for (const [k, t] of Object.entries(TABLES)) {
    const list: Record<string, unknown>[] = [];
    const stamps: Record<string, string> = {};
    for (const r of raw[k] ?? []) {
      const rec: Record<string, unknown> = { id: id(r[pkOf(t)]), name: text(r.muse_name) ?? t.unnamed };
      for (const [f, [c, kind]] of Object.entries(t.fields)) rec[f] = READ[kind](r[c]);
      let orphan = false;
      for (const [f, l] of Object.entries(t.lookups ?? {})) {
        const [nav, parent, mode] = l as [string, Collection | null, "drop" | "clear" | "keep"];
        const v = id(r[lookupColumn(nav)]);
        const known = !parent || kept[parent].has(v);
        if (mode === "drop" && !known) orphan = true;
        rec[f] = v && known ? v : undefined;
      }
      if (orphan) { out.dropped++; continue; }
      if (t.created) rec[t.created] = t.createdFull ? datetime(r.createdon) : date(r.createdon);
      if (typeof r.modifiedon === "string") stamps[String(rec.id)] = r.modifiedon;
      list.push(rec);
    }
    out[k] = list;
    out.versions[k] = stamps;
    kept[k] = new Set(list.map((x) => String(x.id)));
  }
  return out as unknown as Loaded;
}

/* ------------------------------------------------------------------ errors, timeouts, retries */

const first = (err: unknown): SdkError | undefined => (Array.isArray(err) ? (err[0] as SdkError) : (err as SdkError));
const statusOf = (err: unknown): number | undefined => { const e = first(err); return e?.status ?? e?.statusCode ?? e?.response?.status; };

/** Dataverse's "missing privilege" errors, however the host reports them. */
/** Dataverse takes a file's name in an HTTP header, which only carries plain characters: "–" or "·" fail the upload.
 *  Dashes and dots become "-", accents are dropped, anything else outside printable ASCII goes. */
export function storedFileName(name: string): string {
  return String(name)
    .replace(/[‐-―−·•]/g, "-")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ").trim() || "file";
}

export function isAccessDenied(err: unknown): boolean {
  const e = first(err);
  const s = statusOf(err);
  const msg = String(e?.message ?? e?.error?.message ?? "");
  return s === 401 || s === 403 || /prv(Read|Write|Create|Delete|Append)|missing .*privilege|0x80040220|-2147220960/i.test(msg);
}

/** Turn an SDK error (Error, PowerDataRuntimeHttpError, or plugin reject args) into one readable line. */
export function describeError(err: unknown): string {
  const e = first(err);
  if (!e) return "unknown error";
  const status = statusOf(err);
  if (isAccessDenied(err)) return "access denied" + (status ? " (" + status + ")" : "") + " — your Exhibitions Roadmap role doesn't allow this";
  if (status === 429) return "Dataverse is busy (too many requests) — try again in a minute";
  const msg = e?.message ?? e?.error?.message ?? (typeof e === "string" ? e : JSON.stringify(e));
  return (status ? "HTTP " + status + ": " : "") + msg;
}

/** Wraps a promise with a timeout so a missing host bridge can't hang the UI forever. */
export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(what + " timed out after " + Math.round(ms / 1000) + "s"), { timeout: true })), ms); })
  ]) as Promise<T>;
}

const TRANSIENT = new Set([429, 502, 503, 504]);
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Run one SDK call, retrying only what is safe to retry: reads on throttling, gateway errors and timeouts;
 * writes only on 429 (service protection refuses a request before running it). A failed result
 * ({ success: false }) and a throw share one path. The final error says what failed and why.
 */
async function call(fn: () => unknown, { what, timeoutMs, write = false, retries = 3, sleep = realSleep }: { what: string; timeoutMs?: number; write?: boolean; retries?: number; sleep?: (ms: number) => Promise<void> }): Promise<CallResult> {
  for (let attempt = 0; ; attempt++) {
    let err: (SdkError & { timeout?: boolean }) | undefined;
    try {
      const res = (await withTimeout(Promise.resolve().then(fn), timeoutMs ?? 30000, what)) as CallResult;
      if (res && res.success !== false) return res as CallResult;
      err = res ? (res.error as typeof err) ?? new Error("no details") : new Error("no response");
    } catch (e: unknown) { err = e as typeof err; }
    const status = statusOf(err);
    const retryable = write ? status === 429 : (status !== undefined && TRANSIENT.has(status)) || err?.timeout === true;
    if (!retryable || attempt >= retries) {
      const e = Object.assign(new Error(what + " failed: " + (err?.timeout ? String(err?.message) : describeError(err))), {
        status, accessDenied: isAccessDenied(err)
      }) as Error & { status?: number; accessDenied?: boolean; hint?: string };
      if (err?.timeout && !write) e.hint = "if Power Apps asked you to allow access to Microsoft Dataverse, choose Allow, then press Try again.";
      throw e;
    }
    const retryAfter = Number((first(err) as { retryAfter?: number } | undefined)?.retryAfter);
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt);
  }
}

/* ------------------------------------------------------------------ reads */

const ACTIVE = "statecode eq 0";
const MAX_PAGES = 200;

async function readAll(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, q: Query, opts: Opts): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let nextLink: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const o = nextLink ? { nextLink } : { select: q.select, filter: q.filter ?? ACTIVE, orderBy: q.orderBy, ...(q.top ? { top: q.top } : {}) };
    const res = (await call(() => client.retrieveMultipleRecordsAsync(q.table, o), { what: "Reading " + q.table, ...opts })) as { data?: Record<string, unknown>[]; nextLink?: string };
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
export async function listSystemUsers(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, { timeoutMs = 30000, sleep }: Opts = {}): Promise<User[]> {
  const q = { table: "systemusers", select: ["systemuserid", "fullname", "title", "internalemailaddress", "isdisabled", "accessmode", "azureactivedirectoryobjectid"], orderBy: ["fullname asc"], filter: "isdisabled eq false" };
  const rows = await readAll(client, q, { timeoutMs, sleep });
  return rows
    .filter((r) => !(r.isdisabled ?? false) && (r.accessmode ?? 0) === 0)
    .map((r) => ({ id: String(id(r.systemuserid)), name: String(text(r.fullname) ?? "(unnamed user)"), title: text(r.title) as string | undefined, email: text(r.internalemailaddress) as string | undefined, objectId: (id(r.azureactivedirectoryobjectid) || undefined) as string | undefined }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Read every table in parallel and map them. `missing` lists, per collection, the optional fields this environment
 *  doesn't have yet: a table with newer columns that fails to read is read again without them. */
export async function loadPortfolio(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, { timeoutMs = 90000, sleep }: Opts = {}): Promise<Loaded & { missing: Missing }> {
  const keys = Object.keys(QUERIES) as Collection[];
  const missing: Missing = {};
  const isSchemaError = (err: Error & { status?: number }) =>
    err.status === 400 || /could not find a property|doesn't exist|not found/i.test(err.message);
  const read = (k: Collection) => readAll(client, QUERIES[k], { timeoutMs, sleep }).catch((err) => {
    const optional = TABLES[k].optional;
    if (!optional?.length || err.accessDenied || !isSchemaError(err)) throw err;
    const skip = new Set<string>(optional);
    return readAll(client, { ...QUERIES[k], select: selectOf(TABLES[k], skip) }, { timeoutMs, sleep }).then((rows) => {
      missing[k] = skip;
      console.warn("[exhibitions-roadmap] " + QUERIES[k].table + ": reading without its newer columns (deploy the schema to add them)");
      return rows;
    }, () => { throw err; });
  });
  const results = await Promise.all(keys.map((k) => (PARKED_TABLES.has(k) ? Promise.resolve([]) : read(k)).catch((err) => {
    if (!OPTIONAL_TABLES.has(k)) throw err;
    // Admin-only (403) and not-yet-deployed (400/404) tables don't stop the portfolio loading; transient 5xx/timeouts still fail loudly.
    if (!err.accessDenied && err.status !== 404 && !isSchemaError(err)) throw err;
    if (!err.accessDenied) console.warn("[exhibitions-roadmap] " + err.message + " — carrying on without " + QUERIES[k].table + " (deploy the schema to add it)");
    return [];
  })));
  return Object.assign(toPortfolio(Object.fromEntries(keys.map((k, i) => [k, results[i]]))), { missing });
}

/**
 * Is the signed-in user an admin? Dataverse decides, not the app: only the Admin role (and system
 * administrators) can read the probe table. "member" on access denied; any other failure throws (the
 * caller keeps the safer Member view).
 */
export async function probeRole(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, { timeoutMs = 30000, sleep }: Opts = {}): Promise<"admin" | "member"> {
  try {
    await readAll(client, { table: ADMIN_PROBE.set, select: [ADMIN_PROBE.entity + "id"], orderBy: [], top: 1 }, { timeoutMs, sleep });
    return "admin";
  } catch (e) {
    if ((e as Error & { accessDenied?: boolean }).accessDenied) return "member";
    throw e;
  }
}

/** Current modifiedon stamps for some rows ({ id: stamp }); a row missing from the answer was deleted. */
export async function readVersions(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, collection: Collection, ids: string[], { timeoutMs = 30000, sleep }: Opts = {}): Promise<Record<string, string>> {
  const t = TABLES[collection];
  if (!t) throw new Error("Unknown collection " + collection);
  const out: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 15) {
    const filter = ids.slice(i, i + 15).map((x) => pkOf(t) + " eq " + x).join(" or ");
    // Deactivated rows still count as present: what matters is whether the row changed underneath us.
    const rows = await readAll(client, { table: t.set, select: [pkOf(t), "modifiedon"], orderBy: [], filter }, { timeoutMs, sleep });
    for (const r of rows) out[String(id(r[pkOf(t)]))] = String(r.modifiedon);
  }
  return out;
}

/* ------------------------------------------------------------------ adapter */

/**
 * The app's data adapter backed by Dataverse.
 * @param client the Power Apps SDK data client
 */
export function createDataverseAdapter(client: SdkClient, { timeoutMs = 90000, before, sleep }: { timeoutMs?: number; before?: () => Promise<unknown>; sleep?: (ms: number) => Promise<void> } = {}): DataAdapter {
  const ready = async () => { if (before) await before(); };
  /** Columns the last load found missing: writes leave them out rather than fail. */
  let missing: Missing = {};
  /** "gateCriteria" -> "gate criteria", "projects" -> "project" for messages. */
  // Said in people's words: a requirement's checklist item, not its table's name.
  const NOUNS: Partial<Record<Collection, string>> = { acceptanceCriteria: "checklist item", gateCriteria: "checklist item" };
  const noun = (collection: string): string => (NOUNS as Record<string, string>)[collection] ?? collection.replace(/ies$/, "y").replace(/s$/, "").replace(/([A-Z])/g, " $1").toLowerCase();
  return {
    kind: "dataverse",
    label: "Live · Dataverse",
    async load() {
      await ready();
      const data = await loadPortfolio(client, { timeoutMs, sleep });
      missing = data.missing;
      if (data.dropped) console.warn("[exhibitions-roadmap] skipped " + data.dropped + " row(s) whose parent record is inactive or not readable");
      return data;
    },
    async create(collection, record) {
      await ready();
      const m = WRITE_MAP[collection];
      const res = await call(() => client.createRecordAsync(m.table, toDataverse(collection, record, missing[collection], true)), { what: "Creating the " + noun(collection), timeoutMs, write: true, sleep });
      const newId = (res as { data?: Record<string, unknown> })?.data && (((res as { data: Record<string, unknown> }).data[m.pk] ?? (res as { data: Record<string, unknown> }).data.id));
      return newId ? { id: String(newId).toLowerCase() } : null;
    },
    async restore(collection, record) {
      await ready();
      const m = WRITE_MAP[collection];
      // Re-create under the original id so every reference to the row (children, links, flows) stays valid.
      const body = toDataverse(collection, record, missing[collection], true);
      body[m.pk] = record.id;
      const res = await call(() => client.createRecordAsync(m.table, body), { what: "Restoring the " + noun(collection), timeoutMs, write: true, sleep });
      const data = (res as { data?: Record<string, unknown> })?.data;
      const got = String(data?.[m.pk] ?? data?.id ?? "").toLowerCase();
      if (got !== String(record.id).toLowerCase()) {
        // The host issued its own key: the row now exists under the wrong id. Remove the stray (best effort)
        // and fail loudly, so the store reloads the truth instead of pretending the delete was undone.
        if (got) { try { await call(() => client.deleteRecordAsync(m.table, got), { what: "Removing the mis-keyed " + noun(collection), timeoutMs, write: true, sleep }); } catch { /* best effort */ } }
        throw new Error("Restoring the " + noun(collection) + " failed: the host would not reuse its record id");
      }
      return { id: got };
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
      const upload = client.uploadFileToRecord;
      if (!upload) throw new Error("This version of Power Apps can't save files.");
      const stored = storedFileName(fileName);
      await call(() => upload(WRITE_MAP[collection].table, recordId, column, stored, data), { what: "Saving the file", timeoutMs, write: true, sleep });
    },
    async readFile(collection, recordId, column) {
      await ready();
      const download = client.downloadFileFromRecord;
      if (!download) throw new Error("This version of Power Apps can't read files.");
      try {
        const res = (await call(() => download(WRITE_MAP[collection].table, recordId, column), { what: "Reading the file", timeoutMs, sleep })) as { data?: unknown };
        const d = res.data;
        return d instanceof Uint8Array && d.length ? d : d instanceof ArrayBuffer && d.byteLength ? new Uint8Array(d) : undefined;
      } catch (e) {
        if (statusOf(e) === 404) return undefined; // an empty file column
        throw e;
      }
    }
  };
}
