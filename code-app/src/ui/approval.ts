/** The spending approval route, shared by the PM queue and a project's Spending tab:
 *
 *  1. A team member submits a request (Submitted — new intake).
 *  2. Only the designated PM (isPm) triages it against the project budget and sends the standard "FOR APPROVAL"
 *     email to the EO — directly via Outlook as the PM, or by copying/downloading an .eml draft. Marking it With EO
 *     happens automatically.
 *  3. The EO replies in the PM's mailbox. When the approval arrives, the PM records it (optionally attaching the
 *     EO's email now or later), and the requester is emailed the decision as the PM.
 *  4. Returning a request requires a note and emails the requester so they can edit and resubmit. */
import {
  SETTING, attachApprovalFile, decisionNotice, draftName, emlOf, eoUser, forApprovalEmail, isSpendingPm,
  markDrafted, recordEoApproval, returnRequest, settingOf
} from "../domain/emailApproval.ts";
import type { Budget } from "../domain/project.ts";
import type { Expense, ISODay } from "../domain/types.ts";
import { downloadBytes, showBytes } from "./files.ts";
import type { Ctx } from "./ctx.ts";

/** The EO's emailed approval the PM attaches: the file column on muse_expense. */
const APPROVAL_FILE_COLUMN = "muse_eoapproval";

/** True only for the designated PM (an Admin matching spending.pmEmail when set). Gates the PM queue and all EO actions. */
export const isPm = (ctx: Ctx): boolean => isSpendingPm(ctx.role, ctx.data.settings ?? [], ctx.me, ctx.users);

export const eoEmailOf = (ctx: Ctx) => settingOf(ctx.data.settings ?? [], SETTING.eoEmail);
export const eoNameOf = (ctx: Ctx) => { const a = eoEmailOf(ctx); return eoUser(ctx.users, a)?.name ?? a; };
const projectName = (ctx: Ctx, e: Expense) => ctx.data.projects.find((p) => p.id === e.projectId)?.name ?? "Project";

/** Who to tell about a decision: the member who submitted the request, or its owner. */
export const requesterOf = (ctx: Ctx, e: Expense) =>
  ctx.users.find((u) => u.id === e.requestedById) ?? ctx.users.find((u) => u.name === e.assignee);

/* ------------------------------------------------------- step 2: send or draft the EO email */

/** The "FOR APPROVAL" email for this request: from the signed-in PM, to the EO. */
export async function forApprovalDraft(ctx: Ctx, e: Expense, note?: string) {
  const eo = eoEmailOf(ctx);
  if (!eo) throw new Error("Set the EO's email address in Settings first.");
  const pm = ctx.users.find((u) => u.id === ctx.me.id);
  return forApprovalEmail({
    expense: e, project: projectName(ctx, e), users: ctx.users, submittedOn: e.submittedOn,
    eoEmail: eo, note, dev: await ctx.source.mail?.dev().catch(() => false) ?? false,
    pm: { name: ctx.user ?? pm?.name, email: pm?.email }
  });
}

async function markSentToEo(ctx: Ctx, e: Expense, successToast: string): Promise<boolean> {
  const out = markDrafted(e, new Date().toISOString());
  if (!out.patches.length) {
    ctx.toast(successToast, "success");
    return true;
  }
  const ok = await new Promise<boolean>((resolve) =>
    ctx.apply(`${e.name}: sent to EO`, out, "admin", { onDone: resolve }));
  if (ok) ctx.toast(successToast, "success");
  else ctx.toast(`${e.name} wasn't marked Pending: it couldn't be saved. Try again once it saves.`, "error");
  return ok;
}

