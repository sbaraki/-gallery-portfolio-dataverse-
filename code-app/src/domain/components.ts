/**
 * Project components, DD -> Implementation handoff criteria, and 4-layer FY financial rollups.
 * Pure, unit-tested (tests/components.test.ts).
 *
 * Guardrails:
 * - One checklist only: actionable design expectations live in Plan checklist items (GateCriterion) and their
 *   Success criteria. Components hold scope + money only; readiness is derived live from linked Plan items.
 * - Estimates never become commitments: Component.estimate is a planning scratchpad only.
 * - Record of decision, not an approval engine: open-risk exceptions record the toggle + short Decision Note only.
 */
import {
  BuildRoute, Confidence, CriterionStatus, ExpenseStatus, GateStatus, PhaseType
} from "./choices.ts";
import { fiscalLabel, isFiscalYear } from "./dates.ts";
import {
  formatSuccessCriteriaItems, isSettled, parseSuccessCriteriaItems,
  type SuccessCriterionItem
} from "./requirements.ts";
import { isAwaiting, lineYear, requestYear, type FiscalPlan } from "./project.ts";
import { gateName, type NewRecord, type Outcome, type Patch, type Removal } from "./stageGate.ts";
import type {
  Component, ComponentGroup, Expense, ExpenseLine, Gate, GateCriterion, ISODay, Phase, Portfolio, Project
} from "./types.ts";

type NewId = (prefix: string) => string;
const ok = (patches: Patch[], creates: NewRecord[], summary: string[], removes: Removal[] = []): Outcome =>
  ({ ok: true, patches, creates, removes, summary });
const no = (reason: string): Outcome => ({ ok: false, reason });
const roundCents = (n: number) => Math.round(n * 100) / 100;

/* ----------------------------------------------------- DD handoff criteria */

/** The 4 standard Design Development -> Implementation handoff expectations. */
export const DD_HANDOFF_CRITERIA: readonly string[] = [
  "Design intent & build scope clear (what is built & why)",
  "Dimensioned drawings linked in SharePoint",
  "Cross-discipline consultation complete (Fabrication / AV / Graphics / Facilities)",
  "Build route confirmed (In-House vs. Vendor) & estimate updated"
];

/** Append any missing DD handoff criteria to an existing success-criteria list (idempotent, preserves checked state). */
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

/** 1-click action: append the 4 DD handoff criteria to an existing checklist item's Success criteria. */
export function applyDdHandoffCriteria(gate: Gate, r: GateCriterion): Outcome {
  if (gate.status === GateStatus.Passed || gate.status === GateStatus.Failed) {
    return no(`${gateName(gate)} has been decided: its requirements are the record of that decision.`);
  }
  const before = parseSuccessCriteriaItems(r.description);
  const after = appendDdHandoffCriteria(before);
  if (after.length === before.length) return ok([], [], []);
  const description = formatSuccessCriteriaItems(after);
  return ok(
    [{ collection: "gateCriteria", id: r.id, set: { description }, prev: { description: r.description } }],
    [],
    [`DD handoff criteria applied to ${r.name}.`]
  );
}

/* ---------------------------------------------------- component ID & sort */

