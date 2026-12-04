/* Gate requirements and their checklists: the requirement follows its checklist, links are references, and how they reach the gate. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CheckStatus, CriterionStatus, GateDecisionValue, GateStatus } from "../src/domain/choices.ts";
import {
  addCheck, checkCriterion, markRequirement, moveCheck, readRequirementSpec, removeCheck, renameCheck, reopenRequirement, requirementActions,
  requirementLine, requirementProgress, requirementRecords, setCheckLink, setRequirementLink, statusFromChecks, statusOf, waiveRequirement
} from "../src/domain/requirements.ts";
import { removeCriterion, removePhase } from "../src/domain/setup.ts";
import { assessGate, type Changes, type Outcome } from "../src/domain/stageGate.ts";
import { projectsTouched } from "../src/domain/access.ts";
import { normalizePortfolio, type AcceptanceCriterion, type Gate, type GateRequirement } from "../src/domain/types.ts";

const TODAY = "2026-11-25";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));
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

const who = { by: "Chair", today: TODAY };
/** The requirement's patch in a change, if any. */
const reqSet = (c: Changes) => c.patches.find((p) => p.collection === "gateCriteria")?.set;

test("the requirement follows its checklist: all met or N/A → Met (stamped), any not met → Not met, else Open", () => {
  const r = req();
  const list = [chk("a", CheckStatus.Met, 1), chk("b", CheckStatus.Open, 2)];
  const done = must(checkCriterion(gate, r, list, list[1], CheckStatus.NotApplicable, who));
  assert.deepEqual(reqSet(done), { status: CriterionStatus.Met, reviewedOn: TODAY, reviewedBy: "Chair" });
  assert.match(done.summary[0], /complete/);
  const bad = must(checkCriterion(gate, r, list, list[1], CheckStatus.NotMet, who));
  assert.equal(reqSet(bad)!.status, CriterionStatus.NotMet);
  // Unticking an item of a met requirement takes it back to Open and clears the stamp.
  const met = req(CriterionStatus.Met, { reviewedOn: TODAY, reviewedBy: "Chair" });
  const all = [chk("a", CheckStatus.Met, 1), chk("b", CheckStatus.Met, 2)];
  const back = must(checkCriterion(gate, met, all, all[0], CheckStatus.Open, who));
  assert.deepEqual(reqSet(back), { status: CriterionStatus.Pending, reviewedOn: undefined, reviewedBy: undefined });
  // No change in the requirement's status: only the item is patched.
  assert.equal(must(checkCriterion(gate, r, list, list[0], CheckStatus.Open, who)).patches.length, 1);
  assert.deepEqual(must(checkCriterion(gate, r, list, list[0], CheckStatus.NotMet, { note: " Scale missing ", ...who })).patches[0].set,
    { status: CheckStatus.NotMet, note: "Scale missing" });
  // Undo restores the requirement too.
  assert.equal(done.patches.find((p) => p.collection === "gateCriteria")!.prev.status, CriterionStatus.Pending);
});

test("adding an item reopens a met requirement; removing the last open one completes it", () => {
  const met = req(CriterionStatus.Met, { reviewedOn: TODAY });
  const list = [chk("a", CheckStatus.Met, 1)];
  const add = must(addCheck(gate, met, list, "Lighting plot", newId));
  assert.equal(reqSet(add)!.status, CriterionStatus.Pending);
  const open = [chk("a", CheckStatus.Met, 1), chk("b", CheckStatus.Open, 2)];
  const rm = must(removeCheck(gate, req(), open, open[1], who));
  assert.equal(reqSet(rm)!.status, CriterionStatus.Met);
  assert.deepEqual(rm.removes, [{ collection: "acceptanceCriteria", id: "b" }]);
  assert.equal(reqSet(must(removeCheck(gate, met, list, list[0], who))), undefined, "the last item gone: the requirement keeps its status");
});

