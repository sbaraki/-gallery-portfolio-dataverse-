/* Stage-gate rules against the seeded portfolio (src/data/sample-portfolio.json) and small hand-built cases.
 * The programme belongs to the project: a site's gallery hosts exhibitions, each with the canonical phases.
 * node --test runs .ts directly (Node 22+ type stripping). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CheckStatus, CriterionStatus, GateDecisionValue, GateStatus, PhaseType, ProjectType, RecordStatus } from "../src/domain/choices.ts";
import { addWorkdays, inclusiveWorkdays, isWorkday, workdaysBetween } from "../src/domain/dates.ts";
import { normalizePortfolio, type Gate, type ISODay, type Milestone, type Phase } from "../src/domain/types.ts";
import {
  assessGate, decisionsDue, gateCardLines, gateMarkDay, gateTiming, gateUnlocks, indexPortfolio, openingGap, openGateConditions, planProject, previewScheduleChange, programmeHealth, recordDecision, reschedulePhase, scheduleVariance, setCriterion, setGateDate,
  setPhaseStatus
} from "../src/domain/stageGate.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));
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
  // Every gated phase: its gate closes the phase on its last day (phase.end === gate.due).
  for (const ph of data.phases) {
    const g = ix.gateByPhase.get(ph.id);
    if (!g) continue;
    assert.equal(g.due, ph.end, ph.id + " gate date matches phase end");
    assert.equal(g.projectId, ph.projectId, ph.id + " gate belongs to the phase's project");
  }
  for (const p of data.projects) assert.deepEqual(planProject(p, ix, TODAY).warnings.filter((w) => w.includes("not on")), [],
    p.id + " carries a phase/gate boundary warning");
});

test("seed: permanents open at a milestone, exhibitions run between opening and closing", () => {
  const exhibitions = data.projects.filter((p) => p.type === ProjectType.Traveller);
  const permanents = data.projects.filter((p) => p.type === ProjectType.Permanent);
  assert.equal(exhibitions.length, 4);
  assert.equal(permanents.length, 2);
  for (const p of permanents) {
    assert.ok(p.opening, p.id + " opens at its milestone");
    assert.equal(p.closing, undefined, p.id + " is permanent: no public closing");
    const mine = data.phases.filter((ph) => ph.projectId === p.id);
    assert.ok(mine.length >= 4, "at least four development phases for a permanent");
    assert.equal(mine.filter((ph) => ph.type === PhaseType.Deinstall).length, 0, "no deinstall for a permanent");
  }
  for (const p of exhibitions) {
    assert.ok(p.opening && p.closing, p.id + " has a public run to schedule");
    assert.equal(data.phases.filter((ph) => ph.projectId === p.id).length, 5, "four development phases + deinstall");
  }
});

test("gate assessment: criteria drive readiness, blockers and the verdict", () => {
  const g = data.gates.find((x) => x.id === "gate-408-g4")!;
  const a = assessGate(g, ix.criteriaByGate.get(g.id)!, [], TODAY);
  assert.equal(a.total, 8);
  assert.equal(a.met, 3);
  assert.equal(a.notMet, 1);
  assert.equal(a.pending, 4);
  assert.equal(a.readiness, 38);
  assert.equal(a.blockers[0].name, "Spare parts list", "not-met criteria lead");
  assert.equal(a.state, "in-review");
  assert.match(a.verdict, /Blocked: 1 incomplete, 4 open/);
  const e308 = data.gates.find((x) => x.id === "gate-e308-g4")!;
  assert.equal(assessGate(e308, ix.criteriaByGate.get(e308.id)!, [], TODAY).state, "due-soon", "Dec 8 is 20 days out");
});

test("gate hover card: open requirements first, then settled ones, capped with a count", () => {
  const g = data.gates.find((x) => x.id === "gate-408-g4")!;
  const a = assessGate(g, ix.criteriaByGate.get(g.id)!, [], TODAY);
  assert.equal(a.criteria.length, 8, "the assessment keeps every checklist item");
  const all = gateCardLines(a, 10);
  assert.deepEqual(all.lines.map((c) => c.id), [...a.blockers, ...a.criteria.filter((c) => !a.blockers.includes(c))].map((c) => c.id));
  assert.equal(all.more, 0);
  const two = gateCardLines(a, 2);
  assert.equal(two.lines.length, 2);
  assert.equal(two.more, 6);
  assert.equal(two.lines[0].name, "Spare parts list", "not met leads");
});

test("a conditional go passes the gate but reads as conditional", () => {
  const p = plan("prj-408");
  assert.equal(p.phases[2].assessment!.state, "conditional", "design development passed conditionally");
  assert.equal(p.phases[2].assessment!.open, true);
  assert.equal(p.phases[3].locked, false);
  assert.equal(p.currentGate!.gate!.id, "gate-408-g4");
  const openConds = openGateConditions(p);
  assert.equal(openConds.length, p.phases[2].assessment!.blockers.length > 0 ? 1 : 0);
});

test("openGateConditions surfaces conditional gates with unsettled requirements until all are met", () => {
  const p = plan("prj-408");
  const condPhase = p.phases[2];
  const condGate = condPhase.gate!;
  // Force one phase-tagged subtask to be open so we deterministically verify openGateConditions
  const modified = {
    ...data,
    acceptanceCriteria: data.acceptanceCriteria.map((s) => s.phaseId === condPhase.phase.id ? { ...s, status: CheckStatus.Open } : s)
  };
  const pOpen = planProject(modified.projects.find((x) => x.id === "prj-408")!, indexPortfolio(modified), TODAY);
  assert.deepEqual(openGateConditions(pOpen).map((pl) => pl.gate!.id), [condGate.id]);
  // Once all phase-tagged subtasks are Met, openGateConditions clears
  const settled = {
    ...data,
    acceptanceCriteria: data.acceptanceCriteria.map((s) => s.phaseId === condPhase.phase.id ? { ...s, status: CheckStatus.Met } : s)
  };
  const pSettled = planProject(settled.projects.find((x) => x.id === "prj-408")!, indexPortfolio(settled), TODAY);
  assert.deepEqual(openGateConditions(pSettled), []);
});

test("scheduleVariance summarizes opening float, baseline slip, and slipped phases", () => {
  const held = scheduleVariance(plan("prj-sga"));
  assert.ok(held.floatDays !== undefined && held.floatDays < 0, "held project has negative opening float");
  assert.ok(held.slippedPhases > 0, "counts slipped phases");
  const ok = scheduleVariance(plan("prj-408"));
  assert.equal(typeof ok.slippedPhases, "number");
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
  assert.ok(p.warnings.every((w) => !/at risk/i.test(w)), "no opening-at-risk banner: the dates speak");
  assert.equal(programmeHealth(p), "risk");
  const gap = openingGap(p);
  assert.equal(gap.ready, p.opening!.lastGateForecast);
  assert.ok(gap.days > 0 && gap.ready! > p.project.opening!, "ready after opening day, by that many days");
});

test("opening gap: none while the work is ready in time or the run is live", () => {
  assert.deepEqual(openingGap(plan("prj-205")), { days: 0 });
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
  assert.deepEqual(due.map((d) => d.plan.gate!.id), ["gate-sga-g3", "gate-vis-g3a", "gate-e308-g4", "gate-408-g4"]);
});

test("reschedule: a slipping phase pushes later phases just enough, gates follow phase ends", () => {
  const phases = ix.phasesByProject.get("prj-vis")!;
  const finalDesign = phases.find((p) => p.id === "ph-vis-3")!;
  const implOrig = phases.find((p) => p.id === "ph-vis-4")!;
  const out = reschedulePhase(phases, ix.gateByPhase, finalDesign.id, finalDesign.start!, "2027-03-12");
  assert.ok(out.ok);
  const byId = new Map(out.patches.map((p) => [p.collection + ":" + p.id, p.set]));
  assert.deepEqual(byId.get("phases:ph-vis-3"), { start: "2027-01-18", end: "2027-03-12" });
  assert.deepEqual(byId.get("gates:gate-vis-g3"), { due: "2027-03-12" });
  const impl = byId.get("phases:ph-vis-4") as Partial<Phase>;
  assert.equal(impl.start, "2027-03-15", "Monday after the Friday gate");
  assert.equal(workdaysBetween(impl.start!, impl.end!), workdaysBetween(implOrig.start!, implOrig.end!), "keeps its duration");
  assert.deepEqual(byId.get("gates:gate-vis-g4"), { due: impl.end });
  assert.equal(out.summary.length, 1);
  // undo data is captured
  assert.deepEqual(out.patches.find((p) => p.id === "ph-vis-4")!.prev, { start: implOrig.start, end: implOrig.end });
});

test("reschedule: moving earlier never pulls later phases, and a phase can't overlap the gate before it", () => {
  const phases = ix.phasesByProject.get("prj-vis")!;
  const concept = phases[2];
  const earlier = reschedulePhase(phases, ix.gateByPhase, concept.id, concept.start!, "2026-11-27");
  assert.ok(earlier.ok);
  assert.equal(earlier.patches.filter((p) => p.id === "ph-vis-3b").length, 0);
  // vis's Gate 2 was decided a day early (Oct 29), so its decision date — not its due — is the boundary
  // the next phase starts after. Starting ON that day must refuse; starting after it is legal.
  const overlap = reschedulePhase(phases, ix.gateByPhase, concept.id, "2026-10-29", "2026-12-04");
  assert.equal(overlap.ok, false);
  assert.match((overlap as { reason: string }).reason, /must start after Content development gate/);
  const legal = reschedulePhase(phases, ix.gateByPhase, concept.id, "2026-10-30", "2026-12-04");
  assert.ok(legal.ok, "the working day after the decision is a legal start");
});

test("hard stage-gate: no starting work in a locked phase", () => {
  const impl = plan("prj-sga").phases[3];
  const out = setPhaseStatus(impl, RecordStatus.InProgress);
  assert.equal(out.ok, false);
  assert.match((out as { reason: string }).reason, /waits on Design development gate/);
  assert.ok(setPhaseStatus(impl, RecordStatus.NotStarted).ok);
});

test("decisions: rules for approve, conditional, hold; the trail gains an entry", () => {
  const p = plan("prj-408");
  const impl = p.phases[3];
  const id = () => "new-1";
  const approve = recordDecision(impl, p, { decision: GateDecisionValue.Approved, date: TODAY, by: "Committee", rationale: "Approved by management" }, id);
  assert.equal(approve.ok, true, "management gate approval is independent of open scope subtasks");
  const noWhy = recordDecision(impl, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee" }, id);
  assert.equal(noWhy.ok, false);
  const cond = recordDecision(impl, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee", rationale: "Manual by Dec 15" }, id);
  assert.ok(cond.ok);
  assert.deepEqual(cond.patches[0].set, { status: GateStatus.Passed, decision: GateDecisionValue.Conditional, decisionDate: TODAY, decisionBy: TODAY + " · Committee" });
  assert.equal(cond.creates[0].record.gateId, "gate-408-g4");
  const hold = recordDecision(impl, p, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Wait" }, id);
  assert.ok(hold.ok);
  assert.equal((hold.patches[0].set as Partial<Gate>).status, GateStatus.InReview);
  // Any gate can be recorded in any order (management decides gates outside the app)
  const sga = plan("prj-sga");
  assert.equal(recordDecision(sga.phases[3], sga, { decision: GateDecisionValue.Approved, date: TODAY, by: "X" }, id).ok, true);
});

test("decisions: the interlocks — send back needs a reason and keeps it, a pass stamps decision and date, the date is a real day", () => {
  const p = plan("prj-408");
  const impl = p.phases[3];
  const id = () => "new-1";
  const noWhy = recordDecision(impl, p, { decision: GateDecisionValue.Recycle, date: TODAY, by: "Committee" }, id);
  assert.equal(noWhy.ok, false, "send back (Failed) without a reason is refused");
  assert.match((noWhy as { reason: string }).reason, /reason/i);
  const recycle = recordDecision(impl, p, { decision: GateDecisionValue.Recycle, date: TODAY, by: "Committee", rationale: "Budget cut" }, id);
  assert.ok(recycle.ok);
  assert.equal((recycle.patches[0].set as Partial<Gate>).status, GateStatus.Failed);
  assert.equal(recycle.creates[0].record.rationale, "Budget cut", "the reason stays on the trail entry");
  const pass = recordDecision(impl, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee", rationale: "Manual by Dec 15" }, id);
  assert.ok(pass.ok);
  assert.deepEqual(pass.patches[0].set, { status: GateStatus.Passed, decision: GateDecisionValue.Conditional, decisionDate: TODAY, decisionBy: TODAY + " · Committee" },
    "a Passed gate always carries its decision and decision date");
  for (const bad of ["", "2026-13-40", "18/11/2026"]) {
    const out = recordDecision(impl, p, { decision: GateDecisionValue.Hold, date: bad as ISODay, by: "Committee", rationale: "Wait" }, id);
    assert.equal(out.ok, false, `date '${bad}' refused`);
    assert.match((out as { reason: string }).reason, /valid date/i);
  }
});

test("decisions: never dated in the future; gates can be updated independently", () => {
  const p = plan("prj-408");
  const impl = p.phases[3];
  const id = () => "new-1";
  const future = recordDecision(impl, p, { decision: GateDecisionValue.Hold, date: "2026-11-19", by: "Committee", rationale: "Wait", today: TODAY }, id);
  assert.equal(future.ok, false);
  assert.match((future as { reason: string }).reason, /future/);
  assert.ok(recordDecision(impl, p, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Wait", today: TODAY }, id).ok,
    "today itself is fine");
  const g2 = p.phases[1], g3 = p.phases[2];
  assert.ok(g2.assessment?.open && g3.assessment?.open);
  assert.ok(recordDecision(g2, p, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Reopen" }, id).ok);
  assert.ok(recordDecision(g2, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee", rationale: "Still passes" }, id).ok);
  assert.ok(recordDecision(g3, p, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Reopen" }, id).ok,
    "the latest decided gate can be reopened");
});

test("decisions: management approval succeeds independently even when scope subtasks are open", () => {
  const p = plan("prj-408");
  const impl = p.phases[3];
  const out = recordDecision(impl, p, { decision: GateDecisionValue.Approved, date: TODAY, by: "Committee", rationale: "Management green-light" }, () => "n");
  assert.equal(out.ok, true);
  if (out.ok) {
    assert.equal(out.creates[0].record.rationale, "Management green-light");
  }
});

test("decisions: the preview says what was decided and what it unlocks, nothing about opening risk", () => {
  const p = plan("prj-408");
  const hold = recordDecision(p.phases[3], p, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Wait" }, () => "n");
  assert.ok(hold.ok);
  assert.ok(hold.summary.every((s) => !/float|working day|at risk/i.test(s)), hold.summary.join(" "));
});

test("gate timing: one date rule for every gate, and no state said twice", () => {
  const all = data.projects.map((p) => plan(p.id));
  const seen = new Set<string>();
  for (const prog of all) for (const pl of prog.phases) {
    if (!pl.gate) continue;
    const a = pl.assessment!;
    const t = gateTiming(pl, TODAY, prog)!;
    seen.add(a.state);
    // The detail never repeats the state the badge already shows.
    assert.doesNotMatch(a.detail, /^(On hold|Overdue|Passed|Sent back)/, `${pl.gate.id} detail`);
    assert.ok(a.verdict.toLowerCase().endsWith(a.detail.toLowerCase()), `${pl.gate.id} verdict ends with its detail`);
    if (a.open) { assert.equal(t.dateLabel, "Decided"); continue; }
    if (a.state === "hold") {
      // Held: since when, against the date it was due — never the "forecast today" date.
      assert.match(t.phrase, /^on hold since /);
      assert.equal(t.date, pl.gate.due);
      assert.notEqual(t.dateLabel, "Forecast");
    } else if (a.state === "overdue") {
      assert.equal(t.dateLabel, "Was due");
      assert.equal(t.date, pl.gate.due);
      assert.match(t.phrase, /^overdue by /);
    } else if (pl.gateForecast && pl.gate.due && pl.gateForecast > pl.gate.due) {
      assert.equal(t.dateLabel, "Forecast");
      assert.equal(t.date, pl.gateForecast);
      assert.match(t.note!, /^planned .*, pushed by /);
    } else if (pl.gate.due) {
      assert.equal(t.dateLabel, "Due");
      assert.equal(t.date, pl.gate.due);
    }
  }
  assert.ok(seen.has("hold"), "the seed has a held gate to check");
});

test("gate timing: a held gate past its due date reads 'was due', not a forecast", () => {
  const prog = data.projects.map((p) => plan(p.id)).find((p) => p.currentGate?.assessment?.state === "hold")!;
  const cg = prog.currentGate!;
  const t = gateTiming(cg, TODAY, prog)!;
  if (cg.gate!.due! < TODAY) assert.equal(t.dateLabel, "Was due");
  assert.ok(cg.gateForecast! >= TODAY, "the forecast rolls to today…");
  assert.notEqual(t.date, cg.gateForecast === cg.gate!.due ? undefined : cg.gateForecast, "…but the card never shows it as the date");
});

test("gate unlocks: the last gate before the run unlocks the opening, not the deinstall after it", () => {
  for (const prog of data.projects.map((p) => plan(p.id))) {
    for (const pl of prog.phases) {
      if (!pl.gate) continue;
      const u = gateUnlocks(pl, prog);
      const next = prog.phases[pl.index + 1];
      if (u?.kind === "phase") {
        assert.equal(u.plan, next);
        assert.notEqual(next.phase.type, PhaseType.Deinstall, `${pl.gate.id} must not unlock a deinstall`);
      }
      if (next?.phase.type === PhaseType.Deinstall && prog.project.opening) assert.deepEqual(u, { kind: "opening", date: prog.project.opening });
    }
  }
  const p = plan("prj-408");
  const g4 = p.phases.find((x) => x.gate?.label === "Gate 4")!;
  assert.equal(gateUnlocks(g4, p)?.kind, "opening");
});

test("gate mark: held and overdue gates are drawn on the day they were due; the work end ignores the hold", () => {
  let checked = 0;
  for (const prog of data.projects.map((p) => plan(p.id))) {
    for (const pl of prog.phases) {
      const a = pl.assessment;
      if (!pl.gate || !a) continue;
      if (!a.open && (a.state === "hold" || a.state === "overdue") && pl.gate.due) {
        assert.equal(gateMarkDay(pl), pl.gate.due);
        assert.ok(pl.forecastEnd! >= pl.workEnd!, "the forecast still holds the phase open to the gate's forecast");
        checked++;
      } else {
        assert.equal(gateMarkDay(pl), pl.gateForecast ?? pl.gate.due);
      }
    }
  }
  assert.ok(checked > 0, "the seed has a held or overdue gate");
});

test("blocked means a requirement failed; pending is said as pending", () => {
  for (const prog of data.projects.map((p) => plan(p.id))) for (const pl of prog.phases) {
    const a = pl.assessment;
    if (!a || a.open) continue;
    if (a.notMet) assert.match(a.detail, /^Blocked: /);
    else assert.doesNotMatch(a.detail, /Blocked/);
    if (!a.notMet && a.pending) assert.match(a.detail, new RegExp(`^${a.pending} requirements? open\\.$`));
  }
});

test("criteria: approving after every blocker is met succeeds", () => {
  const g = data.gates.find((x) => x.id === "gate-e308-g4")!;
  const crit = ix.criteriaByGate.get(g.id)!.map((c) => ({ ...c, status: CriterionStatus.Met }));
  const ix2 = indexPortfolio({ ...data, gateCriteria: [...data.gateCriteria.filter((c) => c.gateId !== g.id), ...crit] });
  const p = planProject(project("prj-e308"), ix2, TODAY);
  assert.equal(p.currentGate!.assessment!.verdict, "Ready to decide.");
  assert.ok(recordDecision(p.currentGate!, p, { decision: GateDecisionValue.Approved, date: TODAY, by: "Director" }, () => "n").ok);
  const one = setCriterion(ix.criteriaByGate.get(g.id)![0], CriterionStatus.Waived, "Accepted at 99.1%");
  assert.ok(one.ok && one.patches[0].set.status === CriterionStatus.Waived);
});

test("a gate's phase belongs to its project: foreign or missing phaseIds re-seat with a warning", () => {
  const pf = normalizePortfolio({
    projects: [
      { id: "A", name: "A", galleryId: "G" },
      { id: "B", name: "B", galleryId: "G", type: ProjectType.Permanent, opening: "2026-08-01" }
    ],
    phases: [
      { id: "a1", name: "Idea development", projectId: "A", sequence: 1, start: "2026-01-05", end: "2026-02-27" },
      { id: "a2", name: "Content development", projectId: "A", sequence: 2, start: "2026-03-02", end: "2026-04-24" },
      { id: "b1", name: "Idea development", projectId: "B", sequence: 1, start: "2026-05-01", end: "2026-06-15" }
    ],
    gates: [
      { id: "gx", name: "Stray", label: "Gate 9", projectId: "A", phaseId: "b1", due: "2026-06-15", status: GateStatus.InReview },
      { id: "ga1", name: "A gate", label: "Gate 1", projectId: "A", phaseId: "a1", due: "2026-02-27", status: GateStatus.Passed, decision: GateDecisionValue.Approved }
    ] as Gate[]
  });
  const ixLocal = indexPortfolio(pf);
  const progA = planProject(pf.projects[0], ixLocal, TODAY);
  const gxA = progA.phases.find((p) => p.gate?.id === "gx");
  assert.ok(gxA, "the stray gate stays visible in ITS OWN project");
  assert.equal(gxA!.phase.id, "a2", "re-seated on the project's first free phase");
  assert.ok(progA.warnings.some((w) => /Stray is shown on Content development but isn't linked/.test(w)));
  const progB = planProject(pf.projects[1], ixLocal, TODAY);
  assert.equal(progB.phases.find((p) => p.gate?.id === "gx"), undefined, "it does not contaminate project B's bench");
  assert.equal(progB.warnings.filter((w: string) => w.includes("Stray")).length, 0);
});

test("a loose gate with no phase to close is called out, not silently dropped", () => {
  const pf = normalizePortfolio({
    projects: [{ id: "A", name: "A", galleryId: "G" }],
    phases: [{ id: "a1", name: "Idea development", projectId: "A", sequence: 1, start: "2026-01-05", end: "2026-02-27" }],
    gates: [
      { id: "ga1", name: "A gate", label: "Gate 1", projectId: "A", phaseId: "a1", due: "2026-02-27", status: GateStatus.Passed, decision: GateDecisionValue.Approved },
      { id: "g-loose", name: "Loose", label: "Gate 7", projectId: "A", due: "2026-05-30", status: GateStatus.InReview }
    ] as Gate[]
  });
  const ixLocal = indexPortfolio(pf);
  const prog = planProject(pf.projects[0], ixLocal, TODAY);
  assert.equal(prog.phases.find((p) => p.gate?.id === "g-loose"), undefined, "every phase is taken; the loose gate has no seat");
  assert.ok(prog.warnings.some((w) => /Loose has no phase/.test(w)));
});

test("a gate on the post-run deinstall phase never threatens the opening", () => {
  const p205 = plan("prj-205"); // open exhibition: Gate 1..Gate 4 all passed, run live, deinstall ungated
  assert.equal(p205.opening!.atRisk, false);
  const withDeinstallGate = normalizePortfolio({
    ...JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")),
    gates: [
      ...data.gates.filter((g) => g.projectId !== "prj-205"),
      ...data.gates.filter((g) => g.projectId === "prj-205"),
      { id: "gate-205-g5", name: "De-install complete gate", label: "Gate 5", projectId: "prj-205", phaseId: "ph-205-5", due: "2027-08-31", status: GateStatus.Upcoming }
    ]
  });
  const ix5 = indexPortfolio(withDeinstallGate);
  const p5 = planProject(withDeinstallGate.projects.find((x) => x.id === "prj-205")!, ix5, TODAY);
  assert.equal(p5.opening!.atRisk, false, "a deinstall gate closing after the run can't threaten the opening");
  assert.equal(
    p5.phases.find((x) => x.gate?.id === "gate-205-g5"),
    p5.phases[4], "the deinstall gate sits on the deinstall phase");
  // A stray (undated-phaseId) gate re-seats onto the free deinstall phase and still can't threaten the opening.
  const withStray = normalizePortfolio({
    ...JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")),
    gates: [
      ...data.gates.filter((g) => g.projectId !== "prj-205"),
      ...data.gates.filter((g) => g.projectId === "prj-205"),
      { id: "gate-205-stray", name: "Stray gate", label: "Gate 9", projectId: "prj-205", due: "2027-06-01", status: GateStatus.Upcoming }
    ]
  });
  const ixS = indexPortfolio(withStray);
  const ps = planProject(withStray.projects.find((x) => x.id === "prj-205")!, ixS, TODAY);
  assert.equal(ixS.reseat.has("gate-205-stray"), true, "re-seated onto the project's only free phase (deinstall)");
  assert.equal(ps.opening!.atRisk, false, "the re-seated stray can't threaten the opening either");
});

test("forecast pushes keep a phase's exact duration even when its recorded end is a weekend day", () => {
  const pf = normalizePortfolio({
    projects: [{ id: "A", name: "A", galleryId: "G", type: ProjectType.Traveller, opening: "2027-01-15", closing: "2027-03-15" }],
    phases: [
      { id: "a1", name: "Idea development", projectId: "A", sequence: 1, start: "2026-08-03", end: "2026-09-30" },
      { id: "a2", name: "Design development", projectId: "A", sequence: 2, start: "2026-10-01", end: "2026-12-12", type: 100000002 }
    ],
    gates: [
      { id: "ga1", name: "Gate 1", label: "Gate 1", projectId: "A", phaseId: "a1", due: "2026-09-30", status: GateStatus.Passed, decision: GateDecisionValue.Approved, decisionDate: "2026-10-01" },
      { id: "ga2", name: "Gate 2", label: "Gate 2", projectId: "A", phaseId: "a2", due: "2026-12-12", status: GateStatus.InReview }
    ]
  });
  const prog = planProject(pf.projects[0], indexPortfolio(pf), TODAY);
  const [, design] = prog.phases;
  assert.equal(design.forecastStart, "2026-10-02", "the working day after the late Gate 1 decision");
  assert.equal(design.forecastEnd, "2026-12-14", "one workday past the Saturday end, not rolled an extra day");
  assert.equal(workdaysBetween(design.phase.start!, design.phase.end!), workdaysBetween(design.forecastStart!, design.forecastEnd!),
    "the push preserves the phase's working-day Duration (no weekend inflation)");
  assert.equal(design.slip, 1, "the slip is exactly the one workday push");
});

test("data-hygiene warnings: duplicate sequences, inverted runs, dateless exhibitions, stray closings", () => {
  const pf = normalizePortfolio({
    projects: [
      { id: "X", name: "X", galleryId: "G", type: ProjectType.Traveller },
      { id: "Y", name: "Y", galleryId: "G", type: ProjectType.Permanent, opening: "2026-08-01", closing: "2027-08-01" }
    ],
    phases: [
      { id: "p1", name: "Content development", projectId: "X", sequence: 2, start: "2026-01-05", end: "2026-02-27", type: 100000001 },
      { id: "p2", name: "Idea development", projectId: "X", sequence: 2, start: "2026-03-02", end: "2026-04-24", type: 100000000 }
    ],
    gates: [], gateCriteria: [], gateDecisions: []
  });
  const ix = indexPortfolio(pf);
  const wx = planProject(pf.projects[0], ix, TODAY).warnings;
  assert.ok(wx.some((w) => /shares step 2/.test(w)), "duplicate sequence called out");
  assert.ok(wx.some((w) => /No opening date/.test(w)), "dateless exhibition called out");
  const wy = planProject(pf.projects[1], ix, TODAY).warnings;
  assert.ok(wy.some((w) => /Permanent projects don't close/.test(w)), "permanent with a closing called out");
  const pfInverted = normalizePortfolio({
    projects: [{ id: "Z", name: "Z", galleryId: "G", type: ProjectType.Traveller, opening: "2026-11-30", closing: "2026-09-15" }],
    phases: [], gates: []
  });
  const wz = planProject(pfInverted.projects[0], indexPortfolio(pfInverted), TODAY).warnings;
  assert.ok(wz.some((w) => /Closes before it opens/.test(w)), "inverted run called out");
});

test("reschedule: a phase whose gate already passed is history and refuses to move", () => {
  const phases = ix.phasesByProject.get("prj-205")!;
  const idea = phases[0]; // its Gate 1 passed long ago
  const out = reschedulePhase(phases, ix.gateByPhase, idea.id, "2026-05-01", "2026-06-30");
  assert.equal(out.ok, false);
  assert.match((out as { reason: string }).reason, /Idea development gate has passed/);
});

/* ---------------------------------------------------- gate overrides & milestones (hand-built) */

