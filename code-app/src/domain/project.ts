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
import { BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, CommentTarget, ExpenseStatus, Priority, RaidStatus, RaidType, RecordStatus } from "./choices.ts";
import { gateName, sortCriteria, type Changes, type Outcome, type Patch, type Removal } from "./stageGate.ts";
import type { Comment, Expense, ExpenseLine, Gate, ISODay, Phase, Portfolio, Project, RaidItem } from "./types.ts";
import { fiscalLabel, fiscalYearOf, isFiscalYear, isISODay } from "./dates.ts";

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

export interface RaidInput { name: string; type: number; priority: number; status: number; due?: ISODay; details?: string; assignee: string; waitingOnExternal?: boolean; criterionId?: string; componentId?: string }

/** Validate a RAID entry. Closing needs a resolution in Details. */
export function checkRaid(input: RaidInput): string | undefined {
  if (!input.name.trim()) return "Give the item a title.";
  if (input.name.length > 200) return "Keep the title under 200 characters.";
  if (input.status === RaidStatus.Closed && !input.details?.trim()) return "Add how it was resolved.";
  if (!input.assignee?.trim()) return "Add an owner.";
  if (input.due && !isISODay(input.due)) return "Enter a valid due date.";
  return undefined;
}

export function saveRaid(existing: RaidItem | undefined, projectId: string, input: RaidInput, newId: () => string): Outcome {
  const why = checkRaid(input);
  if (why) return { ok: false, reason: why };
  const ext = !!input.waitingOnExternal;
  const fields: Record<string, unknown> = {
    name: input.name.trim(), type: input.type, priority: input.priority, status: input.status,
    due: input.due || undefined, details: input.details?.trim() || undefined, assignee: input.assignee.trim(),
    criterionId: typeof input.criterionId === "string" && input.criterionId ? input.criterionId : undefined,
    componentId: typeof input.componentId === "string" && input.componentId ? input.componentId : undefined
  };
  if (!existing) {
    if (ext) fields.waitingOnExternal = true;
    return { ok: true, patches: [], creates: [{ collection: "raidItems", record: { id: newId(), projectId, ...fields } }], summary: [`Added “${fields.name}”.`] };
  }
  const set: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    const old = (existing as unknown as Record<string, unknown>)[k];
    if (old !== v) { set[k] = v; prev[k] = old; }
  }
  if (ext !== !!existing.waitingOnExternal) {
    set.waitingOnExternal = ext;
    prev.waitingOnExternal = existing.waitingOnExternal;
  }
  if (!Object.keys(set).length) return { ok: true, patches: [], creates: [], summary: [] };
  return { ok: true, patches: [{ collection: "raidItems", id: existing.id, set, prev }], creates: [], summary: [`Saved “${fields.name}”.`] };
}

/** Checklist items on a project's gates, ordered by phase sequence then checklist sequence (for linking a log item). */
export function projectChecklistOptions(data: Portfolio, projectId: string): { id: string; label: string }[] {
  const phaseSeq = new Map(data.phases.filter((p) => p.projectId === projectId).map((p) => [p.id, p.sequence ?? 999]));
  const gates = data.gates
    .filter((g) => g.projectId === projectId)
    .sort((a, b) => (phaseSeq.get(a.phaseId ?? "") ?? 999) - (phaseSeq.get(b.phaseId ?? "") ?? 999) || gateName(a).localeCompare(gateName(b)));
  const out: { id: string; label: string }[] = [];
  for (const g of gates) {
    const gn = gateName(g);
    for (const c of sortCriteria(data.gateCriteria.filter((x) => x.gateId === g.id))) {
      out.push({ id: c.id, label: `${c.name} (${gn})` });
    }
  }
  return out;
}

/* -------------------------------------------------------------- spending */

export const isAwaiting = (e: Expense) => e.status === ExpenseStatus.Submitted || e.status === ExpenseStatus.InReview;

/** Shown as Submitted (new intake, awaiting the PM's triage), With EO (the PM drafted and sent the approval
 *  email), Approved, Returned. The keys keep their names: submitted = Submitted; witheo = With EO (In review).
 *  Both waiting stages count as "in approval". */
export type ApprovalStage = "submitted" | "witheo" | "approved" | "returned";
export const STAGE_LABEL: Record<ApprovalStage, string> = { submitted: "Submitted", witheo: "Pending", approved: "Approved", returned: "Returned" };

/** The stage an approval is at. */
export function stageOf(e: Expense): ApprovalStage {
  if (e.status === ExpenseStatus.Approved) return "approved";
  if (e.status === ExpenseStatus.Returned) return "returned";
  if (e.status === ExpenseStatus.InReview) return "witheo";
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
  const sum = (pred: (e: Expense) => boolean) => roundCents(expenses.filter(pred).reduce((s, e) => s + (e.amount ?? 0), 0));
  const committed = sum((e) => e.status === ExpenseStatus.Approved);
  const inApproval = sum(isAwaiting);
  const b = budget ?? 0;
  const potential = roundCents(committed + inApproval);
  const pct = (v: number) => (b > 0 ? Math.min(100, (v / b) * 100) : 0);
  const pctCommitted = pct(committed);
  const health: Health = complete ? "done" : b <= 0 ? "none" : committed > b ? "off" : committed >= 0.9 * b || potential > b ? "risk" : "ok";
  const spent = spentWithin(expenses, lines);
  return {
    budget: b, committed, inApproval, remaining: roundCents(b - committed), potential,
    spent, unspentCommitted: roundCents(committed - spent), pctCommitted,
    pctInApproval: Math.min(100 - pctCommitted, pct(inApproval)), pctSpent: pct(spent), health
  };
}

const roundCents = (n: number) => Math.round(n * 100) / 100;

/** Money measured as expenses inside approved commitments (lines on approved requests). */
export function spentWithin(expenses: Expense[], lines?: ExpenseLine[]): number {
  if (!lines?.length) return 0;
  const approved = new Set(expenses.filter((e) => e.status === ExpenseStatus.Approved).map((e) => e.id));
  return roundCents(lines.filter((l) => approved.has(l.expenseId)).reduce((s, l) => s + (l.amount ?? 0), 0));
}

