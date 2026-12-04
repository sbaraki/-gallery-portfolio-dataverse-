/** The spending approval route, shared by the Portfolio queue and a project's Spending tab
 *  (docs/app-strategy.md, "Spending approval: PM drafts the email, EO approves by email"):
 *
 *  1. A member submits a request (Submitted — new intake).
 *  2. The PM vets it against the project budget, then prepares the standard "FOR APPROVAL" email at the push of a
 *     button (copy to clipboard or download as an .eml for Outlook), addressed to the EO, and the PM sends it
 *     themselves. When marked sent, the request is With EO from that moment.
 *  3. The EO's reply arrives in the PM's mailbox; nothing is parsed. When the approval arrives, the PM approves the
 *     request in the app, optionally attaching the EO's email (PDF, .eml, or .msg) as the record.
 *  4. Either way — approve or return — the requester is emailed the decision as the signed-in PM. */
import { ExpenseStatus } from "../domain/choices.ts";
import { SETTING, decisionNotice, draftName, emlOf, forApprovalEmail, eoUser, markDrafted, recordEoApproval, returnRequest, settingOf } from "../domain/emailApproval.ts";
import { applyApproval, type ApprovalAction, type Budget, type DecisionLog } from "../domain/project.ts";
import type { Expense } from "../domain/types.ts";
import { downloadBytes, showBytes } from "./files.ts";
import type { Ctx } from "./ctx.ts";

/** The EO's emailed approval the PM attaches: the file column on muse_expense. */
const APPROVAL_FILE_COLUMN = "muse_eoapproval";

/** The signed-in admin's decision, stamped now. */
export const approvalLog = (ctx: Ctx, extras?: DecisionLog): DecisionLog => ({
  today: ctx.today, by: ctx.user ?? "Admin", byId: ctx.me.id, at: new Date().toISOString(), ...extras
});

export const eoEmailOf = (ctx: Ctx) => settingOf(ctx.data.settings ?? [], SETTING.eoEmail);
export const eoNameOf = (ctx: Ctx) => { const a = eoEmailOf(ctx); return eoUser(ctx.users, a)?.name ?? a; };
const projectName = (ctx: Ctx, e: Expense) => ctx.data.projects.find((p) => p.id === e.projectId)?.name ?? "Project";

/* ------------------------------------------------------- step 2: draft the EO email */

/** The "FOR APPROVAL" draft this request would open: from the signed-in PM, to the EO. */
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

/** Mark a request With EO after the PM copies or downloads the draft, when requested. */
async function finishEoDraft(
  ctx: Ctx,
  e: Expense,
  markWithEo: boolean,
  markedToast: string,
  keptSubmittedToast: string,
  otherToast: string
): Promise<boolean> {
  if (!markWithEo) {
    ctx.toast(e.status === ExpenseStatus.Submitted ? keptSubmittedToast : otherToast, "success");
    return true;
  }
  const out = markDrafted(e, new Date().toISOString());
  if (!out.patches.length) {
    ctx.toast(markedToast, "success");
    return true;
  }
  const ok = await new Promise<boolean>((resolve) =>
    ctx.apply(`${e.name}: EO approval email drafted`, out, "admin", { onDone: resolve }));
  if (ok) ctx.toast(markedToast, "success");
  else ctx.toast(`${e.name} wasn't marked With EO: it couldn't be saved. Try again once it saves.`, "error");
  return ok;
}

/** Draft the EO email: download the .eml (it opens in Outlook, ready to send), and optionally mark the request With EO.
 *  The download can't half-fail; if the mark doesn't save, the draft is in hand and the button can be pressed again. */
export async function draftEoEmail(ctx: Ctx, e: Expense, note?: string, markWithEo = true): Promise<boolean> {
  let m: Awaited<ReturnType<typeof forApprovalDraft>>;
  try {
    m = await forApprovalDraft(ctx, e, note);
  } catch (err) {
    ctx.toast(`${e.name} wasn't drafted. ${(err as Error).message}`, "error");
    return false;
  }
  downloadBytes(emlOf(m), draftName(e, projectName(ctx, e)), "message/rfc822");
  return finishEoDraft(
    ctx,
    e,
    markWithEo,
    `Draft downloaded — send it to ${eoNameOf(ctx)} from Outlook.`,
    "Draft downloaded (status kept as Submitted).",
    "Draft downloaded."
  );
}

/** Copy the EO approval email as formatted plain text to the clipboard (works reliably in New Outlook & Outlook Web),
 *  and optionally mark the request With EO. */