function smallProject() {
  const p = { id: "p", name: "Small", galleryId: "g", opening: "2027-06-01" };
  const phases: Phase[] = [
    { id: "a", name: "Idea development", projectId: "p", type: PhaseType.IdeaDevelopment, sequence: 1, start: "2027-01-04", end: "2027-01-29" },
    { id: "b", name: "Content development", projectId: "p", type: PhaseType.ContentDevelopment, sequence: 2, start: "2027-02-01", end: "2027-02-26" },
    { id: "c", name: "Design development", projectId: "p", type: PhaseType.DesignDevelopment, sequence: 3, start: "2027-03-01", end: "2027-03-26" }
  ];
  const gates: Gate[] = phases.map((ph, i) => ({ id: "g" + ph.id, name: ph.name + " gate", label: "G" + (i + 1), projectId: "p", phaseId: ph.id, due: ph.end, status: GateStatus.Upcoming }));
  const milestones = [{ id: "m1", name: "Draft script", phaseId: "b", date: "2027-02-12" }];
  const ix = indexPortfolio({ phases, gates, gateCriteria: [], gateDecisions: [] });
  return { p, phases, gates, milestones, ix };
}
const apply = <T extends { id: string }>(rows: T[], out: ReturnType<typeof setGateDate>, collection: string): T[] =>
  rows.map((r) => {
    const patch = out.ok ? out.patches.find((x) => x.collection === collection && x.id === r.id) : undefined;
    return patch ? { ...r, ...patch.set } : r;
  });