/** Spent against one request's commitment (over-commitment shows in the UI as a warning). */
export function spentOf(e: Expense, lines: ExpenseLine[]): { spent: number; over: boolean } {
  const spent = roundCents(lines.filter((l) => l.expenseId === e.id).reduce((s, l) => s + (l.amount ?? 0), 0));
  return { spent, over: spent > (e.amount ?? 0) };
}

/* ------------------------------------------- category budget allocations */

export interface YearAllocations {
  contingency?: number;
  lines: Record<number, number>;
}

export interface BudgetAllocations {
  version: 1 | 2;
  /** Flat (v1) or rolled-up total across all FYs (v2). */
  contingency?: number;
  /** Flat (v1) or rolled-up category totals across all FYs (v2). */
  lines: Record<number, number>;
  /** Per-fiscal-year planned forecasts (key = FY start year, e.g. 2026 for FY 2026-27). */
  byYear?: Record<number, YearAllocations>;
}

function parseYearBlock(raw: unknown): YearAllocations | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as { contingency?: unknown; lines?: Record<string, unknown> };
  const lines: Record<number, number> = {};
  if (obj.lines && typeof obj.lines === "object") {
    for (const [k, v] of Object.entries(obj.lines)) {
      const cat = Number(k);
      const amt = typeof v === "number" ? v : Number(v);
      if (Number.isInteger(cat) && Number.isFinite(amt) && amt > 0) lines[cat] = roundCents(amt);
    }
  }
  const c = typeof obj.contingency === "number" ? obj.contingency : Number(obj.contingency);
  const contingency = Number.isFinite(c) && c > 0 ? roundCents(c) : undefined;
  if (contingency === undefined && Object.keys(lines).length === 0) return undefined;
  return { ...(contingency !== undefined ? { contingency } : {}), lines };
}

/** Tolerant parser for `muse_budgetallocations` JSON (supports v1 flat and v2 per-fiscal-year). */
export function parseBudgetAllocations(raw?: string): BudgetAllocations {
  if (!raw?.trim()) return { version: 1, lines: {} };
  try {
    const obj = JSON.parse(raw) as { contingency?: unknown; lines?: Record<string, unknown>; byYear?: Record<string, unknown> };
    if (!obj || typeof obj !== "object") return { version: 1, lines: {} };
    if (obj.byYear && typeof obj.byYear === "object") {
      const byYear: Record<number, YearAllocations> = {};
      const totalLines: Record<number, number> = {};
      let totalCont = 0;
      let hasCont = false;
      for (const [yk, yv] of Object.entries(obj.byYear)) {
        const fy = Number(yk);
        if (!isFiscalYear(fy)) continue;
        const block = parseYearBlock(yv);
        if (!block) continue;
        byYear[fy] = block;
        for (const [ck, amt] of Object.entries(block.lines)) {
          const cat = Number(ck);
          totalLines[cat] = roundCents((totalLines[cat] ?? 0) + amt);
        }
        if (block.contingency !== undefined) {
          totalCont = roundCents(totalCont + block.contingency);
          hasCont = true;
        }
      }
      if (Object.keys(byYear).length > 0) {
        return { version: 2, ...(hasCont ? { contingency: totalCont } : {}), lines: totalLines, byYear };
      }
    }
    const flat = parseYearBlock(obj);
    if (!flat) return { version: 1, lines: {} };
    return { version: 1, ...(flat.contingency !== undefined ? { contingency: flat.contingency } : {}), lines: flat.lines };
  } catch {
    return { version: 1, lines: {} };
  }
}

/** Serialize category allocations (v2 when `byYear` has entries, else v1 flat), omitting zero/empty entries. Returns undefined when empty. */
export function serializeBudgetAllocations(a?: BudgetAllocations): string | undefined {
  if (!a) return undefined;
  if (a.byYear && typeof a.byYear === "object") {
    const outByYear: Record<string, { contingency?: number; lines: Record<string, number> }> = {};
    for (const [yk, yv] of Object.entries(a.byYear)) {
      const fy = Number(yk);
      if (!isFiscalYear(fy) || !yv) continue;
      const lines: Record<string, number> = {};
      for (const [k, v] of Object.entries(yv.lines ?? {})) {
        const cat = Number(k);
        if (Number.isInteger(cat) && Number.isFinite(v) && v > 0) lines[String(cat)] = roundCents(v);
      }
      const contingency = yv.contingency !== undefined && Number.isFinite(yv.contingency) && yv.contingency > 0
        ? roundCents(yv.contingency) : undefined;
      if (contingency !== undefined || Object.keys(lines).length > 0) {
        outByYear[String(fy)] = { ...(contingency !== undefined ? { contingency } : {}), lines };
      }
    }
    if (Object.keys(outByYear).length > 0) {
      return JSON.stringify({ version: 2, byYear: outByYear });
    }
    // If byYear was explicitly provided (v2) and all entries were cleared, return undefined (empty).
    if (a.version === 2) return undefined;
  }
  const lines: Record<string, number> = {};
  for (const [k, v] of Object.entries(a.lines ?? {})) {
    const cat = Number(k);
    if (Number.isInteger(cat) && Number.isFinite(v) && v > 0) lines[String(cat)] = roundCents(v);
  }
  const contingency = a.contingency !== undefined && Number.isFinite(a.contingency) && a.contingency > 0
    ? roundCents(a.contingency) : undefined;
  if (contingency === undefined && Object.keys(lines).length === 0) return undefined;
  return JSON.stringify({ version: 1, ...(contingency !== undefined ? { contingency } : {}), lines });
}