/** Suggest the next Component ID for a project + group (e.g. CR-01, CR-02). */
export function nextComponentCode(
  projectComponents: readonly Component[],
  group?: Pick<ComponentGroup, "name" | "code">
): string {
  const rawPrefix = (group?.code?.trim() || group?.name?.replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "CP").toUpperCase();
  const prefix = rawPrefix.slice(0, 6) + "-";
  let max = 0;
  for (const c of projectComponents) {
    const code = c.code?.trim().toUpperCase();
    if (!code?.startsWith(prefix)) continue;
    const n = Number(code.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return prefix + String(max + 1).padStart(2, "0");
}

/** Sort components by short code, then name. */
export function sortComponents(list: readonly Component[]): Component[] {
  return [...list].sort((a, b) =>
    (a.code ?? "ZZZ").localeCompare(b.code ?? "ZZZ", undefined, { numeric: true }) || a.name.localeCompare(b.name)
  );
}

/** All components belonging to one project, sorted by code then name. */
export function projectComponents(data: Pick<Portfolio, "components">, projectId: string): Component[] {
  return sortComponents(data.components.filter((c) => c.projectId === projectId));
}

/* ---------------------------------------------------------- CRUD & rules */

const URL_RE = /^https?:\/\/\S+$/i;

export interface ComponentInput {
  name: string;
  code?: string;
  groupId?: string;
  budgetCategoryId?: string;
  owner?: string;
  buildRoute?: number;
  estimate?: number;
  confidence?: number;
  targetFy?: number;
  folderUrl?: string;
  proceedingWithOpenRisk?: boolean;
  decisionNote?: string;
  /** Quick-add option: auto-create a linked DD checklist item pre-populated with the 4 DD handoff criteria. */
  createDdChecklistItem?: boolean;
}

/** Pick the best open gate for auto-creating a linked DD handoff checklist item:
 *  prefers the project's open Design Development gate, else the first open gate. */
export function ddHandoffGate(projectId: string, phases: readonly Phase[], gates: readonly Gate[]): Gate | undefined {
  const projGates = gates.filter((g) => g.projectId === projectId && g.status !== GateStatus.Passed && g.status !== GateStatus.Failed);
  if (!projGates.length) return undefined;
  const phaseById = new Map(phases.filter((p) => p.projectId === projectId).map((p) => [p.id, p]));
  const dd = projGates.find((g) => g.phaseId && phaseById.get(g.phaseId)?.type === PhaseType.DesignDevelopment);
  if (dd) return dd;
  return [...projGates].sort((a, b) => {
    const sa = (a.phaseId ? phaseById.get(a.phaseId)?.sequence : undefined) ?? 999;
    const sb = (b.phaseId ? phaseById.get(b.phaseId)?.sequence : undefined) ?? 999;
    return sa - sb || gateName(a).localeCompare(gateName(b));
  })[0];
}

/** Create or update a project component. Concept quick-add requires only Name, Component Group, and Target FY. */
export function saveComponent(
  existing: Component | undefined,
  projectId: string,
  input: ComponentInput,
  data: Pick<Portfolio, "components" | "componentGroups" | "phases" | "gates" | "gateCriteria">,
  newId: NewId
): Outcome {
  const name = input.name.trim();
  if (!name) return no("Give the component a name.");
  if (name.length > 200) return no("Keep the component name under 200 characters.");
  if (!input.groupId) return no("Choose a component group.");
  if (!isFiscalYear(input.targetFy)) return no("Choose a target fiscal year.");

  const projList = data.components.filter((c) => c.projectId === projectId);
  const group = data.componentGroups.find((g) => g.id === input.groupId);
  const rawCode = input.code?.trim().toUpperCase() || (existing?.code ?? nextComponentCode(projList, group));
  if (rawCode.length > 20) return no("Keep the Component ID under 20 characters.");
  if (projList.some((c) => c.id !== existing?.id && c.code?.trim().toUpperCase() === rawCode)) {
    return no(`Another component on this project already uses ID ${rawCode}.`);
  }

  let estimate: number | undefined;
  if (input.estimate !== undefined) {
    if (!Number.isFinite(input.estimate) || input.estimate < 0) return no("Estimate must be zero or positive.");
    estimate = roundCents(input.estimate);
  }

  const folderUrl = input.folderUrl?.trim() || undefined;
  if (folderUrl && !URL_RE.test(folderUrl)) return no("SharePoint folder link must start with https://");

  const openRisk = !!input.proceedingWithOpenRisk;
  const decisionNote = input.decisionNote?.trim() || undefined;
  if (openRisk && !decisionNote) return no("Add a short decision note when proceeding with open risk.");

  const fields: Partial<Component> = {
    name,
    code: rawCode,
    groupId: input.groupId || undefined,
    budgetCategoryId: input.budgetCategoryId || undefined,
    owner: input.owner?.trim() || undefined,
    buildRoute: input.buildRoute ?? BuildRoute.TBD,
    estimate,
    confidence: input.confidence ?? Confidence.Medium,
    targetFy: input.targetFy,
    folderUrl,
    proceedingWithOpenRisk: openRisk,
    decisionNote: openRisk ? decisionNote : undefined
  };

  if (!existing) {
    const compId = newId("cmp");
    const record: Record<string, unknown> & { id: string } = { id: compId, projectId };
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined) record[k] = v;
    }
    const creates: NewRecord[] = [{ collection: "components", record }];
    const summary = [`Added ${rawCode} — ${name}.`];

    if (input.createDdChecklistItem) {
      const targetGate = ddHandoffGate(projectId, data.phases, data.gates);
      if (targetGate) {
        const existingCrit = data.gateCriteria.filter((c) => c.gateId === targetGate.id);
        const sequence = Math.max(0, ...existingCrit.map((c) => c.sequence ?? 0)) + 1;
        const critName = `${rawCode} DD handoff — ${name}`;
        const description = formatSuccessCriteriaItems(DD_HANDOFF_CRITERIA.map((text) => ({ text, done: false })));
        creates.push({
          collection: "gateCriteria",
          record: {
            id: newId("crit"),
            name: critName,
            gateId: targetGate.id,
            componentId: compId,
            sequence,
            status: CriterionStatus.Pending,
            category: "DD handoff",
            ...(fields.owner ? { assignee: fields.owner } : {}),
            ...(description ? { description } : {})
          }
        });
        summary.push(`Added DD handoff checklist item to ${gateName(targetGate)}.`);
      }
    }
    return ok([], creates, summary);
  }

  const set: Record<string, unknown> = {};
  const prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    const old = (existing as unknown as Record<string, unknown>)[k];
    if (old !== v) { set[k] = v; prev[k] = old; }
  }
  if (!Object.keys(set).length) return ok([], [], []);
  return ok([{ collection: "components", id: existing.id, set, prev }], [], [`Saved ${rawCode} — ${name}.`]);
}