/** Send the "FOR APPROVAL" email directly to the EO from the PM's own Outlook mailbox, and mark the request With EO. */
export async function sendEoEmail(ctx: Ctx, e: Expense, note?: string): Promise<boolean> {
  if (!isPm(ctx)) { ctx.toast("Only the PM can send EO approval emails.", "warning"); return false; }
  if (!ctx.source.mail) { ctx.toast("Outlook isn't connected — copy or download the .eml instead.", "error"); return false; }
  let m: Awaited<ReturnType<typeof forApprovalDraft>>;
  try {
    m = await forApprovalDraft(ctx, e, note);
  } catch (err) {
    ctx.toast(`${e.name} wasn't sent. ${(err as Error).message}`, "error");
    return false;
  }
  try {
    await ctx.source.mail.send({ to: m.to, subject: m.subject, html: m.html, label: "Protected A" });
  } catch (err) {
    ctx.toast(`Couldn't send to ${eoNameOf(ctx)}: ${(err as Error).message}`, "error");
    return false;
  }
  return markSentToEo(ctx, e, `Sent to ${eoNameOf(ctx)} from your Outlook.`);
}

/** Download the EO email as an .eml (opens in Outlook, ready to send), and mark the request With EO. */
export async function draftEoEmail(ctx: Ctx, e: Expense, note?: string): Promise<boolean> {
  if (!isPm(ctx)) { ctx.toast("Only the PM can draft EO approval emails.", "warning"); return false; }
  let m: Awaited<ReturnType<typeof forApprovalDraft>>;
  try {
    m = await forApprovalDraft(ctx, e, note);
  } catch (err) {
    ctx.toast(`${e.name} wasn't drafted. ${(err as Error).message}`, "error");
    return false;
  }
  downloadBytes(emlOf(m), draftName(e, projectName(ctx, e)), "message/rfc822");
  return markSentToEo(ctx, e, `Draft downloaded — send it to ${eoNameOf(ctx)} from Outlook.`);
}

/** Copy the EO approval email (rich HTML when supported, plain text fallback) to the clipboard and mark With EO. */
export async function copyEoEmail(ctx: Ctx, e: Expense, note?: string): Promise<boolean> {
  if (!isPm(ctx)) { ctx.toast("Only the PM can copy EO approval emails.", "warning"); return false; }
  let m: Awaited<ReturnType<typeof forApprovalDraft>>;
  try {
    m = await forApprovalDraft(ctx, e, note);
  } catch (err) {
    ctx.toast(`${e.name} wasn't copied. ${(err as Error).message}`, "error");
    return false;
  }
  const plain = `To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}`;
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard) throw new Error("Clipboard unavailable");
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([m.html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" })
        })
      ]);
    } else if (navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(plain);
    } else {
      throw new Error("Clipboard unavailable");
    }
  } catch {
    ctx.toast("Couldn't copy to clipboard — download the .eml file instead.", "error");
    return false;
  }
  return markSentToEo(ctx, e, `Copied EO email — paste and send it to ${eoNameOf(ctx)} in Outlook.`);
}

/* ------------------------------------------- step 4: the PM records the EO's decision */

/** What the PM adds when approving: optional EO approval attachment (PDF, .eml, or .msg), approval date,
 *  budget reference, and note. */
export interface EoApprovalExtras { approvedDate?: ISODay; budgetReference?: string; note?: string; file?: File }

/** Approve, recording the EO's emailed approval: attaches the file first if provided, records the decision,
 *  and emails the requester. */
export async function approveEo(ctx: Ctx, e: Expense, budget: Budget, extras: EoApprovalExtras): Promise<boolean> {
  if (!isPm(ctx)) { ctx.toast("Only the PM can record EO approvals.", "warning"); return false; }
  const name = extras.file?.name;
  if (extras.file && name) {
    const files = ctx.source.adapter.saveFile;
    if (!files) { ctx.toast("This app can't keep files: the EO's approval can't be attached.", "error"); return false; }
    const bytes = new Uint8Array(await extras.file.arrayBuffer());
    try {
      await files("expenses", e.id, APPROVAL_FILE_COLUMN, name, bytes);
    } catch (err) {
      ctx.toast(`${e.name}: the EO's approval wasn't attached. ${(err as Error).message}`, "error");
      return false;
    }
  }
  const out = recordEoApproval(e, budget, {
    eo: eoUser(ctx.users, eoEmailOf(ctx)), recordedBy: ctx.user ?? "PM", now: new Date().toISOString(),
    approvedDate: extras.approvedDate, approvalFileName: name, budgetReference: extras.budgetReference, note: extras.note
  });
  if (!out.ok) { ctx.toast(out.reason, "warning"); return false; }
  const approved = { ...e, ...(out.patches[0].set as Partial<Expense>) };
  ctx.apply(`${e.name}: approved by ${approved.decisionBy}`, out, "admin", { final: true, unchecked: !!name });
  await notifyRequester(ctx, approved, { approved: true, budgetReference: extras.budgetReference, note: extras.note });
  return true;
}

