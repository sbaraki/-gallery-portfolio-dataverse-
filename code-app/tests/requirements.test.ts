/* Gate requirements and their checklists: the submit → review workflow, the checks, and how they reach the gate. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CheckStatus, CriterionStatus, GateStatus } from "../src/domain/choices.ts";
import {
  addCheck, checkCriterion, checksOf, moveCheck, readRequirementSpec, removeCheck, renameCheck, reopenRequirement, requirementActions, requirementLine,
  requirementProgress, requirementRecords, reviewRequirement, submitRequirement, waiveRequirement
} from "../src/domain/requirements.ts";
import { removeCriterion, removePhase } from "../src/domain/setup.ts";
import { assessGate, type Changes, type Outcome } from "../src/domain/stageGate.ts";
import { projectsTouched } from "../src/domain/access.ts";
import { normalizePortfolio, type AcceptanceCriterion, type Gate, type GateRequirement } from "../src/domain/types.ts";

const TODAY = "2026-11-25";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../../app/data/portfolio.json", import.meta.url), "utf8")));
let n = 0;
const newId = (p: string) => `${p}-r${n++}`;
const must = (o: Outcome): Changes => { assert.ok(o.ok, o.ok ? "" : o.reason); return o as Changes; };
const refused = (o: Outcome, re: RegExp) => { assert.equal(o.ok, false); assert.match((o as { reason: string }).reason, re); };

const gate: Gate = { id: "g", name: "Design development gate", projectId: "p", status: GateStatus.InReview };
const decided: Gate = { ...gate, status: GateStatus.Passed };
const req = (status: number = CriterionStatus.Pending, extra: Partial<GateRequirement> = {}): GateRequirement =>
  ({ id: "r", name: "Final design documentation", gateId: "g", status, ...extra });
const chk = (id: string, status: number, sequence = 1): AcceptanceCriterion => ({ id, name: id, requirementId: "r", status, sequence });
/** Apply a change's patches to a requirement. */
const after = (r: GateRequirement, c: Changes): GateRequirement => ({ ...r, ...c.patches.find((p) => p.collection === "gateCriteria")?.set });

test("progress: met and not applicable count as done; complete when nothing is open or not met", () => {
  const p = requirementProgress([chk("a", CheckStatus.Met), chk("b", CheckStatus.NotApplicable), chk("c", CheckStatus.Open), chk("d", CheckStatus.NotMet)]);
  assert.deepEqual(p, { total: 4, met: 1, notApplicable: 1, notMet: 1, open: 1, done: 2, complete: false });
  assert.equal(requirementProgress([]).complete, true, "no checklist: nothing to check");
  assert.equal(requirementProgress([chk("a", CheckStatus.Met), chk("b", CheckStatus.NotApplicable)]).complete, true);
});

test("submit: open or returned → submitted, stamped with who and when; a link must be a web link", () => {
  const c = must(submitRequirement(gate, req(), { documentUrl: " https://example.sharepoint.com/x.pdf " }, "Elena Ortiz", TODAY));
  assert.deepEqual(c.patches[0].set, { status: CriterionStatus.Submitted, submittedOn: TODAY, submittedBy: "Elena Ortiz", documentUrl: "https://example.sharepoint.com/x.pdf" });
  assert.match(c.summary[0], /submitted/);
  assert.match(must(submitRequirement(gate, req(CriterionStatus.NotMet), {}, "E", TODAY)).summary[0], /resubmitted/);
  refused(submitRequirement(gate, req(), { documentUrl: "S:\\design.pdf" }, "E", TODAY), /https/);
  refused(submitRequirement(gate, req(CriterionStatus.Met), {}, "E", TODAY), /already accepted/);
  refused(submitRequirement(decided, req(), {}, "E", TODAY), /decided/);
});

