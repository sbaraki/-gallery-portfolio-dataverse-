import test from "node:test";
import assert from "node:assert/strict";
import { BuildRoute, CriterionStatus, ExpenseStatus, GateStatus, PhaseType } from "../src/domain/choices.ts";
import {
  DD_HANDOFF_CRITERIA, appendDdHandoffCriteria, applyDdHandoffCriteria,
  estimatesByCategory, estimatesByYear, fourLayerSummary, isWorkplanItemOpen, nextWorkplanCode, spendingFiscalYears
} from "../src/domain/components.ts";
import { fiscalPlanOf } from "../src/domain/project.ts";
import { parseSuccessCriteriaItems } from "../src/domain/requirements.ts";
import { addCriterion, updateCriterionDetails } from "../src/domain/setup.ts";
import type { Expense, ExpenseLine, Gate, GateCriterion, Phase, Project } from "../src/domain/types.ts";

const project: Project = {
  id: "p1", name: "Test Exhibition", galleryId: "g1", budget: 200000,
  budgetAllocations: JSON.stringify({ version: 2, byYear: { 2026: { lines: { 100000000: 120000 } }, 2027: { lines: { 100000000: 80000 } } } })
};

const phases: Phase[] = [
  { id: "ph1", name: "Idea development", projectId: "p1", type: PhaseType.IdeaDevelopment, sequence: 1 },
  { id: "ph3", name: "Design development", projectId: "p1", type: PhaseType.DesignDevelopment, sequence: 3 }
];

const gates: Gate[] = [
  { id: "gt1", name: "Gate 1", projectId: "p1", phaseId: "ph1", status: GateStatus.Passed },
  { id: "gt3", name: "Gate 3", projectId: "p1", phaseId: "ph3", status: GateStatus.Upcoming }
];

let seq = 0;
const newId = (p: string) => `${p}-${++seq}`;

test("addCriterion and updateCriterionDetails store optional ID, buildRoute, estimate, and targetFy", () => {
  const out = addCriterion(gates[1], [], "Central vitrines", newId, {
    code: "cr-01",
    buildRoute: BuildRoute.Vendor,
    estimate: 78000,
    targetFy: 2026
  });
  assert.equal(out.ok, true);
  if (!out.ok) return;
  const rec = out.creates[0].record;
  assert.equal(rec.code, "CR-01");
  assert.equal(rec.buildRoute, BuildRoute.Vendor);
  assert.equal(rec.estimate, 78000);
  assert.equal(rec.targetFy, 2026);

  const edited = updateCriterionDetails(gates[1], rec as unknown as GateCriterion, [rec as unknown as GateCriterion], {
    name: "Central vitrines",
    code: "CR-01",
    buildRoute: BuildRoute.Hybrid,
    estimate: 82000,
    targetFy: 2027
  });
  assert.equal(edited.ok, true);
  if (!edited.ok) return;
  assert.equal(edited.patches[0].set.buildRoute, BuildRoute.Hybrid);
  assert.equal(edited.patches[0].set.estimate, 82000);
  assert.equal(edited.patches[0].set.targetFy, 2027);
});

test("appendDdHandoffCriteria and applyDdHandoffCriteria are idempotent and preserve checked items", () => {
  const start = [{ text: DD_HANDOFF_CRITERIA[0], done: true }, { text: "Custom check", done: false }];
  const merged = appendDdHandoffCriteria(start);
  assert.equal(merged.length, 5);
  assert.equal(merged[0].done, true);

  const r: GateCriterion = { id: "gc1", name: "Vitrines", gateId: "gt3", description: "[x] " + DD_HANDOFF_CRITERIA[0] };
  const out = applyDdHandoffCriteria(gates[1], r);
  assert.equal(out.ok, true);
  if (out.ok) {
    assert.equal(out.patches.length, 1);
    const parsed = parseSuccessCriteriaItems(String(out.patches[0].set.description));
    assert.equal(parsed.length, 4);
    assert.equal(parsed[0].done, true);
  }
});

test("isWorkplanItemOpen checks both item status and nested success criteria", () => {
  const allDone = DD_HANDOFF_CRITERIA.map((t) => `[x] ${t}`).join("\n");
  const partial = `[x] ${DD_HANDOFF_CRITERIA[0]}\n${DD_HANDOFF_CRITERIA[1]}`;
  assert.equal(isWorkplanItemOpen({ id: "1", name: "A", gateId: "gt3", status: CriterionStatus.Met, description: allDone }), false);
  assert.equal(isWorkplanItemOpen({ id: "2", name: "B", gateId: "gt3", status: CriterionStatus.Met, description: partial }), true);
  assert.equal(isWorkplanItemOpen({ id: "3", name: "C", gateId: "gt3", status: CriterionStatus.Waived, description: partial }), false);
});

