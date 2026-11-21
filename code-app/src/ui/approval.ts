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
import { applyApproval, type ApprovalAction, type Budget, type DecisionLog } from "../domain/project.ts";
import type { Expense } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import type { ApprovalExtras } from "./forms.tsx";

const FILE_COLUMN = "muse_approvalrecord";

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

/** Run what's left of the record: save the PDF, then email it. Safe to call again after a failure. */
export async function runRecord(ctx: Ctx, e: Expense): Promise<void> {
  const mail = ctx.source.mail, files = ctx.source.adapter;
  if (!mail || !files.saveFile) return;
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
    const r = record(ctx, e);
    const saved = e.recordStatus !== undefined && nextRecordStep(e.recordStatus) !== "save"
      ? await ctx.source.adapter.readFile?.("expenses", e.id, FILE_COLUMN).catch(() => undefined) : undefined;
    const { showPdf } = await import("./approvalPdf.ts");
    showPdf(win, saved ?? await render(r), r.fileName);
  } catch (err) {
    win?.close();
    ctx.toast(`Couldn't open the approval record: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}
