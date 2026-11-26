/** Approving a request, its approval record, and downloading it. Shared by the Portfolio queue and a project's
 *  Spending tab.
 *
 *  Direct route (no EO set): an approval is final and runs three steps:
 *  1. the decision is saved, with the record status Pending;
 *  2. the PDF is rendered and saved on the request (Saved);
 *  3. it is emailed as the approver to the shared mailbox, with the CCs, the PDF attached (Emailed).
 *  A step that fails leaves the status where it got to, and Try again resumes there (domain nextRecordStep).
 *
 *  Emailed route (an EO is set): Send to EO emails the EO from the shared mailbox; the EO reply flow logs the reply on
 *  the request with the email itself (.eml); the PM approves or returns it. The saved email is the record. */
import { APPROVALS_INBOX, buildApprovalRecord, emailHtml, emailSubject, nextRecordStep, resolveCc, type ApprovalRecord } from "../domain/approvalRecord.ts";
import { ApprovalRecordStatus } from "../domain/choices.ts";
import { emlName, eoUser, forApprovalEmail, markSent, recordEoApproval, routeOf, SETTING, settingOf } from "../domain/emailApproval.ts";
import { applyApproval, type ApprovalAction, type ApprovalRoute, type Budget, type DecisionLog } from "../domain/project.ts";
import type { Expense } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import type { ApprovalExtras } from "./forms.tsx";

const FILE_COLUMN = "muse_approvalrecord";
/** The EO's reply as the flow saved it from the shared mailbox (.eml): the emailed route's record. */
const EML_COLUMN = "muse_approvalemail";

/** The signed-in admin's decision, stamped now. */
export const approvalLog = (ctx: Ctx, extras?: ApprovalExtras): DecisionLog => ({
  today: ctx.today, by: ctx.user ?? "Admin", byId: ctx.me.id, at: new Date().toISOString(), ...extras
});

/** Does this environment keep and email approval records? Live, with the record columns deployed. */
export const keepsRecords = (ctx: Ctx) =>
  !!ctx.source.mail && !!ctx.source.adapter.saveFile && ctx.source.adapter.hasField?.("expenses", "recordStatus") === true;

const record = (ctx: Ctx, e: Expense): ApprovalRecord =>
  buildApprovalRecord({ expense: e, project: ctx.data.projects.find((p) => p.id === e.projectId)?.name ?? "Project", users: ctx.users, submittedOn: e.submittedOn });

const render = async (r: ApprovalRecord) => (await import("./approvalPdf.ts")).approvalPdf(r, new Date().toISOString());

/** Save bookkeeping on the request: no toast, no undo. Resolves when it reached the server. */
const stamp = (ctx: Ctx, e: Expense, set: Partial<Expense>) => new Promise<boolean>((resolve) => {
  const prev = Object.fromEntries(Object.keys(set).map((k) => [k, (e as unknown as Record<string, unknown>)[k]]));
  ctx.apply("Approval record", { ok: true, patches: [{ collection: "expenses", id: e.id, set, prev }], creates: [], summary: [] }, "admin", { final: true, quiet: true, unchecked: true, onDone: resolve });
});

/** Approve with the extras from the dialog. Live: final, then the record steps run. */
export function approve(ctx: Ctx, e: Expense, action: ApprovalAction, budget: Budget, extras?: ApprovalExtras) {
  const out = applyApproval(e, action, budget, approvalLog(ctx, extras));
  if (!out.ok) return;
  const live = keepsRecords(ctx);
  if (live) Object.assign(out.patches[0].set, { recordStatus: ApprovalRecordStatus.Pending });
  const approved = { ...e, ...(out.patches[0].set as Partial<Expense>) };
  ctx.apply(`${e.name}: ${action.label}`, out, "admin", {
    final: live,
    onDone: (ok) => { if (ok && live) void runRecord(ctx, approved); }
  });
}

/* ------------------------------------------------------------- the emailed route (domain/emailApproval.ts) */

