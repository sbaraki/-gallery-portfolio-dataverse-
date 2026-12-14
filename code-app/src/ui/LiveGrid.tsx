/** Shared live-grid spreadsheet engine: keyboard navigation (Up/Down/Enter/Escape), inline row editing,
 *  persistent "+ Add row" quick-entry footer, inline validation notes, optimistic save flash, and unsaved-draft guard. */
import { Button, TableCell, TableRow, Tooltip } from "@fluentui/react-components";
import { Add16Regular, Checkmark16Regular, Delete16Regular, Dismiss16Regular, Edit16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Outcome } from "../domain/stageGate.ts";
import type { Ctx, Need } from "./ctx.ts";
import { useInPlaceDraft } from "./InlineEdit.tsx";

export interface LiveEdit<Row, Draft> {
  row?: Row;
  fresh: boolean;
  draft: Draft;
}

export interface UseLiveGridOptions<Row extends { id: string }, Draft> {
  ctx: Ctx;
  rows: Row[];
  canEdit: boolean;
  need?: Need;
  /** Build initial draft for editing an existing row or creating a fresh one (row undefined). */
  makeDraft(row?: Row): Draft;
  /** Run pure domain validation/mutation rules on the current draft. */
  validate(draft: Draft, row?: Row): Outcome;
  /** Toast/undo label when the row saves. */
  label(draft: Draft, row?: Row): string;
  /** Optional delete handler when pressing Delete on a focused row. */
  onRemove?(row: Row): void;
  /** Optional custom post-save hook. */
  onSaved?(wasFresh: boolean, row?: Row): void;
}