test("accept: only when everything on the checklist is met or not applicable; returns need a reason", () => {
  const r = req(CriterionStatus.Submitted);
  refused(reviewRequirement(gate, r, [chk("a", CheckStatus.Met), chk("b", CheckStatus.Open)], { outcome: "accept" }, "Chair", TODAY), /1 still open/);
  refused(reviewRequirement(gate, r, [chk("a", CheckStatus.NotMet), chk("b", CheckStatus.NotMet)], { outcome: "accept" }, "Chair", TODAY), /2 items on the checklist aren't met/);
  const ok = must(reviewRequirement(gate, r, [chk("a", CheckStatus.Met), chk("b", CheckStatus.NotApplicable)], { outcome: "accept" }, "Chair", TODAY));
  assert.equal(after(r, ok).status, CriterionStatus.Met);
  assert.equal(after(r, ok).reviewedBy, "Chair");
  assert.equal(after(r, ok).reviewedOn, TODAY);
  const old = req(CriterionStatus.Submitted, { evidence: "Scale missing" });
  assert.equal(after(old, must(reviewRequirement(gate, old, [], { outcome: "accept" }, "Chair", TODAY))).evidence, undefined, "a return note doesn't outlive acceptance");
  // Without a checklist the reviewer's judgement is enough; work that was never submitted is waived, not accepted.
  must(reviewRequirement(gate, r, [], { outcome: "accept" }, "Chair", TODAY));
  refused(reviewRequirement(gate, req(), [], { outcome: "accept" }, "Chair", TODAY), /hasn't been submitted/);
  refused(reviewRequirement(gate, req(CriterionStatus.NotMet), [], { outcome: "accept" }, "Chair", TODAY), /hasn't been submitted/);
  refused(reviewRequirement(gate, r, [chk("a", CheckStatus.Open)], { outcome: "return" }, "Chair", TODAY), /Say what's missing/);
  const back = must(reviewRequirement(gate, r, [chk("a", CheckStatus.NotMet)], { outcome: "return" }, "Chair", TODAY));
  assert.equal(after(r, back).status, CriterionStatus.NotMet);
  const noted = must(reviewRequirement(gate, r, [], { outcome: "return", note: "Lighting plot missing" }, "Chair", TODAY));
  assert.equal(after(r, noted).evidence, "Lighting plot missing");
  refused(reviewRequirement(gate, req(), [], { outcome: "return", note: "x" }, "Chair", TODAY), /hasn't been submitted/);
  refused(reviewRequirement(gate, req(CriterionStatus.Met), [], { outcome: "accept" }, "Chair", TODAY), /Reopen/);
});

test("waive needs a reason; reopen clears the review and keeps the document link", () => {
  refused(waiveRequirement(gate, req(), "  ", "Chair", TODAY), /why/);
  const w = must(waiveRequirement(gate, req(), "Covered by the fabricator's package", "Chair", TODAY));
  assert.equal(after(req(), w).status, CriterionStatus.Waived);
  assert.equal(after(req(), w).evidence, "Covered by the fabricator's package");
  const met = req(CriterionStatus.Met, { reviewedBy: "Chair", reviewedOn: TODAY, documentUrl: "https://x/y", submittedOn: TODAY });
  const o = must(reopenRequirement(gate, met));
  assert.equal(after(met, o).status, CriterionStatus.Pending);
  assert.equal(after(met, o).reviewedBy, undefined);
  assert.equal(after(met, o).documentUrl, "https://x/y");
  assert.deepEqual(must(reopenRequirement(gate, req())).patches, [], "already open: nothing to do");
  assert.equal(o.patches[0].prev.reviewedBy, "Chair", "undo restores the review");
});

test("checklist: items added, worded, ordered, checked and removed while the requirement is open; frozen once settled or decided", () => {
  const r = req(CriterionStatus.Submitted);
  const list = [chk("a", CheckStatus.Open, 1), chk("b", CheckStatus.Open, 2)];
  const add = must(addCheck(gate, r, list, " Lighting design with lux levels ", newId));
  assert.deepEqual({ ...add.creates[0].record, id: "x" }, { id: "x", name: "Lighting design with lux levels", requirementId: "r", sequence: 3, status: CheckStatus.Open });
  refused(addCheck(gate, r, list, "A", newId), /already on the checklist/);
  refused(addCheck(gate, r, list, " ", newId), /must include/);
  assert.deepEqual(must(renameCheck(gate, r, list[0], list, "Floor plan")).patches[0].set, { name: "Floor plan" });
  refused(renameCheck(gate, r, list[0], list, "b"), /already on the checklist/);
  assert.deepEqual(must(moveCheck(gate, r, list, "b", -1)).patches.map((p) => [p.id, p.set.sequence]), [["b", 1], ["a", 2]]);
  assert.deepEqual(must(checkCriterion(gate, r, list[0], CheckStatus.NotMet, " Scale missing ")).patches[0].set, { status: CheckStatus.NotMet, note: "Scale missing" });
  assert.deepEqual(must(removeCheck(gate, r, list[0])).removes, [{ collection: "acceptanceCriteria", id: "a" }]);
  for (const [g, rr, re] of [[gate, req(CriterionStatus.Met), /accepted: reopen/], [gate, req(CriterionStatus.Waived), /waived: reopen/], [decided, r, /decided/]] as const) {
    refused(addCheck(g, rr, list, "New", newId), re);
    refused(checkCriterion(g, rr, list[0], CheckStatus.Met), re);
    refused(removeCheck(g, rr, list[0]), re);
  }
});

test("who can do what: the team submits; admins review, shape and reopen; nothing once the gate is decided", () => {
  const member = { admin: false, member: true }, admin = { admin: true, member: true }, outsider = { admin: false, member: false };
  assert.deepEqual(requirementActions(gate, req(), member), { submit: true, accept: false, return: false, waive: false, reopen: false, shape: false, check: false });
  assert.equal(requirementActions(gate, req(), outsider).submit, false);
  assert.deepEqual(requirementActions(gate, req(CriterionStatus.Submitted), admin), { submit: true, accept: true, return: true, waive: true, reopen: false, shape: true, check: true });
  assert.deepEqual(requirementActions(gate, req(CriterionStatus.Met), admin), { submit: false, accept: false, return: false, waive: false, reopen: true, shape: false, check: false });
  // Open or returned: the team (re)submits; the reviewer can only waive or shape it.
  assert.deepEqual(requirementActions(gate, req(CriterionStatus.NotMet), admin), { submit: true, accept: false, return: false, waive: true, reopen: false, shape: true, check: true });
  assert.ok(Object.values(requirementActions(decided, req(CriterionStatus.Submitted), admin)).every((v) => !v));
});

test("a requirement's line adds who, when and why — never repeats its status", () => {
  assert.equal(requirementLine(req()), "");
  assert.equal(requirementLine(req(CriterionStatus.Pending, { description: "The design package" })), "The design package");
  assert.equal(requirementLine(req(CriterionStatus.Submitted, { submittedOn: "2026-11-20", submittedBy: "Elena Ortiz" })), "Submitted Nov 20 by Elena Ortiz · awaiting review");
  assert.equal(requirementLine(req(CriterionStatus.NotMet, { evidence: "Scale missing" })), "Scale missing");
  assert.equal(requirementLine(req(CriterionStatus.Met, { reviewedBy: "Chair", reviewedOn: "2026-11-25" })), "Accepted Nov 25 by Chair");
  assert.equal(requirementLine(req(CriterionStatus.Met)), "", "a legacy row marked met: the pill says it all");
});

test("the gate counts requirements: submitted ones are still open, and say they await review", () => {
  const list = [req(CriterionStatus.Met, { id: "1" }), req(CriterionStatus.Submitted, { id: "2" }), req(CriterionStatus.Pending, { id: "3" })];
  const a = assessGate({ ...gate, status: GateStatus.Upcoming, due: "2027-06-01" }, list, [], TODAY);
  assert.equal(a.pending, 2);
  assert.equal(a.submitted, 1);
  assert.equal(a.detail, "1 requirement open, 1 awaiting review.");
  const b = assessGate({ ...gate, status: GateStatus.Upcoming, due: "2027-06-01" }, [list[0], list[1]], [], TODAY);
  assert.equal(b.detail, "1 requirement awaiting review.");
});

test("plans and templates: specs read tolerantly and create requirements with their checklists, parent first", () => {
  assert.deepEqual(readRequirementSpec(" Brief "), { name: "Brief", criteria: [] });
  assert.equal(readRequirementSpec({ name: " " }), undefined);
  assert.deepEqual(readRequirementSpec({ name: "Design", description: " Package ", criteria: ["Plan", " plan ", 4, "", "Lux"] }),
    { name: "Design", description: "Package", criteria: ["Plan", "Lux"] });
  const out = requirementRecords(["Brief", { name: "Design", criteria: ["Plan", "Lux"] }, "brief"], "g", newId);
  assert.deepEqual(out.map((x) => [x.collection, x.record.name]), [["gateCriteria", "Brief"], ["gateCriteria", "Design"], ["acceptanceCriteria", "Plan"], ["acceptanceCriteria", "Lux"]]);
  assert.ok(out.slice(2).every((x) => x.record.requirementId === out[1].record.id));
});

test("deleting a requirement, phase or project takes its checklist with it, children first", () => {
  const r = data.gateCriteria.find((c) => c.id === "cr-vis-g3-4")!;
  const g = data.gates.find((x) => x.id === r.gateId)!;
  const checks = checksOf(r, data.acceptanceCriteria);
  assert.equal(checks.length, 4);
  const rm = must(removeCriterion(g, r, data.acceptanceCriteria)).removes!;
  assert.deepEqual(rm.map((x) => x.id), [...checks.map((c) => c.id), r.id]);
  // As if the phase hadn't started (only an unstarted phase can be removed).
  const phase = { ...data.phases.find((p) => p.id === g.phaseId)!, status: undefined };
  const ph = must(removePhase(phase, data)).removes!;
  assert.ok(checks.every((c) => ph.some((x) => x.id === c.id)));
  assert.ok(ph.findIndex((x) => x.id === checks[0].id) < ph.findIndex((x) => x.id === r.id));
});

test("access: a checklist item belongs to its requirement's project", () => {
  const c = data.acceptanceCriteria.find((x) => x.requirementId === "cr-sga-g3-4")!;
  const t = projectsTouched(data, { patches: [{ collection: "acceptanceCriteria", id: c.id, set: {}, prev: {} }], creates: [] });
  assert.deepEqual([...t.projects], ["prj-sga"]);
  assert.equal(t.other, false);
});
