/* The emailed approval route: settings, the reference, the FOR APPROVAL draft (from the PM, to the EO), marking
 * the request With EO, waiting on the EO, and approving with the EO's approval attached. */
import test from "node:test";
import assert from "node:assert/strict";
import { ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import {
  attachApprovalFile, decisionNotice, draftName, edmontonDay, emailNotificationsEnabled, eoChoices, emlOf, forApprovalEmail, isSpendingPm, isStale,
  markDrafted, recallDraft, recordEoApproval, requestRef, returnRequest, saveSetting, SETTING, settingOf, waitingDays
} from "../src/domain/emailApproval.ts";
import { approvalActions, budgetOf, spendCounts, spendRows, stageOf } from "../src/domain/project.ts";
import type { Expense, User } from "../src/domain/types.ts";

const EO = { id: "u-eo", name: "Michael Thome", title: "Director of Visitor Experience", email: "michael.thome@gov.ab.ca" };
const users = [EO, { id: "u-kn", name: "Krystal Newcombe", email: "krystal.newcombe@gov.ab.ca" }, { id: "u-si", name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }];
const req: Expense = {
  id: "3f2a9c1b-0000-4000-8000-000000000001", name: "Smudging Honorarium", projectId: "p1", amount: 600,
  status: ExpenseStatus.Submitted, step: 1, paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093",
  assignee: "Krystal Newcombe", budgetLine: 100000011, requestedById: "u-kn", submittedOn: "2026-11-18"
};
const settings = [{ id: "s1", name: SETTING.eoEmail, value: "Michael.Thome@gov.ab.ca" }];
const sent: Expense = { ...req, status: ExpenseStatus.InReview, step: 1, sentToEoAt: "2026-11-18T16:00:00Z", reference: "HOCKEY-FY26-27-004" };

test("settings: the EO and PM addresses are validated, saved, changed and cleared", () => {
  let n = 0;
  const id = () => `set-${n++}`;
  assert.equal(SETTING.eoEmail, "spending.eoEmail", "the draft is addressed with this key");
  assert.equal(SETTING.pmEmail, "spending.pmEmail", "the intake-notice flow reads this key");
  assert.equal(saveSetting([], SETTING.eoEmail, "not an address", id).ok, false);
  assert.equal(saveSetting([], SETTING.pmEmail, "not an address", id).ok, false);
  const created = saveSetting([], SETTING.eoEmail, " eo@gov.ab.ca ", id);
  assert.ok(created.ok && created.creates[0].record.value === "eo@gov.ab.ca");
  const changed = saveSetting(settings, SETTING.eoEmail, "new@gov.ab.ca", id);
  assert.ok(changed.ok && changed.patches[0].set.value === "new@gov.ab.ca" && changed.patches[0].prev.value === "Michael.Thome@gov.ab.ca");
  const cleared = saveSetting(settings, SETTING.eoEmail, "", id);
  assert.ok(cleared.ok && cleared.patches[0].set.value === undefined);
  assert.ok(saveSetting(settings, SETTING.eoEmail, "Michael.Thome@gov.ab.ca", id).ok, "unchanged is a no-op");
  assert.equal(settingOf(settings, SETTING.eoEmail), "Michael.Thome@gov.ab.ca");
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

test("stages and actions: Submitted → Draft EO email; With EO → Approve; both can be returned", () => {
  assert.equal(stageOf(req), "submitted");
  assert.equal(stageOf(sent), "witheo");
  assert.deepEqual(approvalActions(req).map((a) => a.key), ["draft", "return"], "intake offers Send to EO or Return only — never a direct approve");
  assert.deepEqual(approvalActions(sent).map((a) => a.key), ["approve", "return"]);
  assert.deepEqual(approvalActions({ ...req, status: ExpenseStatus.Approved }).map((a) => a.key), []);
  assert.deepEqual(approvalActions({ ...req, status: ExpenseStatus.Returned }).map((a) => a.key), ["resubmit"]);
  assert.equal(spendCounts([req, sent]).awaiting, 2, "both waiting stages are awaiting approval");
  assert.deepEqual(spendRows([sent, req], "awaiting").map((e) => e.status), [ExpenseStatus.Submitted, ExpenseStatus.InReview], "new intake comes first");
});

test("the FOR APPROVAL draft: from the PM, to the EO, reference in the subject, template body, plain text too", () => {
  const m = forApprovalEmail({
    expense: req, project: "Hockey: Faster Than Ever", users, submittedOn: req.submittedOn, eoEmail: "michael.thome@gov.ab.ca",
    note: "Vetted: fits the fabrication line.", pm: { name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }, dev: true
  });
  assert.deepEqual(m.from, { name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }, "the PM sends it themselves");
  assert.equal(m.to, "michael.thome@gov.ab.ca");
  assert.equal(m.subject, "[DEV] FOR APPROVAL - Hockey: Faster Than Ever - Smudging Honorarium");
  assert.ok(!m.html.includes("EXP-"), "no EXP- reference in email body");
  assert.ok(!m.text.includes("EXP-"), "no EXP- reference in plain text");
  assert.ok(m.html.indexOf("Vetted: fits") < m.html.indexOf("<p>Sana Iqbal</p>"), "the note, signed by the PM");
  assert.ok(m.html.indexOf("<p>Sana Iqbal</p>") < m.html.indexOf("Requesting EO approval to spend up to $600 in support of Hockey: Faster Than Ever."));
  assert.ok(m.html.includes("SOURCE OF FUNDS:</span> IO: 1009093"));
  assert.ok(m.html.includes("Submitted by Krystal Newcombe on Nov 18, 2026"));
  assert.ok(m.html.includes("Protected A"));
  assert.ok(m.text.includes("TITLE: Smudging Honorarium"), "the plain-text part says the same as the HTML one");
  assert.ok(m.text.includes("Vetted: fits the fabrication line."));
  assert.ok(m.text.includes("Requesting EO approval to spend up to $600"));
  const noPm = forApprovalEmail({ expense: req, project: "Hockey", users, eoEmail: "michael.thome@gov.ab.ca", dev: false });
  assert.equal(noPm.from.name, "", "no signed-in name: the draft still composes");
  assert.equal(noPm.subject, "FOR APPROVAL - Hockey - Smudging Honorarium");
});

test("the .eml: MIME that opens in Outlook — the headers, then base64 plain and HTML parts", () => {
  const m = forApprovalEmail({
    expense: req, project: "Hockey", users, eoEmail: "michael.thome@gov.ab.ca",
    pm: { name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }, dev: false
  });
  const eml = new TextDecoder().decode(emlOf(m));
  assert.ok(eml.startsWith("From: Sana Iqbal <sana.iqbal@gov.ab.ca>\r\nTo: michael.thome@gov.ab.ca\r\n"));
  assert.ok(eml.includes("Subject: FOR APPROVAL - Hockey - Smudging Honorarium\r\n"));
  assert.ok(eml.includes("Content-Type: multipart/alternative; boundary=\"gp-draft\"\r\n"));
  assert.ok(eml.includes("Content-Type: text/plain; charset=utf-8"));
  assert.ok(eml.includes("Content-Type: text/html; charset=utf-8"));
  assert.ok(eml.trimEnd().endsWith("--gp-draft--"), "the parts close");
  const plain = eml.split("Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n")[1].split("\r\n--gp-draft")[0];
  const decoded = Buffer.from(plain.replace(/\r\n /g, ""), "base64").toString("utf8");
  assert.ok(decoded.includes("TITLE: Smudging Honorarium"), "the folded base64 unfolds to the plain text");
  assert.ok(!eml.includes("Cc:"), "the PM is the sender: nobody to CC");
});

test("draftName: plain characters without reference tag", () => {
  assert.equal(draftName(req, "Hockey: Faster Than Ever"), "FOR APPROVAL - Hockey- Faster Than Ever - Smudging Honorarium.eml");
  assert.equal(draftName({ ...sent, name: "Café – crates" }, "Hockey"), "FOR APPROVAL - Hockey - Caf- - crates.eml");
});

test("markDrafted: With EO, stamped, the reference stored; follow-up refreshes sentToEoAt", () => {
  const out = markDrafted(req, "2026-11-18T16:00:00Z");
  assert.deepEqual(out.patches[0].set, { status: ExpenseStatus.InReview, step: 1, sentToEoAt: "2026-11-18T16:00:00Z", reference: "EXP-3F2A9C1B" });
  assert.equal(out.patches[0].prev.status, ExpenseStatus.Submitted);
  const again = markDrafted(sent, "2026-11-25T16:00:00Z");
  assert.equal(again.patches.length, 1, "follow-up refreshes sentToEoAt while keeping the reference");
  assert.equal(again.patches[0].set.sentToEoAt, "2026-11-25T16:00:00Z");
  assert.equal(again.patches[0].set.reference, undefined);
  assert.equal(markDrafted({ ...req, status: ExpenseStatus.Approved }, "x").patches.length, 0, "approved requests never re-draft");
  const pulled = recallDraft(sent);
  assert.ok(pulled.ok);
  assert.deepEqual(pulled.patches[0].set, { status: ExpenseStatus.Submitted, step: 1, sentToEoAt: undefined }, "pulling back clears sentToEoAt and returns to Submitted");
  assert.equal(recallDraft(req).ok, false, "only With EO requests can be pulled back");
});

test("isSpendingPm: only the designated PM (admin matching spending.pmEmail) sees PM queue & EO actions", () => {
  const pmSettings = [{ id: "s1", name: SETTING.pmEmail, value: "sana.iqbal@gov.ab.ca" }];
  const dir: User[] = [
    { id: "u-pm", name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" },
    { id: "u-other", name: "Other Admin", email: "other.admin@gov.ab.ca" },
    { id: "u-mem", name: "Team Member", email: "member@gov.ab.ca" }
  ];
  assert.equal(isSpendingPm("admin", pmSettings, { id: "u-pm", name: "Sana Iqbal" }, dir), true);
  assert.equal(isSpendingPm("member", pmSettings, { id: "u-pm", name: "Sana Iqbal" }, dir), false, "members never have PM access");
  assert.equal(isSpendingPm("admin", pmSettings, { id: "u-other", name: "Other Admin" }, dir), false, "other admins don't see PM queue when pmEmail is set");
  assert.equal(isSpendingPm("admin", [], { id: "u-other", name: "Other Admin" }, dir), true, "before pmEmail is configured, admin isn't locked out");
});

test("attachApprovalFile and backdated approvalDate", () => {
  const backdated = recordEoApproval(sent, budgetOf(10000, []), {
    eo: users[0], recordedBy: "Sana Iqbal", now: "2026-11-23T15:00:00Z", approvedDate: "2026-11-20"
  });
  assert.ok(backdated.ok);
  assert.equal(backdated.patches[0].set.decisionDate, "2026-11-20");
  const approved: Expense = { ...sent, status: ExpenseStatus.Approved };
  const attached = attachApprovalFile(approved, "EO reply.pdf");
  assert.ok(attached.ok);
  assert.equal(attached.patches[0].set.approvalFileName, "EO reply.pdf");
  assert.equal(attachApprovalFile(sent, "EO reply.pdf").ok, false, "cannot attach before approval");
});

test("waiting: days since the send in Edmonton; 5 or more is stale; unsent isn't waiting", () => {
  const s = { ...req, status: ExpenseStatus.InReview, sentToEoAt: "2026-11-18T05:00:00Z" }; // Nov 17, 10 PM in Edmonton
  assert.equal(waitingDays(s, "2026-11-21"), 4);
  assert.equal(isStale(s, "2026-11-21"), false);
  assert.equal(isStale(s, "2026-11-22"), true);
  assert.equal(waitingDays(req, "2026-11-22"), undefined, "not sent, not waiting");
  assert.equal(waitingDays({ ...req, status: ExpenseStatus.Submitted, sentToEoAt: "2026-11-18T05:00:00Z" }, "2026-11-22"), undefined, "back to intake: not waiting");
});

test("approving: the EO approved, at the recorded moment; the PM recorded it; the EO's approval is named", () => {
  const out = recordEoApproval(sent, budgetOf(10000, []), {
    eo: EO, recordedBy: "Sana Iqbal", now: "2026-11-21T18:00:00Z", approvalFileName: "EO approval.pdf", budgetReference: "VE27-03"
  });
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0].set, {
    status: ExpenseStatus.Approved, step: 2, decisionDate: "2026-11-21", decisionBy: "Michael Thome", approvedById: "u-eo",
    approvedOn: "2026-11-21T18:00:00Z", budgetReference: "VE27-03", recordedBy: "Sana Iqbal", approvalFileName: "EO approval.pdf"
  }, "the decision day is Edmonton's (Nov 21, 11 AM), not UTC's");
  const onTheSpot = recordEoApproval(req, budgetOf(10000, []), { eo: EO, recordedBy: "x", now: "2026-11-21T18:00:00Z", approvalFileName: "EO approval.pdf" });
  assert.equal(onTheSpot.ok, false, "a request still in intake cannot be approved on the spot — it must go to the EO first");
  if (!onTheSpot.ok) assert.match(onTheSpot.reason, /Send the request to the EO first/);
  const noDir = recordEoApproval(sent, budgetOf(10000, []), { recordedBy: "x", now: "2026-11-21T18:00:00Z" });
  assert.ok(noDir.ok && noDir.patches[0].set.decisionBy === "EO", "no EO given: the decision still names the EO");
  const byAddress = recordEoApproval(sent, budgetOf(10000, []), { eo: { id: "u2", name: "Michael Thome", email: "michael.thome@gov.ab.ca" }, recordedBy: "x", now: "2026-11-21T18:00:00Z" });
  assert.ok(byAddress.ok && byAddress.patches[0].set.decisionBy === "Michael Thome");
  assert.equal(edmontonDay("2026-11-21T04:30:00Z"), "2026-11-20");
});

test("returning: the requester sees who, when and why; only a waiting request can be returned", () => {
  const out = returnRequest(sent, budgetOf(10000, []), { by: "Sana Iqbal", at: "2026-11-21T18:00:00Z", note: "Needs a second quote." });
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0].set, { status: ExpenseStatus.Returned, step: 0, decisionDate: "2026-11-21", decisionBy: "Sana Iqbal", decisionNote: "Needs a second quote." });
  assert.equal(returnRequest(req, budgetOf(10000, []), { by: "x", at: "2026-11-21T18:00:00Z" }).ok, true, "new intake can be returned without drafting first");
  assert.equal(returnRequest({ ...sent, status: ExpenseStatus.Approved }, budgetOf(10000, []), { by: "x", at: "2026-11-21T18:00:00Z" }).ok, false, "approved is settled");
  const bare = returnRequest(req, budgetOf(10000, []), { by: "Sana Iqbal", at: "2026-11-21T18:00:00Z" });
  assert.ok(bare.ok && bare.patches[0].set.decisionNote === undefined, "no note, nothing stored");
});