export function useLiveGrid<Row extends { id: string }, Draft>(opts: UseLiveGridOptions<Row, Draft>) {
  const { ctx, rows, canEdit, need = "member", makeDraft, validate, label, onRemove, onSaved } = opts;
  const [edit, setEdit] = useState<LiveEdit<Row, Draft>>();
  const [failed, setFailed] = useState(false);
  const [tried, setTried] = useState(false);
  const [savedId, setSavedId] = useState<string>();
  const [anchor, setAnchor] = useState(0);
  const rowRefs = useRef<(HTMLElement | null)[]>([]);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const noteRef = useRef<HTMLTableCellElement>(null);

  useInPlaceDraft(!!edit);

  const out = useMemo(() => (edit ? validate(edit.draft, edit.row) : undefined), [edit, validate]);

  const open = (row?: Row) => {
    if (!canEdit) return;
    setFailed(false);
    setTried(false);
    setEdit({ row, fresh: !row, draft: makeDraft(row) });
    requestAnimationFrame(() => firstFieldRef.current?.focus());
  };

  const patch = (partial: Partial<Draft>) => {
    setEdit((cur) => (cur ? { ...cur, draft: { ...cur.draft, ...partial } } : cur));
  };

  const focusRow = (i: number) => {
    const list = rowRefs.current.filter(Boolean) as HTMLElement[];
    const next = list[Math.max(0, Math.min(i, list.length - 1))];
    if (next) {
      next.focus();
      setAnchor(list.indexOf(next));
    }
  };

  const close = (after?: () => void) => {
    setEdit(undefined);
    setFailed(false);
    setTried(false);
    if (after) requestAnimationFrame(after);
  };

  const savingRef = useRef(false);
  const save = () => {
    if (!edit || savingRef.current) return;
    setTried(true);
    if (!out?.ok) return;
    const { fresh, row, draft } = edit;
    if (!out.patches.length && !out.creates.length && !out.removes?.length) {
      close(() => (fresh ? addBtnRef.current?.focus() : focusRow(anchor)));
      return;
    }
    savingRef.current = true;
    ctx.apply(label(draft, row), out, need, {
      onDone: (ok) => {
        savingRef.current = false;
        if (!ok) {
          setFailed(true);
          return;
        }
        const at = row ? rows.findIndex((r) => r.id === row.id) : rows.length;
        const id = row?.id;
        if (id) {
          setSavedId(id);
          setTimeout(() => setSavedId((cur) => (cur === id ? undefined : cur)), 1600);
        }
        close();
        onSaved?.(fresh, row);
        if (fresh) open();
        else focusRow(at + 1);
      }
    });
  };

  const onEditKey = (e: KeyboardEvent, cancelFocus?: () => void) => {
    const el = e.target as HTMLElement | null;
    // Never hijack Enter/Escape when a Fluent Dropdown/Combobox listbox is open or user is pressing a button.
    const inDropdown = !!el?.closest('[role="combobox"], [role="listbox"], .fui-Dropdown');
    if (e.key === "Enter" && !inDropdown && !el?.closest("button")) {
      e.preventDefault();
      save();
    } else if (e.key === "Escape" && !inDropdown) {
      e.preventDefault();
      e.stopPropagation();
      close(cancelFocus ?? (() => focusRow(anchor)));
    }
  };

  const onRowKey = (e: KeyboardEvent, i: number, row: Row) => {
    if (edit) return;
    if (e.key === "ArrowDown") { e.preventDefault(); focusRow(i + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusRow(i - 1); }
    else if (e.key === "Enter" && canEdit) { e.preventDefault(); open(row); }
    else if (e.key === "Delete" && onRemove) { e.preventDefault(); onRemove(row); }
  };

  const reason = failed ? "Not saved — your edits are still here. Try again." : tried && out && !out.ok ? out.reason : undefined;
  useEffect(() => {
    if (reason) noteRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [reason]);

  return {
    edit, out, reason, savedId, anchor, setAnchor,
    rowRefs, firstFieldRef, addBtnRef, noteRef,
    open, patch, close, save, focusRow, onEditKey, onRowKey
  };
}

/** Inline Save / Cancel icon buttons for an active live-grid row. */
export function LiveEditActions({ valid, onSave, onCancel, extra }: {
  valid: boolean; onSave(): void; onCancel(): void; extra?: ReactNode;
}) {
  return (
    <TableCell className="gp-lg-actions" onClick={(e) => e.stopPropagation()}>
      <div className="gp-lg-actgroup">
        {extra}
        <Tooltip content="Save (Enter)" relationship="label">
          <Button size="small" appearance="primary" icon={<Checkmark16Regular />} aria-label="Save row" disabled={!valid} onClick={onSave} />
        </Tooltip>
        <Tooltip content="Cancel (Esc)" relationship="label">
          <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel edit" onClick={onCancel} />
        </Tooltip>
      </div>
    </TableCell>
  );
}

/** Quiet hover/focus actions on a read-mode live-grid row (e.g., Inspect details, Edit in full form, Delete). */
export function LiveRowActions({ onFormEdit, formLabel = "Open details", formIcon, onRemove, removeLabel = "Delete", extra }: {
  onFormEdit?(): void; formLabel?: string; formIcon?: React.ReactElement; onRemove?(): void; removeLabel?: string; extra?: ReactNode;
}) {
  return (
    <TableCell className="gp-lg-actions" onClick={(e) => e.stopPropagation()}>
      <div className="gp-lg-actgroup is-hover">
        {extra}
        {onFormEdit && (
          <Tooltip content={formLabel} relationship="label">
            <Button size="small" appearance="subtle" icon={formIcon ?? <Edit16Regular />} aria-label={formLabel} onClick={onFormEdit} />
          </Tooltip>
        )}
        {onRemove && (
          <Tooltip content={removeLabel} relationship="label">
            <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={removeLabel} onClick={onRemove} />
          </Tooltip>
        )}
      </div>
    </TableCell>
  );
}

/** Inline validation/error message row directly beneath the active edited row. */
export function LiveNoteRow({ reason, colSpan, noteRef }: { reason?: string; colSpan: number; noteRef: React.RefObject<HTMLTableCellElement | null> }) {
  if (!reason) return null;
  return (
    <TableRow className="gp-explog-noterow">
      <TableCell className="gp-explog-note" colSpan={colSpan} ref={noteRef}>{reason}</TableCell>
    </TableRow>
  );
}

/** Persistent "+ Add ..." spreadsheet footer row at the bottom of a live grid. */
export function LiveAddRow({ label, colSpan, btnRef, onAdd, hint }: {
  label: string; colSpan: number; btnRef: React.RefObject<HTMLButtonElement | null>; onAdd(): void; hint?: string;
}) {
  return (
    <TableRow className="gp-explog-addrow">
      <TableCell colSpan={colSpan}>
        <div className="gp-explog-addwrap">
          <Button size="small" appearance="subtle" className="gp-explog-add" icon={<Add16Regular />} ref={btnRef} onClick={onAdd}>
            {label}
          </Button>
          {hint && <span className="gp-lg-hint">{hint}</span>}
        </div>
      </TableCell>
    </TableRow>
  );
}
