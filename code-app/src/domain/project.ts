/**
 * Project rules: RAID, spending and health. Pure, unit-tested (tests/project.test.ts).
 *
 * Spending terms (adapted from exhibition-pmo docs/spending-terms.md to the muse_ expense model):
 * - Committed: approved requests (status Approved). Committed is the internal spending approval.
 * - In approval: Submitted or In review requests. Returned requests count for nothing.
 * - Remaining: Budget − Committed. Potential: Committed + In approval.
 * Approval route: a request is either Awaiting approval (Submitted, In review) or decided by an
 * admin — Approved (the decision is logged with its date and approver) or Returned.
 * An approved request is locked against ordinary edits; the team logs expenses (lines) against it.
 *
 * Health (exhibition-pmo docs/health-rules.md, adapted):
 * - Budget: no budget → unassessed; Committed > Budget → Off track; Committed ≥ 90% of Budget or Potential > Budget →
 *   At risk; else On track. Complete projects are Done.
 * - Schedule: the larger of late items and RAID alerts: 0 On track, 1–2 At risk, 3+ Off track.
 *   Late items: the project's end has passed and it isn't complete.
 * - RAID alert: an open High risk or issue, or an open action or decision past its due date.
 */
import { ExpenseStatus, Priority, RaidStatus, RaidType, RecordStatus } from "./choices.ts";
import type { Changes, Outcome, Patch } from "./stageGate.ts";
import type { Expense, ExpenseLine, ISODay, Portfolio, Project, RaidItem } from "./types.ts";

/* ------------------------------------------------------------------ RAID */

export const isOpenRaid = (r: RaidItem) => r.status !== RaidStatus.Closed;
export const isOverdueRaid = (r: RaidItem, today: ISODay) => isOpenRaid(r) && !!r.due && r.due < today;

export function isRaidAlert(r: RaidItem, today: ISODay): boolean {
  if (!isOpenRaid(r)) return false;
  const type = r.type ?? RaidType.Risk;
  if (type === RaidType.Action || type === RaidType.Decision) return isOverdueRaid(r, today);
  return r.priority === Priority.High;
}

/** Alerts first, then open before closed, High first, soonest due, name. */
export function sortRaid(items: RaidItem[], today: ISODay): RaidItem[] {
  const pr = (r: RaidItem) => (r.priority === Priority.High ? 0 : r.priority === Priority.Medium ? 1 : 2);
  return [...items].sort((a, b) =>
    Number(isRaidAlert(b, today)) - Number(isRaidAlert(a, today)) ||
    Number(!isOpenRaid(a)) - Number(!isOpenRaid(b)) ||
    pr(a) - pr(b) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.name.localeCompare(b.name));
}

export interface RaidCounts { all: number; open: number; alerts: number; overdue: number; byType: Record<number, number> }

export function raidCounts(items: RaidItem[], today: ISODay): RaidCounts {
  const byType: Record<number, number> = {};
  for (const r of items) if (isOpenRaid(r)) byType[r.type ?? RaidType.Risk] = (byType[r.type ?? RaidType.Risk] ?? 0) + 1;
  return {
    all: items.length,
    open: items.filter(isOpenRaid).length,
    alerts: items.filter((r) => isRaidAlert(r, today)).length,
    overdue: items.filter((r) => isOverdueRaid(r, today)).length,
    byType
  };
}

export interface RaidInput { name: string; type: number; priority: number; status: number; due?: ISODay; details?: string; assignee: string }

/** Validate a RAID entry. Closing needs a resolution in Details (docs/roadmap.md §2). */
export function checkRaid(input: RaidInput): string | undefined {
  if (!input.name.trim()) return "Give the item a title.";
  if (input.name.length > 200) return "Keep the title under 200 characters.";
  if (input.status === RaidStatus.Closed && !input.details?.trim()) return "Closing an item needs a resolution: say how it was resolved in Details.";
  if (!input.assignee?.trim()) return "Assign an owner: RAID items need a name against them.";
  return undefined;
}