test("gate date: setting a gate earlier shrinks its phase and leaves later phases alone", () => {
  const { phases, milestones, ix } = smallProject();
  const out = setGateDate(phases, ix.gateByPhase, "ga", "2027-01-22", milestones);
  assert.ok(out.ok);
  assert.deepEqual(out.patches.map((x) => `${x.collection}:${x.id}`), ["gates:ga", "phases:a"], "earlier: shrinks phase a, nothing later moves");
  assert.equal(apply(phases, out, "phases").find((x) => x.id === "a")!.end, "2027-01-22");
  assert.equal(apply(phases, out, "gates" as never).length, 3);
  const aAfter = apply(phases, out, "phases");
  const gAfter = apply(ix.gatesByProject.get("p")!, out, "gates");
  const ixAfter = indexPortfolio({ phases: aAfter, gates: gAfter, gateCriteria: [], gateDecisions: [] });
  const restore = setGateDate(aAfter, ixAfter.gateByPhase, "ga", "2027-01-29", milestones);
  assert.ok(restore.ok);
  assert.equal(apply(aAfter, restore, "phases").find((x) => x.id === "a")!.end, "2027-01-29", "phase end stretches back to gate date");
});

test("gate date: a later gate date extends its phase and pushes the next phases, their gates and milestones forward", () => {
  const { phases, milestones, ix } = smallProject();
  const out = setGateDate(phases, ix.gateByPhase, "ga", "2027-02-05", milestones);
  assert.ok(out.ok);
  const a = apply(phases, out, "phases").find((x) => x.id === "a")!;
  assert.equal(a.end, "2027-02-05", "phase a extends to meet the gate date");
  const b = apply(phases, out, "phases").find((x) => x.id === "b")!;
  assert.equal(b.start, "2027-02-08", "next phase starts the working day after the gate");
  assert.equal(workdaysBetween(b.start!, b.end!), workdaysBetween("2027-02-01", "2027-02-26"), "keeps its duration");
  assert.equal(apply(milestones, out, "milestones")[0].date, "2027-02-19", "milestone moved with its phase (5 working days)");
  assert.ok(out.patches.some((x) => x.id === "gb"), "the pushed phase's gate follows its new end");
  const refuse = setGateDate(phases, ix.gateByPhase, "ga", "2026-12-31");
  assert.equal(refuse.ok, false, "a gate can't sit before its phase starts");
});