/** Delete a component and unlink any Plan items, Spending requests, Expense lines, or Log items pointing to it. */
export function removeComponent(
  c: Component,
  data: Pick<Portfolio, "gateCriteria" | "expenses" | "expenseLines" | "raidItems">
): Outcome {
  const patches: Patch[] = [];
  for (const gc of data.gateCriteria) {
    if (gc.componentId === c.id) patches.push({ collection: "gateCriteria", id: gc.id, set: { componentId: undefined }, prev: { componentId: c.id } });
  }
  for (const e of data.expenses) {
    if (e.componentId === c.id) patches.push({ collection: "expenses", id: e.id, set: { componentId: undefined }, prev: { componentId: c.id } });
  }
  for (const l of data.expenseLines) {
    if (l.componentId === c.id) patches.push({ collection: "expenseLines", id: l.id, set: { componentId: undefined }, prev: { componentId: c.id } });
  }
  for (const r of data.raidItems) {
    if (r.componentId === c.id) patches.push({ collection: "raidItems", id: r.id, set: { componentId: undefined }, prev: { componentId: c.id } });
  }
  return ok(patches, [], [`Removed ${c.code ?? c.name}.`], [{ collection: "components", id: c.id }]);
}

/* ------------------------------------------- derived handoff readiness */

export type HandoffStatus = "ready" | "open" | "open-risk" | "tbd" | "unlinked";

export interface ComponentReadiness {
  status: HandoffStatus;
  label: string;
  /** Linked Plan checklist items belonging to this component. */
  linkedItems: GateCriterion[];
  /** Linked Plan checklist items that are still open or have unchecked success criteria. */
  openItems: GateCriterion[];
  /** Total / completed success criteria across linked Plan items. */
  criteriaTotal: number;
  criteriaDone: number;
  buildRouteConfirmed: boolean;
}

/** Whether a single Plan checklist item is still open (unsettled, or has unchecked success criteria while not waived). */
export function isChecklistItemOpenForHandoff(c: GateCriterion): boolean {
  if (c.status === CriterionStatus.Waived) return false;
  if (!isSettled(c)) return true;
  const sc = parseSuccessCriteriaItems(c.description);
  return sc.length > 0 && sc.some((item) => !item.done);
}

