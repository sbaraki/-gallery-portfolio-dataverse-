/** The portfolio payload: what src/dataverse.js (live) and app/data/portfolio.json (sample) both produce.
 *  Dates are ISO days ("2026-11-18"). Choice fields hold the 100000000+ integers from schema/model.json. */

export type ISODay = string;

export interface Location {
  id: string; name: string; code?: string; color?: string; status?: number;
  start?: ISODay; end?: ISODay; progress?: number;
}

export interface Gallery {
  id: string; name: string; locationId: string; status?: number;
  start?: ISODay; end?: ISODay; baselineStart?: ISODay; baselineEnd?: ISODay; progress?: number;
  /** First public day. The schedule never moves it; a late gate shows as a risk to it. */
  opening?: ISODay;
  /** Last public day; empty for a permanent gallery. */
  closing?: ISODay;
}

export interface Phase {
  id: string; name: string; galleryId: string; sequence?: number;
  start?: ISODay; end?: ISODay; baselineStart?: ISODay; baselineEnd?: ISODay; status?: number;
}

export interface Gate {
  id: string; name: string; label?: string; galleryId: string; phaseId?: string;
  due?: ISODay; status?: number; readiness?: number; decision?: number; decisionDate?: ISODay;
  decisionBy?: string; forum?: string; criteriaNote?: string;
}

export interface GateCriterion {
  id: string; name: string; gateId: string; sequence?: number; status?: number; evidence?: string;
}

export interface GateDecision {
  id: string; name: string; gateId: string; decision?: number; date?: ISODay; by?: string; rationale?: string;
}

export interface Project {
  id: string; name: string; galleryId: string; status?: number;
  start?: ISODay; end?: ISODay; baselineStart?: ISODay; baselineEnd?: ISODay; progress?: number; budget?: number;
}

/** A user from the environment's directory (M365: Dataverse systemusers in live mode). */
export interface User {
  id: string;
  name: string;
  title?: string;
}

export interface RaidItem {
  id: string; name: string; projectId: string; type?: number; priority?: number; status?: number; due?: ISODay; details?: string;
  /** The team member who owns this item (display name from the environment directory). */
  assignee?: string;
}

export interface Expense {
  id: string; name: string; projectId: string; vendor?: string; budgetLine?: number; amount?: number;
  date?: ISODay; status?: number; step?: number; justification?: string;
  /** The member who raised the request (display name from the environment directory). */
  assignee?: string;
  /** The decision once an admin approves the request: who and when. */
  decisionDate?: ISODay; decisionBy?: string;
}

export interface ExpenseLine {
  id: string; name: string; expenseId: string; amount?: number;
  date?: ISODay; vendor?: string; reference?: string; notes?: string;
  /** The member who recorded the expense (display name from the environment directory). */
  assignee?: string;
}

export interface Portfolio {
  locations: Location[];
  galleries: Gallery[];
  phases: Phase[];
  projects: Project[];
  gates: Gate[];
  gateCriteria: GateCriterion[];
  gateDecisions: GateDecision[];
  raidItems: RaidItem[];
  expenses: Expense[];
  expenseLines: ExpenseLine[];
}

export type Collection = keyof Portfolio;
export const COLLECTIONS: Collection[] = [
  "locations", "galleries", "phases", "projects", "gates", "gateCriteria", "gateDecisions", "raidItems", "expenses", "expenseLines"
];

/** Fill missing collections so older payloads (and partial live reads) still load. */
export function normalizePortfolio(raw: Partial<Portfolio> & Record<string, unknown>): Portfolio {
  const out = {} as Portfolio;
  for (const c of COLLECTIONS) (out as unknown as Record<string, unknown[]>)[c] = Array.isArray(raw[c]) ? [...(raw[c] as unknown[])] : [];
  return out;
}
