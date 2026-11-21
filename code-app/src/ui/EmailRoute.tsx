/** The emailed route's two steps as dialogs, shared by a project's Spending tab and the Portfolio queue:
 *  Send to EO (step 2) and Record approval (step 5). docs/app-strategy.md, "Spending approval". */
import { useState, type ReactNode } from "react";
import type { ApprovalAction, Budget } from "../domain/project.ts";
import type { Expense } from "../domain/types.ts";
import { eoEmailOf, eoInbox, eoNameOf, forApproval, recordApproval, sendToEo } from "./approval.ts";
import { approveImpact } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { RecordApprovalDialog, SendToEoDialog } from "./forms.tsx";
import { forgetReplies, type ReplyState } from "./useReplies.ts";

/** start() opens the dialog for a "send" or "record" action and says whether it did. */
export function useEmailRoute(ctx: Ctx, replyOf: (id: string) => ReplyState | undefined): { start(e: Expense, a: ApprovalAction, b: Budget): boolean; dialogs: ReactNode } {
  const [sending, setSending] = useState<{ expense: Expense; budget: Budget; subject: string; cc: string[] }>();
  const [recording, setRecording] = useState<{ expense: Expense; budget: Budget }>();
  const start = (e: Expense, a: ApprovalAction, b: Budget) => {
    if (a.key === "send") {
      void forApproval(ctx, e).then((m) => setSending({ expense: e, budget: b, subject: m.subject, cc: m.cc }), (err: Error) => ctx.toast(err.message, "error"));
      return true;
    }
    if (a.key === "record") { setRecording({ expense: e, budget: b }); return true; }
    if (a.key === "return") forgetReplies(e.id);
    return false;
  };
  const found = (id: string) => { const r = replyOf(id); return r?.kind === "found" ? r.replies : []; };
  const dialogs = (
    <>
      {sending && (
        <SendToEoDialog expense={sending.expense} eo={`${eoNameOf(ctx)} <${eoEmailOf(ctx)}>`} cc={sending.cc} subject={sending.subject}
          impact={approveImpact(sending.expense.amount ?? 0, sending.budget.remaining, sending.budget.budget)}
          over={(sending.expense.amount ?? 0) > sending.budget.remaining}
          onCancel={() => setSending(undefined)}
          onSend={async (note) => { const ok = await sendToEo(ctx, sending.expense, note); if (ok) setSending(undefined); return ok; }} />
      )}
      {recording && (
        <RecordApprovalDialog expense={recording.expense} eoName={eoNameOf(ctx) ?? "the EO"} owner={recording.expense.assignee}
          found={found(recording.expense.id)} loadInbox={() => eoInbox(ctx, recording.expense)} onCancel={() => setRecording(undefined)}
          onRecord={(reply, x) => { recordApproval(ctx, recording.expense, recording.budget, reply, x); forgetReplies(recording.expense.id); setRecording(undefined); }} />
      )}
    </>
  );
  return { start, dialogs };
}