/** Derive a component's production readiness live from linked Plan checklist items, their Success criteria,
 *  its Build Route, and any explicit Proceeding with Open Risk exception. */
export function componentReadiness(
  c: Component,
  projectCriteria: readonly GateCriterion[]
): ComponentReadiness {
  const linkedItems = projectCriteria.filter((x) => x.componentId === c.id);
  const openItems = linkedItems.filter(isChecklistItemOpenForHandoff);
  let criteriaTotal = 0;
  let criteriaDone = 0;
  for (const item of linkedItems) {
    const sc = parseSuccessCriteriaItems(item.description);
    criteriaTotal += sc.length;
    criteriaDone += sc.filter((s) => s.done).length;
  }
  const buildRouteConfirmed = c.buildRoute !== undefined && c.buildRoute !== BuildRoute.TBD;

  if (c.proceedingWithOpenRisk) {
    return {
      status: "open-risk",
      label: "Proceeding with Open Risk",
      linkedItems,
      openItems,
      criteriaTotal,
      criteriaDone,
      buildRouteConfirmed
    };
  }
  if (openItems.length > 0) {
    return {
      status: "open",
      label: `${openItems.length} open in Plan`,
      linkedItems,
      openItems,
      criteriaTotal,
      criteriaDone,
      buildRouteConfirmed
    };
  }
  if (!linkedItems.length) {
    return {
      status: "unlinked",
      label: buildRouteConfirmed ? "No Plan items linked" : "Build route TBD",
      linkedItems,
      openItems,
      criteriaTotal,
      criteriaDone,
      buildRouteConfirmed
    };
  }
  if (!buildRouteConfirmed) {
    return {
      status: "tbd",
      label: "Build route TBD",
      linkedItems,
      openItems,
      criteriaTotal,
      criteriaDone,
      buildRouteConfirmed
    };
  }
  return {
    status: "ready",
    label: "Ready for Production",
    linkedItems,
    openItems,
    criteriaTotal,
    criteriaDone,
    buildRouteConfirmed
  };
}

/* ------------------------------------------ 4-layer FY financial rollups */

export interface FourLayerMoney {
  /** Undefined when viewing All FYs; fiscal year start year (e.g. 2026 for FY 2026-27) when scoped. */
  fy?: number;
  label: string;
  /** Budget: total project budget (All FYs) or FY planned forecast/allocation (single FY, undefined if unallocated). */
  budget?: number;
  /** Live sum of Component planning estimates (never a commitment). */
  estimate: number;
  /** Formal EO-approved requests. */
  committed: number;
  /** Requests awaiting EO approval (Submitted / With EO). */
  pending: number;
  /** Actual expenses logged against approved requests. */
  spent: number;
  /** Variance 1: Budget − Estimate (scope affordability; negative means estimates exceed budget). */
  budgetVsEstimate?: number;
  /** Variance 2: Estimate − Committed (unapproved exposure; positive means estimated scope not yet EO-approved). */
  estimateVsCommitted: number;
  /** Variance 3: Committed − Spent (FY-end burn risk; positive means committed funds not yet spent). */
  committedVsSpent: number;
  /** Component count and confidence breakdown in this scope. */
  componentCount: number;
  confidenceCounts: { high: number; medium: number; low: number };
}

/** Calculate the 4-layer financial summary (Budget | Component Estimates | Committed | Spent) and 3 variances
 *  live in the app, either across All FYs or for one fiscal year. */
export function fourLayerSummary(
  project: Project,
  components: readonly Component[],
  expenses: readonly Expense[],
  expenseLines: readonly ExpenseLine[],
  fiscalPlan: FiscalPlan,
  today: ISODay,
  fy?: number
): FourLayerMoney {
  const projComps = components.filter((c) => c.projectId === project.id && (fy === undefined || c.targetFy === fy));
  const projExps = expenses.filter((e) => e.projectId === project.id);
  const expById = new Map(projExps.map((e) => [e.id, e]));

  let estimate = 0;
  const confidenceCounts = { high: 0, medium: 0, low: 0 };
  for (const c of projComps) {
    estimate = roundCents(estimate + (c.estimate ?? 0));
    if (c.confidence === Confidence.High) confidenceCounts.high++;
    else if (c.confidence === Confidence.Low) confidenceCounts.low++;
    else confidenceCounts.medium++;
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
    budgetVsEstimate: budget !== undefined ? roundCents(budget - estimate) : undefined,
    estimateVsCommitted: roundCents(estimate - committed),
    committedVsSpent: roundCents(committed - spent),
    componentCount: projComps.length,
    confidenceCounts
  };
}