/** Attach or replace the EO's approval email on an already-approved request. */
export async function attachEoApproval(ctx: Ctx, e: Expense, file: File): Promise<boolean> {
  if (!isPm(ctx)) { ctx.toast("Only the PM can attach EO approvals.", "warning"); return false; }
  const files = ctx.source.adapter.saveFile;
  if (!files) { ctx.toast("This app can't keep files.", "error"); return false; }
  const out = attachApprovalFile(e, file.name);
  if (!out.ok) { ctx.toast(out.reason, "warning"); return false; }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await files("expenses", e.id, APPROVAL_FILE_COLUMN, file.name, bytes);
  } catch (err) {
    ctx.toast(`Couldn't attach ${file.name}: ${(err as Error).message}`, "error");
    return false;
  }
  ctx.apply(`${e.name}: EO approval attached`, out, "admin", { final: true, unchecked: true });
  return true;
}

/** Return a request to its requester, with the reason why; the requester is emailed the decision. */
export async function returnOf(ctx: Ctx, e: Expense, budget: Budget, note?: string): Promise<boolean> {
  if (!isPm(ctx)) { ctx.toast("Only the PM can return spending requests.", "warning"); return false; }
  const out = returnRequest(e, budget, { by: ctx.user ?? "PM", at: new Date().toISOString(), note });
  if (!out.ok) { ctx.toast(out.reason, "warning"); return false; }
  const returned = { ...e, ...(out.patches[0].set as Partial<Expense>) };
  ctx.apply(`${e.name}: returned`, out, "admin");
  await notifyRequester(ctx, returned, { approved: false, note });
  return true;
}

/** Short file-format label for the attached EO approval button. */
export function approvalFileExt(name: string): ".eml" | ".msg" | "PDF" {
  const lower = name.toLowerCase();
  return lower.endsWith(".eml") ? ".eml" : lower.endsWith(".msg") ? ".msg" : "PDF";
}

/** Open the attached EO approval file in a new tab (or download if blocked). */
export async function viewApproval(ctx: Ctx, e: Expense): Promise<void> {
  const name = e.approvalFileName ?? `EO approval - ${e.name}.pdf`;
  const win = typeof window !== "undefined" ? window.open("", "_blank") : null;
  try {
    const bytes = await ctx.source.adapter.readFile?.("expenses", e.id, APPROVAL_FILE_COLUMN);
    if (!bytes?.length) throw new Error("The EO's approval isn't saved on this request.");
    const lower = name.toLowerCase();
    const mime = lower.endsWith(".eml") ? "message/rfc822"
      : lower.endsWith(".msg") ? "application/vnd.ms-outlook"
      : "application/pdf";
    showBytes(win, bytes, name, mime);
  } catch (err) {
    win?.close();
    ctx.toast(`Couldn't open the EO's approval: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}

/* --------------------------------------------------------- the requester's decision email */

/** Email the requester their request's decision, as the signed-in PM. Best-effort: the decision stands even when
 *  the email can't go. */
async function notifyRequester(ctx: Ctx, e: Expense, d: { approved: boolean; budgetReference?: string; note?: string }): Promise<void> {
  const m = decisionNotice(e, projectName(ctx, e), requesterOf(ctx, e), {
    approved: d.approved, by: ctx.user ?? "PM", note: d.note, budgetReference: d.budgetReference,
    appUrl: settingOf(ctx.data.settings ?? [], SETTING.appUrl)
  });
  if (!m) return;
  if (!ctx.source.mail) return;
  try {
    await ctx.source.mail.send({ to: m.to, subject: m.subject, html: m.html, label: "Protected A" });
  } catch (err) {
    ctx.toast(`${e.name}'s requester wasn't emailed. ${(err as Error).message}`, "warning");
  }
}