test("fourLayerSummary sums Workplan estimates live by FY alongside Budget, Committed, and Spent", () => {
  const items: GateCriterion[] = [
    { id: "c1", name: "Vitrines", gateId: "gt3", code: "CR-01", buildRoute: BuildRoute.Vendor, estimate: 90000, targetFy: 2026 },
    { id: "c2", name: "AV wall", gateId: "gt3", code: "AV-01", buildRoute: BuildRoute.TBD, estimate: 60000, targetFy: 2027 }
  ];
  const expenses: Expense[] = [
    { id: "e1", name: "Vitrine PO", projectId: "p1", amount: 70000, status: ExpenseStatus.Approved, fiscalYear: 2026, criterionId: "c1" },
    { id: "e2", name: "AV Quote", projectId: "p1", amount: 25000, status: ExpenseStatus.Submitted, fiscalYear: 2027, criterionId: "c2" }
  ];
  const lines: ExpenseLine[] = [
    { id: "l1", name: "Deposit", expenseId: "e1", amount: 30000, fiscalYear: 2026 }
  ];
  const fp = fiscalPlanOf(project, phases, gates, expenses, lines, "2026-12-15");

  const all = fourLayerSummary(project, gates, items, expenses, lines, fp, "2026-12-15");
  assert.equal(all.budget, 200000);
  assert.equal(all.estimate, 150000);
  assert.equal(all.committed, 70000);
  assert.equal(all.spent, 30000);

  const fy26 = fourLayerSummary(project, gates, items, expenses, lines, fp, "2026-12-15", 2026);
  assert.equal(fy26.budget, 120000);
  assert.equal(fy26.estimate, 90000);
  assert.equal(fy26.committed, 70000);
  assert.equal(fy26.spent, 30000);

  const fy27 = fourLayerSummary(project, gates, items, expenses, lines, fp, "2026-12-15", 2027);
  assert.equal(fy27.budget, 80000);
  assert.equal(fy27.estimate, 60000);
  assert.equal(fy27.committed, 0);
  assert.equal(fy27.pending, 25000);

  assert.deepEqual(spendingFiscalYears(fp, gates, items, "p1"), [2026, 2027]);
});

test("nextWorkplanCode auto-generates sequential IDs from project code or name", () => {
  const coded: Project = { ...project, code: "VIS" };
  assert.equal(nextWorkplanCode(coded, []), "VIS-01");
  assert.equal(nextWorkplanCode(coded, [
    { id: "1", name: "A", gateId: "gt3", code: "VIS-01" },
    { id: "2", name: "B", gateId: "gt3", code: "VIS-04" },
    { id: "3", name: "C", gateId: "gt3", code: "OTHER-99" }
  ]), "VIS-05");
  assert.equal(nextWorkplanCode(project, []), "TES-01");
  assert.equal(nextWorkplanCode(undefined, []), "WP-01");
});

test("estimatesByCategory and estimatesByYear roll up Workplan estimates cleanly", () => {
  const items: GateCriterion[] = [
    { id: "c1", name: "Casework", gateId: "gt3", estimate: 50000, targetFy: 2026, budgetLine: 100000001 },
    { id: "c2", name: "Lighting", gateId: "gt3", estimate: 20000, targetFy: 2026, budgetLine: 100000000 },
    { id: "c3", name: "AV", gateId: "gt3", estimate: 30000, targetFy: 2027, budgetLine: 100000002 },
    { id: "c4", name: "Misc", gateId: "gt3", estimate: 5000 }
  ];
  const byCatAll = estimatesByCategory("p1", gates, items);
  assert.equal(byCatAll.total, 105000);
  assert.equal(byCatAll.byCategory[100000001], 50000);
  assert.equal(byCatAll.uncategorized, 5000);

  const byCat26 = estimatesByCategory("p1", gates, items, 2026);
  assert.equal(byCat26.total, 70000);
  assert.equal(byCat26.uncategorized, 0);

  const byYr = estimatesByYear("p1", gates, items);
  assert.equal(byYr.byYear[2026], 70000);
  assert.equal(byYr.byYear[2027], 30000);
  assert.equal(byYr.unscheduled, 5000);
  assert.equal(byYr.total, 105000);
});