test("gate date: moving a phase moves its gate with it, and planProject lets gate.due govern phase end on legacy data", () => {
  const { p, phases, gates, ix } = smallProject();
  const moved = reschedulePhase(phases, ix.gateByPhase, "b", "2027-02-01", "2027-02-19");
  assert.ok(moved.ok);
  assert.equal(moved.patches.find((x) => x.collection === "gates" && x.id === "gb")?.set.due, "2027-02-19", "gate moves with its phase end");
  // Legacy record where gate.due is later than phase.end: planProject treats gate.due as the planned phase end (no slip).
  const g2 = { ...gates[1], due: "2027-03-05" };
  const ix2 = indexPortfolio({ phases, gates: gates.map((g) => g.id === "gb" ? g2 : g), gateCriteria: [], gateDecisions: [] });
  const prog = planProject(p, ix2, "2026-11-18");
  const content = prog.phases[1];
  assert.equal(content.slip, 0, "a planned late gate is not a slip");
  assert.equal(content.gateForecast, "2027-03-05");
  assert.equal(content.forecastEnd, "2027-03-05", "phase forecast end reacts to gate date");
  assert.equal(prog.phases[2].forecastStart, "2027-03-08", "the next phase waits for the gate");
});

test("half-typed dates are refused, never thrown", () => {
  const { phases, ix } = smallProject();
  for (const bad of ["20270-02-05", "2027-02-30", "2027-2-5", ""]) {
    assert.equal(setGateDate(phases, ix.gateByPhase, "ga", bad || "x").ok, false, bad);
    assert.equal(reschedulePhase(phases, ix.gateByPhase, "a", "2027-01-04", bad || "x").ok, false, bad);
  }
});

