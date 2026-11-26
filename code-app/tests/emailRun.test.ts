/* The emailed route end to end, with a fake store and Dataverse and the sample mailbox (whose EO "replies" at once, the
 * way the EO reply flow would log it): send from the shared mailbox → the reply is on the request → approve → the
 * saved email is the record, and nothing else is rendered or sent. */
import test from "node:test";
import assert from "node:assert/strict";
import { ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import { loggedReply, SETTING } from "../src/domain/emailApproval.ts";
import { budgetOf } from "../src/domain/project.ts";
import type { Expense } from "../src/domain/types.ts";
import { sampleMailbox } from "../src/data/sampleMail.ts";
import { recordApproval, routeFor, runRecord, sendToEo } from "../src/ui/approval.ts";
import type { ApplyOptions, Ctx } from "../src/ui/ctx.ts";

const waiting: Expense = {
  id: "3f2a9c1b-0000-4000-8000-000000000001", name: "Smudging Honorarium", projectId: "p1", amount: 600, status: ExpenseStatus.Submitted, step: 1,
  paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093", assignee: "Krystal Newcombe", ownerId: "u-kn", budgetLine: 100000011,
  reference: "HOCKEY-FY26-27-004"
};

function fakeCtx({ eo = "michael.thome@gov.ab.ca", replyField = true, saves = true } = {}) {
  const applied: { label: string; set: Record<string, unknown>; opts?: ApplyOptions }[] = [];
  const files = new Map<string, Uint8Array>();
  const mailbox = sampleMailbox();
  const sent: Parameters<typeof mailbox.send>[0][] = [];
  const ctx = {
    today: "2026-11-21", user: "Sana Iqbal", me: { id: "u-si", name: "Sana Iqbal" },
    users: [
      { id: "u-eo", name: "Michael Thome", title: "Director of Visitor Experience", email: "michael.thome@gov.ab.ca" },
      { id: "u-kn", name: "Krystal Newcombe", email: "krystal.newcombe@gov.ab.ca" },
      { id: "u-si", name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }
    ],
    data: { projects: [{ id: "p1", name: "Hockey" }], settings: eo ? [{ id: "s", name: SETTING.eoEmail, value: eo }] : [] },
    toasts: [] as string[],
    toast(t: string) { this.toasts.push(t); },
    apply(label: string, c: { patches: { set: Record<string, unknown> }[] }, _need: string, opts?: ApplyOptions) {
      applied.push({ label, set: c.patches[0]?.set ?? {}, opts });
      opts?.onDone?.(saves);
    },
    source: {
      adapter: {
        hasField: (_c: string, f: string) => f !== "eoReplyAt" || replyField,
        async saveFile(_c: string, id: string, col: string, _name: string, data: Uint8Array) { files.set(`${id}/${col}`, data); },
        async readFile(_c: string, id: string, col: string) { return files.get(`${id}/${col}`); }
      },
      mail: { ...mailbox, async send(m: Parameters<typeof mailbox.send>[0]) { sent.push(m); return mailbox.send(m); } }
    }
  };
  return { ctx: ctx as unknown as Ctx & { toasts: string[] }, applied, files, sent };
}

test("route: emailed with an EO address, mail and the reply columns; direct otherwise", () => {
  assert.equal(routeFor(fakeCtx().ctx), "email");
  assert.equal(routeFor(fakeCtx({ eo: "" }).ctx), "direct");
  assert.equal(routeFor(fakeCtx({ replyField: false }).ctx), "direct", "the reply columns aren't deployed: direct");
});

test("the whole route: send from the shared mailbox, the reply is logged, approve; no PDF, no second email", async () => {
  const { ctx, applied, files, sent } = fakeCtx();

  assert.equal(await sendToEo(ctx, waiting, "Vetted against the fabrication line."), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, "ExhibitionsRoadmap@gov.ab.ca");
  assert.equal(sent[0].to, "michael.thome@gov.ab.ca");
  assert.deepEqual(sent[0].cc, ["sana.iqbal@gov.ab.ca"]);
  assert.equal(sent[0].subject, "FOR APPROVAL - Hockey - Smudging Honorarium [HOCKEY-FY26-27-004]");
  assert.equal(applied[0].set.status, ExpenseStatus.InReview);
  assert.equal(applied[0].opts?.final, true, "an emailed request can't be un-sent");
  // Saved first, then sent; the sample EO's reply is logged after (as the flow would, minutes later).
  const withEo: Expense = { ...waiting, ...(applied[0].set as Partial<Expense>), ...(applied[1].set as Partial<Expense>) };

  const reply = loggedReply(withEo);
  assert.ok(reply, "the sample EO's reply is logged as the flow would");
  assert.equal(reply!.hint, "approved");

  recordApproval(ctx, withEo, budgetOf(10000, []), { budgetReference: "VE27-03" });
  const rec = applied[2];
  assert.equal(rec.opts?.final, true);
  assert.equal(rec.set.status, ExpenseStatus.Approved);
  assert.equal(rec.set.decisionBy, "Michael Thome");
  assert.equal(rec.set.approvedById, "u-eo");
  assert.equal(rec.set.recordedBy, "Sana Iqbal");
  assert.equal(rec.set.approvedOn, withEo.eoReplyAt);
  assert.equal(rec.set.recordStatus, undefined, "an emailed approval has no PDF steps");
  assert.equal(applied.length, 3);

  await runRecord(ctx, { ...withEo, ...(rec.set as Partial<Expense>) });
  assert.equal(files.size, 0, "nothing is rendered or saved by the app");
  assert.equal(sent.length, 1, "no second email");
});

test("an email that fails to send leaves the request Open: the Submitted mark is taken back", async () => {
  const { ctx, applied } = fakeCtx();
  ctx.source.mail!.send = async () => { throw new Error("You don't have permission to send as this sender"); };
  assert.equal(await sendToEo(ctx, waiting), false);
  assert.equal(applied.length, 2, "marked, then the mark rolled back");
  assert.equal(applied[0].set.status, ExpenseStatus.InReview);
  assert.equal(applied[1].set.status, ExpenseStatus.Submitted, "back to Open");
  assert.ok(ctx.toasts.some((t) => /wasn't sent to the EO\. You don't have permission/.test(t)));
});

test("a request that can't be marked Submitted is never emailed", async () => {
  const { ctx, sent } = fakeCtx({ saves: false });
  assert.equal(await sendToEo(ctx, waiting), false);
  assert.equal(sent.length, 0, "no email goes out while the request still reads Open");
  assert.ok(ctx.toasts.some((t) => /couldn't be saved/.test(t)));
});
