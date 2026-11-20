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
    [{ screen: "project", id: "prj-408", tab: "overview" }, "#/project/prj-408"],
    [{ screen: "project", id: "prj-408", tab: "budget" }, "#/project/prj-408/budget"],
    [{ screen: "gate", id: "gate-408-g3" }, "#/gate/gate-408-g3"]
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
  assert.equal(data.raidItems.length, 19);
  assert.equal(data.expenses.length, 18);
  assert.equal(data.expenseLines.length, 13);
  // Lines are spend logged against a commitment, not a breakdown that must total it:
  // the seed keeps most requests partially drawn and one (ex-408m-case) overspent by $500.
  const spendByExpense = {
    "ex-205-case": 38000, "ex-205-graphics": 7900, "ex-408i-av": 43600, "ex-408m-case": 29000, "ex-408m-cons": 3200,
    "ex-e214-plinth": 46000, "ex-e214-light": 17650, "ex-e308-hw": 38400, "ex-sga-case": 7250, "ex-vis-plant": 84000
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
  const c = projectContext(data, "prj-408");
  assert.equal(c.gallery.id, "gal-408");
  assert.equal(c.location.id, "loc-main");
  assert.equal(c.gate.id, "gate-408-g4");
  assert.equal(projectContext(data, "nope"), null);
  const decided = { status: 100000002, due: "2026-01-01" };
  const open = { status: 100000001, due: "2026-06-01" };
  assert.equal(currentGate([decided, open]), open, "earliest undecided gate wins");
  assert.equal(currentGate([decided]), decided, "else the latest decided gate");
});

test("budgetOf: approved draws down by posted spend and pending requests, not returned ones", () => {
  const p = data.projects.find((x) => x.id === "prj-408");
  const b = budgetOf(p, expensesOf(data, p.id));
  assert.equal(b.approved, 238000);
  assert.equal(b.spent, 77100, "the two posted requests' committed spend");
  assert.equal(b.pending, 2400 + 8900, "dehum submitted and conservation in flight");
  assert.equal(b.remaining, 238000 - 77100 - 11300);
  assert.equal(b.returned, 6800, "the returned glass re-order is not committed");
  assert.equal(b.overCommitted, false);
  assert.ok(Math.abs(b.pctSpent - (77100 / 238000) * 100) < 0.01);

  const vis = data.projects.find((x) => x.id === "prj-vis");
  const bv = budgetOf(vis, expensesOf(data, vis.id));
  assert.equal(bv.pending, 14200, "comms upgrade still waiting on an admin");
  assert.equal(bv.returned, 0);

  const over = budgetOf({ budget: 1000 }, [{ status: 100000002, amount: 900 }, { status: 100000000, amount: 400 }]);
  assert.equal(over.remaining, -300);
  assert.equal(over.overCommitted, true);
  assert.equal(over.pctSpent + over.pctPending, 100, "meter never exceeds 100%");
  assert.equal(budgetOf({}, []).pctSpent, 0, "no budget -> no division by zero");
});

test("approvalPipeline: requests per step, earliest waiting step is current", () => {
  const ex = expensesOf(data, "prj-408");
  const pipe = approvalPipeline(ex);
  assert.deepEqual(pipe.steps.map((s) => s.count), [1, 0, 1, 2], "dehum waiting, conservation at the Director, two posted");
  assert.deepEqual(pipe.steps.map((s) => s.amount), [2400, 0, 8900, 77100]);
  assert.equal(pipe.current, 0, "earliest waiting step is current");
  assert.deepEqual(ex.map(stepIndex), [3, 3, 2, -1, 0],
    "posted 3, with-Director 2, returned -1, submitted 0");

  const e308 = approvalPipeline(expensesOf(data, "prj-e308"));
  assert.deepEqual(e308.steps.map((s) => s.count), [0, 1, 0, 2], "accessibility review with the Registrar, two posted");
  assert.equal(e308.current, 1, "the only waiting step is current");
  assert.equal(approvalPipeline([{ status: 100000002, amount: 1 }]).current, -1, "nothing in flight");
  assert.equal(stepIndex({ status: 100000003 }), -1);
});

test("RAID: open first, then priority, then due; overdue only when open and past due", () => {
  const items = raidOf(data, "prj-408");
  assert.deepEqual(items.map((r) => r.id),
    ["rd-408i-av", "rd-408i-walk", "rd-408i-fire", "rd-408i-proj"]);
  assert.equal(items[items.length - 1].status, 100000002, "closed item last");
  const c = raidCounts(raidOf(data, "prj-408"), TODAY);
  assert.deepEqual(c, { all: 4, byType: { 100000000: 1, 100000001: 1, 100000002: 1, 100000003: 1 }, open: 3, openRisks: 1, openHigh: 1, overdue: 0 });
  assert.equal(isOverdue({ status: 100000002, due: "2020-01-01" }, TODAY), false, "closed items are never overdue");
  assert.deepEqual(sortRaid([
    { name: "b", status: 100000000, priority: 100000002, due: "2026-01-01" },
    { name: "a", status: 100000000, priority: 100000000, due: "2026-12-01" }
  ]).map((r) => r.name), ["a", "b"]);
});

test("parseCriteria reads state and evidence from the exit-criteria memo", () => {
  const g = data.gates.find((x) => x.id === "gate-408-g4");
  const items = parseCriteria(g.criteriaNote, g.status);
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], { text: "Visitor pilot NPS of 45 or higher", state: "pass", evidence: undefined });
  assert.deepEqual(items[1], { text: "Snag list: zero critical items", state: "pending", evidence: undefined });
  assert.deepEqual(items[2], { text: "Operations & maintenance manual", state: "fail", evidence: "Draft with AV integrator; sections 3–4 outstanding." });
  assert.deepEqual(criteriaSummary(items), { pass: 1, fail: 1, pending: 1 });

  // memo items whose parenthetical is not a state read as evidence and inherit the gate's state
  assert.deepEqual(parseCriteria("Gallery readiness 80% (74% today)", 100000002),
    [{ text: "Gallery readiness 80%", state: "pass", evidence: "74% today" }]);
  assert.equal(parseCriteria("Bare line", 100000001)[0].state, "pending", "open gates default to pending");

  const passed = data.gates.find((x) => x.id === "gate-205-g4");
  assert.ok(parseCriteria(passed.criteriaNote, passed.status).every((c) => c.state === "pass"),
    "the seed met every criterion of the passed opening gate");
  assert.deepEqual(parseCriteria(undefined, 100000000), []);
});

test("galleryBriefing sums the gallery's projects for the committee", () => {
  const ctx = gateContext(data, "gate-408-g4");
  assert.equal(ctx.projects.length, 1);
  const b = galleryBriefing(data, ctx.gallery.id, TODAY);
  assert.equal(b.rows.length, 1);
  assert.equal(b.totals.approved, 238000);
  assert.equal(b.totals.openRaid, 3);
  assert.equal(gateContext(data, "nope"), null);
});

test("boardColumns: every project lands in exactly one lifecycle column; filter narrows", () => {
  const cols = boardColumns(data, TODAY);
  assert.deepEqual(cols.map((c) => c.label), ["Not started", "In progress", "At risk", "Complete"]);
  assert.equal(cols.reduce((s, c) => s + c.cards.length, 0), data.projects.length);
  assert.deepEqual(cols[2].cards.map((c) => c.project.id), ["prj-408"], "the at-risk exhibition");
  const f = boardColumns(data, TODAY, "408");
  assert.equal(f.reduce((s, c) => s + c.cards.length, 0), 1, "the 408 project matches");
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