export async function copyEoEmail(ctx: Ctx, e: Expense, note?: string, markWithEo = true): Promise<boolean> {
  let m: Awaited<ReturnType<typeof forApprovalDraft>>;
  try {
    m = await forApprovalDraft(ctx, e, note);
  } catch (err) {
    ctx.toast(`${e.name} wasn't copied. ${(err as Error).message}`, "error");
    return false;
  }
  const text = `To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}`;
  try {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      throw new Error("Clipboard unavailable");
    }
    await navigator.clipboard.writeText(text);
  } catch {
    ctx.toast("Couldn't copy to clipboard — download the .eml file instead.", "error");
    return false;
  }
  return finishEoDraft(
    ctx,
    e,
    markWithEo,
    `Copied EO email to clipboard — paste and send it to ${eoNameOf(ctx)} in Outlook.`,
    "Copied EO email to clipboard (status kept as Submitted).",
    "Copied EO email to clipboard."
  );
}

/* ------------------------------------------- step 4: the PM records the EO's decision */

/** What the PM adds when approving: the EO's approval email attached (optional — PDF, .eml, or .msg), and its
 *  budget coding and a note when the EO gave them. */
export interface EoApprovalExtras { budgetReference?: string; note?: string; file?: File }

/** Approve, recording the EO's emailed approval: when an attachment is provided it is saved on the request first, then
 *  the decision (approved, by the EO, recorded by the PM), then the requester is emailed. The email failing never
 *  unravels the decision — it is said out loud instead. */
export async function approveEo(ctx: Ctx, e: Expense, budget: Budget, extras: EoApprovalExtras): Promise<boolean> {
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
    approvalFileName: name, budgetReference: extras.budgetReference, note: extras.note
  });
  if (!out.ok) { ctx.toast(out.reason, "warning"); return false; }
  const approved = { ...e, ...(out.patches[0].set as Partial<Expense>) };
  ctx.apply(`${e.name}: approved by ${approved.decisionBy}`, out, "admin", { final: true });
  await notifyRequester(ctx, approved, { approved: true, budgetReference: extras.budgetReference, note: extras.note });
  return true;
}

/** Return a request to its requester, with the reason why; the requester is emailed the decision. */
export async function returnOf(ctx: Ctx, e: Expense, budget: Budget, note?: string): Promise<boolean> {
  const out = returnRequest(e, budget, { by: ctx.user ?? "PM", at: new Date().toISOString(), note });
  if (!out.ok) { ctx.toast(out.reason, "warning"); return false; }
  const returned = { ...e, ...(out.patches[0].set as Partial<Expense>) };
  ctx.apply(`${e.name}: returned`, out, "admin");
  await notifyRequester(ctx, returned, { approved: false, note });
  return true;
}

/** Short file-format label for the attached EO approval button/menu item. */
export function approvalFileExt(name: string): ".eml" | ".msg" | "PDF" {
  const lower = name.toLowerCase();
  return lower.endsWith(".eml") ? ".eml" : lower.endsWith(".msg") ? ".msg" : "PDF";
}

/** The EO's approval the PM attached, as the request's record: shown in a tab, or handed over if the tab was blocked. */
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

/** Who to tell about a decision: the member who submitted the request, or its owner. */
const requesterOf = (ctx: Ctx, e: Expense) =>
  ctx.users.find((u) => u.id === e.requestedById) ?? ctx.users.find((u) => u.name === e.assignee);

/** Email the requester their request's decision, as the signed-in PM. Best-effort: the decision stands even when
 *  the email can't go (sample mode has no requester to reach, or Outlook was busy); that is said out loud. */
async function notifyRequester(ctx: Ctx, e: Expense, d: { approved: boolean; budgetReference?: string; note?: string }): Promise<void> {
  const m = decisionNotice(e, projectName(ctx, e), requesterOf(ctx, e), {
    approved: d.approved, by: ctx.user ?? "PM", note: d.note, budgetReference: d.budgetReference,
    appUrl: settingOf(ctx.data.settings ?? [], SETTING.appUrl)
  });
  // No notice: the requester can't be reached by email — they see the decision in the app.
  if (!m) return;
  if (!ctx.source.mail) return; // sample mode: nothing leaves the browser
  try {
    await ctx.source.mail.send({ to: m.to, subject: m.subject, html: m.html, label: "Protected A" });
  } catch (err) {
    ctx.toast(`${e.name}'s requester wasn't emailed. ${(err as Error).message}`, "warning");
  }
}

/* ------------------------------------------------------------ one-click decisions from menus */

/** Apply an approval action that needs no dialog (Reopen; Return without a note) — the dialogs own Draft and
 *  Approve, which have their own inputs. */
export function quickAction(ctx: Ctx, e: Expense, a: ApprovalAction, budget: Budget, note?: string) {
  if (a.key === "approve" || a.key === "draft") return false; // dialogs own these
  if (a.key === "return") { void returnOf(ctx, e, budget, note); return true; }
  const out = applyApproval(e, a, budget, approvalLog(ctx));
  if (out.ok) ctx.apply(`${e.name}: ${a.label}`, out, "admin");
  return true;
}
