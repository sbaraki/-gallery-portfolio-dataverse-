/* The Spending tab's list: counts, filters, search and working order; a request's expenses. */
import test from "node:test";
import assert from "node:assert/strict";
import { ExpenseStatus } from "../src/domain/choices.ts";
import { requestLines, spendCounts, spendRows } from "../src/domain/project.ts";
import type { Expense, ExpenseLine } from "../src/domain/types.ts";

const e = (id: string, status: number, more: Partial<Expense> = {}): Expense => ({ id, name: id, projectId: "p", status, ...more });
const list: Expense[] = [
  e("old-approved", ExpenseStatus.Approved, { approvedOn: "2026-10-01T10:00:00Z", vendor: "Brightsignal AV" }),
  e("new-approved", ExpenseStatus.Approved, { decisionDate: "2026-11-20" }),
  e("returned", ExpenseStatus.Returned, { submittedOn: "2026-11-01" }),
  e("waiting-late", ExpenseStatus.Submitted, { submittedOn: "2026-11-18", assignee: "Avery Chen" }),
  e("waiting-early", ExpenseStatus.InReview, { submittedOn: "2026-11-02", sourceOfFunds: "1009093" })
];

test("counts per filter", () => {
  assert.deepEqual(spendCounts(list), { awaiting: 2, approved: 2, returned: 1, all: 5 });
});

test("working order: to vet, then with the EO (oldest first in each), then returned, then approved newest decision first", () => {
  assert.deepEqual(spendRows(list, "all").map((x) => x.id), ["waiting-late", "waiting-early", "returned", "new-approved", "old-approved"]);
  assert.deepEqual(spendRows(list, "awaiting").map((x) => x.id), ["waiting-late", "waiting-early"]);
  assert.deepEqual(spendRows(list, "approved").map((x) => x.id), ["new-approved", "old-approved"]);
});

test("search matches title, vendor, owner, category and IO, every word", () => {
  assert.deepEqual(spendRows(list, "all", "brightsignal").map((x) => x.id), ["old-approved"]);
  assert.deepEqual(spendRows(list, "all", "avery").map((x) => x.id), ["waiting-late"]);
  assert.deepEqual(spendRows(list, "all", "1009093").map((x) => x.id), ["waiting-early"]);
  assert.deepEqual(spendRows(list, "all", "AV", () => "AVIT").length, 5, "category label is searched");
  assert.deepEqual(spendRows(list, "all", "avery early").map((x) => x.id), []);
});

test("a request's expenses: newest first, spent, left, over", () => {
  const lines: ExpenseLine[] = [
    { id: "a", name: "Deposit", expenseId: "x", amount: 400, date: "2026-10-01" },
    { id: "b", name: "Balance", expenseId: "x", amount: 700, date: "2026-11-01" },
    { id: "c", name: "Other", expenseId: "y", amount: 9 }
  ];
  const r = requestLines(e("x", ExpenseStatus.Approved, { amount: 1000 }), lines);
  assert.deepEqual(r.lines.map((l) => l.id), ["b", "a"]);
  assert.equal(r.spent, 1100);
  assert.equal(r.left, -100);
  assert.equal(r.over, true);
});
