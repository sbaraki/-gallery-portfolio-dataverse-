/** The emailed route's two steps as dialogs, shared by a project's Spending tab and the Portfolio queue:
 *  Send to EO, and Approve once the EO has replied. docs/app-strategy.md, "Spending approval". */
import { useState, type ReactNode } from "react";
import { loggedReply } from "../domain/emailApproval.ts";
import type { ApprovalAction, Budget } from "../domain/project.ts";
import type { Expense } from "../domain/types.ts";
import { eoEmailOf, eoNameOf, forApproval, recordApproval, sendToEo } from "./approval.ts";
import { approveImpact } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { RecordApprovalDialog, SendToEoDialog } from "./forms.tsx";

/** start() opens the dialog for a "send" or "record" action and says whether it did. */
export function useEmailRoute(ctx: Ctx): { start(e: Expense, a: ApprovalAction, b: Budget): boolean; dialogs: ReactNode } {
  const [sending, setSending] = useState<{ expense: Expense; budget: Budget; from: string; subject: string; cc: string[] }>();
  const [recording, setRecording] = useState<{ expense: Expense; budget: Budget }>();
  const start = (e: Expense, a: ApprovalAction, b: Budget) => {
    if (a.key === "send") {
      void forApproval(ctx, e).then((m) => setSending({ expense: e, budget: b, from: m.from, subject: m.subject, cc: m.cc }), (err: Error) => ctx.toast(err.message, "error"));
      return true;
    }
    if (a.key === "record") { setRecording({ expense: e, budget: b }); return true; }
    return false;
  };
  const dialogs = (
    <>
      {sending && (
        <SendToEoDialog expense={sending.expense} from={sending.from} eo={`${eoNameOf(ctx)} <${eoEmailOf(ctx)}>`} cc={sending.cc} subject={sending.subject}
          impact={approveImpact(sending.expense.amount ?? 0, sending.budget.remaining, sending.budget.budget)}
          over={(sending.expense.amount ?? 0) > sending.budget.remaining}
          onCancel={() => setSending(undefined)}
          onSend={async (note) => { const ok = await sendToEo(ctx, sending.expense, note); if (ok) setSending(undefined); return ok; }} />
      )}
      {recording && (
        <RecordApprovalDialog expense={recording.expense} eoName={eoNameOf(ctx) ?? "the EO"} reply={loggedReply(recording.expense)}
          onCancel={() => setRecording(undefined)}
          onRecord={(x) => { recordApproval(ctx, recording.expense, recording.budget, x); setRecording(undefined); }} />
      )}
    </>
  );
  return { start, dialogs };
}