test("without a checklist an admin marks it met, or back to open", () => {
  const m = must(markRequirement(gate, req(), [], true, who));
  assert.deepEqual(m.patches[0].set, { status: CriterionStatus.Met, reviewedOn: TODAY, reviewedBy: "Chair" });
  assert.equal(must(markRequirement(gate, req(CriterionStatus.Met), [], false, who)).patches[0].set.status, CriterionStatus.Pending);
  refused(markRequirement(gate, req(), [chk("a", CheckStatus.Open)], true, who), /follows its checklist/);
  refused(markRequirement(gate, req(CriterionStatus.Waived), [], true, who), /Reopen/);
  refused(markRequirement(decided, req(), [], true, who), /decided/);
});

test("waive needs a reason; reopen undoes it, back to what the checklist says", () => {
  refused(waiveRequirement(gate, req(), "  ", "Chair", TODAY), /why/);
  const w = must(waiveRequirement(gate, req(), "Covered by the fabricator's package", "Chair", TODAY));
  assert.equal(after(req(), w).status, CriterionStatus.Waived);
  assert.equal(after(req(), w).evidence, "Covered by the fabricator's package");
  const waived = req(CriterionStatus.Waived, { evidence: "x", reviewedBy: "Chair", documentUrl: "https://x/y" });
  const o = must(reopenRequirement(gate, waived, []));
  assert.equal(after(waived, o).status, CriterionStatus.Pending);
  assert.equal(after(waived, o).evidence, undefined);
  assert.equal(after(waived, o).documentUrl, "https://x/y", "links are kept");
  assert.equal(after(waived, must(reopenRequirement(gate, waived, [chk("a", CheckStatus.Met)], who))).status, CriterionStatus.Met);
  assert.deepEqual(must(reopenRequirement(gate, req(), [])).patches, [], "not waived: nothing to do");
  refused(waiveRequirement(gate, req(CriterionStatus.Met), "x", "Chair", TODAY), /already settled/);
  const legacy = req(CriterionStatus.Submitted, { submittedOn: "2026-11-20", submittedBy: "Sam" });
  const lw = reqSet(must(waiveRequirement(gate, legacy, "covered", "Chair", TODAY)));
  assert.equal(lw?.status, CriterionStatus.Waived);
  assert.equal(lw?.submittedOn, undefined, "legacy submit stamp cleared when the row moves on");
  assert.equal(lw?.submittedBy, undefined);
});

test("links are references: set, changed or cleared at any status until the gate is decided; must be web links", () => {
  const l = must(setRequirementLink(gate, req(CriterionStatus.Met), " https://example.sharepoint.com/x.pdf "));
  assert.deepEqual(l.patches[0].set, { documentUrl: "https://example.sharepoint.com/x.pdf" });
  assert.equal("status" in l.patches[0].set, false, "no status change: no approval is tied to a link");
  assert.deepEqual(must(setRequirementLink(gate, req(CriterionStatus.Pending, { documentUrl: "https://a/b" }), " ")).patches[0].set, { documentUrl: undefined });
  refused(setRequirementLink(gate, req(), "S:\\design.pdf"), /https/);
  refused(setRequirementLink(decided, req(), "https://a/b"), /decided/);
  const c = chk("a", CheckStatus.Met);
  const cl = must(setCheckLink(gate, c, "https://example.sharepoint.com/plan.pdf"));
  assert.deepEqual(cl.patches, [{ collection: "acceptanceCriteria", id: "a", set: { documentUrl: "https://example.sharepoint.com/plan.pdf" }, prev: { documentUrl: undefined } }]);
  assert.deepEqual(must(setCheckLink(gate, { ...c, documentUrl: "https://a/b" }, "https://a/b")).patches, [], "unchanged: nothing to do");
  refused(setCheckLink(gate, c, "plan.pdf"), /https/);
  refused(setCheckLink(decided, c, "https://a/b"), /decided/);
});