/** Save category budget allocations on a project (admin-only; validates non-negative finite numbers, never blocks over-allocation). */
export function saveBudgetAllocations(project: Project, next: BudgetAllocations): Outcome {
  if (next.contingency !== undefined && (!Number.isFinite(next.contingency) || next.contingency < 0)) {
    return { ok: false, reason: "Contingency must be zero or positive." };
  }
  for (const [k, v] of Object.entries(next.lines ?? {})) {
    if (!Number.isFinite(v) || v < 0) {
      return { ok: false, reason: `${BUDGET_LINE_LABEL[Number(k)] ?? "Category"} allocation must be zero or positive.` };
    }
  }
  if (next.byYear) {
    for (const [yk, yv] of Object.entries(next.byYear)) {
      const fy = Number(yk);
      if (!isFiscalYear(fy)) return { ok: false, reason: `Invalid fiscal year (${yk}).` };
      if (yv.contingency !== undefined && (!Number.isFinite(yv.contingency) || yv.contingency < 0)) {
        return { ok: false, reason: `Contingency (${fiscalLabel(fy, true)}) must be zero or positive.` };
      }
      for (const [k, v] of Object.entries(yv.lines ?? {})) {
        if (!Number.isFinite(v) || v < 0) {
          return { ok: false, reason: `${BUDGET_LINE_LABEL[Number(k)] ?? "Category"} (${fiscalLabel(fy, true)}) forecast must be zero or positive.` };
        }
      }
    }
  }
  const serialized = serializeBudgetAllocations(next);
  if (serialized === (project.budgetAllocations || undefined)) {
    return { ok: true, patches: [], creates: [], summary: [] };
  }
  return {
    ok: true,
    patches: [{ collection: "projects", id: project.id, set: { budgetAllocations: serialized }, prev: { budgetAllocations: project.budgetAllocations } }],
    creates: [],
    summary: [`Budget allocations updated for ${project.name}.`]
  };
}

export interface CategoryBudgetRow {
  category: number;
  label: string;
  allocated?: number;
  committed: number;
  pending: number;
  spent: number;
  remaining?: number;
  over: boolean;
  /** True only when actuals (spent) exceed approved commitments. */
  overspent: boolean;
}

export interface CategoryBudgetSummary {
  rows: CategoryBudgetRow[];
  contingency?: number;
  totalAllocated: number;
  unallocated: number;
  hasAllocations: boolean;
}

export interface FiscalYearPlan {
  fy: number;
  label: string;
  shortLabel: string;
  rows: CategoryBudgetRow[];
  contingency?: number;
  forecast: number;
  hasForecast: boolean;
  committed: number;
  pending: number;
  spent: number;
  left?: number;
  over: boolean;
  overspent: boolean;
}

export interface FiscalPlan {
  years: number[];
  multiYear: boolean;
  /** True when a multi-FY project has legacy v1 flat allocations not yet assigned to individual FYs. */
  hasLegacyUnassigned: boolean;
  byYear: FiscalYearPlan[];
  totals: CategoryBudgetSummary & {
    committed: number;
    pending: number;
    spent: number;
    left?: number;
    over: boolean;
    overspent: boolean;
  };
}

/** Fiscal years for a project: starts with the current FY only, plus any FYs that have
 *  saved allocations, spending requests, or logged expense lines (and any manually added FYs in UI). */
export function projectFiscalYears(
  project: Project,
  _phases: readonly Phase[],
  _gates: readonly Gate[],
  expenses: readonly Expense[],
  lines: readonly ExpenseLine[],
  today: ISODay
): number[] {
  const years = new Set<number>([fiscalYearOf(today)]);

  const expIds = new Set<string>();
  for (const e of expenses) {
    if (e.projectId !== project.id) continue;
    expIds.add(e.id);
    years.add(requestYear(e, today));
  }
  for (const l of lines) {
    if (!expIds.has(l.expenseId)) continue;
    years.add(lineYear(l, today));
  }

  const parsed = parseBudgetAllocations(project.budgetAllocations);
  if (parsed.byYear) {
    for (const k of Object.keys(parsed.byYear)) {
      const fy = Number(k);
      if (isFiscalYear(fy)) years.add(fy);
    }
  }

  return [...years].sort((a, b) => a - b);
}

/** Full multi-FY fiscal plan for a project: Forecast, Committed (by request FY), Pending, Spent (by expense line FY),
 *  and Left — broken down by fiscal year and rolled up across all FYs. */
