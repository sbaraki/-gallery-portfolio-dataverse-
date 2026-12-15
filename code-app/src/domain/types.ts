/** The portfolio payload: what src/dataverse.ts (live) and src/data/sample-portfolio.json (sample) both produce.
 *  Dates are ISO days ("2026-11-18"). Choice fields hold the 100000000+ integers from schema/model.json. */

export type ISODay = string;

/** A physical site of the museum (the `muse_locations` table). Exhibitions belong to a site and a gallery within it. */
export interface Location {
  id: string; name: string; code?: string; color?: string; status?: number;
  start?: ISODay; end?: ISODay; progress?: number;
}

/** A gallery: a room within a site. The exhibition run belongs to the project, not the room. */
export interface Gallery {
  id: string; name: string; locationId: string; status?: number;
  start?: ISODay; end?: ISODay; baselineStart?: ISODay; baselineEnd?: ISODay; progress?: number;
}

/** One phase of a project, from the museum's canonical set (PhaseType). */
export interface Phase {
  id: string; name: string; projectId: string; type?: number; sequence?: number;
  start?: ISODay; end?: ISODay; baselineStart?: ISODay; baselineEnd?: ISODay; status?: number;
}

/** A dated checkpoint inside a phase (the `muse_milestones` table). Done when status is Complete. */
export interface Milestone {
  id: string; name: string; phaseId: string; date?: ISODay; status?: number;
  /** The project team member responsible (display name from the environment directory). */
  assignee?: string;
}

/** A gate closes a phase: it belongs to the project and sits on its phase's last day unless an admin set another day. */
export interface Gate {
  id: string; name: string; label?: string; projectId: string; phaseId?: string;
  due?: ISODay; status?: number; readiness?: number; decision?: number; decisionDate?: ISODay;
  decisionBy?: string; forum?: string; criteriaNote?: string;
}

/** A phase checklist item (the `muse_gatecriterion` table; the name is historical) — anything that needs to be done
 *  before its gate closes: a document, action, review/meeting, or key date. Rules: domain/requirements.ts. */
export interface GateCriterion {
  id: string; name: string; gateId: string; sequence?: number; status?: number;
  /** Optional target date; dated items appear as dots on the phase's timeline bar. */
  due?: ISODay;
  /** Optional free-text label chosen by the planner (e.g. Document, Review, Meeting). */
  category?: string;
  /** The reviewer's note: why it was waived or what was confirmed. */
  evidence?: string;
  /** The project team member responsible for completing it (display name from the environment directory). */
  assignee?: string;
  /** Optional extra context, in a sentence or two. */
  description?: string;
  /** A reference document: an output of the work (normally in the project's SharePoint library). No approval is tied to it. */
  documentUrl?: string;
  /** Legacy: stamped by the old submit step; cleared when such a row moves on. */
  submittedOn?: ISODay; submittedBy?: string;
  /** Who confirmed it complete (or waived it), and when. */
  reviewedOn?: ISODay; reviewedBy?: string;
  /** True when waiting on an external party (vendor, lender, etc.). */
  waitingOnExternal?: boolean;
  /** Optional linked project component (muse_component). */
  componentId?: string;
}
export type GateRequirement = GateCriterion;

/** One thing a requirement's work must include (the `muse_requirementcriterion` table), confirmed by an admin
 *  (CheckStatus); the requirement follows its checklist. */
export interface AcceptanceCriterion {
  id: string; name: string; requirementId: string; sequence?: number; status?: number; note?: string;
  /** A reference document: an output of the work this item confirms. */
  documentUrl?: string;
}

export interface GateDecision {
  id: string; name: string; gateId: string; decision?: number; date?: ISODay; by?: string; rationale?: string;
}

/** A project — almost always an exhibition: a site + gallery, the canonical phases and gates, and a public run.
 *  A permanent project has no run: its single opening milestone is the last gate plus `opening`. */
export interface Project {
  id: string; name: string; galleryId: string; type?: number; status?: number;
  start?: ISODay; end?: ISODay; baselineStart?: ISODay; baselineEnd?: ISODay; progress?: number; budget?: number;
  /** First public day: the exhibition run's start, or a permanent project's opening milestone. Never moves by itself. */
  opening?: ISODay;
  /** Last public day of the run; empty for a permanent project. */
  closing?: ISODay;
  /** The project's SharePoint document library on the exhibitions site (domain/setup.ts parseLibraryUrl). */
  libraryUrl?: string;
  /** A short code for references, e.g. HOCKEY (domain/project.ts projectCode). Empty: suggested from the name. */
  code?: string;
  /** Optional JSON breakdown of planned budget by cost category and contingency. */
  budgetAllocations?: string;
}