test("checklist: items added, worded, ordered, checked and removed; frozen while waived or once decided", () => {
  const r = req();
  const list = [chk("a", CheckStatus.Open, 1), chk("b", CheckStatus.Open, 2)];
  const add = must(addCheck(gate, r, list, " Lighting design with lux levels ", newId));
  assert.deepEqual({ ...add.creates[0].record, id: "x" }, { id: "x", name: "Lighting design with lux levels", requirementId: "r", sequence: 3, status: CheckStatus.Open });
  refused(addCheck(gate, r, list, "A", newId), /already on the checklist/);
  refused(addCheck(gate, r, list, " ", newId), /must include/);
  assert.deepEqual(must(renameCheck(gate, r, list[0], list, "Floor plan")).patches[0].set, { name: "Floor plan" });
  refused(renameCheck(gate, r, list[0], list, "b"), /already on the checklist/);
  assert.deepEqual(must(moveCheck(gate, r, list, "b", -1)).patches.map((p) => [p.id, p.set.sequence]), [["b", 1], ["a", 2]]);
  // A met requirement's checklist stays open to change (the requirement follows it).
  must(addCheck(gate, req(CriterionStatus.Met), list, "New", newId));
  for (const [g, rr, re] of [[gate, req(CriterionStatus.Waived), /waived: reopen/], [decided, r, /decided/]] as const) {
    refused(addCheck(g, rr, list, "New", newId), re);
    refused(checkCriterion(g, rr, list, list[0], CheckStatus.Met, who), re);
    refused(removeCheck(g, rr, list, list[0]), re);
  }
});

test("who can do what: the team adds links; admins confirm, mark, waive, reopen and shape; nothing once decided", () => {
  const member = { admin: false, member: true }, admin = { admin: true, member: true }, outsider = { admin: false, member: false };
  const list = [chk("a", CheckStatus.Open)];
  assert.deepEqual(requirementActions(gate, req(), list, member), { link: true, mark: false, waive: false, reopen: false, shape: false, check: false });
  assert.equal(requirementActions(gate, req(), list, outsider).link, false);
  assert.deepEqual(requirementActions(gate, req(), list, admin), { link: true, mark: false, waive: true, reopen: false, shape: true, check: true });
  assert.equal(requirementActions(gate, req(), [], admin).mark, true, "no checklist: marked by hand");
  assert.deepEqual(requirementActions(gate, req(CriterionStatus.Met), list, admin), { link: true, mark: false, waive: false, reopen: false, shape: true, check: true });
  assert.deepEqual(requirementActions(gate, req(CriterionStatus.Waived), list, admin), { link: true, mark: false, waive: false, reopen: true, shape: false, check: false });
  assert.ok(Object.values(requirementActions(decided, req(), list, admin)).every((v) => !v));
});

test("a requirement's line adds who, when and why — never repeats its status", () => {
  assert.equal(requirementLine(req()), "");
  assert.equal(requirementLine(req(CriterionStatus.Pending, { description: "The design package" })), "The design package");
  assert.equal(requirementLine(req(CriterionStatus.Waived, { evidence: "Covered elsewhere" })), "Covered elsewhere");
  assert.equal(requirementLine(req(CriterionStatus.Met, { reviewedBy: "Chair", reviewedOn: "2026-11-25" })), "Confirmed Nov 25 by Chair");
  assert.equal(requirementLine(req(CriterionStatus.Met)), "", "a legacy row marked met: the pill says it all");
  assert.equal(requirementLine(req(CriterionStatus.Submitted, { description: "The design package" })), "The design package", "legacy Submitted reads as Open");
});