export function fiscalPlanOf(
  project: Project,
  phases: readonly Phase[],
  gates: readonly Gate[],
  expenses: readonly Expense[],
  lines: readonly ExpenseLine[],
  today: ISODay,
  extraYears: readonly number[] = []
): FiscalPlan {
  const yearSet = new Set(projectFiscalYears(project, phases, gates, expenses, lines, today));
  for (const y of extraYears) if (isFiscalYear(y)) yearSet.add(y);
  const years = [...yearSet].sort((a, b) => a - b);
  const multiYear = years.length > 1;

  const parsed = parseBudgetAllocations(project.budgetAllocations);
  const hasByYear = !!parsed.byYear && Object.keys(parsed.byYear).length > 0;
  const hasLegacyFlat = !hasByYear && (parsed.contingency !== undefined || Object.keys(parsed.lines).length > 0);
  const hasLegacyUnassigned = hasLegacyFlat && multiYear;

  const projExpenses = expenses.filter((e) => e.projectId === project.id);
  const expById = new Map(projExpenses.map((e) => [e.id, e]));

  const extras = new Set<number>();
  for (const k of Object.keys(parsed.lines)) extras.add(Number(k));
  if (parsed.byYear) {
    for (const yb of Object.values(parsed.byYear)) {
      for (const k of Object.keys(yb.lines)) extras.add(Number(k));
    }
  }
  for (const e of projExpenses) extras.add(e.budgetLine ?? 100000006);

  const ordered: number[] = [...BUDGET_LINE_ORDER];
  for (const cat of [...extras].sort((a, b) => a - b)) {
    if (!ordered.includes(cat)) ordered.push(cat);
  }

  // Bucket committed & pending by (fy, cat) using requestYear, and spent by (fy, cat) using lineYear.
  const key = (fy: number, cat: number) => `${fy}:${cat}`;
  const committedBy = new Map<string, number>();
  const pendingBy = new Map<string, number>();
  const spentBy = new Map<string, number>();

  for (const e of projExpenses) {
    const cat = e.budgetLine ?? 100000006;
    const fy = requestYear(e, today);
    const k = key(fy, cat);
    if (e.status === ExpenseStatus.Approved) {
      committedBy.set(k, roundCents((committedBy.get(k) ?? 0) + (e.amount ?? 0)));
    } else if (isAwaiting(e)) {
      pendingBy.set(k, roundCents((pendingBy.get(k) ?? 0) + (e.amount ?? 0)));
    }
  }

  for (const l of lines) {
    const parent = expById.get(l.expenseId);
    if (!parent || parent.status !== ExpenseStatus.Approved) continue;
    const cat = parent.budgetLine ?? 100000006;
    const fy = lineYear(l, today);
    const k = key(fy, cat);
    spentBy.set(k, roundCents((spentBy.get(k) ?? 0) + (l.amount ?? 0)));
  }

  const byYear: FiscalYearPlan[] = years.map((fy) => {
    const yearAlloc: YearAllocations | undefined = hasByYear
      ? parsed.byYear![fy]
      : !multiYear && hasLegacyFlat
        ? { lines: parsed.lines, contingency: parsed.contingency }
        : undefined;
    let forecast = yearAlloc?.contingency ?? 0;
    let hasForecast = yearAlloc?.contingency !== undefined;
    let committed = 0;
    let pending = 0;
    let spent = 0;

    const rows: CategoryBudgetRow[] = ordered.map((cat) => {
      const allocated = yearAlloc?.lines[cat];
      if (allocated !== undefined) {
        forecast = roundCents(forecast + allocated);
        hasForecast = true;
      }
      const c = committedBy.get(key(fy, cat)) ?? 0;
      const p = pendingBy.get(key(fy, cat)) ?? 0;
      const s = spentBy.get(key(fy, cat)) ?? 0;
      committed = roundCents(committed + c);
      pending = roundCents(pending + p);
      spent = roundCents(spent + s);
      const remaining = roundCents(c - s);
      const over = allocated !== undefined && c > allocated;
      return {
        category: cat,
        label: BUDGET_LINE_LABEL[cat] ?? `Category ${cat}`,
        allocated,
        committed: c,
        pending: p,
        spent: s,
        remaining,
        over,
        overspent: s > c
      };
    });

    const left = roundCents(committed - spent);
    return {
      fy,
      label: fiscalLabel(fy),
      shortLabel: fiscalLabel(fy, true),
      rows,
      contingency: yearAlloc?.contingency,
      forecast,
      hasForecast,
      committed,
      pending,
      spent,
      left,
      over: hasForecast && committed > forecast,
      overspent: spent > committed
    };
  });

  // Project-wide totals across all FYs.
  let totalCommitted = 0;
  let totalPending = 0;
  let totalSpent = 0;
  let totalCont = 0;
  let hasCont = false;
  if (hasLegacyUnassigned) {
    if (parsed.contingency !== undefined) { totalCont = parsed.contingency; hasCont = true; }
  } else {
    for (const y of byYear) {
      if (y.contingency !== undefined) { totalCont = roundCents(totalCont + y.contingency); hasCont = true; }
    }
  }

  let totalAllocated = hasCont ? totalCont : 0;
  const totalRows: CategoryBudgetRow[] = ordered.map((cat, idx) => {
    let allocSum = 0;
    let hasAlloc = false;
    let c = 0;
    let p = 0;
    let s = 0;
    for (const y of byYear) {
      const r = y.rows[idx];
      if (!hasLegacyUnassigned && r.allocated !== undefined) {
        allocSum = roundCents(allocSum + r.allocated);
        hasAlloc = true;
      }
      c = roundCents(c + r.committed);
      p = roundCents(p + r.pending);
      s = roundCents(s + r.spent);
    }
    const allocated = hasLegacyUnassigned ? parsed.lines[cat] : (hasAlloc ? allocSum : undefined);
    if (allocated !== undefined) totalAllocated = roundCents(totalAllocated + allocated);
    totalCommitted = roundCents(totalCommitted + c);
    totalPending = roundCents(totalPending + p);
    totalSpent = roundCents(totalSpent + s);
    const remaining = roundCents(c - s);
    const over = allocated !== undefined && c > allocated;
    return {
      category: cat,
      label: BUDGET_LINE_LABEL[cat] ?? `Category ${cat}`,
      allocated,
      committed: c,
      pending: p,
      spent: s,
      remaining,
      over,
      overspent: s > c
    };
  });

  const hasAllocations = hasByYear || hasLegacyFlat;
  const unallocated = roundCents((project.budget ?? 0) - totalAllocated);
  const left = roundCents(totalCommitted - totalSpent);

  return {
    years,
    multiYear,
    hasLegacyUnassigned,
    byYear,
    totals: {
      rows: totalRows,
      contingency: hasCont ? totalCont : undefined,
      totalAllocated,
      unallocated,
      hasAllocations,
      committed: totalCommitted,
      pending: totalPending,
      spent: totalSpent,
      left,
      over: hasAllocations && totalCommitted > totalAllocated,
      overspent: totalSpent > totalCommitted
    }
  };
}

/** Compute planned vs. committed/pending/spent per cost category (plus contingency and unallocated). */
export function budgetByCategory(project: Project, expenses: Expense[], lines: ExpenseLine[]): CategoryBudgetSummary {
  const parsed = parseBudgetAllocations(project.budgetAllocations);
  const spentByExp = new Map<string, number>();
  for (const l of lines) spentByExp.set(l.expenseId, (spentByExp.get(l.expenseId) ?? 0) + (l.amount ?? 0));

  const committedBy = new Map<number, number>();
  const pendingBy = new Map<number, number>();
  const spentBy = new Map<number, number>();
  const extras = new Set<number>();

  for (const k of Object.keys(parsed.lines)) extras.add(Number(k));
  for (const e of expenses) {
    const cat = e.budgetLine ?? 100000006; // fallback Other
    extras.add(cat);
    if (e.status === ExpenseStatus.Approved) {
      committedBy.set(cat, roundCents((committedBy.get(cat) ?? 0) + (e.amount ?? 0)));
      spentBy.set(cat, roundCents((spentBy.get(cat) ?? 0) + (spentByExp.get(e.id) ?? 0)));
    } else if (isAwaiting(e)) {
      pendingBy.set(cat, roundCents((pendingBy.get(cat) ?? 0) + (e.amount ?? 0)));
    }
  }

  const ordered: number[] = [...BUDGET_LINE_ORDER];
  for (const cat of [...extras].sort((a, b) => a - b)) {
    if (!ordered.includes(cat)) ordered.push(cat);
  }

  let totalAllocated = parsed.contingency ?? 0;
  const rows: CategoryBudgetRow[] = ordered.map((cat) => {
    const allocated = parsed.lines[cat];
    if (allocated !== undefined) totalAllocated = roundCents(totalAllocated + allocated);
    const committed = committedBy.get(cat) ?? 0;
    const pending = pendingBy.get(cat) ?? 0;
    const spent = spentBy.get(cat) ?? 0;
    const remaining = roundCents(committed - spent);
    const over = allocated !== undefined && committed > allocated;
    return {
      category: cat,
      label: BUDGET_LINE_LABEL[cat] ?? `Category ${cat}`,
      allocated,
      committed,
      pending,
      spent,
      remaining,
      over,
      overspent: spent > committed
    };
  });

  const hasAllocations = parsed.contingency !== undefined || Object.keys(parsed.lines).length > 0;
  const unallocated = roundCents((project.budget ?? 0) - totalAllocated);
  return { rows, contingency: parsed.contingency, totalAllocated, unallocated, hasAllocations };
}