/** A user from the environment's directory (M365: Dataverse systemusers in live mode). */
export interface User {
  id: string;
  name: string;
  title?: string;
  /** Their work email, for approval CCs. */
  email?: string;
  /** Their Microsoft Entra object id, when the directory knows it. */
  objectId?: string;
}

export interface RaidItem {
  id: string; name: string; projectId: string; type?: number; priority?: number; status?: number; due?: ISODay; details?: string;
  /** The team member who owns this item (display name from the environment directory). */
  assignee?: string;
  /** True when waiting on an external party (vendor, lender, etc.). */
  waitingOnExternal?: boolean;
  /** Optional linked gate checklist item (muse_gatecriterion). */
  criterionId?: string;
  /** Optional linked project component (muse_component). */
  componentId?: string;
}

export interface Expense {
  id: string; name: string; projectId: string; vendor?: string; budgetLine?: number; amount?: number;
  date?: ISODay; status?: number; step?: number; justification?: string;
  /** The request's owner (display name from the environment directory). Not necessarily who submitted it. */
  assignee?: string;
  /** The owner and the submitter as directory users (systemuser ids). */
  ownerId?: string; requestedById?: string;
  /** How it will be paid (PaymentMethod) and the internal order the money comes from, as typed. */
  paymentMethod?: number; sourceOfFunds?: string;
  /** The decision once an admin approves the request: who and when (date for lists, moment for the record). */
  decisionDate?: ISODay; decisionBy?: string;
  approvedById?: string; approvedOn?: string;
  /** What the approver added: budget coding, a note, and who else was told. */
  budgetReference?: string; decisionNote?: string; approvalCc?: string;
  /** The day the request was first raised (the row's created date; read-only). */
  submittedOn?: ISODay;
  /** Its reference, e.g. HOCKEY-FY26-27-004: given once, when it's raised (domain/project.ts nextReference).
   *  Requests raised before it was kept have none and use the older EXP-… reference. */
  reference?: string;
  /** The fiscal year the request is budgeted in, by the calendar year it starts (2026 = FY 2026-27). */
  fiscalYear?: number;
  /** The emailed route (domain/emailApproval.ts): when the PM drafted and sent the approval email, and the PM who
   *  recorded the EO's approval. */
  sentToEoAt?: string; recordedBy?: string;
  /** The EO's approval the PM attached when recording the decision: its file name (the file itself sits in
   *  muse_eoapproval). That attachment is the approval record. */
  approvalFileName?: string;
  /** Optional linked project component (muse_component) so request amounts roll up cleanly. */
  componentId?: string;
}

export interface ExpenseLine {
  id: string; name: string; expenseId: string; amount?: number;
  date?: ISODay; vendor?: string; reference?: string; notes?: string;
  /** The member who recorded the expense (display name from the environment directory). */
  assignee?: string;
  /** The fiscal year the expense counts in, by the calendar year it starts (2026 = FY 2026-27). */
  fiscalYear?: number;
  /** Optional linked project component (muse_component); inherits parent request's component when unset. */
  componentId?: string;
}

/** A notable museum-wide day or span — a closure, holiday or special event (the `muse_keydates` table).
 *  Shown on the roadmap timeline; `end` is empty for a single day. */
export interface KeyDate {
  id: string; name: string; type?: number; start?: ISODay; end?: ISODay;
}

/** A reusable phase plan a planner saved (the `muse_plantemplates` table). `body` is the plan as JSON:
 *  domain/templates.ts reads and writes it. */
export interface PlanTemplate {
  id: string; name: string; body?: string;
}

/** Someone assigned to a project (the `muse_projectmembers` table). `userId` is their Dataverse user and is what
 *  access checks match; `name` mirrors their display name; `role` is their exhibition role on this project
 *  (e.g. Lead Curator, Exhibit Designer, Conservator). Rules: domain/access.ts. */
export interface ProjectMember {
  id: string; name: string; projectId: string; userId?: string; role?: string;
}

/** An app setting by key (the `muse_settings` table): `name` is the key, `value` the text. Admins edit them. */
export interface Setting {
  id: string; name: string; value?: string;
}

