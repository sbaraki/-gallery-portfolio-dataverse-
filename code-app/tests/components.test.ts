import test from "node:test";
import assert from "node:assert/strict";
import { BuildRoute, Confidence, CriterionStatus, ExpenseStatus, GateStatus, PhaseType } from "../src/domain/choices.ts";
import {
  DD_HANDOFF_CRITERIA, appendDdHandoffCriteria, applyDdHandoffCriteria,
  componentReadiness, componentSpend, fourLayerSummary, gateViewSummary,
  nextComponentCode, removeComponent, saveComponent
} from "../src/domain/components.ts";
import { fiscalPlanOf } from "../src/domain/project.ts";
import { parseSuccessCriteriaItems } from "../src/domain/requirements.ts";
import type { Component, ComponentGroup, Expense, ExpenseLine, Gate, GateCriterion, Phase, Project } from "../src/domain/types.ts";

const groups: ComponentGroup[] = [
  { id: "cg-cr", name: "Casework & Fabrication", code: "CR", sequence: 1 },
  { id: "cg-av", name: "AV & Interactive", code: "AV", sequence: 2 }
];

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

test("nextComponentCode increments per prefix and pads to 2 digits", () => {
  const existing: Component[] = [
    { id: "c1", name: "A", projectId: "p1", code: "CR-01" },
    { id: "c2", name: "B", projectId: "p1", code: "CR-03" }
  ];
  assert.equal(nextComponentCode(existing, groups[0]), "CR-04");
  assert.equal(nextComponentCode(existing, groups[1]), "AV-01");
});

test("saveComponent quick-add requires only Name, Component Group, and Target FY, and optionally creates linked DD checklist item", () => {
  const base = { components: [] as Component[], componentGroups: groups, phases, gates, gateCriteria: [] as GateCriterion[] };

  const missingName = saveComponent(undefined, "p1", { name: "  ", groupId: "cg-cr", targetFy: 2026 }, base, newId);
  assert.equal(missingName.ok, false);

  const missingGroup = saveComponent(undefined, "p1", { name: "Vitrines", targetFy: 2026 }, base, newId);
  assert.equal(missingGroup.ok, false);

  const missingFy = saveComponent(undefined, "p1", { name: "Vitrines", groupId: "cg-cr" }, base, newId);
  assert.equal(missingFy.ok, false);

  const okOut = saveComponent(
    undefined,
    "p1",
    { name: "Main Vitrines", groupId: "cg-cr", targetFy: 2026, createDdChecklistItem: true },
    base,
    newId
  );
  assert.equal(okOut.ok, true);
  if (!okOut.ok) return;
  assert.equal(okOut.creates.length, 2);
  assert.equal(okOut.creates[0].collection, "components");
  assert.equal(okOut.creates[0].record.code, "CR-01");
  assert.equal(okOut.creates[0].record.buildRoute, BuildRoute.TBD);

  assert.equal(okOut.creates[1].collection, "gateCriteria");
  assert.equal(okOut.creates[1].record.gateId, "gt3");
  assert.equal(okOut.creates[1].record.componentId, okOut.creates[0].record.id);
  const sc = parseSuccessCriteriaItems(String(okOut.creates[1].record.description));
  assert.equal(sc.length, 4);
  assert.deepEqual(sc.map((x) => x.text), [...DD_HANDOFF_CRITERIA]);
});

test("saveComponent requires a decision note when proceedingWithOpenRisk is toggled on", () => {
  const base = { components: [] as Component[], componentGroups: groups, phases, gates, gateCriteria: [] as GateCriterion[] };
  const bad = saveComponent(
    undefined, "p1",
    { name: "Graphics", groupId: "cg-cr", targetFy: 2026, proceedingWithOpenRisk: true, decisionNote: "  " },
    base, newId
  );
  assert.equal(bad.ok, false);

  const good = saveComponent(
    undefined, "p1",
    { name: "Graphics", groupId: "cg-cr", targetFy: 2026, proceedingWithOpenRisk: true, decisionNote: "Translation pending next week" },
    base, newId
  );
  assert.equal(good.ok, true);
});

test("appendDdHandoffCriteria and applyDdHandoffCriteria are idempotent and preserve checked items", () => {
  const start = [{ text: DD_HANDOFF_CRITERIA[0], done: true }, { text: "Custom check", done: false }];
  const merged = appendDdHandoffCriteria(start);
  assert.equal(merged.length, 5);
  assert.equal(merged[0].done, true);

  const r: GateCriterion = { id: "gc1", name: "DD package", gateId: "gt3", description: "[x] " + DD_HANDOFF_CRITERIA[0] };
  const out = applyDdHandoffCriteria(gates[1], r);
  assert.equal(out.ok, true);
  if (out.ok) {
    assert.equal(out.patches.length, 1);
    const parsed = parseSuccessCriteriaItems(String(out.patches[0].set.description));
    assert.equal(parsed.length, 4);
    assert.equal(parsed[0].done, true);
  }
});

