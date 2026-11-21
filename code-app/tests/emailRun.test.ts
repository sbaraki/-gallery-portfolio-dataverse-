/* The emailed route end to end, with a fake store and Dataverse and the sample mailbox (which "replies" as the EO):
 * send as the PM → find the reply → record → the reply's .eml and its PDF are kept → the PDF goes to the spender. */
import test from "node:test";
import assert from "node:assert/strict";
import { ApprovalRecordStatus, ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import { parseEml, bodyText } from "../src/domain/eml.ts";
import { SETTING } from "../src/domain/emailApproval.ts";
import { budgetOf } from "../src/domain/project.ts";
import type { Expense } from "../src/domain/types.ts";
import { sampleMailbox } from "../src/data/sampleMail.ts";
import { eoInbox, findReplies, recordApproval, routeFor, runRecord, sendToEo } from "../src/ui/approval.ts";
import type { ApplyOptions, Ctx } from "../src/ui/ctx.ts";

const waiting: Expense = {
  id: "3f2a9c1b-0000-4000-8000-000000000001", name: "Smudging Honorarium", projectId: "p1", amount: 600, status: ExpenseStatus.Submitted, step: 1,
  paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093", assignee: "Krystal Newcombe", ownerId: "u-kn", budgetLine: 100000011
};

function fakeCtx({ eo = "michael.thome@gov.ab.ca", failSpender = false } = {}) {
  const applied: { label: string; set: Record<string, unknown>; opts?: ApplyOptions }[] = [];
  const files = new Map<string, Uint8Array>();
  const mailbox = sampleMailbox(() => ({ name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }));
  const sent: Parameters<typeof mailbox.send>[0][] = [];
  const ctx = {
    today: "2026-11-21", user: "Sana Iqbal", me: { id: "u-si", name: "Sana Iqbal" },
    users: [
      { id: "u-eo", name: "Michael Thome", title: "Director of Visitor Experience", email: "michael.thome@gov.ab.ca" },
      { id: "u-kn", name: "Krystal Newcombe", email: "krystal.newcombe@gov.ab.ca" }
    ],
    data: { projects: [{ id: "p1", name: "Hockey" }], settings: eo ? [{ id: "s", name: SETTING.eoEmail, value: eo }] : [] },
    toasts: [] as string[],
    toast(t: string) { this.toasts.push(t); },
    apply(label: string, c: { patches: { set: Record<string, unknown> }[] }, _need: string, opts?: ApplyOptions) {
      applied.push({ label, set: c.patches[0]?.set ?? {}, opts });
      opts?.onDone?.(true);
    },
    source: {
      adapter: {
        hasField: () => true,
        async saveFile(_c: string, id: string, col: string, _name: string, data: Uint8Array) { files.set(`${id}/${col}`, data); },
        async readFile(_c: string, id: string, col: string) { return files.get(`${id}/${col}`); }
      },
      mail: {
        ...mailbox,
        async send(m: Parameters<typeof mailbox.send>[0]) {
          if (failSpender && /^APPROVED/.test(m.subject)) throw new Error("Outlook said no");
          sent.push(m); return mailbox.send(m);
        }
      }
    }
  };
  return { ctx: ctx as unknown as Ctx & { toasts: string[] }, applied, files, sent };
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const until = async (cond: () => boolean) => { for (let i = 0; i < 300 && !cond(); i++) await settle(); };

test("route: emailed with an EO address and mail; direct without the address", () => {
  assert.equal(routeFor(fakeCtx().ctx), "email");
  assert.equal(routeFor(fakeCtx({ eo: "" }).ctx), "direct");
});

test("the whole route: send, find the reply, record, keep the real chain, send it to the spender", async () => {
  const { ctx, applied, files, sent } = fakeCtx();

  assert.equal(await sendToEo(ctx, waiting, "Vetted against the fabrication line."), true);
  assert.equal(sent[0].to, "michael.thome@gov.ab.ca");
  assert.deepEqual(sent[0].cc, ["ExhibitionProjects@gov.ab.ca"]);
  assert.match(sent[0].subject, /^FOR APPROVAL - Hockey - Smudging Honorarium \[EXP-3F2A9C1B\]$/);
  assert.equal(applied[0].set.status, ExpenseStatus.InReview);
  assert.equal(applied[0].opts?.final, true, "an emailed request can't be un-sent");
  const withEo: Expense = { ...waiting, ...(applied[0].set as Partial<Expense>) };

  const replies = await findReplies(ctx, withEo);
  assert.equal(replies.length, 1);
  assert.match(replies[0].subject, /^RE: FOR APPROVAL/);
  assert.ok((await eoInbox(ctx, withEo)).length >= 2, "the fallback lists other EO mail too");

  recordApproval(ctx, withEo, budgetOf(10000, []), replies[0], { budgetReference: "VE27-03" });
  await until(() => applied.some((a) => a.set.recordStatus === ApprovalRecordStatus.Emailed));
  const rec = applied[1];
  assert.equal(rec.opts?.final, true);
  assert.equal(rec.set.status, ExpenseStatus.Approved);
  assert.equal(rec.set.decisionBy, "Michael Thome");
  assert.equal(rec.set.approvedById, "u-eo");
  assert.equal(rec.set.recordedBy, "Sana Iqbal");
  assert.equal(rec.set.eoReplyId, replies[0].id);
  assert.equal(rec.set.approvedOn, replies[0].receivedAt);
  assert.deepEqual(applied.slice(2).map((a) => a.set.recordStatus), [ApprovalRecordStatus.Saved, ApprovalRecordStatus.Emailed]);

  const eml = files.get(`${waiting.id}/muse_approvalemail`)!;
  const pdf = files.get(`${waiting.id}/muse_approvalrecord`)!;
  assert.ok(eml && pdf, "the original email and the PDF are both kept");
  const body = bodyText(parseEml(eml));
  assert.ok(body.startsWith("Approved. Please use budget reference VE27-03."), "the reply on top");
  assert.ok(body.includes("Requesting EO approval to spend up to $600 in support of Hockey."), "the request quoted below");
  assert.equal(new TextDecoder().decode(pdf.subarray(0, 5)), "%PDF-");

  const toSpender = sent.at(-1)!;
  assert.equal(toSpender.to, "krystal.newcombe@gov.ab.ca");
  assert.deepEqual(toSpender.cc, ["ExhibitionProjects@gov.ab.ca"]);
  assert.equal(toSpender.subject, "APPROVED - Hockey - Smudging Honorarium [EXP-3F2A9C1B]");
  assert.equal(toSpender.attachment?.bytes, pdf);
  assert.match(toSpender.attachment!.name, /^Approval – Hockey – Smudging Honorarium – \d{4}-\d{2}-\d{2}\.pdf$/);
});

test("a failed send to the spender is Failed; Try again resends from the saved files without exporting again", async () => {
  const { ctx, applied, files, sent } = fakeCtx({ failSpender: true });
  await sendToEo(ctx, waiting);
  const withEo: Expense = { ...waiting, ...(applied[0].set as Partial<Expense>) };
  const [reply] = await findReplies(ctx, withEo);
  recordApproval(ctx, withEo, budgetOf(10000, []), reply);
  await until(() => applied.some((a) => a.set.recordStatus === ApprovalRecordStatus.Failed));
  assert.ok(ctx.toasts.some((t) => /wasn't emailed to the owner/.test(t)));
  const failed: Expense = { ...withEo, ...(applied[1].set as Partial<Expense>), recordStatus: ApprovalRecordStatus.Failed };
  let exports = 0;
  const mail = ctx.source.mail!;
  const realExport = mail.exportEml;
  mail.exportEml = async (id) => { exports++; return realExport(id); };
  mail.send = async (m) => { sent.push(m); };
  const pdf = files.get(`${waiting.id}/muse_approvalrecord`);
  await runRecord(ctx, failed);
  assert.equal(exports, 0, "the email isn't exported twice");
  assert.equal(sent.at(-1)!.attachment?.bytes, pdf);
  assert.equal(applied.at(-1)!.set.recordStatus, ApprovalRecordStatus.Emailed);
});

test("an email that fails to send leaves the request To vet", async () => {
  const { ctx, applied } = fakeCtx();
  ctx.source.mail!.send = async () => { throw new Error("Outlook said no"); };
  assert.equal(await sendToEo(ctx, waiting), false);
  assert.equal(applied.length, 0);
  assert.ok(ctx.toasts.some((t) => /wasn't sent to the EO/.test(t)));
});
