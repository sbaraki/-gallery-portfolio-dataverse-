/**
 * Unified Workplan rules: standard Success criteria template and live 4-layer FY financial rollups
 * computed directly from Workplan items (GateCriterion) — no separate Components table.
 * Pure, unit-tested (tests/components.test.ts).
 */
import {
  CheckStatus, CommentTarget, CriterionStatus, DELIVERABLE_STATUS_LABEL, DeliverableStatus,
  deliverableStatusOf, ExpenseStatus
} from "./choices.ts";
import { fiscalLabel, isFiscalYear, isISODay } from "./dates.ts";
import type { AcceptanceCriterion, Actor, Comment, Expense, ExpenseLine, Gate, GateCriterion, ISODay, Project } from "./types.ts";
import { isAwaiting, lineYear, requestYear, type FiscalPlan } from "./project.ts";
import { type NewRecord, type Outcome, type Patch, type Removal } from "./stageGate.ts";

type NewId = (prefix: string) => string;
const ok = (patches: Patch[], summary: string[], creates: NewRecord[] = [], removes: Removal[] = []): Outcome =>
  ({ ok: true, patches, creates, removes, summary });
const no = (reason: string): Outcome => ({ ok: false, reason });
const roundCents = (n: number) => Math.round(n * 100) / 100;
const URL_RE = /^https?:\/\/\S+$/i;

/** Whether a Scope item is still open. The Status pill is the source of truth (Complete means Complete,
 *  regardless of unchecked subtasks). Retired requirement rows (no Scope status) read as closed. */
export function isWorkplanItemOpen(c: GateCriterion): boolean {
  if (c.deliverableStatus === undefined) return false;
  return c.deliverableStatus !== DeliverableStatus.Complete;
}

/* ------------------------------------------- Deliverables & Subtasks */

export const isSubtaskDone = (s: Pick<AcceptanceCriterion, "status">): boolean =>
  s.status === CheckStatus.Met || s.status === CheckStatus.NotApplicable;