export function saveRaid(existing: RaidItem | undefined, projectId: string, input: RaidInput, newId: () => string): Outcome {
  const why = checkRaid(input);
  if (why) return { ok: false, reason: why };
  const fields = { name: input.name.trim(), type: input.type, priority: input.priority, status: input.status, due: input.due || undefined, details: input.details?.trim() || undefined, assignee: input.assignee.trim() };
  if (!existing) {
    return { ok: true, patches: [], creates: [{ collection: "raidItems", record: { id: newId(), projectId, ...fields } }], summary: [`Added “${fields.name}”.`] };
  }
  const set: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    const old = (existing as unknown as Record<string, unknown>)[k];
    if (old !== v) { set[k] = v; prev[k] = old; }
  }
  if (!Object.keys(set).length) return { ok: true, patches: [], creates: [], summary: [] };
  return { ok: true, patches: [{ collection: "raidItems", id: existing.id, set, prev }], creates: [], summary: [`Saved “${fields.name}”.`] };
}

/* -------------------------------------------------------------- spending */

export const isAwaiting = (e: Expense) => e.status === ExpenseStatus.Submitted || e.status === ExpenseStatus.InReview;

export type ApprovalStage = "submitted" | "approved" | "returned";
export const STAGE_LABEL: Record<ApprovalStage, string> = { submitted: "Awaiting approval", approved: "Approved", returned: "Returned" };

/** The stage an approval is at. Admin-approval requests sit at "submitted" until decided. */
export function stageOf(e: Expense): ApprovalStage {
  if (e.status === ExpenseStatus.Approved) return "approved";
  if (e.status === ExpenseStatus.Returned) return "returned";
  return "submitted";
}

export interface Budget {
  budget: number;
  committed: number;
  inApproval: number;
  remaining: number;
  potential: number;
  /** Expenses recorded against approved requests: money actually out the door. */
  spent: number;
  /** Committed but not yet spent: still earmarked. */
  unspentCommitted: number;
  /** Shares of the budget, 0–100, for the meter. */
  pctCommitted: number;
  pctInApproval: number;
  pctSpent: number;
  health: Health;
}

export type Health = "done" | "ok" | "risk" | "off" | "none";
export const HEALTH_LABEL: Record<Health, string> = { done: "Done", ok: "On track", risk: "At risk", off: "Off track", none: "Not assessed" };

export function budgetOf(budget: number | undefined, expenses: Expense[], complete = false, lines?: ExpenseLine[]): Budget {
  const sum = (pred: (e: Expense) => boolean) => expenses.filter(pred).reduce((s, e) => s + (e.amount ?? 0), 0);
  const committed = sum((e) => e.status === ExpenseStatus.Approved);
  const inApproval = sum(isAwaiting);
  const b = budget ?? 0;
  const potential = committed + inApproval;
  const pct = (v: number) => (b > 0 ? Math.min(100, (v / b) * 100) : 0);
  const pctCommitted = pct(committed);
  const health: Health = complete ? "done" : b <= 0 ? "none" : committed > b ? "off" : committed >= 0.9 * b || potential > b ? "risk" : "ok";
  const spent = spentWithin(expenses, lines);
  return {
    budget: b, committed, inApproval, remaining: b - committed, potential,
    spent, unspentCommitted: committed - spent, pctCommitted,
    pctInApproval: Math.min(100 - pctCommitted, pct(inApproval)), pctSpent: pct(spent), health
  };
}

/** Money measured as expenses inside approved commitments (lines on approved requests). */
export function spentWithin(expenses: Expense[], lines?: ExpenseLine[]): number {
  if (!lines?.length) return 0;
  const approved = new Set(expenses.filter((e) => e.status === ExpenseStatus.Approved).map((e) => e.id));
  return lines.filter((l) => approved.has(l.expenseId)).reduce((s, l) => s + (l.amount ?? 0), 0);
}