/** A comment posted on a work item (Gate, Requirement, Milestone, RAID item, or Spending request). */
export interface Comment {
  id: string;
  name: string;
  body: string;
  targetType: number;
  targetId: string;
  projectId: string;
  author?: string;
  authorId?: string;
  createdOn?: string;
  editedOn?: string;
}

/** A private per-user task in My hub (the `muse_personaltasks` table; User-level Dataverse security). */
export interface PersonalTask {
  id: string;
  name: string;
  due?: ISODay;
  done?: boolean;
  /** Pinned / starred to Today at the top of My tasks. */
  pinned?: boolean;
  notes?: string;
  doneOn?: ISODay;
  /** Optional linked project (kept private to the user; cleared if the project is removed). */
  projectId?: string;
  createdOn?: string;
}

/** Reference table for component groupings (the `muse_componentgroups` table). */
export interface ComponentGroup {
  id: string;
  name: string;
  /** Optional short prefix for auto-suggesting Component IDs (e.g. CR, AV, GR). */
  code?: string;
  sequence?: number;
}

/** Reference table for component budget categories (the `muse_budgetcategories` table). */
export interface BudgetCategory {
  id: string;
  name: string;
  code?: string;
  sequence?: number;
  /** Optional mapping to the existing spending category choice (muse_budgetline). */
  budgetLine?: number;
}

/** An exhibition component: scope and planning estimate only (the `muse_components` table).
 *  Actionable design expectations live in Plan checklist items (GateCriterion.componentId). */
export interface Component {
  id: string;
  name: string;
  projectId: string;
  /** Short code, e.g. CR-01. */
  code?: string;
  /** Lookup to muse_componentgroup. */
  groupId?: string;
  /** Lookup to muse_budgetcategory. */
  budgetCategoryId?: string;
  /** Team member responsible (display name from the environment directory). */
  owner?: string;
  /** BuildRoute choice: In-House, Vendor, Hybrid, TBD. */
  buildRoute?: number;
  /** Working planning estimate (scratchpad only; never a commitment). */
  estimate?: number;
  /** Confidence choice: High, Medium, Low. */
  confidence?: number;
  /** Target fiscal year by start year (2026 = FY 2026-27, 2027 = FY 2027-28). */
  targetFy?: number;
  /** Clickable SharePoint folder link. */
  folderUrl?: string;
  /** Gate exception flag: proceeding despite open Plan items or TBD route. */
  proceedingWithOpenRisk?: boolean;
  /** Short decision note recorded when proceeding with open risk. */
  decisionNote?: string;
}

export interface Portfolio {
  locations: Location[];
  galleries: Gallery[];
  phases: Phase[];
  milestones: Milestone[];
  projects: Project[];
  componentGroups: ComponentGroup[];
  budgetCategories: BudgetCategory[];
  components: Component[];
  gates: Gate[];
  gateCriteria: GateCriterion[];
  acceptanceCriteria: AcceptanceCriterion[];
  gateDecisions: GateDecision[];
  raidItems: RaidItem[];
  expenses: Expense[];
  expenseLines: ExpenseLine[];
  keyDates: KeyDate[];
  templates: PlanTemplate[];
  projectMembers: ProjectMember[];
  settings: Setting[];
  comments: Comment[];
  personalTasks: PersonalTask[];
}

export type Collection = keyof Portfolio;
export const COLLECTIONS: Collection[] = [
  "locations", "galleries", "phases", "milestones", "projects", "componentGroups", "budgetCategories", "components",
  "gates", "gateCriteria", "acceptanceCriteria", "gateDecisions", "raidItems", "expenses", "expenseLines",
  "keyDates", "templates", "projectMembers", "settings", "comments", "personalTasks"
];

/** Fill missing collections so older payloads (and partial live reads) still load. */
export function normalizePortfolio(raw: Partial<Portfolio> & Record<string, unknown>): Portfolio {
  const out = {} as Portfolio;
  for (const c of COLLECTIONS) (out as unknown as Record<string, unknown[]>)[c] = Array.isArray(raw[c]) ? [...(raw[c] as unknown[])] : [];
  // Gates are named in full ("Gate 1", never "G1"): rows saved with the old short label read as the full one.
  out.gates = out.gates.map((g) => { const label = fullGateLabel(g.label); return label === g.label ? g : { ...g, label }; });
  return out;
}

/** "G1" -> "Gate 1"; any other label is kept as written. */
export const fullGateLabel = (label: string | undefined): string | undefined => {
  const m = label?.trim().match(/^G\s*(\d+)$/i);
  return m ? `Gate ${m[1]}` : label;
};
