/* The approval record: the same content for the PDF and the email, in the template's words. */
import test from "node:test";
import assert from "node:assert/strict";
import { ApprovalRecordStatus, ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import { buildApprovalRecord, emailHtml, emailSubject, hasRecord, nextRecordStep, recordMoment, recordText, resolveCc } from "../src/domain/approvalRecord.ts";
import type { Expense, User } from "../src/domain/types.ts";

const users: User[] = [
  { id: "u-eo", name: "Michael Thome", title: "Director of Visitor Experience" },
  { id: "u-sub", name: "Jules Moreau" }
];
const approved: Expense = {
  id: "exp-1", name: "Smudging Honorarium", projectId: "p", amount: 600, status: ExpenseStatus.Approved, step: 2,
  paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093", justification: "Budget allocated for opening ceremony.",
  assignee: "Krystal Newcombe", budgetLine: 100000011, requestedById: "u-sub",
  decisionDate: "2026-11-19", decisionBy: "Michael Thome", approvedById: "u-eo", approvedOn: "2026-07-15T19:46:00.000Z",
  budgetReference: "VE27-03 (Feature - Hockey - install & augment)", decisionNote: "Approved. Please use the event PO.", approvalCc: "RAM FIN; Madeleine Finlay"
};

test("only approved requests have a record", () => {
  assert.equal(hasRecord(approved), true);
  assert.equal(hasRecord({ ...approved, status: ExpenseStatus.Returned }), false);
  assert.throws(() => buildApprovalRecord({ expense: { ...approved, status: ExpenseStatus.Submitted }, project: "Hockey", users }));
});

test("approval times read in Edmonton time", () => {
  assert.equal(recordMoment("2026-07-15T19:46:00.000Z"), "Jul 15, 2026, 1:46 PM");
});

test("the record follows the template: approval block, then the request TITLE … CATEGORY", () => {
  const r = buildApprovalRecord({ expense: approved, project: "Hockey: Faster Than Ever", users, submittedOn: "2026-11-18" });
  assert.equal(r.subject, "APPROVED - Hockey: Faster Than Ever - Smudging Honorarium");
  assert.equal(r.fileName, "Approval – Hockey- Faster Than Ever – Smudging Honorarium – 2026-07-15.pdf", "no colon in a file name");
  assert.deepEqual(r.approval, { by: "Michael Thome", title: "Director of Visitor Experience", when: "Jul 15, 2026, 1:46 PM",
    budgetReference: "VE27-03 (Feature - Hockey - install & augment)", note: "Approved. Please use the event PO.", cc: ["RAM FIN", "Madeleine Finlay"] });
  assert.equal(r.request.intro, "Requesting EO approval to spend up to $600 in support of Hockey: Faster Than Ever.");
  assert.deepEqual(r.request.lines.map((l) => l.label), ["TITLE", "TOTAL COST", "PAYMENT METHOD", "SOURCE OF FUNDS", "RATIONALE", "OWNER", "CATEGORY"]);
  assert.deepEqual(r.request.lines.map((l) => l.value), ["Smudging Honorarium", "$600", "PO", "IO: 1009093", "Budget allocated for opening ceremony.", "Krystal Newcombe", "Engagement"]);
  assert.equal(r.request.submitted, "Submitted by Jules Moreau on Nov 18, 2026");
  assert.equal(r.classification, "Protected A");
});

test("the record shows other funding as typed, and a missing source of funds as to be confirmed", () => {
  const funds = (v?: string) => buildApprovalRecord({ expense: { ...approved, sourceOfFunds: v }, project: "Hockey", users }).request.lines.find((l) => l.label === "SOURCE OF FUNDS")!.value;
  assert.equal(funds("Heritage grant 2026"), "Heritage grant 2026");
  assert.equal(funds(undefined), "To be confirmed");
});

test("a request that records its fiscal year shows it after the source of funds", () => {
  const r = buildApprovalRecord({ expense: { ...approved, fiscalYear: 2026 }, project: "Hockey", users });
  assert.deepEqual(r.request.lines.slice(3, 5), [{ label: "SOURCE OF FUNDS", value: "IO: 1009093" }, { label: "FISCAL YEAR", value: "FY 2026-27" }]);
});

test("an approval from before the template still has a record, with gaps said plainly", () => {
  const old: Expense = { id: "exp-0", name: "Casework", projectId: "p", amount: 1200, status: ExpenseStatus.Approved, decisionDate: "2026-10-02", decisionBy: "N. Kapoor" };
  const r = buildApprovalRecord({ expense: old, project: "Wild", users });
  assert.equal(r.approval.by, "N. Kapoor");
  assert.equal(r.approval.when, "Oct 2, 2026");
  assert.equal(r.request.lines.find((l) => l.label === "PAYMENT METHOD")!.value, "Not recorded");
  assert.equal(r.request.submitted, undefined);
  assert.deepEqual(r.approval.cc, []);
});

test("the text form carries every field of the record", () => {
  const r = buildApprovalRecord({ expense: approved, project: "Hockey", users });
  const t = recordText(r);
  for (const s of ["Approved.", "Michael Thome, Director of Visitor Experience", "Budget reference: VE27-03", "CC: RAM FIN; Madeleine Finlay",
    "TITLE: Smudging Honorarium", "SOURCE OF FUNDS: IO: 1009093", "CATEGORY: Engagement", "Submitted by Jules Moreau", "Classification: Protected A"]) {
    assert.ok(t.includes(s), s);
  }
  assert.ok(t.indexOf("Approved.") < t.indexOf("TITLE:"), "approval above the request");
});

test("the PDF renders the record: a titled US Letter document", async () => {
  const { approvalPdf } = await import("../src/ui/approvalPdf.ts");
  const { PDFDocument } = await import("pdf-lib");
  const r = buildApprovalRecord({ expense: { ...approved, decisionNote: "Long note. ".repeat(400) }, project: "Hockey: Faster Than Ever", users, submittedOn: "2026-11-18" });
  const bytes = await approvalPdf(r, "2026-11-20T18:00:00.000Z");
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getTitle(), "APPROVED - Hockey: Faster Than Ever - Smudging Honorarium");
  assert.ok(doc.getPageCount() >= 2, "a long note flows onto another page");
  assert.deepEqual(doc.getPage(0).getSize(), { width: 612, height: 792 });
});

