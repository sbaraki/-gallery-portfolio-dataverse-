/* The emailed approval route end to end, with a fake store, Dataverse and mailbox: draft the .eml (it downloads and
 * the request goes With EO) → the EO answers by email → the PM approves, attaching the EO's approval (kept on the
 * request) and the requester is emailed → a return emails the requester with the note. */
import test from "node:test";
import assert from "node:assert/strict";
import { ExpenseStatus, PaymentMethod } from "../src/domain/choices.ts";
import { SETTING } from "../src/domain/emailApproval.ts";
import { budgetOf } from "../src/domain/project.ts";
import type { Expense } from "../src/domain/types.ts";
import { approveEo, attachEoApproval, copyEoEmail, draftEoEmail, returnOf, sendEoEmail, type EoApprovalExtras } from "../src/ui/approval.ts";
import type { ApplyOptions, Ctx } from "../src/ui/ctx.ts";

const waiting: Expense = {
  id: "3f2a9c1b-0000-4000-8000-000000000001", name: "Smudging Honorarium", projectId: "p1", amount: 600, status: ExpenseStatus.Submitted, step: 1,
  paymentMethod: PaymentMethod.PO, sourceOfFunds: "1009093", assignee: "Krystal Newcombe", ownerId: "u-kn", requestedById: "u-kn", budgetLine: 100000011
};

/** The browser bits the draft download needs, stubbed: a download is a click on a made-up anchor. */
const downloads: { name: string; type: string }[] = [];
let lastBlobType = "";
// Stubs for the browser's DOM and URL, just enough of them for a download.
globalThis.document = {
  body: { appendChild: (node: unknown) => node },
  createElement: () => {
    const el = { href: "", download: "", click() { downloads.push({ name: el.download, type: lastBlobType }); }, remove() {} };
    return el;
  }
} as unknown as typeof document;
globalThis.URL = { createObjectURL: (b: Blob) => { lastBlobType = b.type; return "blob:x"; }, revokeObjectURL() {} } as unknown as typeof URL;

function fakeCtx({ eo = "michael.thome@gov.ab.ca", pm = "sana.iqbal@gov.ab.ca", role = "admin" as "admin" | "member", saves = true, mailWorks = true } = {}) {
  const applied: { label: string; set: Record<string, unknown>; opts?: ApplyOptions }[] = [];
  const files = new Map<string, Uint8Array>();
  const sent: { to: string; subject: string; html: string }[] = [];
  const settings = [
    ...(eo ? [{ id: "s-eo", name: SETTING.eoEmail, value: eo }] : []),
    ...(pm ? [{ id: "s-pm", name: SETTING.pmEmail, value: pm }] : [])
  ];
  const ctx = {
    today: "2026-11-21", role, user: "Sana Iqbal", me: { id: "u-si", name: "Sana Iqbal" },
    users: [
      { id: "u-eo", name: "Michael Thome", title: "Director of Visitor Experience", email: "michael.thome@gov.ab.ca" },
      { id: "u-kn", name: "Krystal Newcombe", email: "krystal.newcombe@gov.ab.ca" },
      { id: "u-si", name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }
    ],
    data: { projects: [{ id: "p1", name: "Hockey" }], settings },
    toasts: [] as string[],
    toast(t: string) { this.toasts.push(t); },
    apply(label: string, c: { patches: { set: Record<string, unknown> }[] }, _need: string, opts?: ApplyOptions) {
      applied.push({ label, set: c.patches[0]?.set ?? {}, opts });
      opts?.onDone?.(saves);
    },
    source: {
      adapter: {
        async saveFile(_c: string, id: string, col: string, name: string, data: Uint8Array) { files.set(`${id}/${col}/${name}`, data); },
        async readFile(_c: string, id: string, col: string) { return [...files.keys()].filter((k) => k.startsWith(`${id}/${col}`)).map((k) => files.get(k)!)[0]; }
      },
      mail: {
        async send(m: { to: string; subject: string; html: string }) { if (!mailWorks) throw new Error("Outlook said no"); sent.push(m); },
        async dev() { return false; }
      }
    }
  };
  return { ctx: ctx as unknown as Ctx & { toasts: string[] }, applied, files, sent, toasts: (ctx as unknown as { toasts: string[] }).toasts };
}

