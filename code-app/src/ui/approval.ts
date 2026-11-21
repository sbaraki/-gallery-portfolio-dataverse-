/** Approving a request, its approval record, and downloading it. Shared by the Portfolio queue and a project's
 *  Spending tab.
 *
 *  Live, an approval is final (no undo: its record goes to the shared mailbox) and runs three steps:
 *  1. the decision is saved, with the record status Pending;
 *  2. the PDF is rendered and saved on the request (Saved);
 *  3. it is emailed as the approver to the shared mailbox, with the CCs, the PDF attached (Emailed).
 *  A step that fails leaves the status where it got to, and Try again resumes there (domain nextRecordStep). */
import { APPROVALS_INBOX, buildApprovalRecord, emailHtml, emailSubject, nextRecordStep, resolveCc, type ApprovalRecord } from "../domain/approvalRecord.ts";
import { ApprovalRecordStatus } from "../domain/choices.ts";
import {
  buildChainRecord, eoMessages, eoUser, forApprovalEmail, markSent, matchReplies, recordEoApproval, requestRef, routeOf,
  SETTING, settingOf, spenderEmail, spenderEmailHtml, type ChainRecord, type MailSummary
} from "../domain/emailApproval.ts";
import { parseEml } from "../domain/eml.ts";
import { applyApproval, type ApprovalAction, type ApprovalRoute, type Budget, type DecisionLog } from "../domain/project.ts";
import type { Expense } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import type { ApprovalExtras } from "./forms.tsx";

const FILE_COLUMN = "muse_approvalrecord";
/** The EO's reply as exported from Outlook: the original the PDF is drawn from. */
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

/** Emailed when an EO address is set and this environment can send, read and keep mail records. */
export const routeFor = (ctx: Ctx): ApprovalRoute =>
  routeOf(ctx.data.settings ?? [], keepsRecords(ctx) && !!ctx.source.mail?.search && ctx.source.adapter.hasField?.("expenses", "eoReplyId") === true);
export const eoEmailOf = (ctx: Ctx) => settingOf(ctx.data.settings ?? [], SETTING.eoEmail);
export const eoNameOf = (ctx: Ctx) => { const a = eoEmailOf(ctx); return eoUser(ctx.users, a)?.name ?? a; };
const projectName = (ctx: Ctx, e: Expense) => ctx.data.projects.find((p) => p.id === e.projectId)?.name ?? "Project";

/** The FOR APPROVAL email this request would send. */
export async function forApproval(ctx: Ctx, e: Expense, note?: string) {
  const eo = eoEmailOf(ctx);
  if (!eo || !ctx.source.mail) throw new Error("Set the EO's email address in Settings first.");
  return forApprovalEmail({ expense: e, project: projectName(ctx, e), users: ctx.users, submittedOn: e.submittedOn, eoEmail: eo, note, dev: await ctx.source.mail.dev() });
}

/** Step 2: email the EO as the PM, then mark the request With EO. Nothing changes if the email didn't go. */
export async function sendToEo(ctx: Ctx, e: Expense, note?: string): Promise<boolean> {
  try {
    const m = await forApproval(ctx, e, note);
    await ctx.source.mail!.send({ to: m.to, cc: m.cc, subject: m.subject, html: m.html, label: "Protected A" });
  } catch (err) {
    ctx.toast(`${e.name} wasn't sent to the EO. ${(err as Error).message}`, "error");
    return false;
  }
  ctx.apply(`${e.name}: sent to ${eoNameOf(ctx)}`, markSent(e, new Date().toISOString()), "admin", { final: true });
  return true;
}

/** Step 4: the EO's replies to this request, newest first. */
export async function findReplies(ctx: Ctx, e: Expense): Promise<MailSummary[]> {
  const eo = eoEmailOf(ctx), mail = ctx.source.mail;
  if (!eo || !mail?.search) return [];
  const ref = requestRef(e);
  return matchReplies(await mail.search({ search: ref, from: eo, top: 25 }), { ref, eoEmail: eo, sentAt: e.sentToEoAt });
}

/** The fallback: any recent email from the EO since the request went, for "Pick the reply". */
export async function eoInbox(ctx: Ctx, e: Expense): Promise<MailSummary[]> {
  const eo = eoEmailOf(ctx), mail = ctx.source.mail;
  if (!eo || !mail?.search) return [];
  return eoMessages(await mail.search({ from: eo, top: 50 }), { eoEmail: eo, sentAt: e.sentToEoAt });
}

/** Step 5: the PM records the EO's emailed approval. Final, then the real chain is kept (step 6). */
export function recordApproval(ctx: Ctx, e: Expense, budget: Budget, reply: MailSummary, extras?: { budgetReference?: string; note?: string }) {
  const out = recordEoApproval(e, budget, { reply, eo: eoUser(ctx.users, eoEmailOf(ctx)), recordedBy: ctx.user ?? "PM", ...extras });
  if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
  Object.assign(out.patches[0].set, { recordStatus: ApprovalRecordStatus.Pending });
  const approved = { ...e, ...(out.patches[0].set as Partial<Expense>) };
  ctx.apply(`${e.name}: approved by ${approved.decisionBy}`, out, "admin", { final: true, onDone: (ok) => { if (ok) void runRecord(ctx, approved); } });
}

