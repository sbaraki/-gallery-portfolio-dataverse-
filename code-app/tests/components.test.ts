import test from "node:test";
import assert from "node:assert/strict";
import { BuildRoute, CheckStatus, CommentTarget, CriterionStatus, DeliverableStatus, ExpenseStatus, GateDecisionValue, GateStatus, PhaseType } from "../src/domain/choices.ts";
import {
  addDeliverable, addSubtask,
  effectiveDueOf, estimatesByCategory, estimatesByYear, fourLayerSummary, isWorkplanItemOpen,
  nextWorkplanCode, removeDeliverable, setDeliverableNotes, setDeliverableStatus, spendingFiscalYears, toggleSubtask, updateDeliverable, updateSubtask
} from "../src/domain/components.ts";
import { indexPortfolio, planProject } from "../src/domain/stageGate.ts";
import { fiscalPlanOf } from "../src/domain/project.ts";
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

test("addDeliverable and updateDeliverable store optional ID, buildRoute, estimate, and targetFy", () => {
  const out = addDeliverable(gates[1], [], {
    name: "Central vitrines",
    code: "cr-01",
    buildRoute: BuildRoute.Vendor,
    estimate: 78000,
    targetFy: 2026
  }, newId);
  assert.equal(out.ok, true);
  if (!out.ok) return;
  const rec = out.creates[0].record;
  assert.equal(rec.code, "CR-01");
  assert.equal(rec.buildRoute, BuildRoute.Vendor);
  assert.equal(rec.estimate, 78000);
  assert.equal(rec.targetFy, 2026);

  const edited = updateDeliverable(rec as unknown as GateCriterion, [rec as unknown as GateCriterion], {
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

test("isWorkplanItemOpen reads the Scope status pill alone; retired requirement rows read closed", () => {
  assert.equal(isWorkplanItemOpen({ id: "1", name: "A", gateId: "gt3", deliverableStatus: DeliverableStatus.Open }), true);
  assert.equal(isWorkplanItemOpen({ id: "2", name: "B", gateId: "gt3", deliverableStatus: DeliverableStatus.InProgress }), true);
  assert.equal(isWorkplanItemOpen({ id: "3", name: "C", gateId: "gt3", deliverableStatus: DeliverableStatus.Complete }), false);
  assert.equal(isWorkplanItemOpen({ id: "4", name: "D", gateId: "gt3", status: CriterionStatus.Met }), false, "a retired row (no Scope status) reads closed");
});

test("fourLayerSummary sums Workplan estimates live by FY alongside Budget, Committed, and Spent", () => {
  const items: GateCriterion[] = [
    { id: "c1", name: "Vitrines", gateId: "gt3", deliverableStatus: DeliverableStatus.Open, code: "CR-01", buildRoute: BuildRoute.Vendor, estimate: 90000, targetFy: 2026 },
    { id: "c2", name: "AV wall", gateId: "gt3", deliverableStatus: DeliverableStatus.Open, code: "AV-01", buildRoute: BuildRoute.TBD, estimate: 60000, targetFy: 2027 }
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
    { id: "c1", name: "Casework", gateId: "gt3", deliverableStatus: DeliverableStatus.Open, estimate: 50000, targetFy: 2026, budgetLine: 100000001 },
    { id: "c2", name: "Lighting", gateId: "gt3", deliverableStatus: DeliverableStatus.Open, estimate: 20000, targetFy: 2026, budgetLine: 100000000 },
    { id: "c3", name: "AV", gateId: "gt3", deliverableStatus: DeliverableStatus.Open, estimate: 30000, targetFy: 2027, budgetLine: 100000002 },
    { id: "c4", name: "Misc", gateId: "gt3", deliverableStatus: DeliverableStatus.Open, estimate: 5000 }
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

test("effectiveDueOf picks earliest open subtask due date, falling back to target delivery date", () => {
  const del: GateCriterion = { id: "d1", name: "Metal railing system", gateId: "gt3", due: "2027-02-01" };
  assert.deepEqual(effectiveDueOf(del, []), { date: "2027-02-01", source: "target" });
  const subs = [
    { id: "s1", name: "Done early", requirementId: "d1", status: CheckStatus.Met, due: "2026-11-01" },
    { id: "s2", name: "Send RFQ", requirementId: "d1", status: CheckStatus.Open, due: "2026-12-20" },
    { id: "s3", name: "Finalize specs", requirementId: "d1", status: CheckStatus.Open, due: "2026-12-10" }
  ];
  assert.deepEqual(effectiveDueOf(del, subs), {
    date: "2026-12-10",
    source: "subtask",
    subtaskName: "Finalize specs"
  });
  const allDone = subs.map((s) => ({ ...s, status: CheckStatus.Met }));
  assert.deepEqual(effectiveDueOf(del, allDone), { date: "2027-02-01", source: "target" });
});

test("deliverables stay editable across passed gates and sync deliverableStatus + legacy status", () => {
  const passedGate: Gate = { id: "gt1", name: "Refinement gate", projectId: "p1", status: GateStatus.Passed };
  const added = addDeliverable(passedGate, [], { name: "Glass custom bonnet", deliverableStatus: DeliverableStatus.InProgress }, (p) => `${p}-1`);
  assert.equal(added.ok, true);
  if (!added.ok) return;
  const created = added.creates[0].record as unknown as GateCriterion;
  assert.equal(created.deliverableStatus, DeliverableStatus.InProgress);
  assert.equal(created.status, CriterionStatus.Pending);

  const done = setDeliverableStatus(created, DeliverableStatus.Complete, { by: "Avery", today: "2026-12-15" });
  assert.equal(done.ok, true);
  if (!done.ok) return;
  assert.equal(done.patches[0].set.deliverableStatus, DeliverableStatus.Complete);
  assert.equal(done.patches[0].set.status, CriterionStatus.Met);

  const rem = removeDeliverable(created, [
    { id: "s1", name: "Spec", requirementId: created.id, status: CheckStatus.Open }
  ], [
    { id: "cm1", name: "u", body: "b", targetType: CommentTarget.Requirement, targetId: created.id, projectId: "p1" },
    { id: "cm2", name: "u", body: "b", targetType: CommentTarget.Gate, targetId: "gt1", projectId: "p1" }
  ]);
  assert.equal(rem.ok, true);
  if (!rem.ok) return;
  assert.deepEqual(rem.removes?.map((r) => r.collection), ["acceptanceCriteria", "comments", "gateCriteria"], "subtask, its logged update, then the Scope item — children first");
});

test("retired requirement rows (no Scope status) can't be edited or removed as Scope items", () => {
  const legacy = { id: "leg1", name: "Old requirement", gateId: "gt3", status: CriterionStatus.Pending } as GateCriterion;
  assert.equal(updateDeliverable(legacy, [legacy], { name: "Renamed" }).ok, false);
  assert.equal(setDeliverableStatus(legacy, DeliverableStatus.Complete).ok, false);
  assert.equal(removeDeliverable(legacy, []).ok, false);
});

test("money rollups skip retired requirement rows", () => {
  const stamped = { id: "c1", name: "A", gateId: "gt3", deliverableStatus: DeliverableStatus.Open, estimate: 100, targetFy: 2027, budgetLine: 100000000 } as GateCriterion;
  const legacy = { id: "c2", name: "B", gateId: "gt3", estimate: 999, targetFy: 2027, budgetLine: 100000000 } as GateCriterion;
  assert.equal(estimatesByCategory("p1", gates, [stamped, legacy]).total, 100);
  assert.equal(estimatesByYear("p1", gates, [stamped, legacy]).total, 100);
});

test("subtasks stay editable independent of gate decisions while providing phase context", () => {
  const del: GateCriterion = { id: "d1", name: "Glass custom bonnet", gateId: "gt1", deliverableStatus: DeliverableStatus.InProgress };
  const passedGate: Gate = { id: "gt1", name: "Refinement gate", projectId: "p1", phaseId: "ph1", status: GateStatus.Passed, decision: GateDecisionValue.Approved };
  const openGate: Gate = { id: "gt2", name: "Final gate", projectId: "p1", phaseId: "ph2", status: GateStatus.Upcoming };
  const gateByPhase = new Map<string, Gate>([["ph1", passedGate], ["ph2", openGate]]);

  const sub1 = { id: "s1", name: "Refinement spec", requirementId: "d1", phaseId: "ph1", status: CheckStatus.Met };
  const sub2 = { id: "s2", name: "Final drawings", requirementId: "d1", phaseId: "ph2", status: CheckStatus.Open };
  assert.equal(toggleSubtask(sub1, gateByPhase).ok, true);
  assert.equal(toggleSubtask(sub2, gateByPhase).ok, true);
  assert.equal(addSubtask(del, [], { name: "Follow-up task", phaseId: "ph1" }, (p) => p, gateByPhase).ok, true);
  assert.equal(addSubtask(del, [], { name: "Open task", phaseId: "ph2" }, (p) => p, gateByPhase).ok, true);
  assert.equal(updateSubtask(sub2, { assignee: "Marcus Vance", due: "2027-01-10" }, gateByPhase).ok, true);

  const ix = indexPortfolio({
    phases: [
      { id: "ph1", name: "Refinement", projectId: "p1", sequence: 1 },
      { id: "ph2", name: "Final", projectId: "p1", sequence: 2 }
    ],
    gates: [passedGate, openGate],
    gateCriteria: [del],
    gateDecisions: []
  });
  const prog = planProject(project, ix, "2026-12-15");
  assert.equal(prog.phases[0].assessment?.state, "passed", "a passed gate reads passed whatever its Scope items and subtasks do");
  assert.equal(prog.phases[0].assessment?.open, true);
  assert.equal(prog.phases[1].assessment?.state, "upcoming", "an undecided gate is independent of Scope and subtasks");
});

test("isWorkplanItemOpen trusts DeliverableStatus Complete even with unchecked subtasks", () => {
  const del: GateCriterion = { id: "d1", name: "Deck", gateId: "gt3", deliverableStatus: DeliverableStatus.Complete };
  assert.equal(isWorkplanItemOpen(del), false, "the pill is the source of truth; subtasks are not consulted");
  const inReview: GateCriterion = { ...del, deliverableStatus: DeliverableStatus.NeedsTechnicalReview };
  assert.equal(isWorkplanItemOpen(inReview), true);
});

test("updateDeliverable moves a deliverable to another phase gate", () => {
  const del: GateCriterion = { id: "d1", name: "Concept package", gateId: "gt1", deliverableStatus: DeliverableStatus.Open };
  const moved = updateDeliverable(del, [del], { name: del.name, gateId: "gt2" });
  assert.equal(moved.ok, true);
  if (!moved.ok) return;
  assert.equal(moved.patches.length, 1);
  assert.deepEqual(moved.patches[0].set, { gateId: "gt2" });
  assert.deepEqual(moved.patches[0].prev, { gateId: "gt1" });
});

test("setDeliverableNotes saves and clears brief details", () => {
  const del: GateCriterion = { id: "d1", name: "Concept package", gateId: "gt1", deliverableStatus: DeliverableStatus.Open };
  const saved = setDeliverableNotes(del, "  Line 1\nLine 2  ");
  assert.equal(saved.ok, true);
  if (!saved.ok) return;
  assert.equal(saved.patches[0].set.description, "Line 1\nLine 2");
  const cleared = setDeliverableNotes({ ...del, description: "Line 1\nLine 2" }, "   ");
  assert.equal(cleared.ok, true);
  if (!cleared.ok) return;
  assert.equal(cleared.patches[0].set.description, undefined);
});