/** Committed and spent amounts linked directly to one component. */
export function componentSpend(
  componentId: string,
  expenses: readonly Expense[],
  expenseLines: readonly ExpenseLine[]
): { committed: number; pending: number; spent: number } {
  const expById = new Map(expenses.map((e) => [e.id, e]));
  let committed = 0;
  let pending = 0;
  for (const e of expenses) {
    if (e.componentId !== componentId) continue;
    if (e.status === ExpenseStatus.Approved) committed = roundCents(committed + (e.amount ?? 0));
    else if (isAwaiting(e)) pending = roundCents(pending + (e.amount ?? 0));
  }
  let spent = 0;
  for (const l of expenseLines) {
    const parent = expById.get(l.expenseId);
    if (!parent || parent.status !== ExpenseStatus.Approved) continue;
    const effectiveComponent = l.componentId ?? parent.componentId;
    if (effectiveComponent !== componentId) continue;
    spent = roundCents(spent + (l.amount ?? 0));
  }
  return { committed, pending, spent };
}

/** Default fiscal years shown in the Spending toggle and Gate View exposure cards (always includes FY 2026-27 & FY 2027-28). */
export function spendingFiscalYears(
  fiscalPlan: FiscalPlan,
  components: readonly Component[],
  projectId: string
): number[] {
  const set = new Set<number>([2026, 2027, ...fiscalPlan.years]);
  for (const c of components) {
    if (c.projectId === projectId && isFiscalYear(c.targetFy)) set.add(c.targetFy);
  }
  return [...set].sort((a, b) => a - b);
}

/* ----------------------------------------------------- Gate View summary */

export interface GateExceptionRow {
  component: Component;
  readiness: ComponentReadiness;
}

export interface GateViewSummary {
  total: number;
  readyCount: number;
  openRiskCount: number;
  notReadyCount: number;
  readyPct: number;
  confidenceCounts: { high: number; medium: number; low: number };
  fyCards: FourLayerMoney[];
  exceptions: GateExceptionRow[];
}

/** Executive / Manager Gate View summary for a project. */
export function gateViewSummary(
  project: Project,
  components: readonly Component[],
  projectCriteria: readonly GateCriterion[],
  expenses: readonly Expense[],
  expenseLines: readonly ExpenseLine[],
  fiscalPlan: FiscalPlan,
  today: ISODay
): GateViewSummary {
  const list = sortComponents(components.filter((c) => c.projectId === project.id));
  let readyCount = 0;
  let openRiskCount = 0;
  const confidenceCounts = { high: 0, medium: 0, low: 0 };
  const exceptions: GateExceptionRow[] = [];

  for (const c of list) {
    if (c.confidence === Confidence.High) confidenceCounts.high++;
    else if (c.confidence === Confidence.Low) confidenceCounts.low++;
    else confidenceCounts.medium++;

    const readiness = componentReadiness(c, projectCriteria);
    if (readiness.status === "ready") {
      readyCount++;
    } else {
      if (readiness.status === "open-risk") openRiskCount++;
      exceptions.push({ component: c, readiness });
    }
  }

  const total = list.length;
  const readyPct = total > 0 ? Math.round((readyCount / total) * 100) : 0;
  const fys = spendingFiscalYears(fiscalPlan, list, project.id);
  const fyCards = fys.map((fy) => fourLayerSummary(project, list, expenses, expenseLines, fiscalPlan, today, fy));

  return {
    total,
    readyCount,
    openRiskCount,
    notReadyCount: total - readyCount - openRiskCount,
    readyPct,
    confidenceCounts,
    fyCards,
    exceptions
  };
}
