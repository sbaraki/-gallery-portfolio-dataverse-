/**
 * Unified Workplan rules: standard Success criteria template and live 4-layer FY financial rollups
 * computed directly from Workplan items (GateCriterion) — no separate Components table.
 * Pure, unit-tested (tests/components.test.ts).
 */
import { CriterionStatus, ExpenseStatus, GateStatus } from "./choices.ts";
import { fiscalLabel, isFiscalYear } from "./dates.ts";
import {
  formatSuccessCriteriaItems, isSettled, parseSuccessCriteriaItems,
  type SuccessCriterionItem
} from "./requirements.ts";
import { isAwaiting, lineYear, requestYear, type FiscalPlan } from "./project.ts";
import { gateName, type Outcome, type Patch } from "./stageGate.ts";
import type { Expense, ExpenseLine, Gate, GateCriterion, ISODay, Project } from "./types.ts";

const ok = (patches: Patch[], summary: string[]): Outcome =>
  ({ ok: true, patches, creates: [], removes: [], summary });
const no = (reason: string): Outcome => ({ ok: false, reason });
const roundCents = (n: number) => Math.round(n * 100) / 100;

/* ----------------------------------------------------- Success criteria */

/** The 4 standard Design Development -> Implementation success criteria. */
export const DD_HANDOFF_CRITERIA: readonly string[] = [
  "Design intent & build scope clear (what is built & why)",
  "Dimensioned drawings linked in SharePoint",
  "Cross-discipline consultation complete (Fabrication / AV / Graphics / Facilities)",
  "Build route confirmed (In-House vs. Vendor) & estimate updated"
];

/** Append any missing standard success criteria (idempotent, preserves checked state). */
export function appendDdHandoffCriteria(existing: readonly SuccessCriterionItem[]): SuccessCriterionItem[] {
  const seen = new Set(existing.map((i) => i.text.trim().toLowerCase()));
  const next = existing.map((i) => ({ ...i }));
  for (const text of DD_HANDOFF_CRITERIA) {
    if (!seen.has(text.toLowerCase())) {
      next.push({ text, done: false });
      seen.add(text.toLowerCase());
    }
  }
  return next;
}

/** 1-click action: append the 4 standard success criteria to a Workplan item. */
export function applyDdHandoffCriteria(gate: Gate, r: GateCriterion): Outcome {
  if (gate.status === GateStatus.Passed || gate.status === GateStatus.Failed) {
    return no(`${gateName(gate)} has been decided: its items are the record of that decision.`);
  }
  const before = parseSuccessCriteriaItems(r.description);
  const after = appendDdHandoffCriteria(before);
  if (after.length === before.length) return ok([], []);
  const description = formatSuccessCriteriaItems(after);
  return ok(
    [{ collection: "gateCriteria", id: r.id, set: { description }, prev: { description: r.description } }],
    [`Success criteria added to ${r.name}.`]
  );
}

/** Whether a Workplan item is still open (unsettled, or has unchecked success criteria while not waived). */
export function isWorkplanItemOpen(c: GateCriterion): boolean {
  if (c.status === CriterionStatus.Waived) return false;
  if (!isSettled(c)) return true;
  const sc = parseSuccessCriteriaItems(c.description);
  return sc.length > 0 && sc.some((item) => !item.done);
}

