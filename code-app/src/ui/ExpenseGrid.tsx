/** The expense log per approved request: a spreadsheet-style grid, editable in place. Tab through the
 *  fields, Enter saves the row and (on a new row) opens the next one; Escape cancels; a row registers its
 *  typing with the drafts registry so closing the modal asks first, exactly like InlineText. Rules and
 *  writes are the form's (domain/project.ts saveLine through ctx.apply); the form stays reachable per
 *  row ("open in form") for notes, the assignee and the fiscal year. */
import {
  Button, Input, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add16Regular, Checkmark16Regular, Delete16Regular, Dismiss16Regular, Edit16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtDay, fiscalYearOf } from "../domain/dates.ts";
import { saveLine, type ExpenseLineInput } from "../domain/project.ts";
import type { Expense, ExpenseLine, ISODay } from "../domain/types.ts";
import { BudgetMeter, money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { useInPlaceDraft } from "./InlineEdit.tsx";
import { tempId } from "../data/store.ts";

type Draft = { line?: ExpenseLine; fresh: boolean; name: string; amount: string; date: string; vendor: string; reference: string };

const HEAD: { t: string; c?: string }[] = [
  { t: "Date", c: "gp-explog-c-date" }, { t: "Description" }, { t: "Vendor" }, { t: "Invoice" },
  { t: "Amount", c: "gp-explog-c-amount gp-num" }, { t: "", c: "gp-explog-actions" },
];

export function ExpenseGrid({ ctx, expense, log, canLog, isAdmin, onFormEdit, onRemove }: {
  ctx: Ctx; expense: Expense; log: { lines: ExpenseLine[]; spent: number; left: number; over: boolean }; canLog: boolean; isAdmin: boolean;
  onFormEdit(line?: ExpenseLine): void; onRemove(line: ExpenseLine): void;
}) {
  const lines = log.lines;
  const [edit, setEdit] = useState<Draft | undefined>();
  const [failed, setFailed] = useState(false);
  const [tried, setTried] = useState(false);
  const [saved, setSaved] = useState<string | undefined>();
  const rowRefs = useRef<(HTMLElement | null)[]>([]);
  const [anchor, setAnchor] = useState(0);
  const firstField = useRef<HTMLInputElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  // The open row is typing nobody has saved or cancelled: the modal must not close over it quietly.
  useInPlaceDraft(!!edit);

  const draftOf = (line?: ExpenseLine): Draft => ({
    line, fresh: !line,
    name: line?.name ?? "", amount: line?.amount !== undefined ? String(line.amount) : "",
    date: line?.date ?? ctx.today, vendor: line?.vendor ?? expense.vendor ?? "", reference: line?.reference ?? ""
  });

  const open = (line?: ExpenseLine) => { setFailed(false); setTried(false); setEdit(draftOf(line)); requestAnimationFrame(() => firstField.current?.focus()); };

  const focusRow = (i: number) => {
    const rows = rowRefs.current.filter(Boolean) as HTMLElement[];
    const next = rows[Math.max(0, Math.min(i, rows.length - 1))];
    if (next) { next.focus(); setAnchor(rows.indexOf(next)); }
  };

  const close = (focus?: () => void) => { setEdit(undefined); setFailed(false); setTried(false); if (focus) requestAnimationFrame(focus); };

  const input = (d: Draft): ExpenseLineInput => ({
    name: d.name, amount: Number(d.amount.replace(/[$,\s]/g, "")), date: d.date as ISODay,
    vendor: d.vendor || undefined, reference: d.reference || undefined,
    assignee: d.line?.assignee ?? ctx.user ?? "", fiscalYear: fiscalYearOf(d.date || ctx.today)
  });
  const out = useMemo(() => (edit ? saveLine(expense, input(edit), () => tempId("line"), edit.line) : undefined), [edit, expense]);

  const save = () => {
    if (!edit) return;
    setTried(true);
    if (!out?.ok) return;
    ctx.apply(edit.line ? "Expense updated" : "Expense added", out, "member", {
      onDone: (ok) => {
        if (!ok) { setFailed(true); return; }
        const wasFresh = edit.fresh;
        const at = lines.findIndex((l) => l.id === edit.line?.id);
        const savedId = edit.line?.id;
        setSaved(savedId);
        setTimeout(() => setSaved((cur) => (cur === savedId ? undefined : cur)), 1600);
        close();
        if (wasFresh) open();
        else focusRow(at + 1);
      }
    });
  };

  // Enter saves, Escape cancels — from any field in the row (InlineText's contract, tabular).
  const onEditKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); save(); }
    else if (e.key === "Escape") { e.preventDefault(); close(() => focusRow(anchor)); }
  };

  const onRowKey = (e: React.KeyboardEvent, i: number, line: ExpenseLine) => {
    if (edit) return;
    if (e.key === "ArrowDown") { e.preventDefault(); focusRow(i + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusRow(i - 1); }
    else if (e.key === "Enter" && canLog) { e.preventDefault(); open(line); }
    else if (e.key === "Delete" && isAdmin) { e.preventDefault(); onRemove(line); }
  };

  const reason = failed ? "Not saved — the row is still here. Try again." : tried && out && !out.ok ? out.reason : undefined;
  const noteRef = useRef<HTMLTableCellElement>(null);
  useEffect(() => { if (reason) noteRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [reason]);

  const editCells = (d: Draft) => (
    <>
      <TableCell className="gp-explog-c-date"><Input type="date" size="small" value={d.date} aria-label="Date" onChange={(_, x) => setEdit({ ...d, date: x.value })} /></TableCell>
      <TableCell><Input size="small" value={d.name} aria-label="Description" placeholder="New expense" onChange={(_, x) => setEdit({ ...d, name: x.value })} /></TableCell>
      <TableCell><Input size="small" value={d.vendor} aria-label="Vendor" onChange={(_, x) => setEdit({ ...d, vendor: x.value })} /></TableCell>
      <TableCell><Input size="small" value={d.reference} aria-label="Invoice / PO" onChange={(_, x) => setEdit({ ...d, reference: x.value })} /></TableCell>
      <TableCell className="gp-explog-c-amount"><Input size="small" contentBefore="$" inputMode="numeric" value={d.amount} aria-label="Amount" onChange={(_, x) => setEdit({ ...d, amount: x.value })} /></TableCell>
      <TableCell className="gp-explog-actions">
        <Button size="small" appearance="subtle" icon={<Checkmark16Regular />} aria-label="Save" disabled={!out?.ok} onClick={save} />
        <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel"
          onClick={() => close(() => (d.fresh ? addBtn.current : rowRefs.current[lines.findIndex((l) => l.id === d.line?.id)])?.focus())} />
      </TableCell>
    </>
  );

  return (
    <div className="gp-explog">
      <div className="gp-explog-strip">
        <BudgetMeter pctCommitted={Math.min(100, (log.spent / Math.max(1, expense.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={log.over ? "off" : "ok"} />
        <span className={log.over ? "gp-explog-total is-over" : "gp-explog-total"}>
          {money(log.spent)} of {money(expense.amount ?? 0)} · {log.over ? `${money(-log.left)} over` : `${money(log.left)} left`}
        </span>
        {canLog && !edit && (
          <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} ref={addBtn}
            onClick={() => open()}>Expense</Button>
        )}
      </div>
      <Table size="small" className="gp-explog-table" aria-label={`Expenses for ${expense.name}`}>
        <TableHeader>
          <TableRow>{HEAD.map((h) => <TableHeaderCell key={h.t} className={h.c}>{h.t}</TableHeaderCell>)}</TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((l, i) => (
            <TableRow key={l.id} ref={(r) => { rowRefs.current[i] = r; }} tabIndex={i === anchor && !edit ? 0 : -1}
              className={"gp-explog-row" + (saved === l.id ? " is-saved" : "") + (canLog ? " is-editable" : "")}
              aria-label={`${l.name}, ${money(l.amount ?? 0)}`}
              onClick={() => { if (canLog && !edit) open(l); }}
              onKeyDown={(e) => onRowKey(e, i, l)} onFocus={() => setAnchor(i)}>
              {edit?.line?.id === l.id ? (
                <>
                  <TableCell className="gp-explog-c-date"><Input type="date" size="small" value={edit.date} aria-label="Date" onChange={(_, x) => setEdit({ ...edit, date: x.value })} /></TableCell>
                  <TableCell><Input size="small" value={edit.name} aria-label="Description" onChange={(_, x) => setEdit({ ...edit, name: x.value })} /></TableCell>
                  <TableCell><Input size="small" value={edit.vendor} aria-label="Vendor" onChange={(_, x) => setEdit({ ...edit, vendor: x.value })} /></TableCell>
                  <TableCell><Input size="small" value={edit.reference} aria-label="Invoice / PO" onChange={(_, x) => setEdit({ ...edit, reference: x.value })} /></TableCell>
                  <TableCell className="gp-explog-c-amount"><Input size="small" contentBefore="$" inputMode="numeric" value={edit.amount} aria-label="Amount" onChange={(_, x) => setEdit({ ...edit, amount: x.value })} /></TableCell>
                  <TableCell className="gp-explog-actions">
                    <Button size="small" appearance="subtle" icon={<Checkmark16Regular />} aria-label="Save" disabled={!out?.ok} onClick={save} />
                    <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel"
                      onClick={() => close(() => focusRow(i))} />
                  </TableCell>
                </>
              ) : (
                <>
                  <TableCell>{l.date ? fmtDay(l.date, true) : "—"}</TableCell>
                  <TableCell>{l.name}</TableCell>
                  <TableCell className="gp-explog-muted">{l.vendor}</TableCell>
                  <TableCell className="gp-explog-muted">{l.reference}</TableCell>
                  <TableCell className="gp-num">{money(l.amount ?? 0)}</TableCell>
                  <TableCell className="gp-explog-actions">
                    <Tooltip relationship="label" content="Open in form">
                      <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${l.name} in form`}
                        onClick={(e) => { e.stopPropagation(); onFormEdit(l); }} />
                    </Tooltip>
                    {isAdmin && (
                      <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`}
                        onClick={(e) => { e.stopPropagation(); onRemove(l); }} />
                    )}
                  </TableCell>
                </>
              )}
            </TableRow>
          ))}
          {edit?.fresh && (
            <TableRow className="gp-explog-row is-editing" onKeyDown={onEditKey}>
              {editCells(edit)}
            </TableRow>
          )}
          {edit && reason && (
            <TableRow className="gp-explog-noterow">
              <TableCell className="gp-explog-note" colSpan={6} ref={noteRef}>{reason}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}