/** Spent against one request's commitment (over-commitment shows in the UI as a warning). */
export function spentOf(e: Expense, lines: ExpenseLine[]): { spent: number; over: boolean } {
  const spent = lines.filter((l) => l.expenseId === e.id).reduce((s, l) => s + (l.amount ?? 0), 0);
  return { spent, over: spent > (e.amount ?? 0) };
}

export interface ApprovalAction { key: "approve" | "return" | "resubmit"; label: string; set: Partial<Expense> }

/** What an approver can do with a request, and the change each makes. Every decision is an admin's. */
export function approvalActions(e: Expense): ApprovalAction[] {
  const stage = stageOf(e);
  if (stage === "submitted") return [
    { key: "approve", label: "Approve", set: { status: ExpenseStatus.Approved, step: 2 } },
    { key: "return", label: "Return", set: { status: ExpenseStatus.Returned, step: 0 } }
  ];
  if (stage === "returned") return [{ key: "resubmit", label: "Resubmit", set: { status: ExpenseStatus.Submitted, step: 1 } }];
  return [];
}

export interface DecisionLog { today: ISODay; by: string }

/** Apply a decision. Approving logs the decision: who made it and when. */
export function applyApproval(e: Expense, action: ApprovalAction, budget: Budget, log?: DecisionLog): Changes {
  if (action.key === "approve") {
    const set = { ...action.set, ...(log ? { decisionDate: log.today, decisionBy: log.by } : {}) };
    if (action.set.status === ExpenseStatus.Approved && budget.budget > 0 && budget.committed + (e.amount ?? 0) > budget.budget) {
      // Allowed, but said out loud: committing past the budget makes the project Off track.
      return { ok: true, patches: [patchExpense(e, set)], creates: [], summary: [`${e.name} approved. Committed now exceeds the budget.`] };
    }
    return { ok: true, patches: [patchExpense(e, set)], creates: [], summary: [`${e.name} approved.`] };
  }
  const verb = action.key === "return" ? "returned" : "resubmitted";
  return { ok: true, patches: [patchExpense(e, action.set)], creates: [], summary: [`${e.name} ${verb}.`] };
}

const patchExpense = (e: Expense, set: Partial<Expense>): Patch => ({
  collection: "expenses", id: e.id, set, prev: Object.fromEntries(Object.keys(set).map((k) => [k, (e as unknown as Record<string, unknown>)[k]]))
});

export interface ExpenseInput { name: string; vendor?: string; budgetLine?: number; amount: number; date?: ISODay; justification?: string; assignee: string }

/** Create a request (Submitted, step 1) or edit one that isn't approved. */
export function saveExpense(existing: Expense | undefined, projectId: string, input: ExpenseInput, newId: () => string): Outcome {
  if (!input.name.trim()) return { ok: false, reason: "Describe what the money is for." };
  if (!input.assignee?.trim()) return { ok: false, reason: "Assign a requester: requests need a name against them." };
  if (!(input.amount > 0)) return { ok: false, reason: "Enter an amount above zero." };
  if (!Number.isInteger(input.amount)) return { ok: false, reason: "Enter whole dollars." };
  if (existing && existing.status === ExpenseStatus.Approved) return { ok: false, reason: "An approved request is locked. Raise a new request for additional funding." };
  if (existing && isAwaiting(existing) && existing.status === ExpenseStatus.InReview) return { ok: false, reason: "This request is in review. Return it before editing." };
  const fields = { name: input.name.trim(), vendor: input.vendor?.trim() || undefined, budgetLine: input.budgetLine, amount: input.amount, date: input.date || undefined, justification: input.justification?.trim() || undefined, assignee: input.assignee.trim() };
  if (!existing) {
    return { ok: true, patches: [], creates: [{ collection: "expenses", record: { id: newId(), projectId, ...fields, status: ExpenseStatus.Submitted, step: 1 } }],
      summary: [`Request “${fields.name}” submitted.`] };
  }
  const set: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    const old = (existing as unknown as Record<string, unknown>)[k];
    if (old !== v) { set[k] = v; prev[k] = old; }
  }
  if (existing.status === ExpenseStatus.Returned) { set.status = ExpenseStatus.Submitted; set.step = 1; prev.status = existing.status; prev.step = existing.step; }
  return { ok: true, patches: Object.keys(set).length ? [{ collection: "expenses", id: existing.id, set, prev }] : [], creates: [], summary: [`Saved “${fields.name}”.`] };
}

