/* Flat gate requirements: direct status confirmation, reference links, and how they reach the gate. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CriterionStatus, CommentTarget, GateDecisionValue, GateStatus } from "../src/domain/choices.ts";
import {
  formatLabel, formatSuccessCriteria, formatSuccessCriteriaItems, markRequirement, markRequirementIncomplete,
  parseLabel, parseSuccessCriteria, parseSuccessCriteriaItems, readRequirementSpec, reopenRequirement,
  requirementActions, requirementLine, requirementRecords, setRequirementExternal, setRequirementLink,
  statusOf, toggleSuccessCriterion, waiveRequirement
} from "../src/domain/requirements.ts";
import { removeCriterion, removePhase } from "../src/domain/setup.ts";
import { assessGate, type Changes, type Outcome } from "../src/domain/stageGate.ts";
import { normalizePortfolio, type Gate, type GateRequirement } from "../src/domain/types.ts";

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
const after = (r: GateRequirement, c: Changes): GateRequirement => ({ ...r, ...c.patches.find((p) => p.collection === "gateCriteria")?.set });
const who = { by: "Chair", today: TODAY };
const reqSet = (c: Changes) => c.patches.find((p) => p.collection === "gateCriteria")?.set;

test("an admin marks a requirement met, incomplete, or back to open directly", () => {
  const m = must(markRequirement(gate, req(), true, who));
  assert.deepEqual(m.patches[0].set, { status: CriterionStatus.Met, reviewedOn: TODAY, reviewedBy: "Chair" });
  assert.equal(must(markRequirement(gate, req(CriterionStatus.Met), false, who)).patches[0].set.status, CriterionStatus.Pending);
  const inc = must(markRequirementIncomplete(gate, req(), " Scale missing ", who));
  assert.deepEqual(reqSet(inc), { status: CriterionStatus.NotMet, reviewedOn: TODAY, reviewedBy: "Chair", evidence: "Scale missing" });
  refused(markRequirement(gate, req(CriterionStatus.Waived), true, who), /Reopen/);
  refused(markRequirement(decided, req(), true, who), /decided/);
});

test("waive needs a reason; reopen undoes it back to Open", () => {
  refused(waiveRequirement(gate, req(), "  ", "Chair", TODAY), /why/);
  const w = must(waiveRequirement(gate, req(), "Covered by the fabricator's package", "Chair", TODAY));
  assert.equal(after(req(), w).status, CriterionStatus.Waived);
  assert.equal(after(req(), w).evidence, "Covered by the fabricator's package");
  const waived = req(CriterionStatus.Waived, { evidence: "x", reviewedBy: "Chair", documentUrl: "https://x/y" });
  const o = must(reopenRequirement(gate, waived, who));
  assert.equal(after(waived, o).status, CriterionStatus.Pending);
  assert.equal(after(waived, o).evidence, undefined);
  assert.equal(after(waived, o).documentUrl, "https://x/y", "links are kept");
  assert.deepEqual(must(reopenRequirement(gate, req(), who)).patches, [], "not waived: nothing to do");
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
});

test("who can do what: the team adds links; admins mark, waive and reopen; nothing once decided", () => {
  const member = { admin: false, member: true }, admin = { admin: true, member: true }, outsider = { admin: false, member: false };
  assert.deepEqual(requirementActions(gate, req(), member), { link: true, mark: false, waive: false, reopen: false });
  assert.equal(requirementActions(gate, req(), outsider).link, false);
  assert.deepEqual(requirementActions(gate, req(), admin), { link: true, mark: true, waive: true, reopen: false });
  assert.deepEqual(requirementActions(gate, req(CriterionStatus.Met), admin), { link: true, mark: true, waive: false, reopen: false });
  assert.deepEqual(requirementActions(gate, req(CriterionStatus.Waived), admin), { link: true, mark: false, waive: false, reopen: true });
  assert.ok(Object.values(requirementActions(decided, req(), admin)).every((v) => !v));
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
});

test("plans and templates: specs read tolerantly and create flat requirements (legacy criteria ignored)", () => {
  assert.deepEqual(readRequirementSpec(" Brief "), { name: "Brief", criteria: [] });
  assert.equal(readRequirementSpec({ name: " " }), undefined);
  assert.deepEqual(readRequirementSpec({ name: "Design", description: " Package ", criteria: ["Plan", "Lux"] }),
    { name: "Design", description: "Package", criteria: [] });
  const out = requirementRecords(["Brief", { name: "Design", criteria: ["Plan", "Lux"] }, "brief"], "g", newId);
  assert.deepEqual(out.map((x) => [x.collection, x.record.name]), [["gateCriteria", "Brief"], ["gateCriteria", "Design"]]);
});

test("deleting a requirement or phase removes the requirement cleanly", () => {
  const r = data.gateCriteria.find((c) => c.gateId === "gate-vis-g3")!;
  const g = data.gates.find((x) => x.id === r.gateId)!;
  const rm = must(removeCriterion(g, r)).removes!;
  assert.deepEqual(rm.map((x) => x.id), [r.id]);
  const phase = { ...data.phases.find((p) => p.id === g.phaseId)!, status: undefined };
  // A subtask under the requirement and an update logged on it go with the phase.
  const withChildren = {
    ...data,
    acceptanceCriteria: [...data.acceptanceCriteria, { id: "sub-x", name: "S", requirementId: r.id, sequence: 1, status: 0 }],
    comments: [...data.comments, { id: "cm-x", name: "u", body: "b", targetType: CommentTarget.Requirement, targetId: r.id, projectId: phase.projectId, createdOn: TODAY }]
  };
  const ph = must(removePhase(phase, withChildren)).removes!;
  assert.ok(ph.some((x) => x.id === r.id));
  assert.ok(ph.some((x) => x.id === "sub-x"), "the subtask goes with its Scope item");
  assert.ok(ph.some((x) => x.id === "cm-x"), "the logged update goes with it");
});

test("a pass with conditions: its open requirements stay workable until settled; the rest stays the record", () => {
  const cond: Gate = { ...gate, status: GateStatus.Passed, decision: GateDecisionValue.Conditional };
  const open = req(CriterionStatus.Pending);
  const acts = requirementActions(cond, open, { admin: true, member: true });
  assert.ok(acts.mark && acts.waive && acts.link, "an open condition can be completed, waived and linked");
  const marked = must(markRequirement(cond, open, true, who));
  assert.equal(reqSet(marked)?.status, CriterionStatus.Met);
  must(waiveRequirement(cond, open, "Covered by the install plan", "Chair", TODAY));
  must(setRequirementLink(cond, open, "https://a/b"));
  const settled = req(CriterionStatus.Met);
  refused(markRequirement(cond, settled, false, who), /decided/);
  assert.equal(requirementActions(cond, settled, { admin: true, member: true }).link, false);
  refused(markRequirement(decided, open, true, who), /decided/);
  const a = assessGate(cond, [settled, req(CriterionStatus.Waived, { id: "r2" })], [], TODAY);
  assert.equal(a.state, "conditional");
  assert.equal(a.detail, "Conditions met.");
  assert.equal(a.tone, "success");
  assert.equal(assessGate(cond, [settled, open], [], TODAY).tone, "warning", "still conditions to meet");
});

test("setRequirementExternal toggles waitingOnExternal while open and refuses once decided", () => {
  const r = req();
  const on = must(setRequirementExternal(gate, r, true));
  assert.equal(reqSet(on)?.waitingOnExternal, true);
  const off = must(setRequirementExternal(gate, { ...r, waitingOnExternal: true }, false));
  assert.equal(reqSet(off)?.waitingOnExternal, false);
  refused(setRequirementExternal(decided, r, true), /decided/);
});

test("parseSuccessCriteria and formatSuccessCriteria round-trip structured lines and stay compatible with single-line notes", () => {
  assert.deepEqual(parseSuccessCriteria(undefined), []);
  assert.deepEqual(parseSuccessCriteria("   \n  "), []);
  assert.deepEqual(parseSuccessCriteria("Curatorial summary approved"), ["Curatorial summary approved"]);
  assert.deepEqual(
    parseSuccessCriteria("- Curatorial summary\n• Visitor objectives\r\n* Design intentions\n\n  Audience targets  "),
    ["Curatorial summary", "Visitor objectives", "Design intentions", "Audience targets"]
  );
  assert.equal(formatSuccessCriteria([]), undefined);
  assert.equal(formatSuccessCriteria(["  ", "-  "]), undefined);
  assert.equal(
    formatSuccessCriteria(["Curatorial summary", "• Visitor objectives\nAudience targets"]),
    "Curatorial summary\nVisitor objectives\nAudience targets"
  );
});

test("parseLabel and formatLabel encode optional subtle colour tones within 60 chars and stay backwards-compatible", () => {
  assert.deepEqual(parseLabel(undefined), { text: "" });
  assert.deepEqual(parseLabel("Documentation"), { text: "Documentation" });
  assert.deepEqual(parseLabel("[teal]Capstone Deliverable"), { text: "Capstone Deliverable", tone: "teal" });
  assert.deepEqual(parseLabel("[unknown]Review"), { text: "[unknown]Review" });
  assert.equal(formatLabel("  ", "blue"), undefined);
  assert.equal(formatLabel("Documentation"), "Documentation");
  assert.equal(formatLabel("Documentation", "purple"), "[purple]Documentation");
  const long = "A".repeat(70);
  const encoded = formatLabel(long, "purple")!;
  assert.equal(encoded.length, 60);
  assert.deepEqual(parseLabel(encoded), { text: "A".repeat(60 - "[purple]".length), tone: "purple" });
});

test("parseSuccessCriteriaItems and toggleSuccessCriterion track per-criterion checks without touching gate status", () => {
  const parsed = parseSuccessCriteriaItems("[x] Curatorial summary\n[ ] Visitor objectives\nDesign intentions");
  assert.deepEqual(parsed, [
    { text: "Curatorial summary", done: true },
    { text: "Visitor objectives", done: false },
    { text: "Design intentions", done: false }
  ]);
  assert.equal(formatSuccessCriteriaItems(parsed), "[x] Curatorial summary\nVisitor objectives\nDesign intentions");
  const r = req(CriterionStatus.Pending, { description: "Curatorial summary\nVisitor objectives" });
  const toggled = must(toggleSuccessCriterion(gate, r, 1));
  assert.equal(reqSet(toggled)?.description, "Curatorial summary\n[x] Visitor objectives");
  assert.equal("status" in (reqSet(toggled) ?? {}), false);
  const untoggled = must(toggleSuccessCriterion(gate, after(r, toggled), 1));
  assert.equal(reqSet(untoggled)?.description, "Curatorial summary\nVisitor objectives");
  refused(toggleSuccessCriterion(decided, r, 0), /decided/);
});