test("reschedulePhase with explicit gateDue aligns both phase end and gate due without duplicate patches", () => {
  const { phases, ix } = smallProject();
  const out = reschedulePhase(phases, ix.gateByPhase, "a", "2027-01-04", "2027-02-05", [], "2027-02-12");
  assert.ok(out.ok);
  const phasePatch = out.patches.find((p) => p.collection === "phases" && p.id === "a");
  assert.equal(phasePatch?.set.end, "2027-02-12", "phase end reacts to explicit gateDue");
  const gatePatches = out.patches.filter((p) => p.collection === "gates" && p.id === "ga");
  assert.equal(gatePatches.length, 1, "only one patch for gate ga");
  assert.equal(gatePatches[0].set.due, "2027-02-12");
  const nextPhasePatch = out.patches.find((p) => p.collection === "phases" && p.id === "b");
  assert.equal(nextPhasePatch?.set.start, "2027-02-15", "next phase pushes from explicit gateDue (Monday after Fri 12)");
});

test("inclusiveWorkdays counts working days inclusively and handles weekends cleanly", () => {
  assert.equal(inclusiveWorkdays("2027-01-04", "2027-01-04"), 1, "single Monday");
  assert.equal(inclusiveWorkdays("2027-01-04", "2027-01-08"), 5, "Mon–Fri");
  assert.equal(inclusiveWorkdays("2027-01-02", "2027-01-08"), 5, "Sat–Fri has 5 workdays, not 6");
  assert.equal(inclusiveWorkdays("2027-01-02", "2027-01-03"), 0, "Sat–Sun has 0 workdays");
  assert.equal(inclusiveWorkdays("2027-01-08", "2027-01-04"), 0, "inverted range");
});

