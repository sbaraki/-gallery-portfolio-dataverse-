/* The emailed approval route: settings, the reference, the FOR APPROVAL email, finding the EO's reply, recording the
 * approval, and the record built from the real reply. */
import test from "node:test";
import assert from "node:assert/strict";
import { ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import { parseEml } from "../src/domain/eml.ts";
import {
  buildChainRecord, chainLines, edmontonDay, eoChoices, eoMessages, isStale, markSent, matchReplies, outlookMoment, forApprovalEmail,
  recordEoApproval, replyGist, replyHint, requestRef, routeOf, saveSetting, SETTING, settingOf, spenderEmail, waitingDays,
  type MailSummary
} from "../src/domain/emailApproval.ts";
import { approvalActions, budgetOf, spendCounts, spendRows, stageOf } from "../src/domain/project.ts";
import type { Expense } from "../src/domain/types.ts";
import { OUTLOOK_REPLY } from "./eml.test.ts";

const EO = { id: "u-eo", name: "Michael Thome", title: "Director of Visitor Experience", email: "michael.thome@gov.ab.ca" };
const users = [EO, { id: "u-kn", name: "Krystal Newcombe", email: "krystal.newcombe@gov.ab.ca" }, { id: "u-si", name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }];
const req: Expense = {
  id: "3f2a9c1b-0000-4000-8000-000000000001", name: "Smudging Honorarium", projectId: "p1", amount: 600,
  status: ExpenseStatus.Submitted, step: 1, paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093",
  assignee: "Krystal Newcombe", budgetLine: 100000011, requestedById: "u-kn", submittedOn: "2026-11-18"
};
const settings = [{ id: "s1", name: SETTING.eoEmail, value: "Michael.Thome@gov.ab.ca" }];

test("settings: the EO address is validated, saved, changed and cleared; the route follows it", () => {
  let n = 0;
  const id = () => `set-${n++}`;
  assert.equal(saveSetting([], SETTING.eoEmail, "not an address", id).ok, false);
  const created = saveSetting([], SETTING.eoEmail, " eo@gov.ab.ca ", id);
  assert.ok(created.ok && created.creates[0].record.value === "eo@gov.ab.ca");
  const changed = saveSetting(settings, SETTING.eoEmail, "new@gov.ab.ca", id);
  assert.ok(changed.ok && changed.patches[0].set.value === "new@gov.ab.ca" && changed.patches[0].prev.value === "Michael.Thome@gov.ab.ca");
  const cleared = saveSetting(settings, SETTING.eoEmail, "", id);
  assert.ok(cleared.ok && cleared.patches[0].set.value === undefined);
  assert.ok(saveSetting(settings, SETTING.eoEmail, "Michael.Thome@gov.ab.ca", id).ok, "unchanged is a no-op");
  assert.equal(settingOf(settings, SETTING.eoEmail), "Michael.Thome@gov.ab.ca");
  assert.equal(routeOf(settings, true), "email");
  assert.equal(routeOf(settings, false), "direct", "no mail (sample without a mailbox, or schema not deployed): direct");
  assert.equal(routeOf([], true), "direct", "no EO address: direct");
});

test("reference: short, stable, from a GUID or hashed from any other id", () => {
  assert.equal(requestRef(req), "EXP-3F2A9C1B");
  assert.equal(requestRef({ id: "exp-hockey-1" }), requestRef({ id: "exp-hockey-1" }));
  assert.match(requestRef({ id: "exp-hockey-1" }), /^EXP-[0-9A-F]{8}$/);
  assert.notEqual(requestRef({ id: "exp-hockey-1" }), requestRef({ id: "exp-hockey-2" }));
  assert.equal(requestRef({ id: "exp-hockey-1", reference: "HOCKEY-FY26-27-004" }), "HOCKEY-FY26-27-004", "a stored reference wins");
});

test("stages and actions: To vet → Send to EO; With EO → Record approval; direct keeps Approve", () => {
  const sent = { ...req, status: ExpenseStatus.InReview, sentToEoAt: "2026-11-18T16:00:00Z" };
  assert.equal(stageOf(req), "submitted");
  assert.equal(stageOf(sent), "witheo");
  assert.deepEqual(approvalActions(req, "email").map((a) => a.key), ["send", "return"]);
  assert.deepEqual(approvalActions(sent, "email").map((a) => a.key), ["record", "return"]);
  assert.deepEqual(approvalActions(req).map((a) => a.key), ["approve", "return"]);
  assert.deepEqual(approvalActions(sent).map((a) => a.key), ["approve", "return"], "left With EO, still decidable directly");
  assert.equal(spendCounts([req, sent]).awaiting, 2, "both waiting stages are awaiting approval");
  assert.deepEqual(spendRows([sent, req], "awaiting").map((e) => e.status), [ExpenseStatus.Submitted, ExpenseStatus.InReview], "to vet comes first");
});

test("the FOR APPROVAL email: to the EO, CC the shared mailbox, reference in the subject, template body", () => {
  const m = forApprovalEmail({ expense: req, project: "Hockey: Faster Than Ever", users, submittedOn: req.submittedOn, eoEmail: "michael.thome@gov.ab.ca", note: "Vetted: fits the fabrication line.", dev: true });
  assert.equal(m.to, "michael.thome@gov.ab.ca");
  assert.deepEqual(m.cc, ["ExhibitionProjects@gov.ab.ca"]);
  assert.equal(m.subject, "[DEV] FOR APPROVAL - Hockey: Faster Than Ever - Smudging Honorarium [EXP-3F2A9C1B]");
  assert.ok(m.html.indexOf("Vetted: fits") < m.html.indexOf("Requesting EO approval to spend up to $600 in support of Hockey: Faster Than Ever."));
  assert.ok(m.html.includes("SOURCE OF FUNDS:</span> IO: 1009093"));
  assert.ok(m.html.includes("Submitted by Krystal Newcombe on Nov 18, 2026"));
  assert.ok(m.html.includes("Protected A"));
});

test("markSent: With EO, stamped; only from To vet", () => {
  const out = markSent(req, "2026-11-18T16:00:00Z");
  assert.deepEqual(out.patches[0].set, { status: ExpenseStatus.InReview, step: 1, sentToEoAt: "2026-11-18T16:00:00Z" });
  assert.equal(out.patches[0].prev.status, ExpenseStatus.Submitted);
  assert.equal(markSent({ ...req, status: ExpenseStatus.Approved }, "x").patches.length, 0);
});

test("waiting: days since the send in Edmonton; 5 or more is stale", () => {
  const sent = { ...req, status: ExpenseStatus.InReview, sentToEoAt: "2026-11-18T05:00:00Z" }; // Nov 17, 10 PM in Edmonton
  assert.equal(waitingDays(sent, "2026-11-21"), 4);
  assert.equal(isStale(sent, "2026-11-21"), false);
  assert.equal(isStale(sent, "2026-11-22"), true);
  assert.equal(waitingDays(req, "2026-11-22"), undefined, "not sent, not waiting");
});

const mail = (over: Partial<MailSummary>): MailSummary => ({
  id: "m", from: "michael.thome@gov.ab.ca", subject: "RE: FOR APPROVAL - Hockey - Smudging Honorarium [EXP-3F2A9C1B]",
  receivedAt: "2026-11-19T20:46:00Z", preview: "Approved. From: Iqbal, Sana Sent: Wednesday…", ...over
});

test("finding the reply: from the EO, after the send, with the reference; newest first; other mail is a candidate", () => {
  const msgs = [
    mail({ id: "old", receivedAt: "2026-11-17T10:00:00Z" }),
    mail({ id: "other-sender", from: "Someone <someone@gov.ab.ca>" }),
    mail({ id: "no-ref", subject: "Quick question", receivedAt: "2026-11-19T21:00:00Z" }),
    mail({ id: "reply", from: "\"Thome, Michael\" <Michael.Thome@gov.ab.ca>" }),
    mail({ id: "later-reply", receivedAt: "2026-11-20T08:00:00Z", subject: "re: for approval [exp-3f2a9c1b]" })
  ];
  const opts = { ref: "EXP-3F2A9C1B", eoEmail: "michael.thome@gov.ab.ca", sentAt: "2026-11-18T16:00:00Z" };
  assert.deepEqual(matchReplies(msgs, opts).map((m) => m.id), ["later-reply", "reply"]);
  assert.deepEqual(eoMessages(msgs, opts).map((m) => m.id), ["later-reply", "no-ref", "reply"]);
});

test("the reply's own words, and a hint (never a decision)", () => {
  assert.equal(replyGist("Approved. Please use VE27-03. From: Iqbal, Sana Sent: Wednesday"), "Approved. Please use VE27-03.");
  assert.equal(replyGist("Ok -----Original Message----- From: x"), "Ok");
  assert.equal(replyGist("Approved\n\nSent from my iPhone"), "Approved");
  assert.equal(replyHint("Approved. Please use VE27-03."), "approved");
  assert.equal(replyHint("Go ahead"), "approved");
  assert.equal(replyHint("Not approved — revisit in Q4"), "declined");
  assert.equal(replyHint("Can we talk first?"), undefined);
});

test("recording the approval: the EO approved, at the reply's arrival; the PM recorded it; the reply is kept", () => {
  const sent = { ...req, status: ExpenseStatus.InReview, step: 1, sentToEoAt: "2026-11-18T16:00:00Z" };
  const out = recordEoApproval(sent, budgetOf(10000, []), { reply: mail({ id: "reply-1", receivedAt: "2026-11-20T04:30:00Z" }), eo: EO, recordedBy: "Sana Iqbal", budgetReference: "VE27-03" });
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0].set, {
    status: ExpenseStatus.Approved, step: 2, decisionDate: "2026-11-19", decisionBy: "Michael Thome", approvedById: "u-eo",
    approvedOn: "2026-11-20T04:30:00Z", budgetReference: "VE27-03", eoReplyId: "reply-1", recordedBy: "Sana Iqbal"
  }, "the decision day is Edmonton's (Nov 19, 9:30 PM), not UTC's");
  assert.equal(recordEoApproval(req, budgetOf(10000, []), { reply: mail({}), recordedBy: "x" }).ok, false, "not sent yet");
  const noDir = recordEoApproval(sent, budgetOf(10000, []), { reply: mail({ fromName: "Thome, Michael" }), recordedBy: "x" });
  assert.ok(noDir.ok && noDir.patches[0].set.decisionBy === "Thome, Michael", "an EO not in the directory is named from the email");
});