const chainOf = (ctx: Ctx, e: Expense, eml: Uint8Array): ChainRecord =>
  buildChainRecord({ expense: e, project: projectName(ctx, e), users: ctx.users, submittedOn: e.submittedOn, email: parseEml(eml), mailbox: e.recordedBy ?? ctx.user ?? "" });
const renderChain = async (r: ChainRecord) => (await import("./approvalPdf.ts")).chainPdf(r, new Date().toISOString());

/** Step 6 for an emailed approval: export the EO's reply (.eml), keep it, draw the PDF from it and keep that, then send
 *  the PDF to the spender, CC the shared mailbox. Same statuses and Try again as the direct route. */
async function runChainRecord(ctx: Ctx, e: Expense): Promise<void> {
  const mail = ctx.source.mail!, files = ctx.source.adapter;
  let step = nextRecordStep(e.recordStatus);
  if (!step) return;
  let current = e, pdf: Uint8Array | undefined, chain: ChainRecord | undefined;
  if (step === "save") {
    try {
      const eml = await mail.exportEml(e.eoReplyId!);
      chain = chainOf(ctx, e, eml);
      await files.saveFile!("expenses", e.id, EML_COLUMN, chain.emlName, eml);
      pdf = await renderChain(chain);
      await files.saveFile!("expenses", e.id, FILE_COLUMN, chain.fileName, pdf);
    } catch (err) {
      ctx.toast(`${e.name}: the approval email wasn't saved from Outlook. ${(err as Error).message} Use Try again on the request.`, "error");
      return;
    }
    await stamp(ctx, current, { recordStatus: ApprovalRecordStatus.Saved });
    current = { ...current, recordStatus: ApprovalRecordStatus.Saved };
    step = "email";
  }
  try {
    if (!chain) {
      const eml = await files.readFile?.("expenses", e.id, EML_COLUMN);
      if (!eml) throw new Error("The saved email couldn't be read.");
      chain = chainOf(ctx, e, eml);
    }
    pdf ??= await files.readFile?.("expenses", e.id, FILE_COLUMN) ?? await renderChain(chain);
    const to = spenderEmail(e, ctx.users);
    const dev = await mail.dev();
    await mail.send({ to: to ?? APPROVALS_INBOX, cc: to ? [APPROVALS_INBOX] : [], subject: (dev ? "[DEV] " : "") + chain.subject, html: spenderEmailHtml(chain, current), attachment: { name: chain.fileName, bytes: pdf }, label: "Protected A" });
    if (!to) ctx.toast(`${e.name}: the owner has no email in the directory, so the record went to ${APPROVALS_INBOX} only.`, "warning");
  } catch (err) {
    await stamp(ctx, current, { recordStatus: ApprovalRecordStatus.Failed });
    ctx.toast(`${e.name}: recorded, but the record wasn't emailed to the owner. ${(err as Error).message} Use Try again on the request.`, "error");
    return;
  }
  await stamp(ctx, current, { recordStatus: ApprovalRecordStatus.Emailed, recordSentAt: new Date().toISOString() });
  ctx.toast(`Approval record for ${e.name} saved and emailed to ${e.assignee ?? "the owner"}.`, "success");
}

/** The saved .eml, as a download (it opens in Outlook as the original message). */
export async function downloadEml(ctx: Ctx, e: Expense): Promise<void> {
  try {
    const eml = await ctx.source.adapter.readFile?.("expenses", e.id, EML_COLUMN);
    if (!eml) throw new Error("No email is saved on this request yet.");
    const { downloadPdf } = await import("./approvalPdf.ts");
    downloadPdf(eml, chainOf(ctx, e, eml).emlName, "message/rfc822");
  } catch (err) {
    ctx.toast(`Couldn't open the approval email: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

/** Run what's left of the record: save the PDF, then email it. Safe to call again after a failure. */
export async function runRecord(ctx: Ctx, e: Expense): Promise<void> {
  const mail = ctx.source.mail, files = ctx.source.adapter;
  if (!mail || !files.saveFile) return;
  if (e.eoReplyId) return runChainRecord(ctx, e);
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

/** Show the record in a new tab: the saved PDF when the request has one, otherwise drawn from the approval as recorded. */
export async function downloadRecord(ctx: Ctx, e: Expense): Promise<void> {
  // Open the tab now, while the click still counts, then fill it once the PDF is read.
  const win = typeof window !== "undefined" ? window.open("", "_blank") : null;
  try {
    const saved = e.recordStatus !== undefined && nextRecordStep(e.recordStatus) !== "save"
      ? await ctx.source.adapter.readFile?.("expenses", e.id, FILE_COLUMN).catch(() => undefined) : undefined;
    const { showPdf } = await import("./approvalPdf.ts");
    if (e.eoReplyId) {
      // An emailed approval's record is the EO's real email: drawn from the saved .eml, never rebuilt from fields.
      const eml = await ctx.source.adapter.readFile?.("expenses", e.id, EML_COLUMN).catch(() => undefined);
      if (!saved && !eml) throw new Error("The EO's email hasn't been saved on this request yet. Use Try again.");
      const chain = chainOf(ctx, e, eml ?? new Uint8Array());
      showPdf(win, saved ?? await renderChain(chain), chain.fileName);
      return;
    }
    const r = record(ctx, e);
    showPdf(win, saved ?? await render(r), r.fileName);
  } catch (err) {
    win?.close();
    ctx.toast(`Couldn't open the approval record: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}