test("passed phases are history: a late earlier decision never pushes an already-passed phase or marks a done project as watch", () => {
  const pf = normalizePortfolio({
    projects: [{ id: "P", name: "Done", galleryId: "G", type: ProjectType.Traveller, opening: "2026-04-01", closing: "2026-09-01" }],
    phases: [
      { id: "p1", name: "Idea development", projectId: "P", type: PhaseType.IdeaDevelopment, sequence: 1, start: "2026-01-05", end: "2026-01-30" },
      { id: "p2", name: "Content development", projectId: "P", type: PhaseType.ContentDevelopment, sequence: 2, start: "2026-02-02", end: "2026-02-27" }
    ],
    gates: [
      { id: "g1", name: "Gate 1", label: "Gate 1", projectId: "P", phaseId: "p1", due: "2026-01-30", status: GateStatus.Passed, decision: GateDecisionValue.Approved, decisionDate: "2026-02-02" },
      { id: "g2", name: "Gate 2", label: "Gate 2", projectId: "P", phaseId: "p2", due: "2026-02-27", status: GateStatus.Passed, decision: GateDecisionValue.Approved, decisionDate: "2026-02-27" }
    ]
  });
  const prog = planProject(pf.projects[0], indexPortfolio(pf), "2026-03-10");
  assert.equal(prog.phases[1].forecastStart, "2026-02-02", "passed phase is not shifted forward");
  assert.equal(prog.phases[1].forecastEnd, "2026-02-27", "passed phase end does not extend past its passed gate");
  assert.equal(prog.phases[1].slip, 0);
  assert.equal(programmeHealth(prog), "done");
});

test("weekend phase.start: no spurious slip and no duration inflation in planProject or pushLater", () => {
  const make = (g1Due: ISODay, p2End: ISODay = "2026-10-09") => {
    const pf = normalizePortfolio({
      projects: [{ id: "P", name: "Wknd", galleryId: "G", type: ProjectType.Permanent, opening: "2027-01-15" }],
      phases: [
        { id: "p1", name: "Idea", projectId: "P", type: PhaseType.IdeaDevelopment, sequence: 1, start: "2026-09-07", end: "2026-10-02" },
        { id: "p2", name: "Content", projectId: "P", type: PhaseType.ContentDevelopment, sequence: 2, start: "2026-10-03", end: p2End }
      ],
      gates: [
        { id: "g1", name: "G1", label: "Gate 1", projectId: "P", phaseId: "p1", due: g1Due, status: GateStatus.Upcoming },
        { id: "g2", name: "G2", label: "Gate 2", projectId: "P", phaseId: "p2", due: p2End, status: GateStatus.Upcoming }
      ],
      milestones: [{ id: "m2", name: "Check", phaseId: "p2", date: "2026-10-07" }]
    });
    return { pf, ix: indexPortfolio(pf) };
  };
  // Gate 1 on Fri Oct 2 → earliest is Mon Oct 5, same first workday as Sat Oct 3: zero slip!
  const noSlip = make("2026-10-02");
  const prog0 = planProject(noSlip.pf.projects[0], noSlip.ix, "2026-09-01");
  assert.equal(prog0.phases[1].slip, 0);
  assert.equal(prog0.phases[1].forecastEnd, "2026-10-09");
  // Gate 1 on Mon Oct 5 → earliest is Tue Oct 6 (+1 workday): forecast and pushLater both preserve 5 workdays (Tue 6 – Mon 12)
  const oneDay = make("2026-10-05");
  const prog1 = planProject(oneDay.pf.projects[0], oneDay.ix, "2026-09-01");
  assert.equal(prog1.phases[1].forecastStart, "2026-10-06");
  assert.equal(prog1.phases[1].forecastEnd, "2026-10-12");
  assert.equal(inclusiveWorkdays(prog1.phases[1].forecastStart!, prog1.phases[1].forecastEnd!), 5);
  assert.equal(prog1.phases[1].slip, 1);
  const pushed = setGateDate(noSlip.pf.phases, noSlip.ix.gateByPhase, "g1", "2026-10-05", noSlip.pf.milestones);
  assert.ok(pushed.ok);
  const p2Patch = pushed.patches.find((p) => p.collection === "phases" && p.id === "p2");
  assert.deepEqual(p2Patch?.set, { start: "2026-10-06", end: "2026-10-12" });
  const m2Patch = pushed.patches.find((p) => p.collection === "milestones" && p.id === "m2");
  assert.deepEqual(m2Patch?.set, { date: "2026-10-08" }, "milestone shifted by 1 workday, not 2");
  // Weekend-only phase (Sat Oct 3 – Sun Oct 4) pushed forward never inverts forecastEnd < forecastStart
  const wkndOnly = make("2026-10-05", "2026-10-04");
  const progW = planProject(wkndOnly.pf.projects[0], wkndOnly.ix, "2026-09-01");
  assert.ok(progW.phases[1].forecastEnd! >= progW.phases[1].forecastStart!);
});

