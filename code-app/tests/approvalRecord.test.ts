/* The request block: the approval email template's words, the same in the draft's HTML and plain text. */
import test from "node:test";
import assert from "node:assert/strict";
import { ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import { isEmail, recordDay, recordMoment, resolveCc, requestBlock, requestHtml } from "../src/domain/approvalRecord.ts";
import type { Expense, User } from "../src/domain/types.ts";

const users: User[] = [
  { id: "u-eo", name: "Michael Thome", title: "Director of Visitor Experience" },
  { id: "u-sub", name: "Jules Moreau" }
];
const req: Expense = {
  id: "exp-1", name: "Smudging Honorarium", projectId: "p", amount: 600, status: ExpenseStatus.Submitted, step: 1,
  paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093", justification: "Budget allocated for opening ceremony.",
  assignee: "Krystal Newcombe", budgetLine: 100000011, requestedById: "u-sub"
};
const block = (expense: Expense = req) => requestBlock({ expense, project: "Hockey: Faster Than Ever", users, submittedOn: "2026-11-18" });

test("approval times read in Edmonton time, days anywhere", () => {
  assert.equal(recordMoment("2026-07-15T19:46:00.000Z"), "Jul 15, 2026, 1:46 PM");
  assert.equal(recordDay("2026-11-18"), "Nov 18, 2026");
});

test("the request follows the template: intro, then TITLE … CATEGORY, then who submitted it", () => {
  const b = block();
  assert.equal(b.intro, "Requesting EO approval to spend up to $600 in support of Hockey: Faster Than Ever.");
  assert.deepEqual(b.lines.map((l) => l.label), ["TITLE", "TOTAL COST", "PAYMENT METHOD", "SOURCE OF FUNDS", "RATIONALE", "OWNER", "CATEGORY"]);
  assert.deepEqual(b.lines.map((l) => l.value), ["Smudging Honorarium", "$600", "PO", "IO: 1009093", "Budget allocated for opening ceremony.", "Krystal Newcombe", "Engagement"]);
  assert.equal(b.submitted, "Submitted by Jules Moreau on Nov 18, 2026");
});

test("the block shows other funding as typed, and a missing source of funds as to be confirmed", () => {
  const funds = (v?: string) => block({ ...req, sourceOfFunds: v }).lines.find((l) => l.label === "SOURCE OF FUNDS")!.value;
  assert.equal(funds("Heritage grant 2026"), "Heritage grant 2026");
  assert.equal(funds(undefined), "To be confirmed");
});

test("a request that records its fiscal year shows it after the source of funds", () => {
  const b = block({ ...req, fiscalYear: 2026 });
  assert.deepEqual(b.lines.slice(3, 5), [{ label: "SOURCE OF FUNDS", value: "IO: 1009093" }, { label: "FISCAL YEAR", value: "FY 2026-27" }]);
});

test("a request from before the template still reads, with gaps said plainly", () => {
  const old: Expense = { id: "exp-0", name: "Casework", projectId: "p", amount: 1200, status: ExpenseStatus.Submitted, decisionDate: "2026-10-02", decisionBy: "N. Kapoor" };
  const b = requestBlock({ expense: old, project: "Wild", users });
  assert.equal(b.lines.find((l) => l.label === "PAYMENT METHOD")!.value, "Not recorded");
  assert.equal(b.submitted, undefined);
});

test("the email HTML: the template's red labels, the intro, typed text can't become markup", () => {
  const b = block({ ...req, justification: "Use <b>PO</b> & copy FIN" });
  const html = requestHtml(b);
  assert.ok(html.includes("Use &lt;b&gt;PO&lt;/b&gt; &amp; copy FIN"), "the rationale is escaped");
  assert.ok(html.includes("Requesting EO approval to spend up to $600 in support of Hockey: Faster Than Ever."));
  assert.ok(html.includes("font-weight:bold\">TITLE:</span>"), "the template labels lead");
  assert.ok(html.includes("Submitted by Jules Moreau on Nov 18, 2026"));
  assert.ok(!html.includes("<hr"), "no record chrome in a draft");
});

test("emails: one address, and CCs resolve through the directory", () => {
  assert.equal(isEmail("michael.thome@gov.ab.ca"), true);
  assert.equal(isEmail("not an address"), false);
  const dir = [{ name: "Madeleine Finlay", email: "Madeleine.Finlay@gov.ab.ca" }, { name: "No Mail" }];
  assert.deepEqual(resolveCc(["RAM.FIN@gov.ab.ca", " madeleine finlay ", "No Mail", "Nobody", "", "ram.fin@gov.ab.ca"], dir),
    { emails: ["ram.fin@gov.ab.ca", "madeleine.finlay@gov.ab.ca"], unknown: ["No Mail", "Nobody"] });
});