test("the email: DEV subjects say so, the body quotes the request, and typed text can't become markup", () => {
  const r = buildApprovalRecord({ expense: { ...approved, decisionNote: "Use <b>PO</b> & copy FIN" }, project: "Hockey", users });
  assert.equal(emailSubject(r, true), "[DEV] APPROVED - Hockey - Smudging Honorarium");
  assert.equal(emailSubject(r, false), "APPROVED - Hockey - Smudging Honorarium");
  const html = emailHtml(r);
  assert.ok(html.includes("Use &lt;b&gt;PO&lt;/b&gt; &amp; copy FIN"), "the note is escaped");
  assert.ok(html.indexOf("Approved.") < html.indexOf("<hr") && html.indexOf("<hr") < html.indexOf("TITLE:"), "approval, rule, request");
  assert.ok(html.includes("Classification: Protected A"));
});

test("CCs: addresses as typed, names through the directory, the rest flagged", () => {
  const dir = [{ name: "Madeleine Finlay", email: "Madeleine.Finlay@gov.ab.ca" }, { name: "No Mail" }];
  assert.deepEqual(resolveCc(["RAM.FIN@gov.ab.ca", " madeleine finlay ", "No Mail", "Nobody", "", "ram.fin@gov.ab.ca"], dir),
    { emails: ["ram.fin@gov.ab.ca", "madeleine.finlay@gov.ab.ca"], unknown: ["No Mail", "Nobody"] });
});

test("record steps: save the PDF once, then email; a failed email retries the email only", () => {
  assert.equal(nextRecordStep(undefined), "save");
  assert.equal(nextRecordStep(ApprovalRecordStatus.Pending), "save");
  assert.equal(nextRecordStep(ApprovalRecordStatus.Saved), "email");
  assert.equal(nextRecordStep(ApprovalRecordStatus.Failed), "email");
  assert.equal(nextRecordStep(ApprovalRecordStatus.Emailed), undefined);
});