test("undated or ungated middle phase preserves causal chain, waitsOn, opening risk, and overlap refusal", () => {
  const pf = normalizePortfolio({
    projects: [{ id: "P", name: "Gap", galleryId: "G", type: ProjectType.Traveller, opening: "2027-02-01", closing: "2027-06-01" }],
    phases: [
      { id: "p1", name: "Idea", projectId: "P", type: PhaseType.IdeaDevelopment, sequence: 1, start: "2027-01-04", end: "2027-02-12" },
      { id: "p2", name: "Content", projectId: "P", type: PhaseType.ContentDevelopment, sequence: 2 },
      { id: "p3", name: "Design", projectId: "P", type: PhaseType.DesignDevelopment, sequence: 3, start: "2027-01-18", end: "2027-02-19" }
    ],
    gates: [
      { id: "g1", name: "Idea gate", label: "Gate 1", projectId: "P", phaseId: "p1", due: "2027-02-12", status: GateStatus.Upcoming },
      { id: "g3", name: "Design gate", label: "Gate 3", projectId: "P", phaseId: "p3", due: "2027-02-19", status: GateStatus.Upcoming }
    ]
  });
  const ixLocal = indexPortfolio(pf);
  const prog = planProject(pf.projects[0], ixLocal, "2026-12-01");
  assert.equal(prog.phases[2].locked, true);
  assert.equal(prog.phases[2].waitsOn?.id, "g1", "waitsOn survives ungated middle phase");
  assert.equal(prog.phases[2].forecastStart, "2027-02-15", "prevGateForecast survives undated middle phase");
  const overlap = reschedulePhase(pf.phases, ixLocal.gateByPhase, "p3", "2027-02-10", "2027-03-05");
  assert.equal(overlap.ok, false, "cannot schedule phase 3 overlapping phase 1 across undated phase 2");
  // Undated last pre-run phase does not hide opening risk from an earlier dated gate
  const pf2 = normalizePortfolio({
    projects: [{ id: "P", name: "Gap2", galleryId: "G", type: ProjectType.Traveller, opening: "2027-02-01", closing: "2027-06-01" }],
    phases: [
      { id: "p1", name: "Idea", projectId: "P", type: PhaseType.IdeaDevelopment, sequence: 1, start: "2027-01-04", end: "2027-02-12" },
      { id: "p2", name: "Content", projectId: "P", type: PhaseType.ContentDevelopment, sequence: 2 }
    ],
    gates: [
      { id: "g1", name: "Idea gate", label: "Gate 1", projectId: "P", phaseId: "p1", due: "2027-02-12", status: GateStatus.Upcoming },
      { id: "g2", name: "Content gate", label: "Gate 2", projectId: "P", phaseId: "p2", status: GateStatus.Upcoming }
    ]
  });
  const prog2 = planProject(pf2.projects[0], indexPortfolio(pf2), "2026-12-01");
  assert.equal(prog2.opening?.atRisk, true);
  assert.equal(prog2.opening?.lastGateForecast, "2027-02-12");
});

test("milestones stay inside rescheduled phase/gate bounds and completed milestones never move", () => {
  const { phases, milestones, ix } = smallProject();
  const both: Milestone[] = [
    ...milestones, // m1 on phase b: 2027-02-12 (open)
    { id: "m2", name: "Already done", phaseId: "b", date: "2027-02-05", status: RecordStatus.Complete }
  ];
  // Pushing phase b via gate a moves open m1, leaves completed m2 alone
  const pushed = setGateDate(phases, ix.gateByPhase, "ga", "2027-02-05", both);
  assert.ok(pushed.ok);
  assert.equal(pushed.patches.find((p) => p.id === "m1")?.set.date, "2027-02-19");
  assert.equal(pushed.patches.find((p) => p.id === "m2"), undefined, "completed milestone stays put");
  // Moving phase b directly forward shifts open m1 with it, leaves completed m2 alone
  const moved = reschedulePhase(phases, ix.gateByPhase, "b", "2027-02-08", "2027-03-05", both);
  assert.ok(moved.ok);
  assert.equal(moved.patches.find((p) => p.id === "m1")?.set.date, "2027-02-19");
  assert.equal(moved.patches.find((p) => p.id === "m2"), undefined);
  // Shortening phase b clamps open m1 to the new end
  const shortened = reschedulePhase(phases, ix.gateByPhase, "b", "2027-02-01", "2027-02-10", both);
  assert.ok(shortened.ok);
  assert.equal(shortened.patches.find((p) => p.id === "m1")?.set.date, "2027-02-10");
  // Moving gate b earlier clamps open m1 to the new gate date
  const earlierGate = setGateDate(phases, ix.gateByPhase, "gb", "2027-02-09", both);
  assert.ok(earlierGate.ok);
  assert.equal(earlierGate.patches.find((p) => p.id === "m1")?.set.date, "2027-02-09");
});

