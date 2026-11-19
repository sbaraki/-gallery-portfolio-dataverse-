/* Stage-gate rules against the seeded portfolio (app/data/portfolio.json) and small hand-built cases.
 * The programme belongs to the project: a site's gallery hosts exhibitions, each with the canonical phases.
 * node --test runs .ts directly (Node 22+ type stripping). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CriterionStatus, GateDecisionValue, GateStatus, ProjectType, RecordStatus } from "../src/domain/choices.ts";
import { addWorkdays, isWorkday, workdaysBetween } from "../src/domain/dates.ts";
import { normalizePortfolio, type Gate, type Phase } from "../src/domain/types.ts";
import {
  assessGate, decisionsDue, indexPortfolio, planProject, programmeHealth, recordDecision, reschedulePhase, setCriterion, setPhaseStatus
} from "../src/domain/stageGate.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../../app/data/portfolio.json", import.meta.url), "utf8")));
const ix = indexPortfolio(data);
const project = (id: string) => data.projects.find((p) => p.id === id)!;
const plan = (id: string) => planProject(project(id), ix, TODAY);

test("working days skip weekends", () => {
  assert.equal(addWorkdays("2026-11-20", 1), "2026-11-23", "Friday + 1 = Monday");
  assert.equal(workdaysBetween("2026-11-20", "2026-11-23"), 1);
  assert.equal(isWorkday("2026-11-21"), false);
});

test("seed: the museum's canonical phases run idea → content → design → implementation (+ run + deinstall)", () => {
  const kinds = data.phases.map((p) => p.type);
  for (const k of [100000000, 100000001, 100000002, 100000003, 100000004]) assert.ok(kinds.includes(k));
  const deinstall = data.phases.filter((p) => p.type === 100000004);
  assert.equal(deinstall.length, 4, "each exhibition closes through a deinstall phase");
  for (const ph of deinstall) assert.equal(ix.gateByPhase.has(ph.id), false, "the small deinstall phase carries no gate");
  // Every gated phase: its gate sits on the last day.
  for (const ph of data.phases) {
    const g = ix.gateByPhase.get(ph.id);
    if (!g) continue;
    assert.equal(g.due, ph.end, ph.id + " gate is not on the phase boundary");
    assert.equal(g.projectId, ph.projectId, ph.id + " gate belongs to the phase's project");
  }
  for (const p of data.projects) assert.deepEqual(planProject(p, ix, TODAY).warnings.filter((w) => w.includes("not on")), [],
    p.id + " carries a phase/gate boundary warning");
});

test("seed: permanents open at a milestone, exhibitions run between opening and closing", () => {
  const exhibitions = data.projects.filter((p) => p.type === ProjectType.Exhibition);
  const permanents = data.projects.filter((p) => p.type === ProjectType.Permanent);
  assert.equal(exhibitions.length, 4);
  assert.equal(permanents.length, 2);
  for (const p of permanents) {
    assert.ok(p.opening, p.id + " opens at its milestone");
    assert.equal(p.closing, undefined, p.id + " is permanent: no public closing");
    assert.equal(data.phases.filter((ph) => ph.projectId === p.id).length, 4, "no run phase and no deinstall for a permanent");
  }
  for (const p of exhibitions) {
    assert.ok(p.opening && p.closing, p.id + " has a public run to schedule");
    assert.equal(data.phases.filter((ph) => ph.projectId === p.id).length, 5, "four development phases + deinstall");
  }
});

test("gate assessment: criteria drive readiness, blockers and the verdict", () => {
  const g = data.gates.find((x) => x.id === "gate-408-g4")!;
  const a = assessGate(g, ix.criteriaByGate.get(g.id)!, [], TODAY);
  assert.equal(a.total, 5);
  assert.equal(a.met, 2);
  assert.equal(a.notMet, 1);
  assert.equal(a.pending, 2);
  assert.equal(a.readiness, 40);
  assert.equal(a.blockers[0].name, "Operations & maintenance manual", "not-met criteria lead");
  assert.equal(a.state, "in-review");
  assert.match(a.verdict, /Blocked: 1 not met, 2 pending/);
  const e308 = data.gates.find((x) => x.id === "gate-e308-g4")!;
  assert.equal(assessGate(e308, ix.criteriaByGate.get(e308.id)!, [], TODAY).state, "due-soon", "Dec 8 is 20 days out");
});

test("a conditional go passes the gate but reads as conditional", () => {
  const p = plan("prj-408");
  assert.equal(p.phases[2].assessment!.state, "conditional", "design development passed conditionally");
  assert.equal(p.phases[2].assessment!.open, true);
  assert.equal(p.phases[3].locked, false);
  assert.equal(p.currentGate!.gate!.id, "gate-408-g4");
});

test("hold: the overdue gate is forecast today, the next phase is locked and pushed, opening at risk", () => {
  const p = plan("prj-sga");
  const [, , design, impl] = p.phases;
  assert.equal(design.assessment!.state, "hold");
  assert.equal(design.gateForecast, TODAY);
  assert.equal(impl.locked, true);
  assert.equal(impl.waitsOn!.id, "gate-sga-g3");
  assert.equal(impl.forecastStart, "2026-11-19", "the working day after today");
  assert.ok(impl.slip > 0);
  assert.equal(impl.forecastEnd! > impl.phase.end!, true);
  assert.equal(p.opening!.atRisk, true);
  assert.match(p.warnings[0], /Opening Jan 23, 2027 at risk/);
  assert.equal(programmeHealth(p), "risk");
});

test("an open exhibition has no gate to wait on", () => {
  const p = plan("prj-205");
  assert.equal(p.currentGate, undefined, "every gate passed; the rehang is open to the public");
  assert.equal(programmeHealth(p), "done");
  assert.equal(p.opening!.atRisk, false);
  assert.ok(p.project.opening! <= TODAY && p.project.closing! >= TODAY, "the run is live");
});

test("decisions due: on-hold first, then soonest", () => {
  const due = decisionsDue(data.projects.map((p) => planProject(p, ix, TODAY)));
  assert.deepEqual(due.map((d) => d.plan.gate!.id), ["gate-sga-g3", "gate-e308-g4", "gate-408-g4", "gate-vis-g3"]);
});

test("reschedule: a slipping phase pushes later phases just enough, gates follow phase ends", () => {
  const phases = ix.phasesByProject.get("prj-vis")!;
  const design = phases[2];
  const out = reschedulePhase(phases, ix.gateByPhase, design.id, design.start!, "2027-03-12");
  assert.ok(out.ok);
  const byId = new Map(out.patches.map((p) => [p.collection + ":" + p.id, p.set]));
  assert.deepEqual(byId.get("phases:ph-vis-3"), { start: "2026-11-02", end: "2027-03-12" });
  assert.deepEqual(byId.get("gates:gate-vis-g3"), { due: "2027-03-12" });
  const impl = byId.get("phases:ph-vis-4") as Partial<Phase>;
  assert.equal(impl.start, "2027-03-15", "Monday after the Friday gate");
  assert.equal(workdaysBetween(impl.start!, impl.end!), workdaysBetween(phases[3].start!, phases[3].end!), "keeps its length");
  assert.deepEqual(byId.get("gates:gate-vis-g4"), { due: impl.end });
  assert.equal(out.summary.length, 1);
  // undo data is captured
  assert.deepEqual(out.patches.find((p) => p.id === "ph-vis-4")!.prev, { start: phases[3].start, end: phases[3].end });
});

test("reschedule: moving earlier never pulls later phases, and a phase can't overlap the gate before it", () => {
  const phases = ix.phasesByProject.get("prj-vis")!;
  const design = phases[2];
  const earlier = reschedulePhase(phases, ix.gateByPhase, design.id, design.start!, "2027-02-12");
  assert.ok(earlier.ok);
  assert.equal(earlier.patches.filter((p) => p.id === "ph-vis-4").length, 0);
  const overlap = reschedulePhase(phases, ix.gateByPhase, design.id, "2026-10-30", "2027-02-26");
  assert.equal(overlap.ok, false);
  assert.match((overlap as { reason: string }).reason, /cannot start on or before G2/);
});

test("hard stage-gate: no starting work in a locked phase", () => {
  const impl = plan("prj-sga").phases[3];
  const out = setPhaseStatus(impl, RecordStatus.InProgress);
  assert.equal(out.ok, false);
  assert.match((out as { reason: string }).reason, /locked until G3/);
  assert.ok(setPhaseStatus(impl, RecordStatus.NotStarted).ok);
});

test("decisions: rules for approve, conditional, hold; the trail gains an entry", () => {
  const p = plan("prj-408");
  const impl = p.phases[3];
  const id = () => "new-1";
  const approve = recordDecision(impl, p, { decision: GateDecisionValue.Approved, date: TODAY, by: "Committee" }, id);
  assert.equal(approve.ok, false, "blocked criteria refuse an approval");
  const noWhy = recordDecision(impl, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee" }, id);
  assert.equal(noWhy.ok, false);
  const cond = recordDecision(impl, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee", rationale: "Manual by Dec 15" }, id);
  assert.ok(cond.ok);
  assert.deepEqual(cond.patches[0].set, { status: GateStatus.Passed, decision: GateDecisionValue.Conditional, decisionDate: TODAY, decisionBy: TODAY + " · Committee" });
  assert.equal(cond.creates[0].record.gateId, "gate-408-g4");
  const hold = recordDecision(impl, p, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Wait" }, id);
  assert.ok(hold.ok);
  assert.equal((hold.patches[0].set as Partial<Gate>).status, GateStatus.InReview);
  // a locked gate can't be decided
  const sga = plan("prj-sga");
  assert.equal(recordDecision(sga.phases[3], sga, { decision: GateDecisionValue.Approved, date: TODAY, by: "X" }, id).ok, false);
});

test("criteria: approving after every blocker is met succeeds", () => {
  const g = data.gates.find((x) => x.id === "gate-e308-g4")!;
  const crit = ix.criteriaByGate.get(g.id)!.map((c) => ({ ...c, status: CriterionStatus.Met }));
  const ix2 = indexPortfolio({ ...data, gateCriteria: [...data.gateCriteria.filter((c) => c.gateId !== g.id), ...crit] });
  const p = planProject(project("prj-e308"), ix2, TODAY);
  assert.equal(p.currentGate!.assessment!.verdict, "Ready for decision: every criterion is met or waived.");
  assert.ok(recordDecision(p.currentGate!, p, { decision: GateDecisionValue.Approved, date: TODAY, by: "Director" }, () => "n").ok);
  const one = setCriterion(ix.criteriaByGate.get(g.id)![0], CriterionStatus.Waived, "Accepted at 99.1%");
  assert.ok(one.ok && one.patches[0].set.status === CriterionStatus.Waived);
});
