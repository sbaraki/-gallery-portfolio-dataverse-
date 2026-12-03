/** A spending request's ⋯ menu, the same in its project's Spending tab and the Portfolio queue. The row keeps the one
 *  next step as a button (Draft EO email, Approve); everything else is here, offered only when it applies. */
import { Button, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger } from "@fluentui/react-components";
import {
  Add16Regular, ArrowUndo16Regular, Delete16Regular, DocumentPdf16Regular, Edit16Regular, MoneyHand16Regular,
  MoreHorizontal16Regular, Open16Regular
} from "@fluentui/react-icons";
import { useState, type SyntheticEvent } from "react";
import { approvalActions, canLogExpenses, nextReference, removeExpense, spentOf, stageOf, type ProjectView } from "../domain/project.ts";
import { recallDraft } from "../domain/emailApproval.ts";
import type { Expense } from "../domain/types.ts";
import { quickAction, viewApproval } from "./approval.ts";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, FundsDialog } from "./forms.tsx";
import { ConfirmDialog } from "./setupForms.tsx";

/** Clicks and keys inside the menu (and its dialogs, which bubble through React) must not open the row behind. */
const keep = (e: SyntheticEvent) => e.stopPropagation();

export function RequestMenu({ ctx, view, e, onOpen, onReturn }: { ctx: Ctx; view: ProjectView; e: Expense; onOpen(): void; onReturn?(): void }) {
  const [dialog, setDialog] = useState<"edit" | "funds" | "line">();
  const [confirm, setConfirm] = useState(false);
  const close = () => setDialog(undefined);
  const st = stageOf(e);
  const member = ctx.can("member", view.project.id);
  const isAdmin = ctx.can("admin");
  const allActions = isAdmin ? approvalActions(e) : [];
  const actions = allActions.filter((a) => a.key === "resubmit");
  const canReturn = !!onReturn && allActions.some((a) => a.key === "return");
  const editable = member && (st === "submitted" || st === "returned");
  const save = (label: string, c: Parameters<Ctx["apply"]>[1]) => { ctx.apply(label, c, "member"); close(); };
  return (
    <span className="gp-reqmenu" onClick={keep} onKeyDown={keep}>
      <Menu positioning="below-end">
        <MenuTrigger disableButtonEnhancement>
          <Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label={`More for ${e.name}`} />
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <MenuItem icon={<Open16Regular />} onClick={onOpen}>Open request</MenuItem>
            {editable && <MenuItem icon={<Edit16Regular />} onClick={() => setDialog("edit")}>Edit</MenuItem>}
            {member && <MenuItem icon={<MoneyHand16Regular />} onClick={() => setDialog("funds")}>Source of funds</MenuItem>}
            {member && canLogExpenses(e) && <MenuItem icon={<Add16Regular />} onClick={() => setDialog("line")}>Add expense</MenuItem>}
            {e.approvalFileName && (
              <MenuItem icon={<DocumentPdf16Regular />} onClick={() => void viewApproval(ctx, e)}>
                EO's approval ({e.approvalFileName.toLowerCase().endsWith(".eml") ? ".eml" : "PDF"})
              </MenuItem>
            )}
            {(canReturn || actions.length > 0 || (isAdmin && st === "witheo")) && <MenuDivider />}
            {isAdmin && st === "witheo" && (
              <MenuItem icon={<ArrowUndo16Regular />} onClick={() => {
                const out = recallDraft(e);
                if (out.ok) ctx.apply(`${e.name} pulled back to triage`, out, "admin");
              }}>Pull back to triage</MenuItem>
            )}
            {canReturn && (
              <MenuItem icon={<ArrowUndo16Regular />} onClick={onReturn}>Return</MenuItem>
            )}
            {actions.map((a) => (
              <MenuItem key={a.key} icon={<ArrowUndo16Regular />}
                onClick={() => { quickAction(ctx, e, a, view.budget); }}>{a.label}</MenuItem>
            ))}
            {isAdmin && <MenuDivider />}
            {isAdmin && (
              <MenuItem icon={<Delete16Regular />} onClick={() => setConfirm(true)}>Delete request</MenuItem>
            )}
          </MenuList>
        </MenuPopover>
      </Menu>
      {dialog === "funds" && <FundsDialog expense={e} onCancel={close} onSave={save} />}
      {dialog === "edit" && (
        <ExpenseForm expense={e} projectId={view.project.id} today={ctx.today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={view.budget.remaining - view.budget.inApproval} refFor={(fy) => nextReference(view.project, fy, ctx.data.expenses)}
          onCancel={close} onSave={save} />
      )}
      {dialog === "line" && (
        <ExpenseLineForm expense={e} today={ctx.today} users={ctx.users} me={ctx.user}
          committed={e.amount ?? 0} spent={spentOf(e, ctx.data.expenseLines).spent} onCancel={close} onSave={save} />
      )}
      {confirm && (
        <ConfirmDialog title={`Delete ${e.name}?`} action="Delete request"
          body="The request, its approval record and its logged expenses go too. Can't be undone."
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            const out = removeExpense(e, ctx.data.expenseLines);
            if (out.ok) ctx.apply(`${e.name} deleted`, out, "admin");
          }} />
      )}
    </span>
  );
}