/** Emailed when an EO address is set and this environment can send mail and has the reply columns the flow fills. */
export const routeFor = (ctx: Ctx): ApprovalRoute =>
  routeOf(ctx.data.settings ?? [], keepsRecords(ctx) && ctx.source.adapter.hasField?.("expenses", "eoReplyAt") === true);
export const eoEmailOf = (ctx: Ctx) => settingOf(ctx.data.settings ?? [], SETTING.eoEmail);
export const eoNameOf = (ctx: Ctx) => { const a = eoEmailOf(ctx); return eoUser(ctx.users, a)?.name ?? a; };
const projectName = (ctx: Ctx, e: Expense) => ctx.data.projects.find((p) => p.id === e.projectId)?.name ?? "Project";

/** The FOR APPROVAL email this request would send: from the shared mailbox, to the EO, CC the signed-in PM. */
export async function forApproval(ctx: Ctx, e: Expense, note?: string) {
  const eo = eoEmailOf(ctx);
  if (!eo || !ctx.source.mail) throw new Error("Set the EO's email address in Settings first.");
  const pm = { name: ctx.user, email: ctx.users.find((u) => u.id === ctx.me.id)?.email };
  return forApprovalEmail({ expense: e, project: projectName(ctx, e), users: ctx.users, submittedOn: e.submittedOn, eoEmail: eo, note, pm, dev: await ctx.source.mail.dev() });
}

/** Mark the request Submitted, then email the EO from the shared mailbox; if the email doesn't go, the mark is taken
 *  back. In this order a failed save never leaves an email out with the request still Open (which invites a second
 *  email to the EO): the worst case is a request marked Submitted whose email failed and whose roll-back failed too,
 *  which its "waiting N days" flag brings to light. */
export async function sendToEo(ctx: Ctx, e: Expense, note?: string): Promise<boolean> {
  let m: Awaited<ReturnType<typeof forApproval>>;
  try {
    m = await forApproval(ctx, e, note);
  } catch (err) {
    ctx.toast(`${e.name} wasn't sent to the EO. ${(err as Error).message}`, "error");
    return false;
  }
  const out = markSent(e, new Date().toISOString());
  const write = (c: typeof out) => new Promise<boolean>((resolve) =>
    ctx.apply(`${e.name}: sent to ${eoNameOf(ctx)}`, c, "admin", { final: true, quiet: true, unchecked: true, onDone: resolve }));
  if (!(await write(out))) {
    ctx.toast(`${e.name} wasn't sent to the EO: it couldn't be saved.`, "error");
    return false;
  }
  try {
    await ctx.source.mail!.send({ from: m.from, to: m.to, cc: m.cc, subject: m.subject, html: m.html, label: "Protected A" });
  } catch (err) {
    const p = out.patches[0];
    if (p) await write({ ok: true, creates: [], summary: [], patches: [{ ...p, set: p.prev, prev: p.set }] });
    ctx.toast(`${e.name} wasn't sent to the EO. ${(err as Error).message}`, "error");
    return false;
  }
  // Sample mode has no flow: its EO answers at once, logged the way the flow would log it.
  const reply = ctx.source.mail!.sampleReply?.(m);
  if (reply && out.patches[0]) {
    const sent = { ...e, ...(out.patches[0].set as Partial<Expense>) };
    const prev = Object.fromEntries(Object.keys(reply).map((k) => [k, (sent as unknown as Record<string, unknown>)[k]]));
    await write({ ok: true, creates: [], summary: [], patches: [{ collection: "expenses", id: e.id, set: reply, prev }] });
  }
  ctx.toast(`${e.name} sent to ${eoNameOf(ctx)}.`, "success");
  return true;
}

/** The PM records the EO's approval, from the logged reply (or, without one, as given some other way). Final. */
export function recordApproval(ctx: Ctx, e: Expense, budget: Budget, extras?: { budgetReference?: string; note?: string }) {
  const out = recordEoApproval(e, budget, { eo: eoUser(ctx.users, eoEmailOf(ctx)), recordedBy: ctx.user ?? "PM", now: new Date().toISOString(), ...extras });
  if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
  const approved = { ...e, ...(out.patches[0].set as Partial<Expense>) };
  ctx.apply(`${e.name}: approved by ${approved.decisionBy}`, out, "admin", { final: true });
}

