/* Project (RAID, spending, health) and portfolio rollup rules against the seeded portfolio. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ExpenseStatus, Priority, RaidStatus, RaidType } from "../src/domain/choices.ts";
import { normalizePortfolio, type Expense } from "../src/domain/types.ts";
import {
  applyApproval, approvalActions, budgetOf, isRaidAlert, projectView, saveExpense, saveRaid, stageOf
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

test("approval route: under $5,000 the curator approves; from $5,000 the Director does", () => {
  const small: Expense = { id: "s", name: "Small", projectId: "p", amount: 3150, status: ExpenseStatus.Submitted, step: 1 };
  const big: Expense = { id: "b", name: "Big", projectId: "p", amount: 7400, status: ExpenseStatus.InReview, step: 2 };
  assert.deepEqual(approvalActions(small).map((a) => a.label), ["Approve", "Return"]);
  assert.deepEqual(approvalActions(big).map((a) => a.label), ["Approve, send to Director", "Return"]);
  assert.equal(stageOf({ ...big, step: 3 }), "director");
  assert.deepEqual(approvalActions({ ...big, step: 3 }).map((a) => a.label), ["Director approve", "Return"]);
  assert.deepEqual(approvalActions({ ...big, status: ExpenseStatus.Returned, step: 0 }).map((a) => a.key), ["resubmit"]);
  assert.deepEqual(approvalActions({ ...big, status: ExpenseStatus.Approved, step: 4 }), []);
  const out = applyApproval(big, approvalActions(big)[0], budgetOf(10000, []));
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0].set, { status: ExpenseStatus.InReview, step: 3 });
  assert.deepEqual(out.patches[0].prev, { status: ExpenseStatus.InReview, step: 2 });
});

test("expense requests: validation, approved requests locked, returned ones resubmit on edit", () => {
  assert.equal(saveExpense(undefined, "p", { name: "", amount: 10 }, id).ok, false);
  assert.equal(saveExpense(undefined, "p", { name: "x", amount: 0 }, id).ok, false);
  const created = saveExpense(undefined, "p", { name: "Lighting gels", amount: 6200 }, id);
  assert.ok(created.ok);
  assert.equal(created.creates[0].record.status, ExpenseStatus.Submitted);
  assert.match(created.summary[0], /Director/);
  const approved = data.expenses.find((e) => e.status === ExpenseStatus.Approved)!;
  assert.equal(saveExpense(approved, approved.projectId, { name: approved.name, amount: approved.amount! + 1 }, id).ok, false);
  const returned = data.expenses.find((e) => e.status === ExpenseStatus.Returned)!;
  const edit = saveExpense(returned, returned.projectId, { name: returned.name, amount: 5000, vendor: returned.vendor, budgetLine: returned.budgetLine, date: returned.date, justification: returned.justification }, id);
  assert.ok(edit.ok);
  assert.equal(edit.patches[0].set.status, ExpenseStatus.Submitted);
});

test("portfolio rollup: totals, galleries, queues", () => {
  const r = rollup(data, TODAY);
  assert.equal(r.galleries.length, data.galleries.length);
  assert.equal(r.totals.budget, data.projects.reduce((s, p) => s + (p.budget ?? 0), 0));
  assert.equal(r.totals.committed, data.expenses.filter((e) => e.status === ExpenseStatus.Approved).reduce((s, e) => s + e.amount!, 0));
  assert.equal(r.approvals.length, data.expenses.filter((e) => e.status === ExpenseStatus.Submitted || e.status === ExpenseStatus.InReview).length);
  assert.equal(stageOf(r.approvals[0].expense), "director", "Director approvals lead the queue");
  assert.ok(r.raid[0].alert, "alerts lead the RAID list");
  const sga = r.galleries.find((g) => g.programme.gallery.id === "gal-sga")!;
  assert.equal(sga.health, "risk");
  assert.equal(sga.stage, "Fabrication");
  assert.equal(r.openings[0].programme.gallery.id, "gal-e308");
  assert.ok(r.decisionsSoon >= 2);
});