test("pushLater refuses to overwrite a later phase whose gate has already passed", () => {
  const { phases, gates } = smallProject();
  const passedB = gates.map((g) => g.id === "gb" ? { ...g, status: GateStatus.Passed, decision: GateDecisionValue.Approved, decisionDate: "2027-02-26" } : g);
  const ix2 = indexPortfolio({ phases, gates: passedB, gateCriteria: [], gateDecisions: [] });
  const out = reschedulePhase(phases, ix2.gateByPhase, "a", "2027-01-04", "2027-02-05");
  assert.equal(out.ok, false);
  assert.match((out as { reason: string }).reason, /has passed.*can't be pushed/i);
});

test("recordDecision refuses invalid decision values and allows updating any gate independently", () => {
  const p = plan("prj-408");
  const bad = recordDecision(p.phases[3], p, { decision: 999, date: TODAY, by: "Committee", rationale: "Test" }, () => "n");
  assert.equal(bad.ok, false);
  const sga = plan("prj-sga");
  const unpass = recordDecision(sga.phases[1], sga, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Reopen" }, () => "n");
  assert.equal(unpass.ok, true);
});

test("recordDecision summary reflects opening unlock and re-locking a passed gate", () => {
  const p = plan("prj-408");
  // Gate 3 (Design) is passed and Gate 4 (Implementation) is undecided → holding Gate 3 re-locks Implementation
  const relock = recordDecision(p.phases[2], p, { decision: GateDecisionValue.Hold, date: TODAY, by: "Committee", rationale: "Reopen" }, () => "n");
  assert.ok(relock.ok);
  assert.ok(relock.summary.some((s) => /is locked again\./.test(s)), `got: ${relock.summary.join(" | ")}`);
  // Last pre-opening gate (Implementation, before Deinstall) unlocks Opening, not Deinstall
  const impl = p.phases[3];
  const openPass = recordDecision(impl, p, { decision: GateDecisionValue.Conditional, date: TODAY, by: "Committee", rationale: "Ready" }, () => "n");
  assert.ok(openPass.ok);
  assert.ok(openPass.summary.some((s) => /Ready for opening/.test(s)), `got: ${openPass.summary.join(" | ")}`);
});

test("previewScheduleChange matches planProject + openingGap even under an overdue hold", () => {
  const sga = plan("prj-sga");
  const phases = ix.phasesByProject.get("prj-sga")!;
  const impl = phases[3];
  const out = reschedulePhase(phases, ix.gateByPhase, impl.id, impl.start!, "2027-01-22", ix.milestones);
  assert.ok(out.ok);
  const pv = previewScheduleChange(sga, ix, out, TODAY, impl.id);
  assert.equal(pv.ok, true);
  assert.ok(pv.openingSlipDays > 0, "accounts for the held Design gate rolling forward to today");
});

test("deliberate fast-tracking: allowOverlap permits overlapping dates with visible warning and watch health", () => {
  const { phases, ix: smallIx } = smallProject();
  // Default still refuses overlap
  const refused = reschedulePhase(phases, smallIx.gateByPhase, "b", "2027-01-20", "2027-02-20");
  assert.equal(refused.ok, false);
  // Explicit allowOverlap succeeds with a warning summary
  const allowed = reschedulePhase(phases, smallIx.gateByPhase, "b", "2027-01-20", "2027-02-20", [], undefined, { allowOverlap: true });
  assert.ok(allowed.ok);
  assert.ok(allowed.summary.some((s) => /fast-tracks/i.test(s)));
  // Planning the fast-tracked schedule preserves the intentional overlap while flagging fastTracked + warning + watch health
  const pf = normalizePortfolio({
    projects: [{ id: "P", name: "FastShow", galleryId: "G", type: ProjectType.Traveller, opening: "2027-06-01", closing: "2027-09-01" }],
    phases: [
      { id: "a", name: "Design", projectId: "P", type: PhaseType.DesignDevelopment, sequence: 1, start: "2027-01-04", end: "2027-01-29" },
      { id: "b", name: "Implementation", projectId: "P", type: PhaseType.Implementation, sequence: 2, start: "2027-01-20", end: "2027-02-19" }
    ],
    gates: [
      { id: "ga", name: "Design gate", label: "Gate 3", projectId: "P", phaseId: "a", due: "2027-01-29", status: GateStatus.Upcoming },
      { id: "gb", name: "Impl gate", label: "Gate 4", projectId: "P", phaseId: "b", due: "2027-02-19", status: GateStatus.Upcoming }
    ]
  });
  const prog = planProject(pf.projects[0], indexPortfolio(pf), "2027-01-10");
  assert.equal(prog.phases[1].fastTracked, true);
  assert.equal(prog.phases[1].phase.start, "2027-01-20", "planned fast-track start is preserved on the record");
  assert.ok(prog.warnings.some((w) => /fast-tracks/i.test(w)));
  assert.equal(programmeHealth(prog), "watch", "active fast-tracked phase surfaces as watch/at-risk");
});

test("Conditional Go unlocks phase N+1 while keeping unresolved Gate N conditions flagged", () => {
  const pf = normalizePortfolio({
    projects: [{ id: "P", name: "CondShow", galleryId: "G", type: ProjectType.Traveller, opening: "2027-06-01", closing: "2027-09-01" }],
    phases: [
      { id: "a", name: "Design", projectId: "P", type: PhaseType.DesignDevelopment, sequence: 1, start: "2027-01-04", end: "2027-01-29" },
      { id: "b", name: "Implementation", projectId: "P", type: PhaseType.Implementation, sequence: 2, start: "2027-02-01", end: "2027-03-15" }
    ],
    gates: [
      { id: "ga", name: "Design gate", label: "Gate 3", projectId: "P", phaseId: "a", due: "2027-01-29", status: GateStatus.Passed, decision: GateDecisionValue.Conditional, decisionDate: "2027-01-28", decisionBy: "Committee" },
      { id: "gb", name: "Impl gate", label: "Gate 4", projectId: "P", phaseId: "b", due: "2027-03-15", status: GateStatus.Upcoming }
    ],
    gateCriteria: [
      { id: "c1", name: "Lighting sign-off", gateId: "ga", status: CriterionStatus.Pending }
    ]
  });
  const prog = planProject(pf.projects[0], indexPortfolio(pf), "2027-02-05");
  assert.equal(prog.phases[0].assessment?.state, "conditional");
  assert.equal(prog.phases[0].assessment?.open, true);
  assert.equal(prog.phases[0].assessment?.tone, "warning");
  assert.equal(prog.phases[1].locked, false, "Phase N+1 is unlocked after Conditional Go");
  const startNext = setPhaseStatus(prog.phases[1], RecordStatus.InProgress);
  assert.ok(startNext.ok, "team can log concurrent work in Phase N+1");
  const openCond = openGateConditions(prog);
  assert.equal(openCond.length, 1);
  assert.equal(openCond[0].gate?.id, "ga");
  assert.equal(openCond[0].assessment?.blockers.length, 1);
});

test("partial-phase travelling and permanent projects run cleanly without phantom overdue gates", () => {
  const pf = normalizePortfolio({
    projects: [
      { id: "T", name: "Traveller", galleryId: "G", type: ProjectType.Traveller, opening: "2027-06-01", closing: "2027-09-01" },
      { id: "Perm", name: "Permanent Rotation", galleryId: "G", type: ProjectType.Permanent, opening: "2027-06-01" }
    ],
    phases: [
      { id: "t1", name: "Implementation", projectId: "T", type: PhaseType.Implementation, sequence: 1, start: "2027-04-01", end: "2027-05-15" },
      { id: "t2", name: "Deinstall", projectId: "T", type: PhaseType.Deinstall, sequence: 2, start: "2027-09-02", end: "2027-09-15" },
      { id: "p1", name: "Design", projectId: "Perm", type: PhaseType.DesignDevelopment, sequence: 1, start: "2027-02-01", end: "2027-03-15" },
      { id: "p2", name: "Implementation", projectId: "Perm", type: PhaseType.Implementation, sequence: 2, start: "2027-03-16", end: "2027-05-15" }
    ],
    gates: [
      { id: "gt1", name: "Implementation gate", label: "Gate 4", projectId: "T", phaseId: "t1", due: "2027-05-15", status: GateStatus.Upcoming },
      { id: "gp1", name: "Design gate", label: "Gate 3", projectId: "Perm", phaseId: "p1", due: "2027-03-15", status: GateStatus.Upcoming },
      { id: "gp2", name: "Implementation gate", label: "Gate 4", projectId: "Perm", phaseId: "p2", due: "2027-05-15", status: GateStatus.Upcoming }
    ]
  });
  const localIx = indexPortfolio(pf);
  const tProg = planProject(pf.projects[0], localIx, "2027-03-01");
  assert.equal(tProg.phases[0].locked, false, "first phase of a mid-lifecycle traveller is unlocked");
  assert.equal(tProg.currentGate?.gate?.id, "gt1");
  assert.equal(tProg.opening?.atRisk, false);
  assert.deepEqual(tProg.warnings, []);

  const permProg = planProject(pf.projects[1], localIx, "2027-03-01");
  assert.equal(permProg.phases.length, 2);
  assert.equal(permProg.phases[0].locked, false);
  assert.equal(permProg.phases[1].locked, true);
  assert.deepEqual(permProg.warnings, []);
});
