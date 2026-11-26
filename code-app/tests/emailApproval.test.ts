/* The emailed approval route: settings, the reference, the FOR APPROVAL email from the shared mailbox, the reply as the
 * EO reply flow logs it, and approving from it. */
import test from "node:test";
import assert from "node:assert/strict";
import { ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import {
  budgetRefIn, edmontonDay, emlName, eoChoices, forApprovalEmail, isStale, loggedReply, markSent, recordEoApproval, replyGist,
  replyHint, requestRef, routeOf, saveSetting, SETTING, settingOf, subjectRef, waitingDays
} from "../src/domain/emailApproval.ts";
import { approvalActions, budgetOf, spendCounts, spendRows, stageOf } from "../src/domain/project.ts";
import type { Expense } from "../src/domain/types.ts";

const EO = { id: "u-eo", name: "Michael Thome", title: "Director of Visitor Experience", email: "michael.thome@gov.ab.ca" };
const users = [EO, { id: "u-kn", name: "Krystal Newcombe", email: "krystal.newcombe@gov.ab.ca" }, { id: "u-si", name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }];
const req: Expense = {
  id: "3f2a9c1b-0000-4000-8000-000000000001", name: "Smudging Honorarium", projectId: "p1", amount: 600,
  status: ExpenseStatus.Submitted, step: 1, paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093",
  assignee: "Krystal Newcombe", budgetLine: 100000011, requestedById: "u-kn", submittedOn: "2026-11-18"
};
const settings = [{ id: "s1", name: SETTING.eoEmail, value: "Michael.Thome@gov.ab.ca" }];
const sent: Expense = { ...req, status: ExpenseStatus.InReview, step: 1, sentToEoAt: "2026-11-18T16:00:00Z", reference: "HOCKEY-FY26-27-004" };
/** What the EO reply flow writes on the request when the EO's reply reaches the shared mailbox. */
const replied: Expense = {
  ...sent, eoReplyId: "AAMk-reply-1", eoReplyAt: "2026-11-20T04:30:00Z", eoReplyFrom: "michael.thome@gov.ab.ca",
  eoReplyText: "Approved. Please use VE27-03 (Feature - Hockey). From: ExhibitionsRoadmap Sent: Wednesday, November 18, 2026"
};

test("settings: the EO address is validated, saved, changed and cleared; the route follows it", () => {
  let n = 0;
  const id = () => `set-${n++}`;
  assert.equal(SETTING.eoEmail, "spending.eoEmail", "the EO reply flow reads this key");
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

test("settings: the app's address for assignment emails is validated, saved and cleared", () => {
  let n = 0;
  const id = () => `set-${n++}`;
  assert.equal(SETTING.appUrl, "notifications.appUrl");
  assert.equal(saveSetting([], SETTING.appUrl, "http://insecure.example/app", id).ok, false, "https only");
  assert.equal(saveSetting([], SETTING.appUrl, "https://", id).ok, false, "a host is needed");
  const created = saveSetting([], SETTING.appUrl, " https://apps.powerapps.com/play/e/1/app/2 ", id);
  assert.ok(created.ok && created.creates[0].record.value === "https://apps.powerapps.com/play/e/1/app/2");
  const withUrl = [{ id: "set-app", name: SETTING.appUrl, value: "https://apps.example/" }];
  const cleared = saveSetting(withUrl, SETTING.appUrl, "", id);
  assert.ok(cleared.ok && cleared.patches[0].set.value === undefined && cleared.patches[0].prev.value === "https://apps.example/");
  assert.ok(saveSetting(withUrl, SETTING.appUrl, "https://apps.example/", id).ok, "unchanged is a no-op");
});

test("reference: a stored one wins; otherwise short and stable, from a GUID or hashed from any other id", () => {
  assert.equal(requestRef(req), "EXP-3F2A9C1B");
  assert.equal(requestRef({ id: "exp-hockey-1" }), requestRef({ id: "exp-hockey-1" }));
  assert.match(requestRef({ id: "exp-hockey-1" }), /^EXP-[0-9A-F]{8}$/);
  assert.notEqual(requestRef({ id: "exp-hockey-1" }), requestRef({ id: "exp-hockey-2" }));
  assert.equal(requestRef({ id: "exp-hockey-1", reference: "HOCKEY-FY26-27-004" }), "HOCKEY-FY26-27-004");
});

test("the flow's subject rule: the reference is what's inside the last brackets", () => {
  assert.equal(subjectRef("RE: [DEV] FOR APPROVAL - Hockey - Crates [HOCKEY-FY26-27-100]"), "HOCKEY-FY26-27-100");
  assert.equal(subjectRef("RE: FOR APPROVAL - Hockey - Lights [HOCKEY-FY26-27-1000]"), "HOCKEY-FY26-27-1000", "matched whole, never by prefix");
  assert.equal(subjectRef("FW: RE: FOR APPROVAL - Hockey [ EXP-3F2A9C1B ]"), "EXP-3F2A9C1B");
  assert.equal(subjectRef("Quick question"), undefined);
  assert.equal(subjectRef("Odd [] subject"), undefined);
});

test("stages and actions: Open → Send to EO; Submitted → Approve; direct keeps Approve", () => {
  assert.equal(stageOf(req), "submitted");
  assert.equal(stageOf(sent), "witheo");
  assert.deepEqual(approvalActions(req, "email").map((a) => a.key), ["send", "return"]);
  assert.deepEqual(approvalActions(sent, "email").map((a) => a.key), ["record", "return"]);
  assert.deepEqual(approvalActions(req).map((a) => a.key), ["approve", "return"]);
  assert.deepEqual(approvalActions(sent).map((a) => a.key), ["approve", "return"], "left Submitted, still decidable directly");
  assert.equal(spendCounts([req, sent]).awaiting, 2, "both waiting stages are awaiting approval");
  assert.deepEqual(spendRows([sent, req], "awaiting").map((e) => e.status), [ExpenseStatus.Submitted, ExpenseStatus.InReview], "to vet comes first");
});

test("the FOR APPROVAL email: from the shared mailbox, to the EO, CC the PM, reference in the subject, template body", () => {
  const m = forApprovalEmail({
    expense: req, project: "Hockey: Faster Than Ever", users, submittedOn: req.submittedOn, eoEmail: "michael.thome@gov.ab.ca",
    note: "Vetted: fits the fabrication line.", pm: { name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }, dev: true
  });
  assert.equal(m.from, "ExhibitionsRoadmap@gov.ab.ca");
  assert.equal(m.to, "michael.thome@gov.ab.ca");
  assert.deepEqual(m.cc, ["sana.iqbal@gov.ab.ca"]);
  assert.equal(m.subject, "[DEV] FOR APPROVAL - Hockey: Faster Than Ever - Smudging Honorarium [EXP-3F2A9C1B]");
  assert.equal(subjectRef("RE: " + m.subject), "EXP-3F2A9C1B", "the flow finds the reference in a reply to it");
  assert.ok(m.html.indexOf("Vetted: fits") < m.html.indexOf("<p>Sana Iqbal</p>"), "the note, signed by the PM");
  assert.ok(m.html.indexOf("<p>Sana Iqbal</p>") < m.html.indexOf("Requesting EO approval to spend up to $600 in support of Hockey: Faster Than Ever."));
  assert.ok(m.html.includes("SOURCE OF FUNDS:</span> IO: 1009093"));
  assert.ok(m.html.includes("Submitted by Krystal Newcombe on Nov 18, 2026"));
  assert.ok(m.html.includes("Protected A"));
  const noPm = forApprovalEmail({ expense: req, project: "Hockey", users, eoEmail: "michael.thome@gov.ab.ca", dev: false });
  assert.deepEqual(noPm.cc, [], "a PM without an address isn't CC'd");
  assert.equal(noPm.subject, "FOR APPROVAL - Hockey - Smudging Honorarium [EXP-3F2A9C1B]");
});

test("markSent: With EO, stamped, the reference stored; a reply from an earlier round is cleared", () => {
  const out = markSent(req, "2026-11-18T16:00:00Z");
  assert.deepEqual(out.patches[0].set, { status: ExpenseStatus.InReview, step: 1, sentToEoAt: "2026-11-18T16:00:00Z", reference: "EXP-3F2A9C1B" });
  assert.equal(out.patches[0].prev.status, ExpenseStatus.Submitted);
  const again = markSent({ ...replied, status: ExpenseStatus.Submitted }, "2026-11-25T16:00:00Z");
  assert.equal(again.patches[0].set.reference, undefined, "a stored reference stays as it is");
  assert.ok("eoReplyAt" in again.patches[0].set && again.patches[0].set.eoReplyAt === undefined, "the old reply is cleared");
  assert.equal(again.patches[0].prev.eoReplyId, "AAMk-reply-1");
  assert.equal(markSent({ ...req, status: ExpenseStatus.Approved }, "x").patches.length, 0);
});

test("waiting: days since the send in Edmonton; 5 or more is stale; a logged reply ends the wait", () => {
  const s = { ...req, status: ExpenseStatus.InReview, sentToEoAt: "2026-11-18T05:00:00Z" }; // Nov 17, 10 PM in Edmonton
  assert.equal(waitingDays(s, "2026-11-21"), 4);
  assert.equal(isStale(s, "2026-11-21"), false);
  assert.equal(isStale(s, "2026-11-22"), true);
  assert.equal(waitingDays(req, "2026-11-22"), undefined, "not sent, not waiting");
  assert.equal(isStale({ ...s, eoReplyAt: "2026-11-23T10:00:00Z" }, "2026-11-30"), false);
});

test("the logged reply: its own words, a hint (never a decision), and a budget reference to start with", () => {
  const r = loggedReply(replied)!;
  assert.equal(r.at, "2026-11-20T04:30:00Z");
  assert.equal(r.gist, "Approved. Please use VE27-03 (Feature - Hockey).");
  assert.equal(r.hint, "approved");
  assert.equal(budgetRefIn(r.gist), "VE27-03");
  assert.equal(budgetRefIn("Approved."), "");
  assert.equal(loggedReply(sent), undefined, "nothing logged yet");
  assert.equal(loggedReply({ ...replied, status: ExpenseStatus.Approved }), undefined, "only while With EO");
  assert.equal(replyGist("Ok -----Original Message----- From: x"), "Ok");
  assert.equal(replyGist("Approved\n\nSent from my iPhone"), "Approved");
  assert.equal(replyHint("Go ahead"), "approved");
  assert.equal(replyHint("Not approved — revisit in Q4"), "declined");
  assert.equal(replyHint("Can we talk first?"), undefined);
});

test("approving: the EO approved, at the reply's arrival; the PM recorded it; the logged email stays", () => {
  const out = recordEoApproval(replied, budgetOf(10000, []), { eo: EO, recordedBy: "Sana Iqbal", now: "2026-11-21T18:00:00Z", budgetReference: "VE27-03" });
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0].set, {
    status: ExpenseStatus.Approved, step: 2, decisionDate: "2026-11-19", decisionBy: "Michael Thome", approvedById: "u-eo",
    approvedOn: "2026-11-20T04:30:00Z", budgetReference: "VE27-03", recordedBy: "Sana Iqbal"
  }, "the decision day is Edmonton's (Nov 19, 9:30 PM), not UTC's");
  assert.equal(recordEoApproval(req, budgetOf(10000, []), { recordedBy: "x", now: "2026-11-21T18:00:00Z" }).ok, false, "not sent yet");
  const noDir = recordEoApproval(replied, budgetOf(10000, []), { recordedBy: "x", now: "2026-11-21T18:00:00Z" });
  assert.ok(noDir.ok && noDir.patches[0].set.decisionBy === "michael.thome@gov.ab.ca", "an EO not in the directory is named by address");
  const outside = recordEoApproval(sent, budgetOf(10000, []), { eo: EO, recordedBy: "Sana Iqbal", now: "2026-11-21T18:00:00Z" });
  assert.ok(outside.ok && outside.patches[0].set.approvedOn === "2026-11-21T18:00:00Z", "no logged reply: dated now");
  assert.equal(edmontonDay("2026-11-20T04:30:00Z"), "2026-11-19");
});

test("the saved email's name: plain characters, the reply's day", () => {
  assert.equal(emlName(replied, "Hockey: Faster Than Ever"), "EO approval - Hockey- Faster Than Ever - Smudging Honorarium - 2026-11-19.eml");
  assert.equal(emlName({ ...sent, name: "Café – crates" }, "Hockey"), "EO approval - Hockey - Caf- - crates.eml");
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
