/* Stage-gate rules against the seeded portfolio (app/data/portfolio.json) and small hand-built cases.
 * node --test runs .ts directly (Node 22+ type stripping). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CriterionStatus, GateDecisionValue, GateStatus, RecordStatus } from "../src/domain/choices.ts";
import { addWorkdays, isWorkday, workdaysBetween } from "../src/domain/dates.ts";
import { normalizePortfolio, type Gate, type Phase } from "../src/domain/types.ts";
import {
  assessGate, decisionsDue, indexPortfolio, planGallery, programmeHealth, recordDecision, reschedulePhase, setCriterion, setPhaseStatus
} from "../src/domain/stageGate.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../../app/data/portfolio.json", import.meta.url), "utf8")));
const ix = indexPortfolio(data);
const gallery = (id: string) => data.galleries.find((g) => g.id === id)!;
const plan = (id: string) => planGallery(gallery(id), ix, TODAY);

test("working days skip weekends", () => {
  assert.equal(addWorkdays("2026-11-20", 1), "2026-11-23", "Friday + 1 = Monday");
  assert.equal(workdaysBetween("2026-11-20", "2026-11-23"), 1);
  assert.equal(isWorkday("2026-11-21"), false);
});

test("seed: every phase has one gate on its last day", () => {
  for (const ph of data.phases) {
    const g = ix.gateByPhase.get(ph.id);
    assert.ok(g, ph.id + " has no gate");
    assert.equal(g.due, ph.end, ph.id + " gate is not on the phase boundary");
  }
  for (const g of data.galleries) assert.deepEqual(plan(g.id).warnings.filter((w) => w.includes("not on")), []);
});

test("gate assessment: criteria drive readiness, blockers and the verdict", () => {
  const g = data.gates.find((x) => x.id === "gate-408")!;
  const a = assessGate(g, ix.criteriaByGate.get(g.id)!, [], TODAY);
  assert.equal(a.total, 5);
  assert.equal(a.met, 2);
  assert.equal(a.notMet, 1);
  assert.equal(a.pending, 2);
  assert.equal(a.readiness, 40);
  assert.equal(a.blockers[0].name, "Operations & maintenance manual", "not-met criteria lead");
  assert.equal(a.state, "in-review");
  assert.match(a.verdict, /Blocked: 1 not met, 2 pending/);
  const e308 = data.gates.find((x) => x.id === "gate-e308")!;
  assert.equal(assessGate(e308, ix.criteriaByGate.get(e308.id)!, [], TODAY).state, "due-soon", "Dec 8 is 20 days out");
});

test("a conditional go passes the gate but reads as conditional", () => {
  const p = plan("gal-408");
  assert.equal(p.phases[1].assessment!.state, "conditional");
  assert.equal(p.phases[1].assessment!.open, true);
  assert.equal(p.phases[2].locked, false);
  assert.equal(p.currentGate!.gate!.id, "gate-408");
});

test("hold: the overdue gate is forecast today, the next phase is locked and pushed, opening at risk", () => {
  const p = plan("gal-sga");
  const [, fab, inst] = p.phases;
  assert.equal(fab.assessment!.state, "hold");
  assert.equal(fab.gateForecast, TODAY);
  assert.equal(inst.locked, true);
  assert.equal(inst.waitsOn!.id, "gate-sga-g2");
  assert.equal(inst.forecastStart, "2026-11-19", "the working day after today");
  assert.ok(inst.slip > 0);
  assert.equal(inst.forecastEnd! > inst.phase.end!, true);
  assert.equal(p.opening!.atRisk, true);
  assert.match(p.warnings[0], /Opening Jan 23, 2027 at risk/);
  assert.equal(programmeHealth(p), "risk");
});

test("finished programmes have no current gate", () => {
  const p = plan("gal-205");
  assert.equal(p.currentGate, undefined);
  assert.equal(programmeHealth(p), "done");
  assert.equal(p.opening!.atRisk, false);
});

test("decisions due: overdue and on-hold first, then soonest", () => {
  const due = decisionsDue(data.galleries.map((g) => plan(g.id)));
  assert.deepEqual(due.map((d) => d.plan.gate!.id), ["gate-sga-g2", "gate-e308", "gate-408", "gate-vis"]);
});

test("reschedule: a slipping phase pushes later phases just enough, gates follow phase ends", () => {
  const phases = ix.phasesByGallery.get("gal-vis")!;
  const fab = phases[1];
  const out = reschedulePhase(phases, ix.gateByPhase, fab.id, fab.start!, "2027-03-12");
  assert.ok(out.ok);
  const byId = new Map(out.patches.map((p) => [p.collection + ":" + p.id, p.set]));
  assert.deepEqual(byId.get("phases:ph-vis-2"), { start: "2026-11-02", end: "2027-03-12" });
  assert.deepEqual(byId.get("gates:gate-vis"), { due: "2027-03-12" });
  const inst = byId.get("phases:ph-vis-3") as Partial<Phase>;
  assert.equal(inst.start, "2027-03-15", "Monday after the Friday gate");
  assert.equal(workdaysBetween(inst.start!, inst.end!), workdaysBetween(phases[2].start!, phases[2].end!), "keeps its length");
  assert.deepEqual(byId.get("gates:gate-vis-g3"), { due: inst.end });
  assert.equal(out.summary.length, 1);
  // undo data is captured
  assert.deepEqual(out.patches.find((p) => p.id === "ph-vis-3")!.prev, { start: phases[2].start, end: phases[2].end });
});

test("reschedule: moving earlier never pulls later phases, and a phase can't overlap the gate before it", () => {
  const phases = ix.phasesByGallery.get("gal-vis")!;
  const fab = phases[1];
  const earlier = reschedulePhase(phases, ix.gateByPhase, fab.id, fab.start!, "2027-02-12");
  assert.ok(earlier.ok);
  assert.equal(earlier.patches.filter((p) => p.id === "ph-vis-3").length, 0);
  const overlap = reschedulePhase(phases, ix.gateByPhase, fab.id, "2026-10-30", "2027-02-26");
  assert.equal(overlap.ok, false);
  assert.match((overlap as { reason: string }).reason, /cannot start on or before G1/);
});

test("hard stage-gate: no starting work in a locked phase", () => {
  const inst = plan("gal-sga").phases[2];
  const out = setPhaseStatus(inst, RecordStatus.InProgress);
  assert.equal(out.ok, false);
  assert.match((out as { reason: string }).reason, /locked until G2/);
  assert.ok(setPhaseStatus(inst, RecordStatus.NotStarted).ok);
});

test("decisions: rules for approve, conditional, hold; the trail gains an entry", () => {
  const p = plan("gal-408");
  const inst = p.phases[2];
  const id = () => "new-1";
  const approve = recordDecision(inst, p, { decision: GateDecisionValue.Approved, date: TODAY, by: "Committee" }, id);
  assert.equal(approve.ok, false, "blocked criteria refuse an approval");
  const noWhy = recordDecision(inst, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee" }, id);
  assert.equal(noWhy.ok, false);
  const cond = recordDecision(inst, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee", rationale: "Manual by Dec 15" }, id);
  assert.ok(cond.ok);
  assert.deepEqual(cond.patches[0].set, { status: GateStatus.Passed, decision: GateDecisionValue.Conditional, decisionDate: TODAY, decisionBy: TODAY + " · Committee" });
  assert.equal(cond.creates[0].record.gateId, "gate-408");
  const hold = recordDecision(inst, p, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Wait" }, id);
  assert.ok(hold.ok);
  assert.equal((hold.patches[0].set as Partial<Gate>).status, GateStatus.InReview);
  // a locked gate can't be decided
  const sga = plan("gal-sga");
  assert.equal(recordDecision(sga.phases[2], sga, { decision: GateDecisionValue.Approved, date: TODAY, by: "X" }, id).ok, false);
});

test("criteria: approving after every blocker is met succeeds", () => {
  const g = data.gates.find((x) => x.id === "gate-e308")!;
  const crit = ix.criteriaByGate.get(g.id)!.map((c) => ({ ...c, status: CriterionStatus.Met }));
  const ix2 = indexPortfolio({ ...data, gateCriteria: [...data.gateCriteria.filter((c) => c.gateId !== g.id), ...crit] });
  const p = planGallery(gallery("gal-e308"), ix2, TODAY);
  assert.equal(p.currentGate!.assessment!.verdict, "Ready for decision: every criterion is met or waived.");
  assert.ok(recordDecision(p.currentGate!, p, { decision: GateDecisionValue.Approved, date: TODAY, by: "Director" }, () => "n").ok);
  const one = setCriterion(ix.criteriaByGate.get(g.id)![0], CriterionStatus.Waived, "Accepted at 99.1%");
  assert.ok(one.ok && one.patches[0].set.status === CriterionStatus.Waived);
});