/** Auto-generate the next short Workplan item ID from project info (e.g. VIS-01, VIS-02). */
export function nextWorkplanCode(project: Project | undefined, projectCriteria: readonly GateCriterion[]): string {
  const rawPrefix = project?.code?.trim()
    || project?.name?.replace(/[^A-Za-z0-9]/g, "").slice(0, 3)
    || "WP";
  const prefix = rawPrefix.replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "WP";
  const re = new RegExp(`^${prefix}-(\\d+)$`, "i");
  let max = 0;
  for (const c of projectCriteria) {
    const m = c.code?.trim().match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(2, "0")}`;
}

/* ------------------------------------------ 4-layer FY financial rollups */

export interface FourLayerMoney {
  fy?: number;
  label: string;
  /** Budget: total project budget (All FYs) or FY planned forecast (single FY, undefined if unallocated). */
  budget?: number;
  /** Live sum of Workplan item working estimates (scratchpad only; never a commitment). */
  estimate: number;
  /** Formal EO-approved requests. */
  committed: number;
  /** Requests awaiting EO approval (Submitted / With EO). */
  pending: number;
  /** Actual expenses logged against approved requests. */
  spent: number;
  /** Committed − Spent. */
  committedVsSpent: number;
}

/** Calculate Budget | Estimates | Committed | Spent live in the app for All FYs or one fiscal year. */
export function fourLayerSummary(
  project: Project,
  gates: readonly Gate[],
  gateCriteria: readonly GateCriterion[],
  expenses: readonly Expense[],
  expenseLines: readonly ExpenseLine[],
  fiscalPlan: FiscalPlan,
  today: ISODay,
  fy?: number
): FourLayerMoney {
  const gateIds = new Set(gates.filter((g) => g.projectId === project.id).map((g) => g.id));
  const projExps = expenses.filter((e) => e.projectId === project.id);
  const expById = new Map(projExps.map((e) => [e.id, e]));

  let estimate = 0;
  for (const c of gateCriteria) {
    if (!gateIds.has(c.gateId) || c.estimate === undefined) continue;
    if (fy !== undefined && c.targetFy !== fy) continue;
    estimate = roundCents(estimate + c.estimate);
  }

  let committed = 0;
  let pending = 0;
  for (const e of projExps) {
    if (fy !== undefined && requestYear(e, today) !== fy) continue;
    if (e.status === ExpenseStatus.Approved) committed = roundCents(committed + (e.amount ?? 0));
    else if (isAwaiting(e)) pending = roundCents(pending + (e.amount ?? 0));
  }

  let spent = 0;
  for (const l of expenseLines) {
    const parent = expById.get(l.expenseId);
    if (!parent || parent.status !== ExpenseStatus.Approved) continue;
    if (fy !== undefined && lineYear(l, today) !== fy) continue;
    spent = roundCents(spent + (l.amount ?? 0));
  }

  let budget: number | undefined;
  if (fy === undefined) {
    budget = project.budget && project.budget > 0
      ? project.budget
      : (fiscalPlan.totals.hasAllocations ? fiscalPlan.totals.totalAllocated : undefined);
  } else {
    const fyPlan = fiscalPlan.byYear.find((y) => y.fy === fy);
    budget = fyPlan?.hasForecast ? fyPlan.forecast : undefined;
  }

  return {
    fy,
    label: fy === undefined ? "All FYs" : fiscalLabel(fy),
    budget,
    estimate,
    committed,
    pending,
    spent,
    committedVsSpent: roundCents(committed - spent)
  };
}

/** Roll up Workplan item estimates by BudgetLineCategory (`budgetLine`), optionally scoped to one FY. */
export function estimatesByCategory(
  projectId: string,
  gates: readonly Gate[],
  gateCriteria: readonly GateCriterion[],
  fy?: number
): { byCategory: Record<number, number>; uncategorized: number; total: number } {
  const gateIds = new Set(gates.filter((g) => g.projectId === projectId).map((g) => g.id));
  const byCategory: Record<number, number> = {};
  let uncategorized = 0;
  let total = 0;
  for (const c of gateCriteria) {
    if (!gateIds.has(c.gateId) || c.estimate === undefined) continue;
    if (fy !== undefined && c.targetFy !== fy) continue;
    total = roundCents(total + c.estimate);
    if (c.budgetLine !== undefined) {
      byCategory[c.budgetLine] = roundCents((byCategory[c.budgetLine] ?? 0) + c.estimate);
    } else {
      uncategorized = roundCents(uncategorized + c.estimate);
    }
  }
  return { byCategory, uncategorized, total };
}

/** Roll up Workplan item estimates by Target FY (`targetFy`). */
export function estimatesByYear(
  projectId: string,
  gates: readonly Gate[],
  gateCriteria: readonly GateCriterion[]
): { byYear: Record<number, number>; unscheduled: number; total: number } {
  const gateIds = new Set(gates.filter((g) => g.projectId === projectId).map((g) => g.id));
  const byYear: Record<number, number> = {};
  let unscheduled = 0;
  let total = 0;
  for (const c of gateCriteria) {
    if (!gateIds.has(c.gateId) || c.estimate === undefined) continue;
    total = roundCents(total + c.estimate);
    if (c.targetFy !== undefined) {
      byYear[c.targetFy] = roundCents((byYear[c.targetFy] ?? 0) + c.estimate);
    } else {
      unscheduled = roundCents(unscheduled + c.estimate);
    }
  }
  return { byYear, unscheduled, total };
}

/** Fiscal years shown in the Spending FY toggle (always includes FY 2026-27 & FY 2027-28). */
export function spendingFiscalYears(
  fiscalPlan: FiscalPlan,
  gates: readonly Gate[],
  gateCriteria: readonly GateCriterion[],
  projectId: string
): number[] {
  const gateIds = new Set(gates.filter((g) => g.projectId === projectId).map((g) => g.id));
  const set = new Set<number>([2026, 2027, ...fiscalPlan.years]);
  for (const c of gateCriteria) {
    if (gateIds.has(c.gateId) && isFiscalYear(c.targetFy)) set.add(c.targetFy);
  }
  return [...set].sort((a, b) => a - b);
}
