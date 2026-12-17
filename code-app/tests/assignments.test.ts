/* Assignments: one list of everyone's work across projects (portfolio → Assignments). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CheckStatus, DeliverableStatus, ExpenseStatus, Priority, RaidStatus, RaidType, RecordStatus } from "../src/domain/choices.ts";
import { assignmentCounts, assignments, capacityTimeline, dueText, filterAssignments, owners } from "../src/domain/assignments.ts";
import { indexPortfolio, planProject } from "../src/domain/stageGate.ts";
import { normalizePortfolio, type Portfolio } from "../src/domain/types.ts";

const TODAY = "2026-11-25";
const seed = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));
const plan = (d: Portfolio) => { const ix = indexPortfolio(d); return d.projects.map((p) => planProject(p, ix, TODAY)); };
const all = (d: Portfolio) => assignments(d, plan(d), TODAY);

test("assignments: every kind of work is listed, with its project and the record that opens it", () => {
  const list = all(seed);
  const kinds = new Set(list.map((x) => x.kind));
  for (const k of ["gate", "scope", "raid"] as const) assert.ok(kinds.has(k), `has ${k}`);
  for (const x of list) {
    assert.ok(x.project, "names its project");
    assert.ok(seed.projects.some((p) => p.id === x.projectId));
    if (x.kind === "gate") { assert.equal(x.target.type, "gate"); assert.ok(x.gateId, "leads to its gate"); }
    if (x.kind === "scope") { assert.equal(x.target.type, "workplan"); assert.ok(x.gateId, "leads to its gate"); }
    if (x.kind === "milestone") assert.equal(x.target.type, "phase");
    if (x.kind === "raid") assert.deepEqual(x.target, { type: "project", id: x.projectId, tab: "raid", item: x.key.slice(5) }, "opens the item itself");
  }
  const dated = list.map((x) => x.due).filter(Boolean) as string[];
  assert.deepEqual(dated, [...dated].sort(), "soonest due first");
});

/** A tiny portfolio: one project, one undecided gate with two dated Scope items (one carrying a subtask). */
function small(): Portfolio {
  const d = normalizePortfolio({
    locations: [{ id: "l", name: "East Wing" }], galleries: [{ id: "gal", name: "Gallery 1", locationId: "l" }],
    projects: [{ id: "p", name: "Mammoths", galleryId: "gal", status: RecordStatus.InProgress, opening: "2027-03-01" },
      { id: "done", name: "Old show", galleryId: "gal", status: RecordStatus.Complete }],
    phases: [{ id: "ph", name: "Design", projectId: "p", type: 100000002, sequence: 1, start: "2026-10-01", end: "2026-12-01" }],
    gates: [{ id: "g", name: "Design gate", projectId: "p", phaseId: "ph", due: "2026-12-01", forum: "Exhibitions committee" }],
    gateCriteria: [
      { id: "r", name: "Final drawings", gateId: "g", assignee: "Ana Ruiz", status: 100000000, deliverableStatus: DeliverableStatus.InProgress, due: "2026-11-28" },
      { id: "r2", name: "Drawings issued", gateId: "g", assignee: "Ana Ruiz", due: "2026-11-20", status: 100000000, deliverableStatus: DeliverableStatus.Open },
      { id: "r3", name: "Mount build", gateId: "g", status: 100000000, deliverableStatus: DeliverableStatus.Open }
    ],
    acceptanceCriteria: [
      { id: "s1", name: "Crate order", requirementId: "r3", sequence: 1, status: CheckStatus.Open, assignee: "Ana Ruiz", due: "2026-12-05" }
    ],
    raidItems: [{ id: "x", name: "Loan late", projectId: "p", status: RaidStatus.Open, due: "2026-11-30", assignee: "Ben Ode" },
      { id: "y", name: "Old risk", projectId: "done", status: RaidStatus.Open, assignee: "Ben Ode" }],
    expenses: [{ id: "e", name: "Model maker", projectId: "p", amount: 900, status: ExpenseStatus.Returned, assignee: "Ben Ode" }]
  } as unknown as Partial<Portfolio> & Record<string, unknown>);
  return d;
}

test("assignments: states read from each record; finished projects are left out", () => {
  const list = all(small());
  const by = (k: string) => list.find((x) => x.key === k)!;
  assert.equal(by("gate:g").owner, "Exhibitions committee", "a gate decision is its approver's");
  assert.equal(by("gate:g").state, "todo");
  assert.equal(by("req:r").state, "todo", "an open Scope item is its owner's to finish");
  assert.equal(by("req:r").status, "In Progress", "a Scope item's status is its Scope status");
  assert.equal(by("req:r2").overdue, true, "a dated Scope item past its due date is late");
  assert.ok(!list.some((x) => x.key === "req:r3"), "a Scope item with subtasks is not listed twice");
  assert.equal(by("sub:s1").state, "todo", "the subtask is listed where the actions live");
  assert.equal(by("sub:s1").partOf, "Mount build");
  assert.equal(by("gate:g").status, "Upcoming", "a gate's status is its state");
  assert.equal(by("exp:e").state, "returned");
  assert.ok(!list.some((x) => x.key === "raid:y"), "a finished project's items are not anyone's work now");
});