export interface ApprovalAction { key: "approve" | "return" | "resubmit" | "draft"; label: string; set: Partial<Expense> }

const RETURN: ApprovalAction = { key: "return", label: "Return", set: { status: ExpenseStatus.Returned, step: 0 } };

/** What the PM can do with a request, and the change each makes.
 *  Submitted (new intake) → Send to EO (sends or drafts the standard "FOR APPROVAL" email; domain/emailApproval.ts).
 *  With EO → Approve, once the EO's emailed approval arrives (optionally attaching it).
 *  Either way a waiting request can be returned to its requester. A returned request can be reopened (back to
 *  Submitted). A Submitted request can also be approved directly when the EO already approved out-of-band. */
export function approvalActions(e: Expense): ApprovalAction[] {
  const stage = stageOf(e);
  if (stage === "submitted") return [
    { key: "draft", label: "Send to EO", set: { status: ExpenseStatus.InReview, step: 1 } },
    { key: "approve", label: "Approve", set: { status: ExpenseStatus.Approved, step: 2 } },
    RETURN
  ];
  if (stage === "witheo") return [
    { key: "approve", label: "Approve", set: { status: ExpenseStatus.Approved, step: 2 } },
    RETURN
  ];
  if (stage === "returned") return [{ key: "resubmit", label: "Reopen", set: { status: ExpenseStatus.Submitted, step: 1 } }];
  return [];
}

/** Who decided and when; an approval may also carry the EO's budget reference and a note. */
export interface DecisionLog {
  today: ISODay; by: string;
  /** The approver's directory id and the moment of approval (ISO date-time). */
  byId?: string; at?: string;
  budgetReference?: string; note?: string;
}

/** The approval stamp a decision log puts on a request. Empty extras are left off. */
export function approvalStamp(log: DecisionLog): Partial<Expense> {
  const out: Partial<Expense> = { decisionDate: log.today, decisionBy: log.by };
  if (log.byId) out.approvedById = log.byId;
  if (log.at) out.approvedOn = log.at;
  if (log.budgetReference?.trim()) out.budgetReference = log.budgetReference.trim();
  if (log.note?.trim()) out.decisionNote = log.note.trim();
  return out;
}

/** Apply a decision. Approving stamps the request: who, when, and anything the approver added. A return is a
 *  decision too: it stamps who and when (no note — the approver isn't asked), so the member's Decision section is
 *  never an empty heading. Reopening doesn't stamp: it would write over the return's trail. */
export function applyApproval(e: Expense, action: ApprovalAction, budget: Budget, log?: DecisionLog): Changes {
  if (action.key === "approve") {
    const set = { ...action.set, ...(log ? approvalStamp(log) : {}) };
    if (action.set.status === ExpenseStatus.Approved && budget.budget > 0 && budget.committed + (e.amount ?? 0) > budget.budget) {
      // Allowed, but said out loud: committing past the budget makes the project Off track.
      return { ok: true, patches: [patchExpense(e, set)], creates: [], summary: [`${e.name} approved. Committed now exceeds the budget.`] };
    }
    return { ok: true, patches: [patchExpense(e, set)], creates: [], summary: [`${e.name} approved.`] };
  }
  const verb = action.key === "return" ? "returned" : "resubmitted";
  const set = action.key === "return" && log ? { ...action.set, decisionDate: log.today, decisionBy: log.by } : action.set;
  return { ok: true, patches: [patchExpense(e, set)], creates: [], summary: [`${e.name} ${verb}.`] };
}

const patchExpense = (e: Expense, set: Partial<Expense>): Patch => ({
  // The set is copied: a caller may add to its patch, and the action it came from is shared.
  collection: "expenses", id: e.id, set: { ...set }, prev: Object.fromEntries(Object.keys(set).map((k) => [k, (e as unknown as Record<string, unknown>)[k]]))
});

/** A spending request, in the approval template's terms: Title (name), Total cost (amount), Payment method,
 *  Source of funds (optional: often known only after approval), Rationale (justification), Owner (assignee/ownerId)
 *  and Category (budgetLine). */
export interface ExpenseInput {
  name: string; amount: number; paymentMethod?: number; sourceOfFunds?: string; justification?: string;
  assignee: string; ownerId?: string; budgetLine?: number;
  vendor?: string; date?: ISODay;
  /** The fiscal year it's budgeted in (the calendar year it starts). Required on a new request. */
  fiscalYear?: number;
  /** Who is submitting: stamped on a new request only. */
  requestedById?: string;
  /** The reference a new request is given (nextReference). Never changes an existing one. */
  reference?: string;
  /** Optional linked project component. */
  componentId?: string;
}

/* ------------------------------------------------- fiscal year on costs */