test("the requester's decision email: what was decided, the reference coding, the note, and who sent it", () => {
  const approved = decisionNotice(sent, "Hockey: Faster Than Ever", { name: "Krystal Newcombe", email: "krystal.newcombe@gov.ab.ca" }, {
    approved: true, by: "Sana Iqbal", budgetReference: "VE27-03", appUrl: "https://apps.powerapps.com/play/x"
  });
  assert.ok(approved);
  assert.equal(approved!.to, "krystal.newcombe@gov.ab.ca");
  assert.equal(approved!.subject, "Approved: Hockey: Faster Than Ever · Smudging Honorarium");
  assert.ok(approved!.html.includes("Exhibitions Roadmap"));
  assert.ok(approved!.html.includes("Hi Krystal,"));
  assert.ok(approved!.html.includes("Sana Iqbal approved your spending request."));
  assert.ok(approved!.html.includes(">Approved</span>"));
  assert.ok(approved!.html.includes("Smudging Honorarium"));
  assert.ok(approved!.html.includes("Hockey: Faster Than Ever"));
  assert.ok(approved!.html.includes("$600"));
  assert.ok(approved!.html.includes("VE27-03"));
  assert.ok(approved!.html.includes("Log expenses against it"));
  assert.ok(approved!.html.includes(`href="https://apps.powerapps.com/play/x?work=1&amp;project=${encodeURIComponent(sent.projectId)}&amp;tab=spending&amp;item=${encodeURIComponent(sent.id)}#/?work=1&amp;project=${encodeURIComponent(sent.projectId)}&amp;tab=spending&amp;item=${encodeURIComponent(sent.id)}"`));
  assert.ok(approved!.html.includes(">Open request</a>"));
  const returned = decisionNotice(sent, "Hockey", { name: "Krystal Newcombe", email: "krystal.newcombe@gov.ab.ca" }, { approved: false, by: "Sana Iqbal", note: "Needs a second quote." });
  assert.ok(returned!.html.includes(">Returned</span>"));
  assert.ok(returned!.html.includes("Sana Iqbal returned your spending request."));
  assert.ok(returned!.html.includes("Needs a second quote."));
  assert.ok(returned!.html.includes("edit and resubmit"));
  assert.equal(decisionNotice(sent, "Hockey", undefined, { approved: true, by: "x" }), undefined, "no requester: no email");
  assert.equal(decisionNotice(sent, "Hockey", { name: "X", email: "not-an-address" }, { approved: true, by: "x" }), undefined);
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

test("emailNotificationsEnabled defaults to false (off) until explicitly enabled", () => {
  assert.equal(emailNotificationsEnabled([]), false);
  assert.equal(emailNotificationsEnabled([{ id: "s1", name: SETTING.emailEnabled, value: "" }]), false);
  assert.equal(emailNotificationsEnabled([{ id: "s1", name: SETTING.emailEnabled, value: "false" }]), false);
  assert.equal(emailNotificationsEnabled([{ id: "s1", name: SETTING.emailEnabled, value: "true" }]), true);
  const on = saveSetting([], SETTING.emailEnabled, "true", () => "s1");
  assert.equal(on.ok, true);
  if (on.ok) assert.equal(on.creates[0].record.value, "true");
});