test("the record from the real reply: Outlook's headers, the chain as written, no duplicate request", () => {
  const approved = { ...req, status: ExpenseStatus.Approved, approvedOn: "2026-07-16T19:46:00Z", decisionBy: "Michael Thome", sentToEoAt: "2026-07-15T15:02:00Z" };
  const r = buildChainRecord({ expense: approved, project: "Hockey", users, email: parseEml(OUTLOOK_REPLY), mailbox: "Sana Iqbal" });
  assert.equal(r.mailbox, "Sana Iqbal");
  assert.deepEqual(r.headers.map((h) => h.label), ["From", "Sent", "To", "Cc", "Subject"]);
  assert.equal(r.headers[1].value, "Thursday, July 16, 2026 1:46 PM");
  assert.ok(r.body.startsWith("Approved. Please use VE27‑03."));
  assert.equal(r.appended, undefined, "the reply quotes the request: nothing added");
  assert.equal(r.fileName, "Approval – Hockey – Smudging Honorarium – 2026-07-16.pdf");
  assert.equal(r.emlName, "Approval – Hockey – Smudging Honorarium – 2026-07-16.eml");
  assert.equal(r.subject, "APPROVED - Hockey - Smudging Honorarium [EXP-3F2A9C1B]");
  const kinds = chainLines(r.body);
  assert.deepEqual(kinds[1], { kind: "rule" });
  assert.deepEqual(kinds[2], { kind: "field", label: "From", value: "Iqbal, Sana <sana.iqbal@gov.ab.ca>" });

  const trimmed = "From: michael.thome@gov.ab.ca\r\nSubject: RE: [EXP-OTHER]\r\nDate: Thu, 16 Jul 2026 19:46:00 +0000\r\nContent-Type: text/plain\r\n\r\nApproved\r\n";
  const r2 = buildChainRecord({ expense: approved, project: "Hockey", users, email: parseEml(trimmed), mailbox: "Sana Iqbal" });
  assert.ok(r2.appended, "a reply that doesn't quote the request gets it added");
  assert.equal(r2.appended!.heading, "The request as sent on Wednesday, July 15, 2026 9:02 AM");
  assert.equal(r2.appended!.block.lines[0].value, "Smudging Honorarium");
});

