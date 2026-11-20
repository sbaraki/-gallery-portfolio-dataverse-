/** Approving a request and downloading its approval record, shared by the Portfolio queue and a project's Spending tab. */
import { buildApprovalRecord } from "../domain/approvalRecord.ts";
import type { DecisionLog } from "../domain/project.ts";
import type { Expense } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import type { ApprovalExtras } from "./forms.tsx";

/** The signed-in admin's decision, stamped now. */
export const approvalLog = (ctx: Ctx, extras?: ApprovalExtras): DecisionLog => ({
  today: ctx.today, by: ctx.user ?? "Admin", byId: ctx.me.id, at: new Date().toISOString(), ...extras
});

/** Build the record from the request as it stands and download it as a PDF. */
export async function downloadRecord(ctx: Ctx, e: Expense): Promise<void> {
  const project = ctx.data.projects.find((p) => p.id === e.projectId)?.name ?? "Project";
  try {
    const record = buildApprovalRecord({ expense: e, project, users: ctx.users, submittedOn: e.submittedOn });
    const { downloadApprovalPdf } = await import("./approvalPdf.ts");
    await downloadApprovalPdf(record);
  } catch (err) {
    ctx.toast(`Couldn't make the approval record: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
}