/** The fiscal year a request counts in: as recorded, else from its date (older requests had a needed-by date), else the day it was raised. */
export const requestYear = (e: Expense, today: ISODay): number => {
  if (isFiscalYear(e.fiscalYear)) return e.fiscalYear;
  const day = isISODay(e.date) ? e.date : isISODay(e.submittedOn) ? e.submittedOn : today;
  return fiscalYearOf(day);
};
/** The fiscal year an expense counts in: as recorded, else from the date it was incurred. */
export const lineYear = (l: ExpenseLine, today: ISODay): number => {
  if (isFiscalYear(l.fiscalYear)) return l.fiscalYear;
  return fiscalYearOf(isISODay(l.date) ? l.date : today);
};
/** The years a cost form offers: two back, this one, two ahead, and the one already chosen. Latest first. */
export function fiscalYearChoices(today: ISODay, chosen?: number): number[] {
  const now = fiscalYearOf(today);
  const years = new Set([now + 2, now + 1, now, now - 1, now - 2]);
  if (isFiscalYear(chosen)) years.add(chosen);
  return [...years].sort((a, b) => b - a);
}
export { fiscalLabel };
/** The fiscal years a project's requests count in, latest first. */
export const requestYears = (expenses: Expense[], today: ISODay): number[] =>
  [...new Set(expenses.map((e) => requestYear(e, today)))].sort((a, b) => b - a);

/* ------------------------------------------------- request references */

