/* The "Waiting On Me" stream (docs/my-work-stream/README.md): membership, role lenses, urgency ordering,
 *  domain-derived actions, and the header badge count. */
import test from "node:test";
import assert from "node:assert/strict";
import { CheckStatus, DeliverableStatus, ExpenseStatus, RaidStatus, RecordStatus } from "../src/domain/choices.ts";
import { actionableCount, waitingOn } from "../src/domain/waitingOn.ts";
import { indexPortfolio, planProject } from "../src/domain/stageGate.ts";
import { normalizePortfolio, type Portfolio } from "../src/domain/types.ts";

const TODAY = "2026-11-25";
const ANA = "Ana Ruiz";

/** One live project with dated Scope work, a subtask, RAID items, and requests in every route stage; plus one
 *  finished project whose rows must never appear. */
function fixture(): Portfolio {
  return normalizePortfolio({
    locations: [{ id: "l", name: "East Wing" }],
    galleries: [{ id: "gal", name: "Gallery 1", locationId: "l" }],
    projects: [
      { id: "p", name: "Mammoths", galleryId: "gal", status: RecordStatus.InProgress, opening: "2027-03-01" },
      { id: "done", name: "Old show", galleryId: "gal", status: RecordStatus.Complete }
    ],
    phases: [{ id: "ph", name: "Design", projectId: "p", type: 100000002, sequence: 1, start: "2026-10-01", end: "2026-12-01" }],
    gates: [{ id: "g", name: "Design gate", projectId: "p", phaseId: "ph", due: "2026-12-01", forum: "Exhibitions committee" }],
    gateCriteria: [
      { id: "r-late", name: "Late drawings", gateId: "g", assignee: ANA, status: 100000000, deliverableStatus: DeliverableStatus.InProgress, due: "2026-11-20" },
      { id: "r-today", name: "Today drawings", gateId: "g", assignee: ANA, status: 100000000, deliverableStatus: DeliverableStatus.Open, due: TODAY },
      { id: "r-soon", name: "Soon drawings", gateId: "g", assignee: ANA, status: 100000000, deliverableStatus: DeliverableStatus.Open, due: "2026-11-28" },
      { id: "r-ben", name: "Ben drawings", gateId: "g", assignee: "Ben Ode", status: 100000000, deliverableStatus: DeliverableStatus.Open, due: "2026-11-26" },
      { id: "r-parent", name: "Mount build", gateId: "g", status: 100000000, deliverableStatus: DeliverableStatus.Open }
    ],
    acceptanceCriteria: [
      { id: "s1", name: "Crate order", requirementId: "r-parent", sequence: 1, status: CheckStatus.Open, assignee: ANA, due: "2026-12-05" }
    ],
    raidItems: [
      { id: "x", name: "Loan late", projectId: "p", status: RaidStatus.Open, due: "2026-11-30", assignee: ANA },
      { id: "y", name: "Ben risk", projectId: "p", status: RaidStatus.Open, assignee: "Ben Ode" },
      { id: "z", name: "Old show risk", projectId: "done", status: RaidStatus.Open, assignee: ANA }
    ],
    expenses: [
      { id: "e-sub", name: "Submitted req", projectId: "p", amount: 900, status: ExpenseStatus.Submitted, assignee: "Ben Ode", submittedOn: "2026-11-24", date: "2026-11-24" },
      { id: "e-fresh", name: "Fresh EO req", projectId: "p", amount: 800, status: ExpenseStatus.InReview, assignee: "Ben Ode", submittedOn: "2026-11-20", sentToEoAt: "2026-11-25T12:00:00Z", date: "2026-11-20" },
      { id: "e-stale", name: "Stale EO req", projectId: "p", amount: 700, status: ExpenseStatus.InReview, assignee: "Ben Ode", submittedOn: "2026-11-10", sentToEoAt: "2026-11-19T12:00:00Z", date: "2026-11-10" },
      { id: "e-ret", name: "Returned req", projectId: "p", amount: 600, status: ExpenseStatus.Returned, assignee: ANA, submittedOn: "2026-11-15", date: "2026-11-15" },
      { id: "e-mine-sub", name: "Ana submitted req", projectId: "p", amount: 500, status: ExpenseStatus.Submitted, assignee: ANA, submittedOn: "2026-11-23", date: "2026-11-23" },
      { id: "e-app", name: "Approved req", projectId: "p", amount: 400, status: ExpenseStatus.Approved, assignee: ANA, date: "2026-11-01" },
      { id: "e-old", name: "Old project req", projectId: "done", amount: 300, status: ExpenseStatus.Submitted, assignee: "Ben Ode", submittedOn: "2026-11-24", date: "2026-11-24" }
    ]
  } as unknown as Partial<Portfolio> & Record<string, unknown>);
}

const plan = (d: Portfolio) => {
  const ix = indexPortfolio(d);
  return d.projects.map((p) => planProject(p, ix, TODAY));
};
const stream = (d: Portfolio, me: string, pm = false) => waitingOn(d, plan(d), TODAY, me, { pm });
const keys = (d: Portfolio, me: string, pm = false) => stream(d, me, pm).map((i) => i.key);