/** The EO's approval the PM attaches: a PDF file as the browser hands it over. */
const eoApproval = (name = "EO approval.pdf") => ({ name, arrayBuffer: async () => new TextEncoder().encode("%PDF-1.4 approved").buffer });

test("draft: the .eml downloads, and the request goes With EO stamped with the moment and its reference", async () => {
  const { ctx, applied, toasts } = fakeCtx();
  downloads.length = 0;
  assert.equal(await draftEoEmail(ctx, waiting, "Vetted: fits the fabrication line."), true);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].type, "message/rfc822");
  assert.match(downloads[0].name, /^FOR APPROVAL - Hockey - Smudging Honorarium \[EXP-3F2A9C1B\]\.eml$/);
  const set = applied[0].set;
  assert.equal(set.status, ExpenseStatus.InReview);
  assert.equal(set.reference, "EXP-3F2A9C1B", "the reference the email carried is stored");
  assert.ok(typeof set.sentToEoAt === "string" && set.sentToEoAt);
  assert.ok(toasts.some((t) => t.includes("send it to Michael Thome")), "the toast says the PM sends it");
});

test("draft with no EO address: said out loud, nothing downloaded, nothing changed", async () => {
  const { ctx, applied, toasts } = fakeCtx({ eo: "" });
  downloads.length = 0;
  assert.equal(await draftEoEmail(ctx, waiting), false);
  assert.equal(downloads.length, 0);
  assert.equal(applied.length, 0);
  assert.ok(toasts.some((t) => t.includes("Set the EO's email address in Settings")));
});

test("approve: the EO's approval is attached and kept, the decision is final, and the requester is emailed", async () => {
  const { ctx, applied, files, sent } = fakeCtx();
  const withEo: Expense = { ...waiting, status: ExpenseStatus.InReview, sentToEoAt: "2026-11-18T16:00:00Z" };
  const extras: EoApprovalExtras = { file: eoApproval() as unknown as File, budgetReference: "VE27-03" };
  assert.equal(await approveEo(ctx, withEo, budgetOf(10000, [withEo]), extras), true);
  assert.equal(files.size, 1, "the EO's approval is saved on the request");
  assert.ok([...files.keys()][0].includes("muse_eoapproval"), "in the approval file column");
  const set = applied[0].set;
  assert.equal(set.status, ExpenseStatus.Approved);
  assert.equal(set.decisionBy, "Michael Thome", "the EO approved it");
  assert.equal(set.recordedBy, "Sana Iqbal", "the PM recorded it");
  assert.equal(set.approvalFileName, "EO approval.pdf", "the record is named");
  assert.equal(applied[0].opts?.final, true, "an approval can't be undone");
  assert.equal(sent.length, 1, "the requester is emailed");
  assert.equal(sent[0].to, "krystal.newcombe@gov.ab.ca");
  assert.match(sent[0].subject, /^Approved: Hockey · Smudging Honorarium$/);
  assert.ok(sent[0].html.includes("Budget reference: VE27-03"));
});

test("approve without an EO attachment: still records approval cleanly and emails the requester", async () => {
  const { ctx, applied, files, sent } = fakeCtx();
  const withEo: Expense = { ...waiting, status: ExpenseStatus.InReview, sentToEoAt: "2026-11-18T16:00:00Z" };
  assert.equal(await approveEo(ctx, withEo, budgetOf(10000, [withEo]), { budgetReference: "VE27-03" }), true);
  assert.equal(files.size, 0, "no file uploaded when omitted");
  assert.equal(applied.length, 1);
  const set = applied[0].set;
  assert.equal(set.status, ExpenseStatus.Approved);
  assert.equal(set.decisionBy, "Michael Thome");
  assert.equal(set.recordedBy, "Sana Iqbal");
  assert.equal(set.approvalFileName, undefined);
  assert.equal(sent.length, 1, "the requester is emailed");
  assert.ok(sent[0].html.includes("Budget reference: VE27-03"));
});