export const linesTotal = (lines: ExpenseLine[]) => (lines.length ? lines.reduce((s, l) => s + (l.amount ?? 0), 0) : undefined);

/* ------------------------------------------------- expenses against a request */

/** Expenses (lines) are logged against an approval once it is approved. */
export const canLogExpenses = (e: Expense) => e.status === ExpenseStatus.Approved;

export interface ExpenseLineInput {
  name: string; amount: number; date: ISODay; assignee: string;
  vendor?: string; reference?: string; notes?: string;
}

/** The team records an expense against an approved request; a correction edits the line. */
export function saveLine(e: Expense, input: ExpenseLineInput, newId: () => string, existing?: ExpenseLine): Outcome {
  if (!existing && !canLogExpenses(e)) return { ok: false, reason: "Approve the request first: expenses are logged against approved requests." };
  if (!input.name.trim()) return { ok: false, reason: "Describe the expense." };
  if (!input.assignee?.trim()) return { ok: false, reason: "Assign who recorded it: expenses need a name against them." };
  if (!input.date) return { ok: false, reason: "Enter the date the expense was incurred." };
  if (!(input.amount > 0)) return { ok: false, reason: "Enter an amount above zero." };
  if (!Number.isInteger(input.amount)) return { ok: false, reason: "Enter whole dollars." };
  const fields = { name: input.name.trim(), amount: input.amount, date: input.date, assignee: input.assignee.trim(),
    vendor: input.vendor?.trim() || undefined, reference: input.reference?.trim() || undefined, notes: input.notes?.trim() || undefined };
  if (!existing) {
    const record = { id: newId(), expenseId: e.id } as Record<string, unknown> & { id: string };
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) record[k] = v;
    return { ok: true, patches: [], creates: [{ collection: "expenseLines", record }],
      summary: [`${fields.name} logged against ${e.name}.`] };
  }
  const set: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    const old = (existing as unknown as Record<string, unknown>)[k];
    if (old !== v) { set[k] = v; prev[k] = old; }
  }
  if (!Object.keys(set).length) return { ok: true, patches: [], creates: [], summary: [] };
  return { ok: true, patches: [{ collection: "expenseLines", id: existing.id, set, prev }], creates: [],
    summary: [`${fields.name} on ${e.name} updated.`] };
}

/* ---------------------------------------------------------------- health */

export interface ProjectView {
  project: Project;
  raid: RaidItem[];
  expenses: Expense[];
  counts: RaidCounts;
  budget: Budget;
  late: boolean;
  schedule: Health;
}

export function projectView(data: Pick<Portfolio, "raidItems" | "expenses" | "expenseLines">, project: Project, today: ISODay): ProjectView {
  const raid = sortRaid(data.raidItems.filter((r) => r.projectId === project.id), today);
  const expenses = data.expenses.filter((e) => e.projectId === project.id)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.name.localeCompare(b.name));
  const complete = project.status === RecordStatus.Complete;
  const counts = raidCounts(raid, today);
  const late = !complete && !!project.end && project.end < today;
  const worst = Math.max(late ? 1 : 0, counts.alerts);
  const schedule: Health = complete ? "done" : worst >= 3 ? "off" : worst >= 1 ? "risk" : "ok";
  return { project, raid, expenses, counts, budget: budgetOf(project.budget, expenses, complete, data.expenseLines), late, schedule };
}