/** Return a deliverable's subtasks in stable display order (sequence, then due date, then name). */
export function subtasksOf(deliverableId: string, all: readonly AcceptanceCriterion[]): AcceptanceCriterion[] {
  return all
    .filter((s) => s.requirementId === deliverableId)
    .sort((a, b) =>
      (a.sequence ?? 99) - (b.sequence ?? 99)
      || (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99")
      || a.name.localeCompare(b.name)
    );
}

export interface EffectiveDue {
  date?: ISODay;
  source: "subtask" | "target";
  subtaskName?: string;
}

/** Main Scope table DUE date: earliest due date among open subtasks, falling back to the deliverable's target delivery date. */
export function effectiveDueOf(
  deliverable: Pick<GateCriterion, "due">,
  subtasks: readonly AcceptanceCriterion[]
): EffectiveDue {
  let next: AcceptanceCriterion | undefined;
  for (const s of subtasks) {
    if (isSubtaskDone(s) || !s.due) continue;
    if (!next || s.due < next.due!) next = s;
  }
  if (next?.due) return { date: next.due, source: "subtask", subtaskName: next.name };
  return { date: deliverable.due, source: "target" };
}

/** Move a Scope deliverable to a lifecycle status (Open / In Progress / Ready for Review / Ready for Production / Complete). Never frozen by gates. */
export function setDeliverableStatus(c: GateCriterion, nextStatus: number, who?: Actor): Outcome {
  if (c.deliverableStatus === undefined) return no("This requirement row is retired; it can't be edited as a Scope item.");
  if (!(nextStatus in DELIVERABLE_STATUS_LABEL)) return no("Pick a valid status.");
  const cur = deliverableStatusOf(c);
  if (cur === nextStatus && c.deliverableStatus === nextStatus) return ok([], []);
  const nextLegacy = nextStatus === DeliverableStatus.Complete ? CriterionStatus.Met : CriterionStatus.Pending;
  const set: Partial<GateCriterion> = { deliverableStatus: nextStatus };
  const prev: Partial<GateCriterion> = { deliverableStatus: c.deliverableStatus };
  if (c.status !== nextLegacy) {
    set.status = nextLegacy;
    prev.status = c.status;
    if (nextLegacy === CriterionStatus.Met) {
      set.reviewedOn = who?.today;
      set.reviewedBy = who?.by || undefined;
      prev.reviewedOn = c.reviewedOn;
      prev.reviewedBy = c.reviewedBy;
    } else {
      set.reviewedOn = undefined;
      set.reviewedBy = undefined;
      prev.reviewedOn = c.reviewedOn;
      prev.reviewedBy = c.reviewedBy;
    }
  }
  return ok([{ collection: "gateCriteria", id: c.id, set, prev }], [`${c.name} → ${DELIVERABLE_STATUS_LABEL[nextStatus]}.`]);
}

export interface DeliverableInput {
  name: string;
  gateId?: string;
  due?: ISODay;
  category?: string;
  description?: string;
  assignee?: string;
  code?: string;
  buildRoute?: number;
  estimate?: number;
  targetFy?: number;
  budgetLine?: number;
  deliverableStatus?: number;
}

/** Add a Scope deliverable to a project (anchored to a project gate for Dataverse linkage; never blocked by gate decisions). */
export function addDeliverable(
  anchorGate: Gate,
  existingInProject: readonly GateCriterion[],
  input: DeliverableInput,
  newId: NewId
): Outcome {
  const n = input.name.trim();
  if (!n) return no("Give this scope item a title.");
  if (existingInProject.some((c) => c.name.trim().toLowerCase() === n.toLowerCase())) {
    return no("This project already has a scope item with that title.");
  }
  const due = input.due?.trim() || undefined;
  if (due && !isISODay(due)) return no("Pick a valid target delivery date.");
  if (input.estimate !== undefined && (!Number.isFinite(input.estimate) || input.estimate < 0)) {
    return no("Estimate must be zero or positive.");
  }
  const delStatus = input.deliverableStatus !== undefined && input.deliverableStatus in DELIVERABLE_STATUS_LABEL
    ? input.deliverableStatus
    : DeliverableStatus.Open;
  const legacyStatus = delStatus === DeliverableStatus.Complete ? CriterionStatus.Met : CriterionStatus.Pending;
  const category = input.category?.trim().slice(0, 60) || undefined;
  const description = input.description?.trim() || undefined;
  const assignee = input.assignee?.trim() || undefined;
  const code = input.code?.trim().toUpperCase().slice(0, 20) || undefined;
  const estimate = input.estimate !== undefined ? Math.round(input.estimate * 100) / 100 : undefined;
  const sequence = Math.max(0, ...existingInProject.map((c) => c.sequence ?? 0)) + 1;
  return ok([], [`${n} added to Scope.`], [{
    collection: "gateCriteria",
    record: {
      id: newId("crit"),
      name: n,
      gateId: anchorGate.id,
      sequence,
      status: legacyStatus,
      deliverableStatus: delStatus,
      ...(due ? { due } : {}),
      ...(category ? { category } : {}),
      ...(description ? { description } : {}),
      ...(assignee ? { assignee } : {}),
      ...(code ? { code } : {}),
      ...(input.buildRoute !== undefined ? { buildRoute: input.buildRoute } : {}),
      ...(estimate !== undefined ? { estimate } : {}),
      ...(input.targetFy !== undefined ? { targetFy: input.targetFy } : {}),
      ...(input.budgetLine !== undefined ? { budgetLine: input.budgetLine } : {})
    }
  }]);
}

/** Update a Scope deliverable's fields (never frozen by gate decisions). */
export function updateDeliverable(
  c: GateCriterion,
  existingInProject: readonly GateCriterion[],
  input: DeliverableInput
): Outcome {
  if (c.deliverableStatus === undefined) return no("This requirement row is retired; it can't be edited as a Scope item.");
  const n = input.name.trim();
  if (!n) return no("A scope item needs a title.");
  if (existingInProject.some((x) => x.id !== c.id && x.name.trim().toLowerCase() === n.toLowerCase())) {
    return no("This project already has a scope item with that title.");
  }
  const due = input.due?.trim() || undefined;
  if (due && !isISODay(due)) return no("Pick a valid target delivery date.");
  if (input.estimate !== undefined && (!Number.isFinite(input.estimate) || input.estimate < 0)) {
    return no("Estimate must be zero or positive.");
  }
  const category = input.category?.trim().slice(0, 60) || undefined;
  const description = input.description?.trim() || undefined;
  const set: Partial<GateCriterion> = {};
  const prev: Partial<GateCriterion> = {};
  if (n !== c.name) { set.name = n; prev.name = c.name; }
  if ("gateId" in input && input.gateId && input.gateId !== c.gateId) {
    set.gateId = input.gateId;
    prev.gateId = c.gateId;
  }
  if (due !== (c.due || undefined)) { set.due = due; prev.due = c.due; }
  if (category !== (c.category || undefined)) { set.category = category; prev.category = c.category; }
  if (description !== (c.description || undefined)) { set.description = description; prev.description = c.description; }
  if ("assignee" in input) {
    const assignee = input.assignee?.trim() || undefined;
    if (assignee !== (c.assignee || undefined)) { set.assignee = assignee; prev.assignee = c.assignee; }
  }
  if ("code" in input) {
    const code = input.code?.trim().toUpperCase().slice(0, 20) || undefined;
    if (code !== (c.code || undefined)) { set.code = code; prev.code = c.code; }
  }
  if ("buildRoute" in input && input.buildRoute !== c.buildRoute) { set.buildRoute = input.buildRoute; prev.buildRoute = c.buildRoute; }
  if ("estimate" in input) {
    const est = input.estimate !== undefined ? Math.round(input.estimate * 100) / 100 : undefined;
    if (est !== c.estimate) { set.estimate = est; prev.estimate = c.estimate; }
  }
  if ("targetFy" in input && input.targetFy !== c.targetFy) { set.targetFy = input.targetFy; prev.targetFy = c.targetFy; }
  if ("budgetLine" in input && input.budgetLine !== c.budgetLine) { set.budgetLine = input.budgetLine; prev.budgetLine = c.budgetLine; }
  if ("deliverableStatus" in input && input.deliverableStatus !== undefined && input.deliverableStatus !== c.deliverableStatus) {
    set.deliverableStatus = input.deliverableStatus;
    prev.deliverableStatus = c.deliverableStatus;
    const legacy = input.deliverableStatus === DeliverableStatus.Complete ? CriterionStatus.Met : CriterionStatus.Pending;
    if (legacy !== c.status) { set.status = legacy; prev.status = c.status; }
  }
  if (!Object.keys(set).length) return ok([], []);
  return ok([{ collection: "gateCriteria", id: c.id, set, prev }], ["Scope saved."]);
}

/** Assign or unassign a Deliverable Lead (never frozen by gate decisions). */
export function assignDeliverable(c: GateCriterion, team: readonly string[], name: string | undefined): Outcome {
  const clean = name?.trim() || undefined;
  if (clean && !team.includes(clean)) return no("Assign someone on this project's team.");
  if (clean === (c.assignee || undefined)) return ok([], []);
  return ok(
    [{ collection: "gateCriteria", id: c.id, set: { assignee: clean }, prev: { assignee: c.assignee } }],
    [clean ? `${c.name} assigned to ${clean}.` : `${c.name} unassigned.`]
  );
}

/** Set or clear a reference document link on a Deliverable (never frozen by gate decisions). */
export function setDeliverableLink(c: GateCriterion, url: string): Outcome {
  const u = url.trim() || undefined;
  if (u && !URL_RE.test(u)) return no("A document link must start with https://");
  if (u === (c.documentUrl || undefined)) return ok([], []);
  return ok(
    [{ collection: "gateCriteria", id: c.id, set: { documentUrl: u }, prev: { documentUrl: c.documentUrl } }],
    [u ? `Link saved on ${c.name}.` : `Link removed from ${c.name}.`]
  );
}

/** Set or clear Notes (brief details) on a Scope item (never frozen by gate decisions). */
export function setDeliverableNotes(c: GateCriterion, notes: string): Outcome {
  const clean = notes.trim() || undefined;
  if (clean === (c.description?.trim() || undefined)) return ok([], []);
  return ok(
    [{ collection: "gateCriteria", id: c.id, set: { description: clean }, prev: { description: c.description } }],
    [clean ? `Notes saved on ${c.name}.` : `Notes cleared on ${c.name}.`]
  );
}

/** Remove a Deliverable, its subtasks and their logged updates (children first). */
export function removeDeliverable(c: GateCriterion, subtasks: readonly AcceptanceCriterion[], comments: readonly Comment[] = []): Outcome {
  if (c.deliverableStatus === undefined) return no("This requirement row is retired; it can't be edited as a Scope item.");
  const removes: Removal[] = [
    ...subtasks.filter((s) => s.requirementId === c.id).map((s) => ({ collection: "acceptanceCriteria" as const, id: s.id })),
    ...comments.filter((x) => x.targetType === CommentTarget.Requirement && x.targetId === c.id).map((x) => ({ collection: "comments" as const, id: x.id })),
    { collection: "gateCriteria", id: c.id }
  ];
  return ok([], [`${c.name} removed from Scope.`], [], removes);
}

export interface SubtaskInput {
  name: string;
  assignee?: string;
  due?: ISODay;
  phaseId?: string;
}

/** Add a subtask under a Scope deliverable (Checkbox, Task, Assignee, Due Date, optional Phase tag). */
export function addSubtask(
  deliverable: GateCriterion,
  existingSubtasks: readonly AcceptanceCriterion[],
  input: SubtaskInput,
  newId: NewId,
  _gateByPhase?: ReadonlyMap<string, Gate>
): Outcome {
  const n = input.name.trim();
  if (!n) return no("Describe the subtask.");
  const due = input.due?.trim() || undefined;
  if (due && !isISODay(due)) return no("Pick a valid due date.");
  const phaseId = input.phaseId?.trim() || undefined;
  const assignee = input.assignee?.trim() || undefined;
  const sequence = Math.max(0, ...existingSubtasks.map((s) => s.sequence ?? 0)) + 1;
  return ok([], [`Subtask added to ${deliverable.name}.`], [{
    collection: "acceptanceCriteria",
    record: {
      id: newId("sub"),
      name: n,
      requirementId: deliverable.id,
      sequence,
      status: CheckStatus.Open,
      ...(assignee ? { assignee } : {}),
      ...(due ? { due } : {}),
      ...(phaseId ? { phaseId } : {})
    }
  }]);
}

/** Toggle a subtask's checkbox (Open <-> Met). Independent of gate decisions. */
export function toggleSubtask(subtask: AcceptanceCriterion, _gateByPhase?: ReadonlyMap<string, Gate>): Outcome {
  const next = isSubtaskDone(subtask) ? CheckStatus.Open : CheckStatus.Met;
  return ok(
    [{ collection: "acceptanceCriteria", id: subtask.id, set: { status: next }, prev: { status: subtask.status } }],
    [next === CheckStatus.Met ? `${subtask.name} complete.` : `${subtask.name} reopened.`]
  );
}

/** Update a subtask's Task, Assignee, Due Date, or optional Phase tag. Independent of gate decisions. */
export function updateSubtask(
  subtask: AcceptanceCriterion,
  input: Partial<SubtaskInput>,
  _gateByPhase?: ReadonlyMap<string, Gate>
): Outcome {
  const set: Partial<AcceptanceCriterion> = {};
  const prev: Partial<AcceptanceCriterion> = {};
  if ("name" in input) {
    const n = input.name?.trim() ?? "";
    if (!n) return no("A subtask needs a title.");
    if (n !== subtask.name) { set.name = n; prev.name = subtask.name; }
  }
  if ("assignee" in input) {
    const a = input.assignee?.trim() || undefined;
    if (a !== (subtask.assignee || undefined)) { set.assignee = a; prev.assignee = subtask.assignee; }
  }
  if ("due" in input) {
    const d = input.due?.trim() || undefined;
    if (d && !isISODay(d)) return no("Pick a valid due date.");
    if (d !== (subtask.due || undefined)) { set.due = d; prev.due = subtask.due; }
  }
  if ("phaseId" in input) {
    const p = input.phaseId?.trim() || undefined;
    if (p !== (subtask.phaseId || undefined)) { set.phaseId = p; prev.phaseId = subtask.phaseId; }
  }
  if (!Object.keys(set).length) return ok([], []);
  return ok([{ collection: "acceptanceCriteria", id: subtask.id, set, prev }], ["Subtask saved."]);
}

/** Remove a subtask. Independent of gate decisions. */
export function removeSubtask(subtask: AcceptanceCriterion, _gateByPhase?: ReadonlyMap<string, Gate>): Outcome {
  return ok([], [`Removed "${subtask.name}".`], [], [{ collection: "acceptanceCriteria", id: subtask.id }]);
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
    if (!gateIds.has(c.gateId) || c.deliverableStatus === undefined || c.estimate === undefined) continue;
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
    if (!gateIds.has(c.gateId) || c.deliverableStatus === undefined || c.estimate === undefined) continue;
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
    if (!gateIds.has(c.gateId) || c.deliverableStatus === undefined || c.estimate === undefined) continue;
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
    if (gateIds.has(c.gateId) && c.deliverableStatus !== undefined && isFiscalYear(c.targetFy)) set.add(c.targetFy);
  }
  return [...set].sort((a, b) => a - b);
}