test("sendEoEmail: sends directly from PM's Outlook and marks With EO; blocks non-PMs", async () => {
  const { ctx, applied, sent, toasts } = fakeCtx();
  assert.equal(await sendEoEmail(ctx, waiting, "Vetted."), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "michael.thome@gov.ab.ca");
  assert.match(sent[0].subject, /^FOR APPROVAL - Hockey - Smudging Honorarium \[EXP-3F2A9C1B\]$/);
  assert.equal(applied[0].set.status, ExpenseStatus.InReview);
  assert.ok(toasts.some((t) => t.includes("Sent to Michael Thome")));

  const nonPm = fakeCtx({ pm: "someone.else@gov.ab.ca" });
  assert.equal(await sendEoEmail(nonPm.ctx, waiting), false);
  assert.equal(nonPm.sent.length, 0);
  assert.equal(nonPm.applied.length, 0);
});

test("attachEoApproval: attaches EO email on an already-approved request", async () => {
  const { ctx, applied, files } = fakeCtx();
  const approved: Expense = { ...waiting, status: ExpenseStatus.Approved };
  assert.equal(await attachEoApproval(ctx, approved, eoApproval("Late approval.pdf") as unknown as File), true);
  assert.equal(files.size, 1);
  assert.equal(applied[0].set.approvalFileName, "Late approval.pdf");
  assert.equal(applied[0].opts?.unchecked, true);
});

test("copyEoEmail: copies formatted email to clipboard and marks With EO", async () => {
  const { ctx, applied, toasts } = fakeCtx();
  let copied = "";
  const prevNav = globalThis.navigator;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async (s: string) => { copied = s; } } }
  });
  try {
    assert.equal(await copyEoEmail(ctx, waiting, "Vetted."), true);
    assert.match(copied, /^To: michael\.thome@gov\.ab\.ca\nSubject: FOR APPROVAL - Hockey - Smudging Honorarium \[EXP-3F2A9C1B\]/);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].set.status, ExpenseStatus.InReview);
    assert.ok(toasts.some((t) => t.includes("Copied EO email")));
  } finally {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNav });
  }
});

test("approve when the attachment won't save: the decision never happens half-way", async () => {
  const { ctx, applied, sent, toasts } = fakeCtx();
  const ctx2 = { ...ctx, source: { ...ctx.source, adapter: { ...ctx.source.adapter, saveFile: async () => { throw new Error("Dataverse said no"); } } } } as unknown as Ctx;
  assert.equal(await approveEo(ctx2, { ...waiting, status: ExpenseStatus.InReview }, budgetOf(10000, []), { file: eoApproval() as unknown as File }), false);
  assert.equal(applied.length, 0);
  assert.equal(sent.length, 0);
  assert.ok(toasts.some((t) => t.includes("wasn't attached")));
});

test("approve when the requester's email fails: the decision stands, the failure is said", async () => {
  const { ctx, applied, sent, toasts } = fakeCtx({ mailWorks: false });
  assert.equal(await approveEo(ctx, { ...waiting, status: ExpenseStatus.InReview }, budgetOf(10000, []), { file: eoApproval() as unknown as File }), true);
  assert.equal(applied.length, 1, "the approval landed");
  assert.equal(sent.length, 0);
  assert.ok(toasts.some((t) => t.includes("wasn't emailed")));
});

test("return: the requester is emailed the note, and the request is theirs again", async () => {
  const { ctx, applied, sent } = fakeCtx();
  assert.equal(await returnOf(ctx, { ...waiting, status: ExpenseStatus.InReview }, budgetOf(10000, []), "Needs a second quote."), true);
  const set = applied[0].set;
  assert.equal(set.status, ExpenseStatus.Returned);
  assert.equal(set.decisionNote, "Needs a second quote.");
  assert.equal(applied[0].opts?.final, undefined, "a return is ordinary: it can be undone");
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /^Returned: Hockey · Smudging Honorarium$/);
  assert.ok(sent[0].html.includes("Needs a second quote."));
});