test("assignments: filters by status, person and kind; counts; owners", () => {
  const list = all(small());
  assert.deepEqual(filterAssignments(list, { status: "todo", owner: { kind: "person", name: "ana ruiz" } }).map((x) => x.key).sort(),
    ["req:r", "req:r2", "sub:s1"], "a person's open work, matched without case");
  assert.deepEqual(filterAssignments(list, { status: "done", owner: { kind: "all" } }).map((x) => x.key), []);
  assert.deepEqual(filterAssignments(list, { status: "overdue", owner: { kind: "all" } }).map((x) => x.key), ["req:r2"]);
  assert.deepEqual(filterAssignments(list, { status: "all", owner: { kind: "all" }, kinds: ["raid", "request"] }).map((x) => x.key).sort(), ["exp:e", "raid:x"]);
  assert.equal(filterAssignments(list, { status: "all", owner: { kind: "none" } }).length, 0, "every listed item has a holder");
  assert.deepEqual(assignmentCounts(list), { todo: 6, overdue: 1, review: 0, done: 0 });
  const o = owners(list);
  assert.deepEqual(o.people.map((p) => p.name), ["Ana Ruiz", "Ben Ode"], "people A–Z");
  assert.deepEqual(o.approvers.map((a) => a.name), ["Exhibitions committee"], "approvers listed apart");
});

test("assignments: each owner entry carries their open load (to do, overdue, waiting)", () => {
  const d = small();
  d.raidItems.push({ id: "z", name: "Closed action", projectId: "p", status: RaidStatus.Closed, assignee: "Cara Vex" });
  const o = owners(all(d));
  assert.deepEqual(o.people, [
    { name: "Ana Ruiz", todo: 3, overdue: 1, waiting: 0 },
    { name: "Ben Ode", todo: 2, overdue: 0, waiting: 0 },
    { name: "Cara Vex", todo: 0, overdue: 0, waiting: 0 }
  ], "done work keeps a holder listed, but is no load");
  assert.deepEqual(o.approvers, [{ name: "Exhibitions committee", todo: 1, overdue: 0, waiting: 0 }]);
  // A request waiting on its approver is a waiting load, not anyone's to do.
  d.expenses[0].status = ExpenseStatus.Submitted;
  const ben = owners(all(d)).people.find((p) => p.name === "Ben Ode")!;
  assert.deepEqual(ben, { name: "Ben Ode", todo: 1, overdue: 0, waiting: 1 });
});

test("assignments: a request waiting on its approver is not in anyone's To do", () => {
  const d = small();
  d.expenses[0].status = ExpenseStatus.Submitted;
  const list = all(d);
  assert.equal(list.find((x) => x.key === "exp:e")!.state, "review");
  assert.deepEqual(filterAssignments(list, { status: "todo", owner: { kind: "all" }, kinds: ["request"] }), []);
  assert.deepEqual(filterAssignments(list, { status: "review", owner: { kind: "all" } }).map((x) => x.key), ["exp:e"]);
  assert.equal(assignmentCounts(list).review, 1);
});

test("assignments: Scope items stay actionable whatever the gate decision", () => {
  const d = small();
  d.gates[0].status = 100000002; // passed
  const list = all(d);
  assert.equal(list.find((x) => x.key === "gate:g")!.state, "done", "a passed gate is no one's to do");
  assert.equal(list.find((x) => x.key === "req:r")!.state, "todo", "a gate decision never settles Scope work by itself");
  d.gateCriteria[0].deliverableStatus = DeliverableStatus.Complete;
  assert.equal(all(d).find((x) => x.key === "req:r")!.state, "done", "only the Scope status settles a Scope item");
});

test("dueText: today, ahead, late", () => {
  assert.equal(dueText("2026-11-25", TODAY), "today");
  assert.equal(dueText("2026-11-26", TODAY), "in 1 day");
  assert.equal(dueText("2026-11-20", TODAY), "5 days late");
  assert.equal(dueText(undefined, TODAY), "");
});