/** The EO's email as the flow saved it, as a download (it opens in Outlook as the original message). */
export async function downloadEml(ctx: Ctx, e: Expense): Promise<void> {
  try {
    const eml = await ctx.source.adapter.readFile?.("expenses", e.id, EML_COLUMN);
    if (!eml?.length) throw new Error("The EO's email isn't saved on this request.");
    const { downloadPdf } = await import("./approvalPdf.ts");
    downloadPdf(eml, emlName(e, projectName(ctx, e)), "message/rfc822");
  } catch (err) {
    ctx.toast(`Couldn't open the EO's email: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

/** Run what's left of a direct approval's record: save the PDF, then email it. Safe to call again after a failure.
 *  An emailed approval has nothing to run: its record is the EO's email, saved by the flow. */
export async function runRecord(ctx: Ctx, e: Expense): Promise<void> {
  const mail = ctx.source.mail, files = ctx.source.adapter;
  if (!mail || !files.saveFile || e.eoReplyId || e.recordedBy) return;
  let step = nextRecordStep(e.recordStatus);
  if (!step) return;
  const r = record(ctx, e);
  let bytes: Uint8Array | undefined;
  let current = e;
  if (step === "save") {
    try {
      bytes = await render(r);
      await files.saveFile("expenses", e.id, FILE_COLUMN, r.fileName, bytes);
    } catch (err) {
      ctx.toast(`${e.name}: the approval record wasn't saved. ${(err as Error).message} Use Try again on the request.`, "error");
      return;
    }
    await stamp(ctx, current, { recordStatus: ApprovalRecordStatus.Saved });
    current = { ...current, recordStatus: ApprovalRecordStatus.Saved };
    step = "email";
  }
  // On a retry, attach the PDF that was saved, so the email carries the same document as the request.
  if (!bytes) bytes = await files.readFile?.("expenses", e.id, FILE_COLUMN).catch(() => undefined) ?? await render(r);
  try {
    const cc = resolveCc((e.approvalCc ?? "").split(";"), ctx.users).emails;
    await mail.send({ to: APPROVALS_INBOX, cc, subject: emailSubject(r, await mail.dev()), html: emailHtml(r), attachment: { name: r.fileName, bytes }, label: "Protected A" });
  } catch (err) {
    await stamp(ctx, current, { recordStatus: ApprovalRecordStatus.Failed });
    ctx.toast(`${e.name}: approved, but the approval email wasn't sent. ${(err as Error).message} Use Try again on the request.`, "error");
    return;
  }
  await stamp(ctx, current, { recordStatus: ApprovalRecordStatus.Emailed, recordSentAt: new Date().toISOString() });
  ctx.toast(`Approval record for ${e.name} emailed to ${APPROVALS_INBOX}.`, "success");
}

/** Is this an emailed approval (recorded by the PM from the EO's email), whose record is the email itself? */
export const emailedApproval = (e: Expense) => !!(e.recordedBy || e.eoReplyId);

/** A direct approval's record in a new tab: the saved PDF when the request has one, otherwise drawn from the approval
 *  as recorded. An emailed approval made before the flow (2026-11-21) also kept a PDF of the chain: that shows too. */
export async function downloadRecord(ctx: Ctx, e: Expense): Promise<void> {
  // Open the tab now, while the click still counts, then fill it once the PDF is read.
  const win = typeof window !== "undefined" ? window.open("", "_blank") : null;
  try {
    const saved = e.recordStatus !== undefined && nextRecordStep(e.recordStatus) !== "save"
      ? await ctx.source.adapter.readFile?.("expenses", e.id, FILE_COLUMN).catch(() => undefined) : undefined;
    const { showPdf } = await import("./approvalPdf.ts");
    if (!saved?.length && emailedApproval(e)) throw new Error("This approval's record is the EO's email: use EO's email (.eml).");
    const r = record(ctx, e);
    showPdf(win, saved?.length ? saved : await render(r), r.fileName);
  } catch (err) {
    win?.close();
    ctx.toast(`Couldn't open the approval record: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}