const CODE_SKIP = new Set(["THE", "A", "AN", "OF", "AND", "FOR", "IN", "ON", "TO"]);
/** A code suggested from the name: its first real word, e.g. "Hockey: Faster Than Ever" -> HOCKEY. */
export function suggestCode(name: string): string {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const word = words.find((w) => !CODE_SKIP.has(w)) ?? words[0] ?? "PRJ";
  return word.slice(0, 10);
}
/** A typed code, tidied: capitals and digits only. */
export const cleanCode = (v: string | undefined) => (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/** The code a project's references use: its own, else one suggested from its name. */
export const projectCode = (p: Pick<Project, "name" | "code">) => cleanCode(p.code) || suggestCode(p.name);
/** A code an admin sets must be short and not another project's. */
export function checkCode(code: string, projectId: string, projects: Pick<Project, "id" | "name" | "code">[]): string | undefined {
  if (!code) return undefined;
  if (code.length < 2 || code.length > 12) return "A project code is 2 to 12 letters or digits.";
  const other = projects.find((p) => p.id !== projectId && projectCode(p) === code);
  return other ? `${other.name} already uses the code ${code}.` : undefined;
}

/** The next reference for a project and fiscal year: HOCKEY-FY26-27-004, counting up from 001. Counted across every
 *  request with the same start, so two projects that share a code still get different numbers. */
export function nextReference(project: Pick<Project, "name" | "code">, fiscalYear: number, expenses: Pick<Expense, "reference">[]): string {
  const yy = (n: number) => String(n % 100).padStart(2, "0");
  const prefix = `${projectCode(project)}-FY${yy(fiscalYear)}-${yy(fiscalYear + 1)}-`;
  let max = 0;
  for (const e of expenses) {
    const r = e.reference?.toUpperCase();
    if (!r?.startsWith(prefix)) continue;
    const n = Number(r.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(3, "0");
}

/** The source of funds as typed: an IO, a grant, a cost centre, anything. "IO: 1009093" and "1009093" are the same
 *  IO, so an IO keeps just its number; other text is kept as written. Empty means not known yet. */
export const cleanIo = (v: string | undefined) => v?.trim().replace(/^IO\s*[:#-]?\s*(?=\d)/i, "").trim() || undefined;
/** How a source of funds reads: a bare number is an IO ("IO: 1009093"); anything else as typed. */
export const fundsLabel = (v: string | undefined) => (v ? (/^\d+$/.test(v) ? `IO: ${v}` : v) : undefined);

/** Add or correct a request's source of funds at any stage, approved included: it often arrives after the approval
 *  and isn't part of the decision. Blank clears it. */
export function setSourceOfFunds(e: Expense, value: string | undefined): Outcome {
  const next = cleanIo(value);
  if (next === cleanIo(e.sourceOfFunds)) return { ok: false, reason: "Nothing changed." };
  // "" clears the column: an undefined value is left out of the write.
  return { ok: true, patches: [patchExpense(e, { sourceOfFunds: next ?? "" })], creates: [],
    summary: [next ? `Source of funds for “${e.name}” set to ${fundsLabel(next)}.` : `Source of funds for “${e.name}” cleared.`] };
}

/** Create a request (Submitted, step 1) or edit one that isn't approved. A new request needs every template field;
 *  an older one raised before the template can still be edited without them. Admins/PM can also edit a With EO
 *  request directly; members cannot once it's with the EO. */
export function saveExpense(existing: Expense | undefined, projectId: string, input: ExpenseInput, newId: () => string, admin = false): Outcome {
  if (!input.name.trim()) return { ok: false, reason: "Give the request a title." };
  if (!(input.amount > 0)) return { ok: false, reason: "Enter a total cost above zero." };
  if (!Number.isInteger(input.amount)) return { ok: false, reason: "Enter whole dollars." };
  const template = !existing || existing.paymentMethod !== undefined || existing.sourceOfFunds !== undefined;
  if (template && input.paymentMethod === undefined) return { ok: false, reason: "Choose a payment method." };
  if (!input.assignee?.trim()) return { ok: false, reason: "Add an owner." };
  if (template && input.budgetLine === undefined) return { ok: false, reason: "Choose a category." };
  if (!existing && !isFiscalYear(input.fiscalYear)) return { ok: false, reason: "Choose the fiscal year." };
  if (input.fiscalYear !== undefined && !isFiscalYear(input.fiscalYear)) return { ok: false, reason: "Choose the fiscal year." };
  if (existing && existing.status === ExpenseStatus.Approved) return { ok: false, reason: "Approved requests can't change. Raise a new one." };
  if (existing && !admin && existing.status === ExpenseStatus.InReview) return { ok: false, reason: "It's with the EO and can't be edited." };
  const fields = {
    name: input.name.trim(), amount: input.amount, paymentMethod: input.paymentMethod, sourceOfFunds: cleanIo(input.sourceOfFunds),
    justification: input.justification?.trim() || undefined, assignee: input.assignee.trim(), ownerId: input.ownerId || undefined,
    budgetLine: input.budgetLine, vendor: input.vendor?.trim() || undefined, date: input.date || undefined,
    fiscalYear: input.fiscalYear ?? existing?.fiscalYear,
    componentId: typeof input.componentId === "string" && input.componentId ? input.componentId : undefined
  };
  if (!existing) {
    const record = { id: newId(), projectId, status: ExpenseStatus.Submitted, step: 1 } as Record<string, unknown> & { id: string };
    for (const [k, v] of Object.entries({ ...fields, requestedById: input.requestedById || undefined, reference: input.reference || undefined })) if (v !== undefined) record[k] = v;
    return { ok: true, patches: [], creates: [{ collection: "expenses", record }], summary: [`Request “${fields.name}” added.`] };
  }
  const set: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    const old = (existing as unknown as Record<string, unknown>)[k];
    if (old !== v) { set[k] = v; prev[k] = old; }
  }
  // Clearing the source of funds must reach the store: "" clears the column, undefined would be left out.
  if ("sourceOfFunds" in set && set.sourceOfFunds === undefined) set.sourceOfFunds = "";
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
  /** The fiscal year it counts in (the calendar year it starts). Required on a new expense. */
  fiscalYear?: number;
  /** Optional linked project component. */
  componentId?: string;
}

/** The team records an expense against an approved request; a correction edits the line. */
export function saveLine(e: Expense, input: ExpenseLineInput, newId: () => string, existing?: ExpenseLine): Outcome {
  if (!canLogExpenses(e)) return { ok: false, reason: "Approve the request first." };
  if (!input.name.trim()) return { ok: false, reason: "Describe the expense." };
  if (!input.assignee?.trim()) return { ok: false, reason: "Add who recorded it." };
  if (!input.date || !isISODay(input.date)) return { ok: false, reason: "Enter a valid date the expense was incurred." };
  if (!Number.isFinite(input.amount) || !(input.amount > 0)) return { ok: false, reason: "Enter an amount above zero." };
  if (Math.abs(input.amount * 100 - Math.round(input.amount * 100)) > 1e-6) return { ok: false, reason: "Enter dollars and cents (up to 2 decimal places)." };
  const amount = roundCents(input.amount);
  if (!existing && !isFiscalYear(input.fiscalYear)) return { ok: false, reason: "Choose the fiscal year." };
  if (input.fiscalYear !== undefined && !isFiscalYear(input.fiscalYear)) return { ok: false, reason: "Choose the fiscal year." };
  const fields = { name: input.name.trim(), amount, date: input.date, assignee: input.assignee.trim(),
    vendor: input.vendor?.trim() || undefined, reference: input.reference?.trim() || undefined, notes: input.notes?.trim() || undefined,
    fiscalYear: input.fiscalYear ?? existing?.fiscalYear,
    componentId: typeof input.componentId === "string" && input.componentId ? input.componentId : undefined };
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

/* ------------------------------------------------------- deletions (admin) */

/** Delete a spending request — an admin's act (the member role has no Delete). Its expense lines go first, and the
 *  approval record goes with the request: the decision lives on the request itself. Final: deletes can't be undone.
 *  Also removes any logged updates belonging to the request. */
export function removeExpense(e: Expense, lines: ExpenseLine[], comments: readonly Comment[] = []): Outcome {
  const removes: Removal[] = [
    ...lines.filter((l) => l.expenseId === e.id).map((l) => ({ collection: "expenseLines" as const, id: l.id })),
    ...comments
      .filter((c) => c.targetType === CommentTarget.SpendingRequest && c.targetId === e.id)
      .map((c) => ({ collection: "comments" as const, id: c.id })),
    { collection: "expenses" as const, id: e.id }
  ];
  return { ok: true, patches: [], creates: [], removes, summary: [`${e.name} deleted.`] };
}

/** Delete one logged expense line — an admin's act. Final. */
export function removeExpenseLine(l: ExpenseLine): Outcome {
  return { ok: true, patches: [], creates: [], removes: [{ collection: "expenseLines" as const, id: l.id }], summary: [`${l.name} deleted.`] };
}

/** Delete a log item — an admin's act (the member role has no Delete). Final: deletes can't be undone.
 *  Also removes any logged updates belonging to the item. */
export function removeRaid(r: RaidItem, comments: readonly Comment[] = []): Changes {
  const removes: Removal[] = [
    ...comments
      .filter((c) => c.targetType === CommentTarget.Raid && c.targetId === r.id)
      .map((c) => ({ collection: "comments" as const, id: c.id })),
    { collection: "raidItems" as const, id: r.id }
  ];
  return { ok: true, patches: [], creates: [], removes, summary: [`“${r.name}” deleted.`] };
}

/* ----------------------------------------------------- work item updates */

export const MAX_UPDATE_LENGTH = 4000;

export interface UpdateTarget {
  targetType: number;
  targetId: string;
  projectId: string;
  name: string;
}

function buildUpdateRecord(
  target: UpdateTarget,
  cleanBody: string,
  author: { name?: string; id?: string },
  newId: () => string,
  nowIso: string
): Comment {
  const firstLine = cleanBody.split(/\r?\n/, 1)[0].replace(/\s+/g, " ").trim();
  const summaryName = firstLine.length > 120 ? `${firstLine.slice(0, 119)}…` : (firstLine || target.name.slice(0, 120));
  return {
    id: newId(),
    name: summaryName,
    body: cleanBody,
    targetType: target.targetType,
    targetId: target.targetId,
    projectId: target.projectId,
    ...(author.name?.trim() ? { author: author.name.trim() } : {}),
    ...(author.id ? { authorId: author.id } : {}),
    createdOn: nowIso
  };
}

/** Updates logged on one work item (Gate, Requirement, RAID item, or Spending request), newest first. */
export function itemUpdates(comments: readonly Comment[], targetType: number, targetId: string): Comment[] {
  return comments
    .map((c, idx) => ({ c, idx }))
    .filter(({ c }) => c.targetType === targetType && c.targetId === targetId)
    .sort((a, b) => (b.c.createdOn ?? "").localeCompare(a.c.createdOn ?? "") || b.idx - a.idx)
    .map(({ c }) => c);
}

/** Append a dated update to any work item (backed by `muse_comment`). */
export function addItemUpdate(
  target: UpdateTarget,
  body: string,
  author: { name?: string; id?: string },
  newId: () => string,
  nowIso = new Date().toISOString()
): Outcome {
  const clean = body.trim();
  if (!clean) return { ok: false, reason: "Write an update first." };
  if (clean.length > MAX_UPDATE_LENGTH) return { ok: false, reason: "Keep each update under 4,000 characters." };
  const record = buildUpdateRecord(target, clean, author, newId, nowIso);
  return {
    ok: true,
    patches: [],
    creates: [{ collection: "comments", record: record as unknown as Record<string, unknown> & { id: string } }],
    summary: [`Update logged on “${target.name}”.`]
  };
}

/** Delete one logged update — an admin's act (the member role has no Delete). Final. */
export function removeItemUpdate(entry: Comment): Changes {
  return {
    ok: true,
    patches: [],
    creates: [],
    removes: [{ collection: "comments", id: entry.id }],
    summary: ["Update deleted."]
  };
}

/** Close a log item without overwriting its details, optionally recording a closure note as an update. */
export function closeRaid(
  item: RaidItem,
  closureNote: string,
  author: { name?: string; id?: string },
  newId: () => string,
  nowIso = new Date().toISOString()
): Outcome {
  const clean = closureNote.trim();
  const noteBody = clean ? `Closure note: ${clean}` : "";
  if (noteBody.length > MAX_UPDATE_LENGTH) return { ok: false, reason: "Keep each update under 4,000 characters." };
  const patches: Patch[] = item.status === RaidStatus.Closed
    ? []
    : [{ collection: "raidItems", id: item.id, set: { status: RaidStatus.Closed }, prev: { status: item.status } }];
  const creates = noteBody
    ? [{
        collection: "comments" as const,
        record: buildUpdateRecord(
          { targetType: CommentTarget.Raid, targetId: item.id, projectId: item.projectId, name: item.name },
          noteBody,
          author,
          newId,
          nowIso
        ) as unknown as Record<string, unknown> & { id: string }
      }]
    : [];
  return {
    ok: true,
    patches,
    creates,
    summary: [`Closed “${item.name}”.`]
  };
}

/** Updates logged on one RAID item, newest first. */
export function raidUpdates(comments: readonly Comment[], raidId: string): Comment[] {
  return itemUpdates(comments, CommentTarget.Raid, raidId);
}

/** Append a dated update to a RAID item (backed by `muse_comment`). */
export function addRaidUpdate(
  item: RaidItem,
  body: string,
  author: { name?: string; id?: string },
  newId: () => string,
  nowIso = new Date().toISOString()
): Outcome {
  return addItemUpdate({ targetType: CommentTarget.Raid, targetId: item.id, projectId: item.projectId, name: item.name }, body, author, newId, nowIso);
}

/** Delete one logged update — an admin's act (the member role has no Delete). Final. */
export function removeRaidUpdate(entry: Comment): Changes {
  return removeItemUpdate(entry);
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

export function projectView(data: Pick<Portfolio, "raidItems" | "expenses" | "expenseLines">, project: Project, today: ISODay, programmeEnd?: ISODay): ProjectView {
  const raid = sortRaid(data.raidItems.filter((r) => r.projectId === project.id), today);
  const expenses = data.expenses.filter((e) => e.projectId === project.id)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.name.localeCompare(b.name));
  const complete = project.status === RecordStatus.Complete;
  const counts = raidCounts(raid, today);
  const endDay = programmeEnd ?? project.end;
  const late = !complete && !!endDay && endDay < today;
  const worst = Math.max(late ? 1 : 0, counts.alerts);
  const schedule: Health = complete ? "done" : worst >= 3 ? "off" : worst >= 1 ? "risk" : "ok";
  return { project, raid, expenses, counts, budget: budgetOf(project.budget, expenses, complete, data.expenseLines), late, schedule };
}

/* ------------------------------------------------- the Spending tab's list */

export type SpendFilter = "awaiting" | "approved" | "returned" | "all";

/** How many requests each filter shows. */
export function spendCounts(expenses: Expense[]): Record<SpendFilter, number> {
  const c = { awaiting: 0, approved: 0, returned: 0, all: expenses.length };
  for (const e of expenses) { const s = stageOf(e); c[s === "submitted" || s === "witheo" ? "awaiting" : s]++; }
  return c;
}

const STAGE_ORDER: Record<ApprovalStage, number> = { submitted: 0, witheo: 1, returned: 2, approved: 3 };

/** The requests a filter and search show, in working order: awaiting approval first (oldest first, so nothing waits
 *  forever; to vet before with the EO), then returned, then approved (latest decision first). Search matches the title, vendor, owner, category
 *  and internal order. */
export function spendRows(expenses: Expense[], filter: SpendFilter, search = "", categoryLabel: (e: Expense) => string = () => ""): Expense[] {
  const q = search.trim().toLowerCase();
  const words = q ? q.split(/\s+/) : [];
  const hay = (e: Expense) => [e.name, e.vendor, e.assignee, categoryLabel(e), e.sourceOfFunds].filter(Boolean).join(" ").toLowerCase();
  const day = (e: Expense) => e.submittedOn ?? e.date ?? "";
  return expenses
    .filter((e) => filter === "all" || (filter === "awaiting" ? isAwaiting(e) : stageOf(e) === filter))
    .filter((e) => !words.length || words.every((w) => hay(e).includes(w)))
    .sort((a, b) => {
      const sa = stageOf(a), sb = stageOf(b);
      if (sa !== sb) return STAGE_ORDER[sa] - STAGE_ORDER[sb];
      if (sa === "approved") return (b.approvedOn ?? b.decisionDate ?? "").localeCompare(a.approvedOn ?? a.decisionDate ?? "") || a.name.localeCompare(b.name);
      return day(a).localeCompare(day(b)) || a.name.localeCompare(b.name);
    });
}

/** A request's expenses, newest first, with what's left of its commitment. */
export function requestLines(e: Expense, lines: ExpenseLine[]): { lines: ExpenseLine[]; spent: number; left: number; over: boolean } {
  const mine = lines.filter((l) => l.expenseId === e.id).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.name.localeCompare(b.name));
  const spent = roundCents(mine.reduce((s, l) => s + (l.amount ?? 0), 0));
  return { lines: mine, spent, left: roundCents((e.amount ?? 0) - spent), over: spent > (e.amount ?? 0) };
}
