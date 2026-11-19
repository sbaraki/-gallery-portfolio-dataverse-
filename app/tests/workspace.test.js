/* Pure logic behind the Board, Project workspace and Gate review screens, checked against the
 * real generated data/portfolio.json and against schema/model.json's choice contract. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeData, validateData } from "../src/model.js";
import * as choices from "../src/choices.js";
import {
  approvalPipeline, boardColumns, budgetOf, criteriaSummary, currentGate, expensesOf, formatRoute,
  galleryBriefing, gateContext, isOverdue, linesOf, money, parseCriteria, parseRoute, portfolioTotals,
  projectContext, raidCounts, raidOf, sortRaid, stepIndex
} from "../src/workspace.js";

const data = validateData(normalizeData(JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8"))));
const TODAY = Date.UTC(2026, 10, 18); // Nov 18, 2026 — the concept's "today"

test("routes roundtrip and unknown routes fall back to the timeline", () => {
  const cases = [
    [{ screen: "timeline" }, "#/"],
    [{ screen: "board" }, "#/board"],
    [{ screen: "project", id: "prj-408-install", tab: "overview" }, "#/project/prj-408-install"],
    [{ screen: "project", id: "prj-408-install", tab: "budget" }, "#/project/prj-408-install/budget"],
    [{ screen: "gate", id: "gate-408" }, "#/gate/gate-408"]
  ];
  for (const [route, hash] of cases) {
    assert.equal(formatRoute(route), hash);
    assert.deepEqual(parseRoute(hash), route);
  }
  assert.deepEqual(parseRoute(""), { screen: "timeline" });
  assert.deepEqual(parseRoute("#/nonsense/x"), { screen: "timeline" });
  assert.deepEqual(parseRoute("#/project"), { screen: "timeline" });
  assert.deepEqual(parseRoute("#/project/a%20b/bogus"), { screen: "project", id: "a b", tab: "overview" });
  assert.equal(formatRoute({ screen: "project", id: "a b" }), "#/project/a%20b");
});

test("choices.js matches the schema/model.json choice contract (values and labels)", () => {
  const model = JSON.parse(readFileSync(new URL("../../schema/model.json", import.meta.url), "utf8"));
  const byName = Object.fromEntries(model.choices.map((c) => [c.name, c.options]));
  const label = (v) => (typeof v === "string" ? v : v.label);
  const check = (name, map) => assert.deepEqual(
    Object.entries(map).map(([v, m]) => [Number(v), label(m)]), byName[name], name);
  check("muse_recordstatus", choices.RECORD_STATUS);
  check("muse_gatestatus", choices.GATE_STATUS);
  check("muse_gatedecision", choices.GATE_DECISION);
  check("muse_raidtype", choices.RAID_TYPE);
  check("muse_raidstatus", choices.RAID_STATUS);
  check("muse_priority", choices.PRIORITY);
  check("muse_expensestatus", choices.EXPENSE_STATUS);
  check("muse_budgetline", choices.BUDGET_LINE);
});

test("seeded workspace data: counts, references and line totals", () => {
  assert.equal(data.raidItems.length, 16);
  assert.equal(data.expenses.length, 17);
  assert.equal(data.expenseLines.length, 14);
  // Lines are spend logged against a commitment, not a breakdown that must total it:
  // the seed keeps most requests partially drawn and one (ex-408m-case) overspent by $500.
  const spendByExpense = {
    "ex-408i-av": 48400, "ex-408i-ins": 5200, "ex-408i-rig": 7080,
    "ex-408i-cable": 3150, "ex-408m-case": 29000, "ex-408m-cons": 8500
  };
  for (const e of data.expenses) {
    const lines = linesOf(data, e.id);
    if (lines.length) {
      const spent = lines.reduce((s, l) => s + l.amount, 0);
      assert.equal(spendByExpense[e.id], spent, "lines sum to " + e.id);
      assert.equal(spent > e.amount, e.id === "ex-408m-case", e.id + " overspent only for the case mount");
    }
    if (e.status === 100000002) assert.equal(e.step, 4, e.id + ": approved means posted");
    if (e.status === 100000003) assert.equal(e.step, 0, e.id + ": returned leaves the process");
  }
  assert.throws(() => validateData(normalizeData({ ...data, raidItems: [{ id: "x", name: "x", projectId: "ghost" }] })),
    /raid item x -> unknown project ghost/);
});

test("projectContext ties a project to its gallery, location and current gate", () => {
  const c = projectContext(data, "prj-408-install");
  assert.equal(c.gallery.id, "gal-408");
  assert.equal(c.location.id, "loc-main");
  assert.equal(c.gate.id, "gate-408");
  assert.equal(projectContext(data, "nope"), null);
  const decided = { status: 100000002, due: "2026-01-01" };
  const open = { status: 100000001, due: "2026-06-01" };
  assert.equal(currentGate([decided, open]), open, "earliest undecided gate wins");
  assert.equal(currentGate([decided]), decided, "else the latest decided gate");
});

test("budgetOf: approved draws down by posted spend and pending requests, not returned ones", () => {
  const p = data.projects.find((x) => x.id === "prj-408-install");
  const b = budgetOf(p, expensesOf(data, p.id));
  assert.equal(b.approved, 142000);
  assert.equal(b.spent, 48600 + 22400 + 5200 + 7400 + 3150, "all five install requests are committed");
  assert.equal(b.pending, 0);
  assert.equal(b.remaining, 142000 - 86750);
  assert.equal(b.overCommitted, false);
  assert.ok(Math.abs(b.pctSpent - (86750 / 142000) * 100) < 0.01);

  const m = data.projects.find((x) => x.id === "prj-408-mockup");
  const bm = budgetOf(m, expensesOf(data, m.id));
  assert.equal(bm.returned, 6800);
  assert.equal(bm.pending, 8900 + 2400, "returned glass re-order is not committed");

  const over = budgetOf({ budget: 1000 }, [{ status: 100000002, amount: 900 }, { status: 100000000, amount: 400 }]);
  assert.equal(over.remaining, -300);
  assert.equal(over.overCommitted, true);
  assert.equal(over.pctSpent + over.pctPending, 100, "meter never exceeds 100%");
  assert.equal(budgetOf({}, []).pctSpent, 0, "no budget -> no division by zero");
});

test("approvalPipeline: requests per step, earliest waiting step is current", () => {
  const ex = expensesOf(data, "prj-408-install");
  const pipe = approvalPipeline(ex);
  assert.deepEqual(pipe.steps.map((s) => s.count), [0, 0, 0, 5], "install: every request posted");
  assert.deepEqual(pipe.steps.map((s) => s.amount), [0, 0, 0, 86750]);
  assert.equal(pipe.current, -1, "nothing in flight once everything is posted");

  const mock = approvalPipeline(expensesOf(data, "prj-408-mockup"));
  assert.deepEqual(mock.steps.map((s) => s.count), [1, 0, 1, 1], "dehum submitted, conservation with the Director, case posted");
  assert.deepEqual(mock.steps.map((s) => s.amount), [2400, 0, 8900, 28500]);
  assert.equal(mock.current, 0, "earliest waiting step is current");
  assert.equal(approvalPipeline([{ status: 100000002, amount: 1 }]).current, -1, "nothing in flight");
  assert.deepEqual(ex.map(stepIndex), [3, 3, 3, 3, 3], "seed approvals moved install fully to posted");
  assert.equal(stepIndex({ status: 100000003 }), -1);
});

test("RAID: open first, then priority, then due; overdue only when open and past due", () => {
  const items = raidOf(data, "prj-408-install");
  assert.deepEqual(items.map((r) => r.id), ["rd-408i-av", "rd-408i-walk", "rd-408i-fire", "rd-408i-proj"]);
  assert.equal(items[items.length - 1].status, 100000002, "closed item last");
  const c = raidCounts(raidOf(data, "prj-408-mockup"), TODAY);
  assert.deepEqual(c, { all: 3, byType: { 100000000: 1, 100000001: 1, 100000002: 1 }, open: 3, openRisks: 1, openHigh: 2, overdue: 1 });
  assert.equal(isOverdue({ status: 100000002, due: "2020-01-01" }, TODAY), false, "closed items are never overdue");
  assert.deepEqual(sortRaid([
    { name: "b", status: 100000000, priority: 100000002, due: "2026-01-01" },
    { name: "a", status: 100000000, priority: 100000000, due: "2026-12-01" }
  ]).map((r) => r.name), ["a", "b"]);
});

test("parseCriteria reads state and evidence from the exit-criteria memo", () => {
  const g = data.gates.find((x) => x.id === "gate-408");
  const items = parseCriteria(g.criteriaNote, g.status);
  assert.equal(items.length, 5);
  assert.deepEqual(items[0], { text: "Visitor pilot NPS of 45 or higher", state: "pass", evidence: "NPS 48" });
  assert.deepEqual(items[1], { text: "Snag list: zero critical items", state: "pending", evidence: undefined });
  assert.equal(items[2].state, "fail");
  assert.deepEqual(criteriaSummary(items), { pass: 2, fail: 1, pending: 2 });

  const e308 = data.gates.find((x) => x.id === "gate-e308");
  const last = parseCriteria(e308.criteriaNote, e308.status).at(-1);
  assert.deepEqual(last, { text: "Gallery readiness 80%", state: "pending", evidence: "74% today" }, "unlabelled evidence keeps the gate's default");

  const passed = data.gates.find((x) => x.id === "gate-205");
  assert.ok(parseCriteria(passed.criteriaNote, passed.status).every((c) => c.state === "pass"), "passed gate: criteria read as met");
  assert.deepEqual(parseCriteria(undefined, 100000000), []);
});

test("galleryBriefing sums the gallery's projects for the committee", () => {
  const ctx = gateContext(data, "gate-408");
  assert.equal(ctx.projects.length, 2);
  const b = galleryBriefing(data, ctx.gallery.id, TODAY);
  assert.equal(b.rows.length, 2);
  assert.equal(b.totals.approved, 142000 + 96000);
  assert.equal(b.totals.openRaid, 3 + 3);
  assert.equal(gateContext(data, "nope"), null);
});

test("boardColumns: every project lands in exactly one lifecycle column; filter narrows", () => {
  const cols = boardColumns(data, TODAY);
  assert.deepEqual(cols.map((c) => c.label), ["Not started", "In progress", "At risk", "Complete"]);
  assert.equal(cols.reduce((s, c) => s + c.cards.length, 0), data.projects.length);
  assert.deepEqual(cols[2].cards.map((c) => c.project.id), ["prj-408-mockup", "prj-vis-fitout"], "soonest finish first");
  const f = boardColumns(data, TODAY, "408");
  assert.equal(f.reduce((s, c) => s + c.cards.length, 0), 2, "gallery name matches");
  const t = portfolioTotals(data, TODAY);
  assert.equal(t.approved, data.projects.reduce((s, p) => s + (p.budget ?? 0), 0));
  assert.equal(t.gatesInReview, 3);
  assert.equal(t.openRaid, data.raidItems.filter((r) => r.status !== 100000002).length);
});

test("money formats whole dollars", () => {
  assert.equal(money(142000), "$142,000");
  assert.equal(money(-300), "-$300");
  assert.equal(money(undefined), "$0");
});
