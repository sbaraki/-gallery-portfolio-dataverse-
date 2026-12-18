/* Project (RAID, spending, health) rules against the seeded data. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CommentTarget, ExpenseStatus, PaymentMethod, Priority, RaidStatus, RaidType } from "../src/domain/choices.ts";
import { normalizePortfolio, type Comment, type Expense, type RaidItem } from "../src/domain/types.ts";
import {
  addItemUpdate, addRaidUpdate, budgetByCategory, closeRaid, fiscalPlanOf, fundsLabel, itemUpdates, MAX_UPDATE_LENGTH, parseBudgetAllocations, projectFiscalYears, raidUpdates,
  removeRaidUpdate, saveBudgetAllocations, serializeBudgetAllocations, setSourceOfFunds, nextReference, projectCode, suggestCode, checkCode,
  applyApproval, approvalActions, approvalStamp, budgetOf, canLogExpenses, cleanIo, isRaidAlert, projectChecklistOptions, projectView, removeExpense, removeExpenseLine, removeRaid, saveExpense, saveLine, saveRaid, spentOf, spentWithin, stageOf
} from "../src/domain/project.ts";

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

  const opts = projectChecklistOptions(data, "prj-408");
  assert.ok(opts.length > 0, "projectChecklistOptions lists checklist items for the project");
  const linked = saveRaid(undefined, "prj-408", { name: "Vendor delay", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Marcus Webb", criterionId: opts[0].id }, id);
  assert.ok(linked.ok && linked.creates[0].record.criterionId === opts[0].id, "new log item stores criterionId");
  const unlinked = saveRaid({ id: "r-link", name: "Vendor delay", projectId: "prj-408", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Marcus Webb", criterionId: opts[0].id }, "prj-408", { name: "Vendor delay", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Marcus Webb", criterionId: undefined }, id);
  assert.ok(unlinked.ok && "criterionId" in unlinked.patches[0].set && unlinked.patches[0].set.criterionId === undefined, "clearing criterionId patches it to undefined");
  // A click event handed in as the link (the "New item" button bug) is never stored as one.
  const fromClick = saveRaid(undefined, "prj-408", { name: "From the button", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Marcus Webb", criterionId: { type: "click" } as unknown as string }, id);
  assert.ok(fromClick.ok && fromClick.creates[0].record.criterionId === undefined, "a non-string criterionId is dropped");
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
  const full = budgetOf(100, [
    { id: "e1", name: "A", projectId: "p", amount: 120, status: ExpenseStatus.Approved },
    { id: "e2", name: "W", projectId: "p", amount: 50, status: ExpenseStatus.Submitted }
  ]);
  assert.equal(full.pctCommitted, 100);
  assert.equal(full.pctInApproval, 50, "pending money stays visible when commitments fill the budget");
});

test("approval route: one admin decision per request, and approving logs it", () => {
  const small: Expense = { id: "s", name: "Small", projectId: "p", amount: 3150, status: ExpenseStatus.Submitted, step: 1 };
  const big: Expense = { id: "b", name: "Big", projectId: "p", amount: 7400, status: ExpenseStatus.InReview, step: 2 };
  assert.deepEqual(approvalActions(small).map((a) => a.label), ["Send to EO", "Return"], "new intake sends to the EO first — the route cannot be shortcut from intake (docs/my-work-stream/README.md, decision 5)");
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
  // With EO requests: members can't edit, but admin/PM can edit in-place without pulling back.
  const withEo: Expense = { ...tmpl, status: ExpenseStatus.InReview, step: 1 };
  assert.equal(saveExpense(withEo, "p", { ...full, name: "Edited" }, id).ok, false, "members cannot edit a With EO request");
  assert.equal(saveExpense(withEo, "p", { ...full, name: "Edited" }, id, true).ok, true, "admin/PM can edit a With EO request directly");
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
    budgetReference: " VE27-03 (Feature - Hockey) ", note: "" });
  assert.deepEqual(stamp, { decisionDate: TODAY, decisionBy: "Michael Thome", approvedById: "u-eo", approvedOn: "2026-11-18T20:46:00.000Z",
    budgetReference: "VE27-03 (Feature - Hockey)" });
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

test("removeRaid deletes a log item", () => {
  const item = { id: "r1", projectId: "p1", name: "Power outage risk" };
  const out = removeRaid(item);
  assert.deepEqual(out.removes, [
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

test("projectView derives late from programmeEnd when given, ignoring stale project.end", () => {
  const stale = { ...project("prj-205"), end: "2026-01-01" };
  assert.equal(projectView(data, stale, TODAY).late, true, "fallback uses project.end");
  assert.equal(projectView(data, stale, TODAY, "2027-06-01").late, false, "live programme.end overrides stale project.end");
});

test("saveRaid tracks waitingOnExternal flag", () => {
  const added = saveRaid(undefined, "p1", { name: "Lender crate", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Ana", waitingOnExternal: true }, id);
  assert.ok(added.ok);
  assert.equal(added.creates[0].record.waitingOnExternal, true);
  const existing = { id: "r1", projectId: "p1", name: "Lender crate", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Ana", waitingOnExternal: true };
  const cleared = saveRaid(existing, "p1", { name: "Lender crate", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, assignee: "Ana", waitingOnExternal: false }, id);
  assert.ok(cleared.ok);
  assert.equal(cleared.patches[0].set.waitingOnExternal, false);
});

test("category budget allocations: parse, serialize, save (never blocks over-allocation), and budgetByCategory", () => {
  assert.deepEqual(parseBudgetAllocations(undefined), { version: 1, lines: {} });
  assert.deepEqual(parseBudgetAllocations("not json"), { version: 1, lines: {} });
  const raw = serializeBudgetAllocations({ version: 1, contingency: 25000, lines: { 100000000: 120000, 100000001: 0 } });
  assert.ok(raw);
  const parsed = parseBudgetAllocations(raw);
  assert.equal(parsed.contingency, 25000);
  assert.deepEqual(parsed.lines, { 100000000: 120000 });
  assert.equal(serializeBudgetAllocations({ version: 1, contingency: 0, lines: {} }), undefined);

  const p = { id: "p-cat", name: "Cat Show", galleryId: "g1", budget: 100000 };
  const bad = saveBudgetAllocations(p, { version: 1, contingency: -1, lines: {} });
  assert.equal(bad.ok, false);
  const over = saveBudgetAllocations(p, { version: 1, contingency: 20000, lines: { 100000000: 100000 } });
  assert.ok(over.ok, "over-allocating total budget is allowed");
  const p2 = { ...p, budgetAllocations: over.patches[0].set.budgetAllocations as string };
  const exps: Expense[] = [
    { id: "e1", name: "Fab 1", projectId: "p-cat", budgetLine: 100000000, amount: 110000, status: ExpenseStatus.Approved },
    { id: "e2", name: "AV 1", projectId: "p-cat", budgetLine: 100000001, amount: 5000, status: ExpenseStatus.Submitted }
  ];
  const sum = budgetByCategory(p2, exps, [{ id: "l1", name: "Inv 1", expenseId: "e1", amount: 40000 }]);
  assert.equal(sum.hasAllocations, true);
  assert.equal(sum.totalAllocated, 120000);
  assert.equal(sum.unallocated, -20000);
  const fab = sum.rows.find((r) => r.category === 100000000)!;
  assert.equal(fab.allocated, 100000);
  assert.equal(fab.committed, 110000);
  assert.equal(fab.spent, 40000);
  assert.equal(fab.remaining, 70000, "110k committed - 40k spent");
  assert.equal(fab.over, true);
  assert.equal(fab.overspent, false, "40k spent <= 110k committed: not overspent");
});

test("RAID item updates: append-only log, newest first, validation, delete, and cascade on RAID delete", () => {
  const item: RaidItem = { id: "r-tent", projectId: "p-1", name: "Canvas tent sizing", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.InProgress };

  assert.equal(addRaidUpdate(item, "   ", { name: "Spencer Baraki" }, id).ok, false, "blank update refused");
  assert.equal(addRaidUpdate(item, "x".repeat(MAX_UPDATE_LENGTH + 1), { name: "Spencer Baraki" }, id).ok, false, "over-length update refused");

  const u1 = addRaidUpdate(item, "Vendor confirmed revised dimensions.\nShipping next week.", { name: "Spencer Baraki", id: "u-1" }, () => "c-1", "2026-12-10T16:00:00.000Z");
  assert.ok(u1.ok);
  const rec1 = u1.creates[0].record as unknown as Comment;
  assert.equal(rec1.targetType, CommentTarget.Raid);
  assert.equal(rec1.targetId, "r-tent");
  assert.equal(rec1.projectId, "p-1");
  assert.equal(rec1.name, "Vendor confirmed revised dimensions.");
  assert.equal(rec1.author, "Spencer Baraki");
  assert.equal(rec1.authorId, "u-1");

  const u2 = addRaidUpdate(item, "Revised tent arrived and passed inspection.", { name: "Ana Silva" }, () => "c-2", "2026-12-11T18:30:00.000Z");
  assert.ok(u2.ok);
  const rec2 = u2.creates[0].record as unknown as Comment;

  const unrelated: Comment = {
    id: "c-other", name: "Other", body: "Other item", targetType: CommentTarget.Raid, targetId: "r-other", projectId: "p-1", createdOn: "2026-12-12T00:00:00.000Z"
  };
  const nonRaid: Comment = {
    id: "c-gate", name: "Gate", body: "Gate note", targetType: CommentTarget.Gate, targetId: "r-tent", projectId: "p-1", createdOn: "2026-12-12T00:00:00.000Z"
  };

  const list = raidUpdates([rec1, unrelated, rec2, nonRaid], "r-tent");
  assert.deepEqual(list.map((c) => c.id), ["c-2", "c-1"], "scoped to RAID item and sorted newest first");

  const delOne = removeRaidUpdate(rec1);
  assert.deepEqual(delOne.removes, [{ collection: "comments", id: "c-1" }]);

  const delRaid = removeRaid(item, [rec1, unrelated, rec2, nonRaid]);
  assert.deepEqual(delRaid.removes, [
    { collection: "comments", id: "c-1" },
    { collection: "comments", id: "c-2" },
    { collection: "raidItems", id: "r-tent" }
  ], "deleting a RAID item cascades its logged updates without touching other items");
});

test("itemUpdates & closeRaid: updates work across Gate, Requirement, and SpendingRequest; closeRaid preserves details", () => {
  const gateUpdate = addItemUpdate(
    { targetType: CommentTarget.Gate, targetId: "g-1", projectId: "p-1", name: "Gate 1" },
    "Reviewed with curatorial lead.",
    { name: "Spencer Baraki" },
    () => "cg-1",
    "2026-12-10T10:00:00.000Z"
  );
  assert.ok(gateUpdate.ok);
  const reqUpdate = addItemUpdate(
    { targetType: CommentTarget.Requirement, targetId: "req-1", projectId: "p-1", name: "Lighting plan" },
    "Awaiting fixture quote.",
    { name: "Ana Silva" },
    () => "cr-1",
    "2026-12-10T11:00:00.000Z"
  );
  assert.ok(reqUpdate.ok);
  const expUpdate = addItemUpdate(
    { targetType: CommentTarget.SpendingRequest, targetId: "e-1", projectId: "p-1", name: "Crate shipping" },
    "EO asked for revised freight line.",
    { name: "Spencer Baraki" },
    () => "ce-1",
    "2026-12-10T12:00:00.000Z"
  );
  assert.ok(expUpdate.ok);

  const allComments = [
    gateUpdate.creates[0].record as unknown as Comment,
    reqUpdate.creates[0].record as unknown as Comment,
    expUpdate.creates[0].record as unknown as Comment
  ];
  assert.deepEqual(itemUpdates(allComments, CommentTarget.Gate, "g-1").map((c) => c.id), ["cg-1"]);
  assert.deepEqual(itemUpdates(allComments, CommentTarget.Requirement, "req-1").map((c) => c.id), ["cr-1"]);
  assert.deepEqual(itemUpdates(allComments, CommentTarget.SpendingRequest, "e-1").map((c) => c.id), ["ce-1"]);

  const raidItem: RaidItem = {
    id: "r-1", projectId: "p-1", name: "Crate delay", type: RaidType.Risk, priority: Priority.High,
    status: RaidStatus.Open, details: "Original risk description."
  };
  const closedWithNote = closeRaid(raidItem, "Arrived on site.", { name: "Spencer Baraki" }, () => "cc-1", "2026-12-11T09:00:00.000Z");
  assert.ok(closedWithNote.ok);
  assert.deepEqual(closedWithNote.patches, [{
    collection: "raidItems", id: "r-1", set: { status: RaidStatus.Closed }, prev: { status: RaidStatus.Open }
  }], "closeRaid only changes status and leaves details untouched");
  assert.equal((closedWithNote.creates[0].record as unknown as Comment).body, "Closure note: Arrived on site.");

  const closedQuiet = closeRaid(raidItem, "   ", { name: "Spencer Baraki" }, () => "cc-2");
  assert.ok(closedQuiet.ok);
  assert.equal(closedQuiet.creates.length, 0, "blank closure note closes without creating an empty update");
});

test("multi-FY fiscal planning: v2 allocations, projectFiscalYears, cross-FY spent attribution, and legacy v1 handling", () => {
  // v2 parse & serialize rolls up totals into .lines and .contingency for backward compatibility
  const rawV2 = serializeBudgetAllocations({
    version: 2,
    lines: {},
    byYear: {
      2026: { contingency: 10000, lines: { 100000000: 50000, 100000001: 0 } },
      2027: { contingency: 15000, lines: { 100000000: 70000, 100000003: 20000 } }
    }
  });
  assert.ok(rawV2);
  const parsedV2 = parseBudgetAllocations(rawV2);
  assert.equal(parsedV2.version, 2);
  assert.equal(parsedV2.contingency, 25000);
  assert.deepEqual(parsedV2.lines, { 100000000: 120000, 100000003: 20000 });
  assert.deepEqual(parsedV2.byYear?.[2026], { contingency: 10000, lines: { 100000000: 50000 } });
  assert.deepEqual(parsedV2.byYear?.[2027], { contingency: 15000, lines: { 100000000: 70000, 100000003: 20000 } });

  // Validation rejects negative FY values
  const p = { id: "p-fy", name: "Multi-FY Show", galleryId: "g1", budget: 200000, opening: "2027-11-03", closing: "2028-04-17" };
  assert.equal(saveBudgetAllocations(p, { version: 2, lines: {}, byYear: { 2026: { lines: { 100000000: -5 } } } }).ok, false);

  // projectFiscalYears starts with only the current FY by default (not derived from schedule dates)
  const phases = [{ id: "ph1", name: "Concept", projectId: "p-fy", start: "2026-12-01", end: "2027-04-03" }];
  const gates = [{ id: "g1", name: "Concept gate", projectId: "p-fy", due: "2027-04-03" }];
  assert.deepEqual(projectFiscalYears(p, phases, gates, [], [], TODAY), [2026]);

  // Undated project defaults to current FY
  assert.deepEqual(projectFiscalYears({ id: "p-empty", name: "Empty", galleryId: "g1" }, [], [], [], [], TODAY), [2026]);

  // fiscalPlanOf: committed uses requestYear, spent uses lineYear (even when an invoice lands in the next FY!)
  const pWithV2 = { ...p, budgetAllocations: rawV2 };
  const exps: Expense[] = [
    { id: "e1", name: "Fab PO", projectId: "p-fy", budgetLine: 100000000, amount: 60000, status: ExpenseStatus.Approved, fiscalYear: 2026 },
    { id: "e2", name: "Graphics PO", projectId: "p-fy", budgetLine: 100000003, amount: 12000, status: ExpenseStatus.Submitted, fiscalYear: 2027 }
  ];
  const lines = [
    { id: "l1", name: "Deposit", expenseId: "e1", amount: 25000, date: "2027-02-15", fiscalYear: 2026 },
    { id: "l2", name: "Final invoice", expenseId: "e1", amount: 35000, date: "2027-05-10", fiscalYear: 2027 }
  ];
  const plan = fiscalPlanOf(pWithV2, phases, gates, exps, lines, TODAY);
  assert.equal(plan.multiYear, true);
  assert.equal(plan.hasLegacyUnassigned, false);
  assert.deepEqual(plan.years, [2026, 2027]);

  const fy26 = plan.byYear.find((y) => y.fy === 2026)!;
  assert.equal(fy26.forecast, 60000, "50k Fab + 10k contingency");
  assert.equal(fy26.committed, 60000);
  assert.equal(fy26.spent, 25000, "only the FY26 invoice lands in FY26 spent");
  assert.equal(fy26.left, 35000, "60k committed - 25k spent");
  assert.equal(fy26.rows.find((r) => r.category === 100000000)!.over, true, "60k committed > 50k Fab forecast");
  assert.equal(fy26.rows.find((r) => r.category === 100000000)!.overspent, false, "25k spent <= 60k committed");

  const fy27 = plan.byYear.find((y) => y.fy === 2027)!;
  assert.equal(fy27.forecast, 105000, "70k Fab + 20k Graphics + 15k contingency");
  assert.equal(fy27.committed, 0);
  assert.equal(fy27.pending, 12000);
  assert.equal(fy27.spent, 35000, "FY27 invoice against FY26 PO lands in FY27 spent");
  assert.equal(fy27.left, -35000, "0 committed - 35k spent");
  assert.equal(fy27.overspent, true, "35k FY27 spent > 0 FY27 committed");

  // Totals across all FYs reconcile cleanly
  assert.equal(plan.totals.totalAllocated, 165000);
  assert.equal(plan.totals.committed, 60000);
  assert.equal(plan.totals.spent, 60000);
  assert.equal(plan.totals.unallocated, 35000);

  // Legacy v1 flat allocations on a multi-FY project flag hasLegacyUnassigned while preserving totals
  const rawV1 = serializeBudgetAllocations({ version: 1, contingency: 10000, lines: { 100000000: 90000 } });
  const legacyMulti = fiscalPlanOf({ ...p, budgetAllocations: rawV1 }, phases, gates, exps, [], TODAY);
  assert.equal(legacyMulti.hasLegacyUnassigned, true);
  assert.equal(legacyMulti.totals.totalAllocated, 100000);
  assert.equal(legacyMulti.byYear[0].hasForecast, false);

  // Legacy v1 on a single-FY project maps seamlessly to that single FY
  const singleProject = { id: "p-one", name: "One FY", galleryId: "g1", start: "2026-06-01", end: "2027-02-01", budgetAllocations: rawV1 };
  const legacySingle = fiscalPlanOf(singleProject, [], [], [], [], TODAY);
  assert.equal(legacySingle.multiYear, false);
  assert.equal(legacySingle.hasLegacyUnassigned, false);
  assert.equal(legacySingle.byYear[0].forecast, 100000);
});


