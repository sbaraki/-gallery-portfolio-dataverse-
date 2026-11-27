/** The expense log per approved request: a spreadsheet-style grid, editable in place. Tab through the
 *  fields, Enter saves the row and (on a new row) opens the next one. Rules and writes are the same
 *  as the form's (domain/project.ts saveLine through ctx.apply); the form stays reachable per row
 *  ("open in form") for notes, the assignee and the fiscal year. */
import {
  Button, Input, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add20Regular, Checkmark16Regular, Delete16Regular, Dismiss16Regular, Edit16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtDay, fiscalYearOf } from "../domain/dates.ts";
import { saveLine, type ExpenseLineInput } from "../domain/project.ts";
import type { Expense, ExpenseLine, ISODay } from "../domain/types.ts";
import { money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { tempId } from "../data/store.ts";

type Draft = { line?: ExpenseLine; fresh: boolean; name: string; amount: string; date: string; vendor: string; reference: string };

const HEAD = ["Date", "Description", "Vendor", "Invoice / PO", "Amount", ""];

export function ExpenseGrid({ ctx, expense, lines, canLog, isAdmin, onFormEdit, onRemove }: {
  ctx: Ctx; expense: Expense; lines: ExpenseLine[]; canLog: boolean; isAdmin: boolean;
  onFormEdit(line?: ExpenseLine): void; onRemove(line: ExpenseLine): void;
}) {
  const [edit, setEdit] = useState<Draft | undefined>();
  const [failed, setFailed] = useState(false);
  const rowRefs = useRef<(HTMLElement | null)[]>([]);
  const [anchor, setAnchor] = useState(0);
  const firstField = useRef<HTMLInputElement>(null);

  const draftOf = (line?: ExpenseLine): Draft => ({
    line, fresh: !line,
    name: line?.name ?? "", amount: line?.amount !== undefined ? String(line.amount) : "",
    date: line?.date ?? ctx.today, vendor: line?.vendor ?? expense.vendor ?? "", reference: line?.reference ?? ""
  });

  const open = (line?: ExpenseLine) => { setFailed(false); setEdit(draftOf(line)); requestAnimationFrame(() => firstField.current?.focus()); };

  const input = (d: Draft): ExpenseLineInput => ({
    name: d.name, amount: Number(d.amount.replace(/[$,\s]/g, "")), date: d.date as ISODay,
    vendor: d.vendor || undefined, reference: d.reference || undefined,
    assignee: d.line?.assignee ?? ctx.user ?? "", fiscalYear: fiscalYearOf(d.date || ctx.today)
  });
  const out = useMemo(() => (edit ? saveLine(expense, input(edit), () => tempId("line"), edit.line) : undefined), [edit, expense]);

  const focusRow = (i: number) => {
    const rows = rowRefs.current.filter(Boolean) as HTMLElement[];
    const next = rows[Math.max(0, Math.min(i, rows.length - 1))];
    if (next) { next.focus(); setAnchor(rows.indexOf(next)); }
  };

  const close = () => { setEdit(undefined); setFailed(false); };

  const save = () => {
    if (!edit || !out?.ok) return;
    ctx.apply(edit.line ? "Expense updated" : "Expense added", out, "member", {
      onDone: (ok) => {
        if (!ok) { setFailed(true); return; }
        const wasFresh = edit.fresh;
        const at = lines.findIndex((l) => l.id === edit.line?.id);
        close();
        if (wasFresh) open();
        else focusRow(at + 1);
      }
    });
  };

  const onRowKey = (e: React.KeyboardEvent, i: number, line: ExpenseLine) => {
    if (edit) return;
    if (e.key === "ArrowDown") { e.preventDefault(); focusRow(i + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusRow(i - 1); }
    else if (e.key === "Enter" && canLog) { e.preventDefault(); open(line); }
    else if (e.key === "Delete" && isAdmin) { e.preventDefault(); onRemove(line); }
  };

  const reason = failed ? "Not saved — the row is still here. Try again." : out && !out.ok ? out.reason : undefined;

  useEffect(() => { if (lines.length === 0) rowRefs.current = []; }, [lines.length]);

  return (
    <div className="gp-explog">
      <Table size="small" className="gp-explog-table" aria-label={`Expenses for ${expense.name}`}>
        <TableHeader>
          <TableRow>{HEAD.map((h) => <TableHeaderCell key={h}>{h}</TableHeaderCell>)}</TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((l, i) => (
            <TableRow key={l.id} ref={(r) => { rowRefs.current[i] = r; }} tabIndex={i === anchor && !edit ? 0 : -1}
              aria-label={`${l.name}, ${money(l.amount ?? 0)}`}
              onKeyDown={(e) => onRowKey(e, i, l)} onFocus={() => setAnchor(i)}>
              {edit?.line?.id === l.id ? (
                <>
                  <TableCell><Input type="date" size="small" value={edit.date} aria-label="Date" onChange={(_, d) => setEdit({ ...edit, date: d.value })} /></TableCell>
                  <TableCell><Input size="small" value={edit.name} aria-label="Description" onChange={(_, d) => setEdit({ ...edit, name: d.value })} /></TableCell>
                  <TableCell><Input size="small" value={edit.vendor} aria-label="Vendor" onChange={(_, d) => setEdit({ ...edit, vendor: d.value })} /></TableCell>
                  <TableCell><Input size="small" value={edit.reference} aria-label="Invoice / PO" onChange={(_, d) => setEdit({ ...edit, reference: d.value })} /></TableCell>
                  <TableCell>
                    <Input size="small" contentBefore="$" inputMode="numeric" value={edit.amount} aria-label="Amount"
                      onChange={(_, d) => setEdit({ ...edit, amount: d.value })}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") close(); }} />
                  </TableCell>
                  <TableCell className="gp-explog-actions">
                    <Button size="small" appearance="subtle" icon={<Checkmark16Regular />} aria-label="Save" disabled={!out?.ok} onClick={save} />
                    <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel" onClick={close} />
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
            <TableRow className="gp-explog-new">
              <TableCell><Input type="date" size="small" ref={firstField} value={edit.date} aria-label="Date" onChange={(_, d) => setEdit({ ...edit, date: d.value })} /></TableCell>
              <TableCell><Input size="small" value={edit.name} aria-label="Description" placeholder="New expense" onChange={(_, d) => setEdit({ ...edit, name: d.value })} /></TableCell>
              <TableCell><Input size="small" value={edit.vendor} aria-label="Vendor" onChange={(_, d) => setEdit({ ...edit, vendor: d.value })} /></TableCell>
              <TableCell><Input size="small" value={edit.reference} aria-label="Invoice / PO" onChange={(_, d) => setEdit({ ...edit, reference: d.value })} /></TableCell>
              <TableCell>
                <Input size="small" contentBefore="$" inputMode="numeric" value={edit.amount} aria-label="Amount"
                  onChange={(_, d) => setEdit({ ...edit, amount: d.value })}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") close(); }} />
              </TableCell>
              <TableCell className="gp-explog-actions">
                <Button size="small" appearance="subtle" icon={<Checkmark16Regular />} aria-label="Add expense" disabled={!out?.ok} onClick={save} />
                <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel row" onClick={close} />
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {reason && <p className="gp-explog-error" role="alert">{reason}</p>}
      {canLog && !edit && <Button size="small" icon={<Add20Regular />} onClick={() => open()}>Add expense</Button>}
    </div>
  );
}
