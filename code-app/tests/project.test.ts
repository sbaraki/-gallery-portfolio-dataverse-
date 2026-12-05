/* Project (RAID, spending, health) and portfolio rollup rules against the seeded portfolio. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ExpenseStatus, PaymentMethod, Priority, RaidStatus, RaidType } from "../src/domain/choices.ts";
import { normalizePortfolio, type Expense } from "../src/domain/types.ts";
import {
  fundsLabel, setSourceOfFunds, nextReference, projectCode, suggestCode, checkCode,
  applyApproval, approvalActions, approvalStamp, budgetOf, canLogExpenses, cleanIo, isRaidAlert, projectView, removeExpense, removeExpenseLine, removeRaid, saveExpense, saveLine, saveRaid, spentOf, spentWithin, stageOf
} from "../src/domain/project.ts";
import { portfolioBudgetHealth, portfolioGateCounts, rollup } from "../src/domain/portfolio.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));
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

test("RAID edits: closing needs a resolution, every item carries an assignee", () => {
  const r = data.raidItems.find((x) => x.status !== RaidStatus.Closed && x.details)!;
  const owner = r.assignee ?? "Priya Raghavan";
  const noWhy = saveRaid(r, r.projectId, { name: r.name, type: r.type!, priority: r.priority!, status: RaidStatus.Closed, details: "", assignee: owner }, id);
  assert.equal(noWhy.ok, false);
  const noOwner = saveRaid(undefined, "prj-408", { name: "Unowned risk", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "  " }, id);
  assert.equal(noOwner.ok, false, "no assignee, no item");
  const close = saveRaid(r, r.projectId, { name: r.name, type: r.type!, priority: r.priority!, status: RaidStatus.Closed, due: r.due, details: r.details, assignee: "Tom Nakamura" }, id);
  assert.ok(close.ok);
  assert.deepEqual(close.patches[0].set, { assignee: "Tom Nakamura", status: RaidStatus.Closed }, "reassignment and the close both land in the patch");
  const add = saveRaid(undefined, "prj-408", { name: "  New risk ", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Marcus Webb" }, id);
  assert.ok(add.ok && add.creates[0].record.name === "New risk" && add.creates[0].record.projectId === "prj-408");
  assert.equal(add.creates[0].record.assignee, "Marcus Webb");
});

test("budget: committed, in approval, remaining and health", () => {
  const v = projectView(data, project("prj-vis"), TODAY);
  assert.equal(v.budget.budget, 264000);
  assert.equal(v.budget.committed, 153500);
  assert.equal(v.budget.inApproval, 14200);
  assert.equal(v.budget.remaining, 110500);
  assert.equal(v.budget.health, "ok", "58% committed, potential 64%: under both thresholds");
  assert.equal(budgetOf(0, []).health, "none");
  assert.equal(budgetOf(100, [{ id: "e", name: "e", projectId: "p", amount: 120, status: ExpenseStatus.Approved }]).health, "off");
  assert.equal(budgetOf(100, [{ id: "e", name: "e", projectId: "p", amount: 50, status: ExpenseStatus.Approved }]).health, "ok");
});

test("approval route: one admin decision per request, and approving logs it", () => {
  const small: Expense = { id: "s", name: "Small", projectId: "p", amount: 3150, status: ExpenseStatus.Submitted, step: 1 };
  const big: Expense = { id: "b", name: "Big", projectId: "p", amount: 7400, status: ExpenseStatus.InReview, step: 2 };
  assert.deepEqual(approvalActions(small).map((a) => a.label), ["Draft EO email", "Approve", "Return"], "new intake drafts the EO email first, and can be approved on the spot");
  assert.deepEqual(approvalActions(big).map((a) => a.label), ["Approve", "Return"], "a request left In review from an earlier flow is still just awaiting a decision");
  assert.equal(stageOf(big), "witheo", "In review is With EO");
  assert.deepEqual(approvalActions({ ...big, status: ExpenseStatus.Returned, step: 0 }).map((a) => a.key), ["resubmit"]);
  assert.deepEqual(approvalActions({ ...big, status: ExpenseStatus.Approved, step: 2 }), []);
  const out = applyApproval(big, approvalActions(big)[0], budgetOf(10000, []), { today: TODAY, by: "N. Kapoor" });
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0].set, { status: ExpenseStatus.Approved, step: 2, decisionDate: TODAY, decisionBy: "N. Kapoor" }, "the decision is logged with who and when");
  const returned = applyApproval(big, approvalActions(big)[1], budgetOf(10000, []), { today: TODAY, by: "N. Kapoor" });
  assert.match(returned.summary[0], /returned/);
  assert.deepEqual(returned.patches[0].set, { status: ExpenseStatus.Returned, step: 0, decisionDate: TODAY, decisionBy: "N. Kapoor" },
    "a return is a decision too: the trail says who and when, so the member's Decision section is never empty");
  const reopened = applyApproval({ ...big, status: ExpenseStatus.Returned, step: 0 }, approvalActions({ ...big, status: ExpenseStatus.Returned, step: 0 })[0], budgetOf(10000, []), { today: TODAY, by: "N. Kapoor" });
  assert.deepEqual(reopened.patches[0].set, { status: ExpenseStatus.Submitted, step: 1 },
    "reopening stamps nothing: it would write over the return's trail");
});

test("expense requests: the approval template's fields, approved requests locked, returned ones resubmit on edit", () => {
  const full = { name: "Smudging honorarium", amount: 600, paymentMethod: PaymentMethod.PO, sourceOfFunds: "IO: 1009093", assignee: "Avery Chen", budgetLine: 100000011, fiscalYear: 2026 };
  assert.equal(saveExpense(undefined, "p", { ...full, name: "" }, id).ok, false);
  assert.equal(saveExpense(undefined, "p", { ...full, amount: 0 }, id).ok, false);
  assert.equal(saveExpense(undefined, "p", { ...full, assignee: " " }, id).ok, false, "a request without an owner is refused");
  for (const missing of ["paymentMethod", "budgetLine", "fiscalYear"] as const) {
    assert.equal(saveExpense(undefined, "p", { ...full, [missing]: undefined }, id).ok, false, `a new request needs ${missing}`);
  }
  const noFunds = saveExpense(undefined, "p", { ...full, sourceOfFunds: "" }, id);
  assert.ok(noFunds.ok, "the source of funds is often known only after approval: not required");
  assert.ok(!("sourceOfFunds" in noFunds.creates[0].record));
  const created = saveExpense(undefined, "p", { ...full, requestedById: "u-sub", ownerId: "u-own" }, id);
  assert.ok(created.ok);
  const rec = created.creates[0].record;
  assert.equal(rec.status, ExpenseStatus.Submitted);
  assert.equal(rec.assignee, "Avery Chen");
  assert.equal(rec.sourceOfFunds, "1009093", "the IO is stored as the number; the record adds the IO: prefix");
  assert.equal(rec.requestedById, "u-sub", "the submitter is stamped on create");
  assert.equal(rec.ownerId, "u-own");
  assert.ok(!("vendor" in rec), "empty optional fields are left off");
  assert.match(created.summary[0], /added/, "a new request is added (Open); Submitted means sent to the EO");
  const approved = data.expenses.find((e) => e.status === ExpenseStatus.Approved)!;
  assert.equal(saveExpense(approved, approved.projectId, { ...full, name: approved.name, amount: approved.amount! + 1 }, id).ok, false);
  // A request raised before the template can still be edited without the new fields.
  const returned: Expense = { id: "old", name: "Old request", projectId: "p", amount: 900, status: ExpenseStatus.Returned, step: 0, assignee: "Avery Chen" };
  const edit = saveExpense(returned, returned.projectId, { name: returned.name, amount: 5000, assignee: "Avery Chen" }, id);
  assert.ok(edit.ok);
  assert.equal(edit.patches[0].set.status, ExpenseStatus.Submitted);
  assert.ok(!("requestedById" in edit.patches[0].set), "editing never changes who submitted it");
  // Once a request has template fields, they stay required.
  const tmpl: Expense = { ...returned, paymentMethod: PaymentMethod.PCard, sourceOfFunds: "1", budgetLine: 100000000 };
  assert.equal(saveExpense(tmpl, "p", { name: "Old request", amount: 5000, assignee: "Avery Chen" }, id).ok, false);
});

test("IO numbers: the prefix is optional when typed", () => {
  assert.equal(cleanIo("IO: 1009093"), "1009093");
  assert.equal(cleanIo("io#1009093 "), "1009093");
  assert.equal(cleanIo("1009093"), "1009093");
  assert.equal(cleanIo("  "), undefined);
  assert.equal(cleanIo("Iowa Heritage Grant"), "Iowa Heritage Grant", "only an IO number loses the prefix");
  assert.equal(fundsLabel("1009093"), "IO: 1009093", "a bare number reads as an IO");
  assert.equal(fundsLabel("Heritage grant 2026"), "Heritage grant 2026", "other funding reads as typed");
  assert.equal(fundsLabel(undefined), undefined);
});

test("source of funds: added after approval, changed, cleared", () => {
  const approved: Expense = { id: "x", name: "Crates", projectId: "p", amount: 900, status: ExpenseStatus.Approved, step: 2, assignee: "Avery Chen" };
  const add = setSourceOfFunds(approved, "IO: 1009093");
  assert.ok(add.ok, "an approved request can still get its source of funds");
  assert.deepEqual(add.patches[0].set, { sourceOfFunds: "1009093" });
  assert.equal(setSourceOfFunds({ ...approved, sourceOfFunds: "1009093" }, "1009093").ok, false, "nothing changed");
  const clear = setSourceOfFunds({ ...approved, sourceOfFunds: "1009093" }, " ");
  assert.ok(clear.ok);
  assert.deepEqual(clear.patches[0].set, { sourceOfFunds: "" }, "clearing sends an empty value so the column is cleared");
  const returned: Expense = { ...approved, status: ExpenseStatus.Returned, step: 0, sourceOfFunds: "1009093", paymentMethod: PaymentMethod.PO, budgetLine: 100000000, fiscalYear: 2026 };
  const edit = saveExpense(returned, "p", { name: "Crates", amount: 900, assignee: "Avery Chen", paymentMethod: PaymentMethod.PO, budgetLine: 100000000, sourceOfFunds: "" }, id);
  assert.ok(edit.ok);
  assert.equal(edit.patches[0].set.sourceOfFunds, "", "clearing it in the request form clears the column");
});

test("approval stamp: approver, moment, and only the extras given", () => {
  const stamp = approvalStamp({ today: TODAY, by: "Michael Thome", byId: "u-eo", at: "2026-11-18T20:46:00.000Z",
    budgetReference: " VE27-03 (Feature - Hockey) ", note: "", cc: ["RAM FIN", " Madeleine Finlay", "RAM FIN", ""] });
  assert.deepEqual(stamp, { decisionDate: TODAY, decisionBy: "Michael Thome", approvedById: "u-eo", approvedOn: "2026-11-18T20:46:00.000Z",
    budgetReference: "VE27-03 (Feature - Hockey)", approvalCc: "RAM FIN; Madeleine Finlay" });
});

test("expenses against a request: only approved ones accept lines; detail and owner are on record", () => {
  const approved: Expense = { id: "a", name: "Approved", projectId: "p", amount: 100, status: ExpenseStatus.Approved, step: 2 };
  const waiting: Expense = { id: "w", name: "Waiting", projectId: "p", amount: 100, status: ExpenseStatus.Submitted, step: 1 };
  assert.equal(canLogExpenses(approved), true, "an approved request accepts logged expenses");
  assert.equal(canLogExpenses(waiting), false);
  assert.equal(saveLine(waiting, { name: "Nope", amount: 10, date: TODAY, assignee: "Marcus Webb" }, id).ok, false, "nothing is logged until the request is approved");
  const out = saveLine({ ...approved, decisionDate: "2026-11-18", decisionBy: "N. Kapoor" },
    { name: "Bolts", amount: 25, date: "2026-11-16", assignee: "Marcus Webb", vendor: "Fastenal", reference: "INV-88231", fiscalYear: 2026 }, id);
  assert.ok(out.ok);
  assert.deepEqual(out.creates[0], { collection: "expenseLines", record: { id: out.creates[0].record.id, expenseId: "a", name: "Bolts", amount: 25, date: "2026-11-16", assignee: "Marcus Webb", vendor: "Fastenal", reference: "INV-88231", fiscalYear: 2026 } });
  assert.equal(saveLine(approved, { name: "Bolts", amount: 25, date: TODAY, assignee: "Marcus Webb" }, id).ok, false, "a new expense needs its fiscal year");
  assert.equal(saveLine(approved, { name: "", amount: 10, date: TODAY, assignee: "Marcus Webb", fiscalYear: 2026 }, id).ok, false);
  assert.equal(saveLine(approved, { name: "Bolts", amount: 0, date: TODAY, assignee: "Marcus Webb", fiscalYear: 2026 }, id).ok, false);
  const cents = saveLine(approved, { name: "Bolts", amount: 10.55, date: TODAY, assignee: "Marcus Webb", fiscalYear: 2026 }, id);
  assert.ok(cents.ok && cents.creates[0].record.amount === 10.55, "actual logged expenses accept dollars and cents");
  assert.equal(saveLine(approved, { name: "Bolts", amount: 10.555, date: TODAY, assignee: "Marcus Webb", fiscalYear: 2026 }, id).ok, false, "more than 2 decimal places is refused");
  const partial = (input: Partial<import("../src/domain/project.ts").ExpenseLineInput>) => input as import("../src/domain/project.ts").ExpenseLineInput;
  assert.equal(saveLine(approved, partial({ name: "Bolts", amount: 10 }), id).ok, false, "no date, no record");
  assert.equal(saveLine(approved, partial({ name: "Bolts", amount: 10, date: TODAY }), id).ok, false, "no assignee, no record");
  assert.equal(saveLine(approved, partial({ name: "Bolts", amount: 10, assignee: "Marcus Webb" }), id).ok, false, "no date, no record");
  const edited = saveLine(approved, { name: "Bolts", amount: 30, date: "2026-11-16", assignee: "Marcus Webb", vendor: "Fastenal", reference: "INV-88231" }, id,
    { id: "l1", name: "Bolts", expenseId: "a", amount: 25, date: "2026-11-16", assignee: "Marcus Webb", vendor: "Fastenal", reference: "INV-88231" });
  assert.ok(edited.ok);
  assert.deepEqual(edited.patches[0].set, { amount: 30 }, "a correction records only what changed");
});

test("deleting requests and logged expenses (admin): lines go first, the request last; one line on its own", () => {
  const e: Expense = { id: "a", name: "Approved", projectId: "p", amount: 100, status: ExpenseStatus.Approved, step: 2, decisionDate: "2026-11-18", decisionBy: "N. Kapoor" };
  const lines = [
    { id: "l1", name: "Bolts", expenseId: "a", amount: 25 },
    { id: "l2", name: "Paint", expenseId: "a", amount: 40 },
    { id: "l9", name: "Other request", expenseId: "other", amount: 5 }
  ] as never;
  const out = removeExpense(e, lines);
  assert.ok(out.ok);
  if (!out.ok) return;
  assert.deepEqual(out.removes, [
    { collection: "expenseLines", id: "l1" }, { collection: "expenseLines", id: "l2" },
    { collection: "expenses", id: "a" }
  ], "only its own lines, then the request (the approval record lives on the request)");
  assert.match(out.summary[0], /deleted/);
  const one = removeExpenseLine(lines[0]);
  assert.ok(one.ok);
  if (one.ok) assert.deepEqual(one.removes, [{ collection: "expenseLines", id: "l1" }]);
  assert.match(one.summary[0], /deleted/);
  const bare = removeExpense(e, []);
  assert.ok(bare.ok);
  if (bare.ok) assert.deepEqual(bare.removes, [{ collection: "expenses", id: "a" }], "no lines: just the request");
});

test("removeRaid deletes a log item and its own comments", () => {
  const item = { id: "r1", projectId: "p1", name: "Power outage risk" };
  const comments = [
    { id: "c1", name: "Comment", projectId: "p1", targetType: 100000003, targetId: "r1", body: "Following up", author: "Alice", createdOn: "2026-12-01" },
    { id: "c2", name: "Comment", projectId: "p1", targetType: 100000003, targetId: "r2", body: "Other item", author: "Bob", createdOn: "2026-12-01" }
  ];
  const out = removeRaid(item, comments);
  assert.deepEqual(out.removes, [
    { collection: "comments", id: "c1" },
    { collection: "raidItems", id: "r1" }
  ]);
  assert.match(out.summary[0], /deleted/);
});

test("spent: expenses measure what's used of each commitment, and roll up", () => {
  const lines = [
    { id: "l1", name: "a1", expenseId: "e1", amount: 60, date: TODAY, assignee: "x" },
    { id: "l2", name: "a2", expenseId: "e1", amount: 40, date: TODAY, assignee: "x" },
    { id: "l3", name: "a3", expenseId: "e2", amount: 999, date: TODAY, assignee: "x" } // e2 not approved: not spent
  ];
  const approved: Expense = { id: "e1", name: "Approved", projectId: "p", amount: 100, status: ExpenseStatus.Approved, step: 2 };
  const waiting: Expense = { id: "e2", name: "Waiting", projectId: "p", amount: 500, status: ExpenseStatus.Submitted, step: 1 };
  assert.equal(spentWithin([approved, waiting], lines), 100, "only approved requests spend");
  assert.equal(spentWithin([approved, waiting], undefined), 0);
  assert.deepEqual(spentOf(approved, lines), { spent: 100, over: false });
  const overUsed: Expense = { ...approved, amount: 80 };
  assert.deepEqual(spentOf(overUsed, lines), { spent: 100, over: true }, "spending past the commitment shows as over");
  const b = budgetOf(1000, [approved, waiting], false, lines);
  assert.equal(b.spent, 100);
  assert.equal(b.unspentCommitted, 0);
  assert.equal(b.pctSpent, 10);
  assert.equal(b.remaining, 900);
  const noLines = budgetOf(1000, [approved, waiting]);
  assert.equal(noLines.spent, 0, "without lines nothing is spent");
});

test("portfolio rollup: sites hold their galleries and add them up", () => {
  const r = rollup(data, TODAY);
  assert.ok(r.sites.length > 0);
  assert.equal(r.sites.reduce((n, x) => n + x.galleries.length, 0), r.galleries.length, "every gallery under exactly one site");
  for (const site of r.sites) {
    assert.ok(site.galleries.every((g) => data.galleries.find((x) => x.id === g.gallery.id)?.locationId === site.site.id));
    assert.equal(site.projects.length, site.galleries.reduce((n, g) => n + g.projects.length, 0));
    assert.equal(site.budget.budget, site.galleries.reduce((n, g) => n + g.budget.budget, 0));
    assert.equal(site.budget.committed, site.galleries.reduce((n, g) => n + g.budget.committed, 0));
    const rank: Record<string, number> = { off: 0, risk: 1, ok: 2, done: 3, none: 4 };
    assert.ok(site.galleries.every((g) => rank[site.health] <= rank[g.health]), "a site is as healthy as its worst gallery, or worse");
  }
});

test("portfolio rollup: totals, galleries, queues", () => {
  const r = rollup(data, TODAY);
  assert.equal(r.galleries.length, data.galleries.length);
  assert.equal(r.totals.budget, data.projects.reduce((s, p) => s + (p.budget ?? 0), 0));
  assert.equal(r.totals.committed, data.expenses.filter((e) => e.status === ExpenseStatus.Approved).reduce((s, e) => s + e.amount!, 0));
  const aprovedIds = new Set(data.expenses.filter((e) => e.status === ExpenseStatus.Approved).map((e) => e.id));
  assert.equal(r.totals.spent, data.expenseLines.filter((l) => aprovedIds.has(l.expenseId)).reduce((s, l) => s + (l.amount ?? 0), 0), "portfolio spent is the lines inside approvals");
  assert.ok(r.galleries.every((g) => typeof g.budget.spent === "number"), "gallery budgets measure spent too");
  assert.equal(r.approvals.length, data.expenses.filter((e) => e.status === ExpenseStatus.Submitted || e.status === ExpenseStatus.InReview).length);
  assert.ok(r.approvals.every((a) => ["submitted", "witheo"].includes(stageOf(a.expense))), "every queued request is waiting: to vet or with the EO");
  const dates = r.approvals.map((a) => a.expense.date ?? "");
  assert.deepEqual([...dates].sort(), dates, "the queue is ordered by request date");
  assert.ok(r.raid[0].alert, "alerts lead the RAID list");
  const sga = r.galleries.find((g) => g.gallery.id === "gal-sga")!;
  assert.equal(sga.health, "off", "a gallery with a held gate reads off track");
  assert.equal(sga.stage, "Design development", "the in-flight phase leads the room");
  const e214 = r.galleries.find((g) => g.gallery.id === "gal-e214")!;
  assert.equal(e214.health, "done", "the finished room reads done, not at risk");
  const g205 = r.galleries.find((g) => g.gallery.id === "gal-205")!;
  assert.equal(g205.health, "ok", "a gallery whose projects are holding steady reads on track");
  assert.equal(r.galleries.filter((g) => g.health === "off" || g.health === "risk").length, 4, "one per room carrying real risk or off-track gates (408, e308, sga, vis)");
  assert.equal(r.openings[0].programme.project.id, "prj-e308");
  assert.ok(r.decisionsSoon >= 2);
});

test("gallery rollup health is computed, not the literal-bug always-risk", () => {
  const r = rollup(data, TODAY);
  const healthCounts = r.galleries.reduce((m, g) => { m[g.health] = (m[g.health] ?? 0) + 1; return m; }, {} as Record<string, number>);
  assert.deepEqual(healthCounts, { ok: 1, done: 1, risk: 3, off: 1 }, "every health branch is reachable (severe gates = off, minor risk = risk)");
});

test("gallery rollup keeps a project's Off track schedule (3+ RAID alerts) even when its gates are fine", () => {
  const steady = rollup(data, TODAY).galleries.find((g) => g.gallery.id === "gal-205")!;
  assert.equal(steady.health, "ok");
  const p = steady.projects[0].project;
  const risks = [1, 2, 3].map((n) => ({ id: `alert-${n}`, name: `High risk ${n}`, projectId: p.id, type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Avery Chen" }));
  const withAlerts = { ...data, raidItems: [...data.raidItems, ...risks] };
  assert.equal(projectView(withAlerts, p, TODAY).schedule, "off", "the project's own pill reads Off track");
  const g = rollup(withAlerts, TODAY).galleries.find((x) => x.gallery.id === "gal-205")!;
  assert.equal(g.health, "off", "and so does its gallery row");
});

test("portfolio totals exclude unbudgeted project commitments from budgeted remaining", () => {
  const unbudgeted = { ...data.projects[0], id: "prj-unbudgeted", name: "Unbudgeted", budget: undefined };
  const spend: Expense = { id: "exp-unbudgeted", name: "Prints", projectId: unbudgeted.id, amount: 1292, status: ExpenseStatus.Approved };
  const before = rollup(data, TODAY).totals;
  const after = rollup({ ...data, projects: [...data.projects, unbudgeted], expenses: [...data.expenses, spend] }, TODAY).totals;
  assert.equal(after.committed, before.committed + 1292);
  assert.equal(after.unbudgetedCommitted, before.unbudgetedCommitted + 1292);
  assert.equal(after.remaining, before.remaining, "unbudgeted spend does not shrink budgeted projects' Left");
});

test("fiscal year on costs: as recorded, else from the date; forms offer a few years either side", async () => {
  const { requestYear, lineYear, fiscalYearChoices } = await import("../src/domain/project.ts");
  const req = { id: "r", name: "r", projectId: "p" } as Expense;
  assert.equal(requestYear({ ...req, fiscalYear: 2025, date: "2026-11-01" }, TODAY), 2025, "a recorded year wins");
  assert.equal(requestYear({ ...req, date: "2027-02-10" }, TODAY), 2026, "February 2027 is FY 2026-27");
  assert.equal(requestYear({ ...req, date: "2027-04-01" }, TODAY), 2027);
  assert.equal(requestYear({ ...req, submittedOn: "2026-03-31" }, TODAY), 2025, "no needed-by date: the day it was raised");
  assert.equal(lineYear({ id: "l", name: "l", expenseId: "r", date: "2026-03-15" }, TODAY), 2025);
  assert.equal(lineYear({ id: "l", name: "l", expenseId: "r", date: "2026-03-15", fiscalYear: 2026 }, TODAY), 2026, "an accrual counts where it's recorded");
  assert.deepEqual(fiscalYearChoices("2026-11-21"), [2028, 2027, 2026, 2025, 2024]);
  assert.deepEqual(fiscalYearChoices("2026-11-21", 2019), [2028, 2027, 2026, 2025, 2024, 2019], "a saved older year stays choosable");
});

test("editing an older request records its fiscal year; a year must be a real one", () => {
  const old: Expense = { id: "o", name: "Old", projectId: "p", amount: 100, status: ExpenseStatus.Submitted, step: 1, assignee: "Avery Chen" };
  const out = saveExpense(old, "p", { name: "Old", amount: 100, assignee: "Avery Chen", fiscalYear: 2026 }, id);
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0].set, { fiscalYear: 2026 });
  assert.equal(saveExpense(old, "p", { name: "Old", amount: 100, assignee: "Avery Chen", fiscalYear: 26 }, id).ok, false);
});

test("request references: project code, fiscal year, a number counting up", () => {
  const hockey = { name: "Hockey: Faster Than Ever" };
  assert.equal(suggestCode(hockey.name), "HOCKEY");
  assert.equal(suggestCode("The Art of Hockey"), "ART", "small words are skipped");
  assert.equal(projectCode({ ...hockey, code: "hfte" }), "HFTE", "the project's own code wins, in capitals");
  assert.equal(nextReference(hockey, 2026, []), "HOCKEY-FY26-27-001");
  const taken = [{ reference: "HOCKEY-FY26-27-001" }, { reference: "HOCKEY-FY26-27-009" }, { reference: "HOCKEY-FY25-26-020" }, {}];
  assert.equal(nextReference(hockey, 2026, taken), "HOCKEY-FY26-27-010", "counts up from the highest in the year");
  assert.equal(nextReference(hockey, 2025, taken), "HOCKEY-FY25-26-021");
  assert.equal(nextReference(hockey, 2027, taken), "HOCKEY-FY27-28-001", "each fiscal year starts at 001");
  const created = saveExpense(undefined, "p", { name: "Crates", amount: 900, assignee: "Avery Chen", paymentMethod: PaymentMethod.PO, budgetLine: 100000000,
    fiscalYear: 2026, reference: "HOCKEY-FY26-27-010" }, id);
  assert.ok(created.ok);
  assert.equal(created.creates[0].record.reference, "HOCKEY-FY26-27-010", "a new request keeps its reference");
  const old: Expense = { id: "x", name: "Crates", projectId: "p", amount: 900, status: ExpenseStatus.Returned, step: 0, assignee: "Avery Chen", reference: "HOCKEY-FY26-27-010" };
  const edit = saveExpense(old, "p", { name: "Crates", amount: 950, assignee: "Avery Chen", fiscalYear: 2027, reference: "HOCKEY-FY27-28-001" }, id);
  assert.ok(edit.ok);
  assert.ok(!("reference" in edit.patches[0].set), "editing never renumbers a request");
});

test("project codes: short, and not another project's", () => {
  const projects = [{ id: "a", name: "Hockey: Faster Than Ever" }, { id: "b", name: "Dinosaurs Alive", code: "DINO" }];
  assert.equal(checkCode("", "a", projects), undefined, "blank uses the suggestion");
  assert.match(checkCode("H", "a", projects)!, /2 to 12/);
  assert.match(checkCode("DINO", "a", projects)!, /Dinosaurs Alive/);
  assert.equal(checkCode("DINO", "b", projects), undefined, "a project keeps its own code");
  assert.match(checkCode("HOCKEY", "b", projects)!, /Hockey/, "a suggested code counts as taken");
});

test("project schedule health includes its gates, the same as its gallery's", () => {
  // Study gallery rotation's design gate is on hold: its project reads Off track with no RAID alert needed,
  // and a project whose next gate is merely coming up reads as on track by its gates.
  const quiet = { ...data, raidItems: [] };
  const r = rollup(quiet, TODAY);
  const sga = r.projects.find((v) => v.project.id === "prj-sga")!;
  assert.equal(sga.programme.currentGate?.assessment?.state, "hold");
  assert.equal(sga.schedule, "off", "a gate on hold puts the project's schedule off track");
  const gallery = r.galleries.find((g) => g.projects.some((v) => v.project.id === "prj-sga"))!;
  assert.equal(gallery.health, "off");
  for (const v of r.projects) {
    const gateRisk = v.programme.phases.some((x) => x.slip > 0 || ["overdue", "hold", "failed"].includes(x.assessment?.state ?? "")) || v.programme.opening?.atRisk;
    if (!gateRisk && v.budget.health !== "risk" && v.budget.health !== "off" && !v.late) assert.notEqual(v.schedule, "risk", v.project.id + ": nothing at risk");
  }
});

test("projectView derives late from programmeEnd when given, ignoring stale project.end", () => {
  const stale = { ...project("prj-205"), end: "2026-01-01" };
  assert.equal(projectView(data, stale, TODAY).late, true, "fallback uses project.end");
  assert.equal(projectView(data, stale, TODAY, "2027-06-01").late, false, "live programme.end overrides stale project.end");
});

test("portfolioBudgetHealth mirrors budgetOf across totals and projects", () => {
  const mk = (health: "ok" | "risk" | "off" | "none" | "done") => ({ budget: { health } as any });
  assert.equal(
    portfolioBudgetHealth({ budget: 0, committed: 0, unbudgetedCommitted: 0, inApproval: 0, remaining: 0 }, []),
    "none"
  );
  assert.equal(
    portfolioBudgetHealth({ budget: 1000, committed: 500, unbudgetedCommitted: 0, inApproval: 100, remaining: 500 }, [mk("ok")]),
    "ok"
  );
  assert.equal(
    portfolioBudgetHealth({ budget: 1000, committed: 900, unbudgetedCommitted: 0, inApproval: 0, remaining: 100 }, [mk("ok")]),
    "risk",
    "90%+ committed puts portfolio at risk"
  );
  assert.equal(
    portfolioBudgetHealth({ budget: 1000, committed: 800, unbudgetedCommitted: 0, inApproval: 250, remaining: 200 }, [mk("ok")]),
    "risk",
    "committed + pending exceeding budget puts portfolio at risk"
  );
  assert.equal(
    portfolioBudgetHealth({ budget: 1000, committed: 500, unbudgetedCommitted: 0, inApproval: 0, remaining: 500 }, [mk("risk")]),
    "risk",
    "any project at risk puts portfolio at risk"
  );
  assert.equal(
    portfolioBudgetHealth({ budget: 1000, committed: 1100, unbudgetedCommitted: 0, inApproval: 0, remaining: -100 }, [mk("ok")]),
    "off",
    "negative remaining puts portfolio off track"
  );
  assert.equal(
    portfolioBudgetHealth({ budget: 1000, committed: 500, unbudgetedCommitted: 0, inApproval: 0, remaining: 500 }, [mk("off")]),
    "off",
    "any project off track puts portfolio off track"
  );
});

test("portfolioGateCounts separates blocked, overdue, upcoming, and allPassed", () => {
  const mk = (state?: string) => ({
    programme: { currentGate: state ? { assessment: { state } } : undefined } as any
  });
  const counts = portfolioGateCounts([mk("hold"), mk("failed"), mk("overdue"), mk("upcoming"), mk("ready"), mk(undefined)]);
  assert.deepEqual(counts, { blocked: 2, overdue: 1, upcoming: 2, allPassed: 1, attention: 3 });

  const r = rollup(data, TODAY);
  const live = portfolioGateCounts(r.projects);
  assert.equal(live.blocked + live.overdue + live.upcoming + live.allPassed, r.projects.length);
  assert.equal(live.attention, live.blocked + live.overdue);
});