test("member lens: only what waits on the viewer — open work and returned requests, nothing else", () => {
  const d = fixture();
  assert.deepEqual(keys(d, ANA), [
    "req:r-late",   // overdue first
    "req:r-today",  // due today: actionable now
    "req:r-soon", "raid:x", "sub:s1", "exp:e-ret" // the rest, soonest due first, undated last
  ]);
  const list = stream(d, ANA);
  const by = (k: string) => list.find((i) => i.key === k)!;
  assert.equal(by("req:r-late").overdue, true);
  assert.equal(by("req:r-late").dueLabel, "Nov 20 · late", "Say It Twice: the date plus the word");
  assert.equal(by("req:r-today").dueLabel, "today");
  assert.equal(by("req:r-today").urgency, 2, "due today is actionable now");
  assert.equal(by("sub:s1").checkoff?.subtaskId, "s1", "the subtask carries its one-click check-off");
  assert.equal(by("req:r-soon").checkoff, undefined, "plain Scope items open the inspector instead");
  assert.equal(by("exp:e-ret").waitOn, "you", "a returned request is the assignee's move (the digest spec's rule)");
  assert.equal(by("exp:e-ret").status, "Returned");
  assert.equal(by("exp:e-ret").action, undefined, "the return is worked in the request itself, not a quick action");
  assert.equal(by("raid:x").kindLabel, "Log item");
  assert.equal(by("req:r-soon").kindLabel, "Scope item");
  // Excluded: other people's work, gates (the forum's), work waiting on an approver, finished work, finished projects.
  for (const k of ["req:r-ben", "raid:y", "raid:z", "gate:g", "exp:e-mine-sub", "exp:e-app", "exp:e-sub", "exp:e-fresh", "exp:e-stale", "exp:e-old"]) {
    assert.ok(!list.some((i) => i.key === k), `${k} is not in the member's stream`);
  }
});

test("PM lens: the same stream plus the spending decision rows, portfolio-wide", () => {
  const d = fixture();
  assert.deepEqual(keys(d, ANA, true), [
    "req:r-late",           // 0 overdue
    "exp:e-stale",          // 1 stale EO wait (stalest first)
    "req:r-today",          // 2 actionable now: due today…
    "exp:e-mine-sub", "exp:e-sub", // …then PM intake, oldest submitted first
    "req:r-soon", "raid:x", "sub:s1", "exp:e-ret", "exp:e-fresh" // 3 the rest
  ]);
  const list = stream(d, ANA, true);
  const by = (k: string) => list.find((i) => i.key === k)!;
  // Actions come from the domain state machine, never from flags.
  assert.deepEqual(by("exp:e-sub").action, { key: "draft", label: "Send to EO", expenseId: "e-sub" },
    "intake's one primary action is Send to EO — never a direct approve");
  assert.deepEqual(by("exp:e-stale").action, { key: "approve", label: "Record approval", expenseId: "e-stale" },
    "only a request with the EO offers Record approval");
  assert.equal(by("exp:e-stale").waitOn, "eo");
  assert.equal(by("exp:e-stale").waitLabel, "EO · 6d waiting");
  assert.equal(by("exp:e-stale").stale, true);
  assert.equal(by("exp:e-stale").waitingDays, 6);
  assert.equal(by("exp:e-stale").urgency, 1, "stale waits rank above ordinary intake");
  assert.equal(by("exp:e-fresh").waitLabel, "EO · sent today");
  assert.equal(by("exp:e-fresh").stale, false);
  assert.equal(by("exp:e-fresh").urgency, 3);
  assert.equal(by("exp:e-sub").waitOn, "you", "intake is the PM's move now");
  assert.equal(by("exp:e-sub").status, "Submitted");
  assert.equal(by("exp:e-sub").waitLabel, "Submitted Nov 24", "intake carries its age — the status word plus the date");
  assert.equal(by("exp:e-stale").status, "Pending");
  assert.ok(!list.some((i) => i.key === "exp:e-old"), "a finished project's requests never reach the PM lens");
  assert.equal(list.filter((i) => i.key === "exp:e-ret").length, 1, "no duplicate rows between the lenses");
});

test("the badge counts only rows whose move is the viewer's now", () => {
  const d = fixture();
  assert.deepEqual(actionableCount(stream(d, ANA)), { total: 6, overdue: 1 });
  assert.deepEqual(actionableCount(stream(d, ANA, true)), { total: 8, overdue: 1 },
    "EO follow-ups (waitOn eo) don't count toward the badge");
  assert.deepEqual(actionableCount(stream(d, "Ben Ode")), { total: 2, overdue: 0 },
    "Ben has his open Scope item and RAID item; his requests wait on the approver, not on him");
  assert.deepEqual(actionableCount(stream(d, "Nobody")), { total: 0, overdue: 0 });
});

test("name matching is case-insensitive and trims", () => {
  const d = fixture();
  assert.deepEqual(keys(d, "  ana ruiz "), keys(d, ANA));
});

test("a With EO row with no send date shows its status word, never a bogus '0d waiting'", () => {
  const d = fixture();
  const undated = structuredClone(d);
  const e = undated.expenses.find((x) => x.id === "e-fresh")!;
  delete e.sentToEoAt;
  const row = waitingOn(undated, plan(undated), TODAY, ANA, { pm: true }).find((i) => i.key === "exp:e-fresh")!;
  assert.equal(row.waitLabel, undefined, "no send date, no wait label — the row falls back to its status word");
  assert.equal(row.status, "Pending");
  assert.equal(row.stale, false);
});