test("componentReadiness derives Ready / X open in Plan / Open Risk / Build route TBD live from Plan criteria", () => {
  const comp: Component = { id: "c1", name: "Vitrines", projectId: "p1", code: "CR-01", buildRoute: BuildRoute.Vendor };
  const allDoneDesc = DD_HANDOFF_CRITERIA.map((t) => `[x] ${t}`).join("\n");
  const partialDesc = `[x] ${DD_HANDOFF_CRITERIA[0]}\n${DD_HANDOFF_CRITERIA[1]}`;

  // All linked Plan items & criteria complete and Build Route != TBD -> Ready for Production
  const ready = componentReadiness(comp, [
    { id: "g1", name: "DD", gateId: "gt3", componentId: "c1", status: CriterionStatus.Met, description: allDoneDesc }
  ]);
  assert.equal(ready.status, "ready");
  assert.equal(ready.label, "Ready for Production");

  // Unchecked success criterion keeps it open even if parent status is Met
  const unchecked = componentReadiness(comp, [
    { id: "g1", name: "DD", gateId: "gt3", componentId: "c1", status: CriterionStatus.Met, description: partialDesc }
  ]);
  assert.equal(unchecked.status, "open");
  assert.equal(unchecked.label, "1 open in Plan");

  // Build route TBD -> not ready even if Plan items are complete
  const tbd = componentReadiness({ ...comp, buildRoute: BuildRoute.TBD }, [
    { id: "g1", name: "DD", gateId: "gt3", componentId: "c1", status: CriterionStatus.Met, description: allDoneDesc }
  ]);
  assert.equal(tbd.status, "tbd");

  // Proceeding with open risk overrides open items
  const risk = componentReadiness({ ...comp, proceedingWithOpenRisk: true, decisionNote: "Approved exception" }, [
    { id: "g1", name: "DD", gateId: "gt3", componentId: "c1", status: CriterionStatus.Pending, description: partialDesc }
  ]);
  assert.equal(risk.status, "open-risk");
  assert.equal(risk.label, "Proceeding with Open Risk");
});

test("fourLayerSummary and gateViewSummary compute 4-layer FY money and 3 variances live", () => {
  const comps: Component[] = [
    { id: "c1", name: "Vitrines", projectId: "p1", code: "CR-01", buildRoute: BuildRoute.Vendor, estimate: 90000, confidence: Confidence.High, targetFy: 2026 },
    { id: "c2", name: "AV", projectId: "p1", code: "AV-01", buildRoute: BuildRoute.TBD, estimate: 60000, confidence: Confidence.Low, targetFy: 2027 }
  ];
  const expenses: Expense[] = [
    { id: "e1", name: "Vitrine PO", projectId: "p1", amount: 70000, status: ExpenseStatus.Approved, fiscalYear: 2026, componentId: "c1" },
    { id: "e2", name: "AV Quote", projectId: "p1", amount: 25000, status: ExpenseStatus.Submitted, fiscalYear: 2027, componentId: "c2" }
  ];
  const lines: ExpenseLine[] = [
    { id: "l1", name: "Deposit", expenseId: "e1", amount: 30000, fiscalYear: 2026 }
  ];
  const fp = fiscalPlanOf(project, phases, gates, expenses, lines, "2026-12-15");

  const all = fourLayerSummary(project, comps, expenses, lines, fp, "2026-12-15");
  assert.equal(all.budget, 200000);
  assert.equal(all.estimate, 150000);
  assert.equal(all.committed, 70000);
  assert.equal(all.spent, 30000);
  assert.equal(all.budgetVsEstimate, 50000);
  assert.equal(all.estimateVsCommitted, 80000);
  assert.equal(all.committedVsSpent, 40000);

  const fy26 = fourLayerSummary(project, comps, expenses, lines, fp, "2026-12-15", 2026);
  assert.equal(fy26.budget, 120000);
  assert.equal(fy26.estimate, 90000);
  assert.equal(fy26.committed, 70000);
  assert.equal(fy26.spent, 30000);

  const fy27 = fourLayerSummary(project, comps, expenses, lines, fp, "2026-12-15", 2027);
  assert.equal(fy27.budget, 80000);
  assert.equal(fy27.estimate, 60000);
  assert.equal(fy27.committed, 0);
  assert.equal(fy27.pending, 25000);
  assert.equal(fy27.spent, 0);

  // Per-component spend inherits parent expense's componentId on expense line
  const c1Spend = componentSpend("c1", expenses, lines);
  assert.deepEqual(c1Spend, { committed: 70000, pending: 0, spent: 30000 });

  // Gate view summary
  const allDone = DD_HANDOFF_CRITERIA.map((t) => `[x] ${t}`).join("\n");
  const gv = gateViewSummary(project, comps, [
    { id: "g1", name: "DD", gateId: "gt3", componentId: "c1", status: CriterionStatus.Met, description: allDone }
  ], expenses, lines, fp, "2026-12-15");
  assert.equal(gv.total, 2);
  assert.equal(gv.readyCount, 1);
  assert.equal(gv.readyPct, 50);
  assert.equal(gv.exceptions.length, 1);
  assert.equal(gv.exceptions[0].component.id, "c2");
});

test("removeComponent unlinks checklist items, requests, lines, and RAID items", () => {
  const c: Component = { id: "c1", name: "Vitrines", projectId: "p1", code: "CR-01" };
  const out = removeComponent(c, {
    gateCriteria: [{ id: "g1", name: "A", gateId: "gt3", componentId: "c1" }],
    expenses: [{ id: "e1", name: "E", projectId: "p1", componentId: "c1" }],
    expenseLines: [],
    raidItems: [{ id: "r1", name: "R", projectId: "p1", componentId: "c1" }]
  });
  assert.equal(out.ok, true);
  if (!out.ok) return;
  assert.equal(out.patches.length, 3);
  assert.equal(out.removes?.length, 1);
});