test("the spender: the owner by directory id, else by name", () => {
  assert.equal(spenderEmail({ ...req, ownerId: "u-kn" }, users), "krystal.newcombe@gov.ab.ca");
  assert.equal(spenderEmail(req, users), "krystal.newcombe@gov.ab.ca");
  assert.equal(spenderEmail({ ...req, assignee: "Nobody" }, users), undefined);
  assert.equal(edmontonDay("2026-11-20T04:30:00Z"), "2026-11-19");
  assert.equal(outlookMoment("2026-07-16T19:46:00Z"), "Thursday, July 16, 2026 1:46 PM");
});

test("the EO is picked from the user list: people with an address, found by name, title or address", () => {
  const list = [...users, { id: "u-nm", name: "No Mailbox" }, { id: "u-bad", name: "Bad Address", email: "not-an-address" }];
  assert.deepEqual(eoChoices(list, "").shown.map((u) => u.id), ["u-eo", "u-kn", "u-si"], "no address, no pick");
  assert.deepEqual(eoChoices(list, "visitor").shown.map((u) => u.id), ["u-eo"], "by title");
  assert.deepEqual(eoChoices(list, "SANA.IQ").shown.map((u) => u.id), ["u-si"], "by address, any case");
  assert.deepEqual(eoChoices(list, "thome michael").shown.map((u) => u.id), ["u-eo"], "words in any order");
  const many = Array.from({ length: 60 }, (_, i) => ({ id: `u${i}`, name: `Person ${i}`, email: `p${i}@gov.ab.ca` }));
  const page = eoChoices(many, "person");
  assert.equal(page.shown.length, 50);
  assert.equal(page.more, 10, "the rest wait for more typing");
});

test("replies match the whole reference, not a longer one that starts with it", () => {
  const msg = (subject: string) => ({ id: subject, from: "michael.thome@gov.ab.ca", subject, receivedAt: "2026-11-19T10:00:00Z", preview: "" });
  const opts = { ref: "HOCKEY-FY26-27-100", eoEmail: "michael.thome@gov.ab.ca" };
  const found = matchReplies([msg("RE: FOR APPROVAL - Hockey - Crates [HOCKEY-FY26-27-100]"), msg("RE: FOR APPROVAL - Hockey - Lights [HOCKEY-FY26-27-1000]")], opts);
  assert.deepEqual(found.map((m) => m.id), ["RE: FOR APPROVAL - Hockey - Crates [HOCKEY-FY26-27-100]"]);
});