test("the gate counts requirements; a legacy Submitted one is simply open", () => {
  const list = [req(CriterionStatus.Met, { id: "1" }), req(CriterionStatus.Submitted, { id: "2" }), req(CriterionStatus.Pending, { id: "3" })];
  const a = assessGate({ ...gate, status: GateStatus.Upcoming, due: "2027-06-01" }, list, [], TODAY);
  assert.equal(a.pending, 2);
  assert.equal(a.detail, "2 requirements open.");
  assert.equal(statusOf(list[1]), CriterionStatus.Pending);
  assert.equal(statusFromChecks([]), undefined);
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
  const r = data.gateCriteria.find((c) => c.gateId === "gate-vis-g3")!;
  const g = data.gates.find((x) => x.id === r.gateId)!;
  const checks = [
    { id: "ac-1", name: "Item 1", requirementId: r.id, sequence: 1, status: CheckStatus.Open },
    { id: "ac-2", name: "Item 2", requirementId: r.id, sequence: 2, status: CheckStatus.Met }
  ];
  const withChecks = { ...data, acceptanceCriteria: checks };
  const rm = must(removeCriterion(g, r, checks)).removes!;
  assert.deepEqual(rm.map((x) => x.id), [...checks.map((c) => c.id), r.id]);
  // As if the phase hadn't started (only an unstarted phase can be removed).
  const phase = { ...data.phases.find((p) => p.id === g.phaseId)!, status: undefined };
  const ph = must(removePhase(phase, withChecks)).removes!;
  assert.ok(checks.every((c) => ph.some((x) => x.id === c.id)));
  assert.ok(ph.findIndex((x) => x.id === checks[0].id) < ph.findIndex((x) => x.id === r.id));
});

test("access: a checklist item belongs to its requirement's project", () => {
  const r = data.gateCriteria.find((c) => c.gateId === "gate-sga-g3")!;
  const c = { id: "ac-sga-1", name: "Sub-item", requirementId: r.id, sequence: 1, status: CheckStatus.Open };
  const withCheck = { ...data, acceptanceCriteria: [c] };
  const t = projectsTouched(withCheck, { patches: [{ collection: "acceptanceCriteria", id: c.id, set: {}, prev: {} }], creates: [] });
  assert.deepEqual([...t.projects], ["prj-sga"]);
  assert.equal(t.other, false);
});

test("a pass with conditions: its open requirements stay workable until settled; the rest stays the record", () => {
  const cond: Gate = { ...gate, status: GateStatus.Passed, decision: GateDecisionValue.Conditional };
  const open = req(CriterionStatus.Pending);
  const acts = requirementActions(cond, open, [], { admin: true, member: true });
  assert.ok(acts.mark && acts.waive && acts.link, "an open condition can be completed, waived and linked");
  assert.equal(acts.shape, false, "its wording and checklist stay as decided");
  const marked = must(markRequirement(cond, open, [], true, who));
  assert.equal(reqSet(marked)?.status, CriterionStatus.Met);
  must(waiveRequirement(cond, open, "Covered by the install plan", "Chair", TODAY));
  must(setRequirementLink(cond, open, "https://a/b"));
  // Checklist items of an open condition can be confirmed; the requirement follows.
  const list = [chk("a", CheckStatus.Met), chk("b", CheckStatus.Open, 2)];
  const done = must(checkCriterion(cond, open, list, list[1], CheckStatus.Met, who));
  assert.equal(reqSet(done)?.status, CriterionStatus.Met);
  refused(addCheck(cond, open, list, "New item", newId), /decided/);
  // Settled requirements of the same gate are frozen, and a plain pass freezes everything.
  const settled = req(CriterionStatus.Met);
  refused(markRequirement(cond, settled, [], false, who), /decided/);
  assert.equal(requirementActions(cond, settled, [], { admin: true, member: true }).link, false);
  refused(markRequirement(decided, open, [], true, who), /decided/);
  // Once nothing is open, the gate says its conditions are met.
  const a = assessGate(cond, [settled, req(CriterionStatus.Waived, { id: "r2" })], [], TODAY);
  assert.equal(a.state, "conditional");
  assert.equal(a.detail, "Conditions met.");
  assert.equal(a.tone, "success");
  assert.equal(assessGate(cond, [settled, open], [], TODAY).tone, "warning", "still conditions to meet");
});
