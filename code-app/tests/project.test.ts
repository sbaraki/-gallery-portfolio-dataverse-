/* Project (RAID, spending, health) and portfolio rollup rules against the seeded portfolio. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ExpenseStatus, Priority, RaidStatus, RaidType } from "../src/domain/choices.ts";
import { normalizePortfolio, type Expense } from "../src/domain/types.ts";
import {
  applyApproval, approvalActions, budgetOf, canLogExpenses, isRaidAlert, projectView, saveExpense, saveLine, saveRaid, stageOf
} from "../src/domain/project.ts";
import { rollup } from "../src/domain/portfolio.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../../app/data/portfolio.json", import.meta.url), "utf8")));
const project = (id: string) => data.projects.find((p) => p.id === id)!;
const id = () => "new-1";

test("RAID alerts: open High risks and issues, overdue actions and decisions", () => {
  const base = { id: "r", name: "x", projectId: "p" };
  assert.equal(isRaidAlert({ ...base, type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open }, TODAY), true);
  assert.equal(isRaidAlert({ ...base, type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Closed }, TODAY), false);
  assert.equal(isRaidAlert({ ...base, type: RaidType.Risk, priority: Priority.Medium, status: RaidStatus.Open }, TODAY), false);
  assert.equal(isRaidAlert({ ...base, type: RaidType.Action, priority: Priority.Low, status: RaidStatus.Open, due: "2026-11-01" }, TODAY), true);
  assert.equal(isRaidAlert({ ...base, type: RaidType.Action, priority: Priority.High, status: RaidStatus.Open, due: "2026-12-01" }, TODAY), false, "an action is an alert only when overdue");
});

test("RAID edits: closing needs a resolution; edits record only what changed", () => {
  const r = data.raidItems.find((x) => x.status !== RaidStatus.Closed && x.details)!;
  const noWhy = saveRaid(r, r.projectId, { name: r.name, type: r.type!, priority: r.priority!, status: RaidStatus.Closed, details: "" }, id);
  assert.equal(noWhy.ok, false);
  const close = saveRaid(r, r.projectId, { name: r.name, type: r.type!, priority: r.priority!, status: RaidStatus.Closed, due: r.due, details: r.details }, id);
  assert.ok(close.ok);
  assert.deepEqual(close.patches[0].set, { status: RaidStatus.Closed });
  const add = saveRaid(undefined, "prj-408-install", { name: "  New risk ", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open }, id);
  assert.ok(add.ok && add.creates[0].record.name === "New risk" && add.creates[0].record.projectId === "prj-408-install");
});

test("budget: committed, in approval, remaining and health", () => {
  const v = projectView(data, project("prj-vis-mne"), TODAY);
  assert.equal(v.budget.budget, 176000);
  assert.equal(v.budget.committed, 153500);
  assert.equal(v.budget.inApproval, 14200);
  assert.equal(v.budget.remaining, 22500);
  assert.equal(v.budget.health, "ok", "87% committed, potential 95%: under both thresholds");
  assert.equal(budgetOf(0, []).health, "none");
  assert.equal(budgetOf(100, [{ id: "e", name: "e", projectId: "p", amount: 120, status: ExpenseStatus.Approved }]).health, "off");
  assert.equal(budgetOf(100, [{ id: "e", name: "e", projectId: "p", amount: 50, status: ExpenseStatus.Approved }]).health, "ok");
});

test("approval route: one admin decision per request, and approving logs it", () => {
  const small: Expense = { id: "s", name: "Small", projectId: "p", amount: 3150, status: ExpenseStatus.Submitted, step: 1 };
  const big: Expense = { id: "b", name: "Big", projectId: "p", amount: 7400, status: ExpenseStatus.InReview, step: 2 };
  assert.deepEqual(approvalActions(small).map((a) => a.label), ["Approve", "Return"], "no amount threshold: every request needs one admin decision");
  assert.deepEqual(approvalActions(big).map((a) => a.label), ["Approve", "Return"], "a request left In review from an earlier flow is still just awaiting a decision");
  assert.equal(stageOf(big), "submitted");
  assert.deepEqual(approvalActions({ ...big, status: ExpenseStatus.Returned, step: 0 }).map((a) => a.key), ["resubmit"]);
  assert.deepEqual(approvalActions({ ...big, status: ExpenseStatus.Approved, step: 2 }), []);
  const out = applyApproval(big, approvalActions(big)[0], budgetOf(10000, []), { today: TODAY, by: "N. Kapoor" });
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0].set, { status: ExpenseStatus.Approved, step: 2, decisionDate: TODAY, decisionBy: "N. Kapoor" }, "the decision is logged with who and when");
  const returned = applyApproval(big, approvalActions(big)[1], budgetOf(10000, []));
  assert.match(returned.summary[0], /returned/);
});

test("expense requests: validation, approved requests locked, returned ones resubmit on edit", () => {
  assert.equal(saveExpense(undefined, "p", { name: "", amount: 10 }, id).ok, false);
  assert.equal(saveExpense(undefined, "p", { name: "x", amount: 0 }, id).ok, false);
  const created = saveExpense(undefined, "p", { name: "Lighting gels", amount: 6200 }, id);
  assert.ok(created.ok);
  assert.equal(created.creates[0].record.status, ExpenseStatus.Submitted);
  assert.match(created.summary[0], /submitted/, "created requests await one admin decision");
  const approved = data.expenses.find((e) => e.status === ExpenseStatus.Approved)!;
  assert.equal(saveExpense(approved, approved.projectId, { name: approved.name, amount: approved.amount! + 1 }, id).ok, false);
  const returned = data.expenses.find((e) => e.status === ExpenseStatus.Returned)!;
  const edit = saveExpense(returned, returned.projectId, { name: returned.name, amount: 5000, vendor: returned.vendor, budgetLine: returned.budgetLine, date: returned.date, justification: returned.justification }, id);
  assert.ok(edit.ok);
  assert.equal(edit.patches[0].set.status, ExpenseStatus.Submitted);
});

test("expenses against a request: only approved ones accept lines, the team logs them", () => {
  const approved: Expense = { id: "a", name: "Approved", projectId: "p", amount: 100, status: ExpenseStatus.Approved, step: 2 };
  const waiting: Expense = { id: "w", name: "Waiting", projectId: "p", amount: 100, status: ExpenseStatus.Submitted, step: 1 };
  assert.equal(canLogExpenses(approved), true, "an approved request accepts logged expenses");
  assert.equal(canLogExpenses(waiting), false);
  assert.equal(saveLine(waiting, { name: "Nope", amount: 10 }, id).ok, false, "nothing is logged until the request is approved");
  const out = saveLine({ ...approved, decisionDate: "2026-11-18", decisionBy: "N. Kapoor" }, { name: "Bolts", amount: 25 }, id);
  assert.ok(out.ok);
  assert.deepEqual(out.creates[0], { collection: "expenseLines", record: { id: out.creates[0].record.id, expenseId: "a", name: "Bolts", amount: 25 } });
  assert.equal(saveLine(approved, { name: "", amount: 10 }, id).ok, false);
  assert.equal(saveLine(approved, { name: "Bolts", amount: 0 }, id).ok, false);
  assert.equal(saveLine(approved, { name: "Bolts", amount: 10.5 }, id).ok, false);
});

test("portfolio rollup: totals, galleries, queues", () => {
  const r = rollup(data, TODAY);
  assert.equal(r.galleries.length, data.galleries.length);
  assert.equal(r.totals.budget, data.projects.reduce((s, p) => s + (p.budget ?? 0), 0));
  assert.equal(r.totals.committed, data.expenses.filter((e) => e.status === ExpenseStatus.Approved).reduce((s, e) => s + e.amount!, 0));
  assert.equal(r.approvals.length, data.expenses.filter((e) => e.status === ExpenseStatus.Submitted || e.status === ExpenseStatus.InReview).length);
  assert.ok(r.approvals.every((a) => stageOf(a.expense) === "submitted"), "every queued request is awaiting the same decision");
  const dates = r.approvals.map((a) => a.expense.date ?? "");
  assert.deepEqual([...dates].sort(), dates, "the queue is ordered by request date");
  assert.ok(r.raid[0].alert, "alerts lead the RAID list");
  const sga = r.galleries.find((g) => g.programme.gallery.id === "gal-sga")!;
  assert.equal(sga.health, "risk");
  assert.equal(sga.stage, "Fabrication");
  assert.equal(r.openings[0].programme.gallery.id, "gal-e308");
  assert.ok(r.decisionsSoon >= 2);
});
