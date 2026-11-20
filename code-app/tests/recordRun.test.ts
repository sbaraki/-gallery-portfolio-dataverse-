/* The approval record steps, driven with a fake store, Dataverse and mailbox: save the PDF once, then email it;
 * a failed email is retried without saving a second PDF; approvals that send records can't be undone. */
import test from "node:test";
import assert from "node:assert/strict";
import { ApprovalRecordStatus, ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import { approvalActions, budgetOf } from "../src/domain/project.ts";
import type { Expense } from "../src/domain/types.ts";
import { approve, keepsRecords, runRecord } from "../src/ui/approval.ts";
import type { ApplyOptions, Ctx } from "../src/ui/ctx.ts";

const waiting: Expense = {
  id: "e1", name: "Smudging Honorarium", projectId: "p1", amount: 600, status: ExpenseStatus.Submitted, step: 1,
  paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093", assignee: "Krystal Newcombe", budgetLine: 100000011
};

function fakeCtx({ failMail = 0, live = true } = {}) {
  const applied: { label: string; set: Record<string, unknown>; opts?: ApplyOptions }[] = [];
  const files = new Map<string, Uint8Array>();
  const sent: { to: string; cc?: string[]; subject: string; attachment: { name: string; bytes: Uint8Array } }[] = [];
  let mailFailures = failMail;
  const ctx = {
    today: "2026-11-20", user: "Michael Thome", me: { id: "u-eo", name: "Michael Thome" },
    users: [{ id: "u-eo", name: "Michael Thome", title: "Director", email: "michael.thome@gov.ab.ca" }, { id: "u-mf", name: "Madeleine Finlay", email: "madeleine.finlay@gov.ab.ca" }],
    data: { projects: [{ id: "p1", name: "Hockey" }] },
    toasts: [] as string[],
    toast(t: string) { this.toasts.push(t); },
    apply(label: string, c: { patches: { set: Record<string, unknown> }[] }, _need: string, opts?: ApplyOptions) {
      applied.push({ label, set: c.patches[0]?.set ?? {}, opts });
      opts?.onDone?.(true);
    },
    source: {
      adapter: {
        hasField: () => live,
        async saveFile(_c: string, id: string, _col: string, _name: string, data: Uint8Array) { files.set(id, data); },
        async readFile(_c: string, id: string) { return files.get(id); }
      },
      mail: live ? {
        async send(m: (typeof sent)[number]) { if (mailFailures-- > 0) throw new Error("Outlook said no"); sent.push(m); },
        async dev() { return true; }
      } : undefined
    }
  };
  return { ctx: ctx as unknown as Ctx & { toasts: string[] }, applied, files, sent };
}

const settle = () => new Promise((r) => setTimeout(r, 50));
const until = async (cond: () => boolean) => { for (let i = 0; i < 200 && !cond(); i++) await settle(); };

test("live approval: final, Pending, then the PDF is saved and emailed once with the CCs", async () => {
  const { ctx, applied, files, sent } = fakeCtx();
  assert.equal(keepsRecords(ctx), true);
  approve(ctx, waiting, approvalActions(waiting)[0], budgetOf(10000, []), { budgetReference: "VE27-03", cc: ["Madeleine Finlay", "RAM.FIN@gov.ab.ca"] });
  await until(() => sent.length > 0 && applied.length >= 3);
  assert.equal(applied[0].opts?.final, true, "an approval that sends a record can't be undone");
  assert.equal(applied[0].set.recordStatus, ApprovalRecordStatus.Pending);
  assert.equal(applied[0].set.approvalCc, "Madeleine Finlay; RAM.FIN@gov.ab.ca");
  assert.equal(applied[1].set.recordStatus, ApprovalRecordStatus.Saved);
  assert.equal(applied[2].set.recordStatus, ApprovalRecordStatus.Emailed);
  assert.ok(applied[2].set.recordSentAt);
  assert.ok(applied.slice(1).every((a) => a.opts?.quiet && a.opts.final), "bookkeeping is quiet and not undoable");
  assert.equal(files.size, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "ExhibitionProjects@gov.ab.ca");
  assert.deepEqual(sent[0].cc, ["madeleine.finlay@gov.ab.ca", "ram.fin@gov.ab.ca"]);
  assert.equal(sent[0].subject, "[DEV] APPROVED - Hockey - Smudging Honorarium");
  assert.equal(sent[0].attachment.bytes, files.get("e1"), "the email carries the saved PDF");
});

test("a failed email marks the request Failed; Try again emails the saved PDF without saving another", async () => {
  const { ctx, applied, files, sent } = fakeCtx({ failMail: 1 });
  approve(ctx, waiting, approvalActions(waiting)[0], budgetOf(10000, []));
  await until(() => applied.some((a) => a.set.recordStatus === ApprovalRecordStatus.Failed));
  assert.equal(sent.length, 0);
  assert.ok(ctx.toasts.some((t) => /approval email wasn't sent/.test(t)));
  const saved = files.get("e1");
  const failed: Expense = { ...waiting, status: ExpenseStatus.Approved, recordStatus: ApprovalRecordStatus.Failed };
  let saves = 0;
  const original = ctx.source.adapter.saveFile!;
  ctx.source.adapter.saveFile = async (...a) => { saves++; return original(...a); };
  await runRecord(ctx, failed);
  assert.equal(saves, 0, "the PDF isn't saved twice");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attachment.bytes, saved);
  assert.equal(applied.at(-1)!.set.recordStatus, ApprovalRecordStatus.Emailed);
  await runRecord(ctx, { ...failed, recordStatus: ApprovalRecordStatus.Emailed });
  assert.equal(sent.length, 1, "an emailed record is never sent again");
});

test("without the record columns (or in the sample) an approval stays undoable and sends nothing", async () => {
  const { ctx, applied, sent } = fakeCtx({ live: false });
  assert.equal(keepsRecords(ctx), false);
  approve(ctx, waiting, approvalActions(waiting)[0], budgetOf(10000, []));
  await settle();
  assert.equal(applied.length, 1);
  assert.notEqual(applied[0].opts?.final, true);
  assert.ok(!("recordStatus" in applied[0].set));
  assert.equal(sent.length, 0);
});