test("assignments: RAID alert flag catches high-priority risks/issues and overdue actions/decisions", () => {
  const d = small();
  d.raidItems = [
    { id: "r1", name: "High risk ahead", projectId: "p", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, due: "2026-12-10", assignee: "Ana Ruiz" },
    { id: "r2", name: "Low risk ahead", projectId: "p", type: RaidType.Risk, priority: Priority.Low, status: RaidStatus.Open, due: "2026-12-10", assignee: "Ana Ruiz" },
    { id: "r3", name: "Overdue action", projectId: "p", type: RaidType.Action, priority: Priority.Low, status: RaidStatus.Open, due: "2026-11-20", assignee: "Ana Ruiz" },
    { id: "r4", name: "Closed high risk", projectId: "p", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Closed, due: "2026-11-20", assignee: "Ana Ruiz" }
  ];
  const by = (k: string) => all(d).find((x) => x.key === k)!;
  assert.equal(by("raid:r1").alert, true);
  assert.equal(by("raid:r1").overdue, false);
  assert.equal(by("raid:r2").alert, false);
  assert.equal(by("raid:r3").alert, true);
  assert.equal(by("raid:r3").overdue, true);
  assert.equal(by("raid:r4").alert, false);
});

test("assignments: spending requests carry amount, over-budget flag, waiting days, staleness, and sort by submittedOn", () => {
  const d = small();
  d.projects[0].budget = 1000;
  d.expenses = [
    { id: "e-new", name: "Later intake", projectId: "p", amount: 500, status: ExpenseStatus.Submitted, submittedOn: "2026-11-22", assignee: "Ana Ruiz" },
    { id: "e-old", name: "Earlier intake", projectId: "p", amount: 1500, status: ExpenseStatus.InReview, submittedOn: "2026-11-10", sentToEoAt: "2026-11-15T18:00:00Z", assignee: "Ben Ode" },
    { id: "e-fresh", name: "Fresh with EO", projectId: "p", amount: 200, status: ExpenseStatus.InReview, submittedOn: "2026-11-20", sentToEoAt: "2026-11-23T18:00:00Z", assignee: "Ben Ode" },
    { id: "e-done", name: "Already approved", projectId: "p", amount: 400, status: ExpenseStatus.Approved, submittedOn: "2026-11-01", assignee: "Ben Ode" }
  ];
  const list = all(d);
  const by = (k: string) => list.find((x) => x.key === k)!;
  assert.equal(by("exp:e-old").amount, 1500);
  assert.equal(by("exp:e-old").overBudget, true, "remaining budget is 600, so 1500 is over budget");
  assert.equal(by("exp:e-old").waitingDays, 10);
  assert.equal(by("exp:e-old").stale, true);
  assert.equal(by("exp:e-fresh").waitingDays, 2);
  assert.equal(by("exp:e-fresh").stale, false);
  assert.equal(by("exp:e-new").overBudget, false, "500 <= remaining 600");
  assert.equal(by("exp:e-new").waitingDays, undefined);
  assert.equal(by("exp:e-new").stale, false);
  assert.equal(by("exp:e-done").overBudget, false);
  // Dated items still sort before undated requests; undated requests sort oldest submittedOn first.
  const expKeys = list.filter((x) => x.kind === "request").map((x) => x.key);
  assert.deepEqual(expKeys, ["exp:e-done", "exp:e-old", "exp:e-fresh", "exp:e-new"]);
  const firstExpIdx = list.findIndex((x) => x.kind === "request");
  assert.ok(list.slice(0, firstExpIdx).every((x) => !!x.due), "all dated assignments precede undated requests");
});

test("capacityTimeline: groups person-owned assignments across -3..+6 months", () => {
  const d = small();
  d.gateCriteria[1].due = "2026-09-15";
  d.gateCriteria[1].assignee = "Ana Ruiz";
  d.raidItems = [
    { id: "r1", projectId: "p", type: RaidType.Action, name: "Future task", priority: Priority.Medium, status: RaidStatus.Open, due: "2027-02-10", assignee: "Ben Ode" },
    { id: "r2", projectId: "p", type: RaidType.Action, name: "Too far", priority: Priority.Low, status: RaidStatus.Open, due: "2027-08-01", assignee: "Ben Ode" },
  ];
  const tl = capacityTimeline(all(d), "2026-11-25");
  assert.equal(tl.months.length, 10);
  assert.equal(tl.months[0].month, "2026-08");
  assert.equal(tl.months[3].month, "2026-11");
  assert.equal(tl.months[3].isCurrent, true);
  assert.equal(tl.months[9].month, "2027-05");
  assert.equal(tl.months.find((m) => m.month === "2026-09")?.counts.scope, 1);
  assert.equal(tl.months.find((m) => m.month === "2027-02")?.counts.raid, 1);
  assert.equal(tl.months.find((m) => m.month === "2027-02")?.owners[0]?.name, "Ben Ode");
  assert.ok(tl.totalInWindow >= 2, "only in-window assignments counted");
});

test("assignments: includeSpending=false omits spending requests cleanly for parked v1 mode", () => {
  const d = small();
  const list = assignments(d, plan(d), TODAY, { includeSpending: false });
  assert.ok(!list.some((x) => x.kind === "request"), "no spending request assignments");
  assert.ok(list.some((x) => x.kind === "scope"));
  assert.ok(list.some((x) => x.kind === "raid"));
  assert.equal(assignmentCounts(list).review, 0);
});
