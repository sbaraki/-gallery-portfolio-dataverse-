/** The expense log per approved request: the modal's working zone, not its footnote. The head says the money story —
 *  the meter and "spent of the commitment · unspent", said twice as the DESIGN rules ask — and the ledger under it is
 *  distilled to Date · Description · Amount (vendor and invoice ride along as the description's quiet second line;
 *  notes, who recorded it and the fiscal year stay one click away in the form). The next entry is one click away too,
 *  on the add row that always ends the table, like a spreadsheet's next row. Tab through the fields, Enter saves the
 *  row and (on a new row) opens the next one; Escape cancels; a row registers its typing with the drafts registry so
 *  closing the modal asks first, exactly like InlineText. Rules and writes are the form's (domain/project.ts
 *  saveLine through ctx.apply). */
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

type Draft = { line?: ExpenseLine; fresh: boolean; name: string; reference: string; amount: string; date: string };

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
    name: line?.name ?? "", reference: line?.reference ?? "", amount: line?.amount !== undefined ? String(line.amount) : "",
    date: line?.date ?? ctx.today
  });

  const open = (line?: ExpenseLine) => { setFailed(false); setTried(false); setEdit(draftOf(line)); requestAnimationFrame(() => firstField.current?.focus()); };

  const focusRow = (i: number) => {
    const rows = rowRefs.current.filter(Boolean) as HTMLElement[];
    const next = rows[Math.max(0, Math.min(i, rows.length - 1))];
    if (next) { next.focus(); setAnchor(rows.indexOf(next)); }
  };

  const close = (focus?: () => void) => { setEdit(undefined); setFailed(false); setTried(false); if (focus) requestAnimationFrame(focus); };

  // The form's contract, kept: a new line inherits the request's vendor; an existing one keeps its own vendor and
  // recorded fiscal year (only the date-editable fields come from the row), so an inline edit can't silently re-code it.
  const input = (d: Draft): ExpenseLineInput => ({
    name: d.name, amount: Number(d.amount.replace(/[$,\s]/g, "")), date: d.date as ISODay,
    vendor: d.line ? d.line.vendor : expense.vendor,
    reference: d.reference,
    assignee: d.line?.assignee ?? ctx.user ?? "",
    fiscalYear: d.fresh ? fiscalYearOf(d.date || ctx.today) : undefined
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
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(() => focusRow(anchor)); }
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

  const editCells = (d: Draft, cancelFocus: () => void) => (
    <>
      <TableCell className="gp-explog-c-date"><Input className="gp-lg-input" type="date" size="small" value={d.date} aria-label="Date" onChange={(_, x) => setEdit({ ...d, date: x.value })} /></TableCell>
      <TableCell><Input className="gp-lg-input" ref={firstField} size="small" value={d.name} aria-label="Description" placeholder="New expense" onChange={(_, x) => setEdit({ ...d, name: x.value })} /></TableCell>
      <TableCell className="gp-explog-c-ref"><Input className="gp-lg-input gp-code-input" size="small" value={d.reference} aria-label="Reference" placeholder="PO / invoice #" onChange={(_, x) => setEdit({ ...d, reference: x.value })} /></TableCell>
      <TableCell className="gp-explog-c-amount"><Input className="gp-lg-input gp-num" size="small" contentBefore="$" inputMode="numeric" value={d.amount} aria-label="Amount" onChange={(_, x) => setEdit({ ...d, amount: x.value })} /></TableCell>
      <TableCell className="gp-lg-actions">
        <div className="gp-lg-actgroup">
          <Tooltip content="Save (Enter)" relationship="label">
            <Button size="small" appearance="primary" icon={<Checkmark16Regular />} aria-label="Save" disabled={!out?.ok} onClick={save} />
          </Tooltip>
          <Tooltip content="Cancel (Esc)" relationship="label">
            <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel" onClick={() => close(cancelFocus)} />
          </Tooltip>
        </div>
      </TableCell>
    </>
  );

  return (
    <section className="gp-expzone" aria-label={`Expenses for ${expense.name}`}>
      <div className="gp-expzone-head">
        <h3 className="gp-expzone-title">Expenses{lines.length ? ` (${lines.length})` : ""}</h3>
        <BudgetMeter ariaLabel={`${money(log.spent, true)} of ${money(expense.amount ?? 0, true)} spent`} pctCommitted={Math.min(100, (log.spent / Math.max(1, expense.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={log.over ? "off" : "ok"} />
        <span className={log.over ? "gp-expzone-total is-over" : "gp-expzone-total"}>
          {money(log.spent, true)} of {money(expense.amount ?? 0, true)} · {log.over ? `${money(-log.left, true)} over` : `${money(log.left, true)} unspent`}
        </span>
      </div>
      {lines.length > 0 || canLog ? (
        <div className="gp-explog">
          <Table size="small" className="gp-explog-table" aria-label={`Expenses for ${expense.name}`}>
            <TableHeader>
              <TableRow>
                <TableHeaderCell className="gp-explog-c-date">Date</TableHeaderCell>
                <TableHeaderCell>Description</TableHeaderCell>
                <TableHeaderCell className="gp-explog-c-ref">
                  <Tooltip relationship="description" content="The supplier's purchase order (PO) or invoice number">
                    <span tabIndex={0}>Ref / PO</span>
                  </Tooltip>
                </TableHeaderCell>
                <TableHeaderCell className="gp-explog-c-amount gp-num">Amount</TableHeaderCell>
                <TableHeaderCell className="gp-explog-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l, i) => (
                <TableRow key={l.id} ref={(r) => { rowRefs.current[i] = r; }} tabIndex={i === anchor && !edit ? 0 : -1}
                  className={"gp-explog-row" + (saved === l.id ? " is-saved" : "") + (canLog ? " is-editable" : "") + (edit?.line?.id === l.id ? " is-editing" : "")}
                  aria-label={`${l.name}, ${money(l.amount ?? 0, true)}`}
                  onClick={() => { if (canLog && !edit) open(l); }}
                  onKeyDown={(e) => (edit?.line?.id === l.id ? onEditKey(e) : onRowKey(e, i, l))} onFocus={() => setAnchor(i)}>
                  {edit?.line?.id === l.id ? editCells(edit, () => focusRow(i)) : (
                    <>
                      <TableCell className="gp-explog-c-date">{l.date ? fmtDay(l.date, true) : "—"}</TableCell>
                      <TableCell className="gp-explog-desc">
                        <span className="gp-cell-main">{l.name}</span>
                        {l.vendor && <span className="gp-cell-sub">{l.vendor}</span>}
                      </TableCell>
                      <TableCell className="gp-explog-c-ref">{l.reference ? <span className="gp-code-tag">{l.reference}</span> : <span className="gp-muted">—</span>}</TableCell>
                      <TableCell className="gp-num">{money(l.amount ?? 0, true)}</TableCell>
                      <TableCell className="gp-lg-actions">
                        <div className="gp-lg-actgroup is-hover">
                          <Tooltip relationship="label" content="Open in form">
                            <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${l.name} in form`}
                              onClick={(e) => { e.stopPropagation(); onFormEdit(l); }} />
                          </Tooltip>
                          {isAdmin && (
                            <Tooltip relationship="label" content={`Delete ${l.name}`}>
                              <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`}
                                onClick={(e) => { e.stopPropagation(); onRemove(l); }} />
                            </Tooltip>
                          )}
                        </div>
                      </TableCell>
                    </>
                  )}
                </TableRow>
              ))}
              {edit?.fresh && (
                <TableRow className="gp-explog-row is-editing" onKeyDown={onEditKey}>{editCells(edit, () => addBtn.current?.focus())}</TableRow>
              )}
              {edit && reason && (
                <TableRow className="gp-explog-noterow">
                  <TableCell className="gp-explog-note" colSpan={5} ref={noteRef}>{reason}</TableCell>
                </TableRow>
              )}
              {canLog && !edit && (
                <TableRow className="gp-explog-addrow">
                  <TableCell colSpan={5}>
                    <div className="gp-explog-addwrap">
                      <Button size="small" appearance="subtle" className="gp-explog-add" icon={<Add16Regular />} ref={addBtn}
                        onClick={() => open()}>Add expense</Button>
                    </div>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="gp-expzone-empty">No expenses logged yet.</p>
      )}
    </section>
  );
}
