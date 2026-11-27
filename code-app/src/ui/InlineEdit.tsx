/** Typing in place — adding a requirement, a checklist item or a milestone, renaming one, writing a note — works one
 *  way everywhere: a labelled field with Save (or Add) and Cancel beside it. Enter saves, Escape cancels (and only
 *  closes this field, not the window around it). Nothing is saved by clicking away: what you typed stays until you
 *  choose. Adding keeps the field open and empty for the next one. */
import { Button, Input, Textarea } from "@fluentui/react-components";
import { useEffect, useId, useState, type KeyboardEvent } from "react";

/** Fields with typing nobody has saved or cancelled yet: closing the window around them asks first (Modal.tsx). */
const drafts = new Set<string>();
export const hasDrafts = () => drafts.size > 0;

/** An in-place editor outside InlineText (the expense grid's row) registers itself the same way, so closing
 *  the window around it asks "Discard what you typed?" too. */
export function useInPlaceDraft(active: boolean): void {
  const id = useId();
  useEffect(() => {
    if (active) drafts.add(id); else drafts.delete(id);
    return () => { drafts.delete(id); };
  }, [active, id]);
}

export function InlineText({ initial = "", label, showLabel, placeholder, saveLabel = "Save", hint, multiline, optional, clearOnSave, onSave, onCancel }: {
  initial?: string;
  /** What the field is for: read aloud always, shown when showLabel is set. */
  label: string;
  showLabel?: boolean;
  placeholder?: string;
  saveLabel?: string;
  /** One quiet line under the field. */
  hint?: string;
  multiline?: boolean;
  /** Saving an empty field is allowed (it clears the value). */
  optional?: boolean;
  /** Adding: empty the field after each save and keep it open. */
  clearOnSave?: boolean;
  /** Return false when the save was refused (the text stays). */
  onSave(text: string): boolean | void;
  onCancel(): void;
}) {
  const [text, setText] = useState(initial);
  const id = useId();
  const ok = optional || !!text.trim();
  const dirty = text.trim() !== initial.trim();
  useEffect(() => {
    if (dirty) drafts.add(id); else drafts.delete(id);
    return () => { drafts.delete(id); };
  }, [dirty, id]);
  const save = () => {
    if (!ok) return;
    if (onSave(text.trim()) !== false && clearOnSave) setText("");
  };
  const keys = (e: KeyboardEvent) => {
    // Enter on Save or Cancel is that button's own click: only Enter in the field saves.
    if (e.key === "Enter" && (e.target as HTMLElement).closest("button")) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); }
    else if (e.key === "Enter" && (!multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); }
  };
  return (
    <div className={"gp-inline-edit" + (multiline ? " is-multiline" : "")} onKeyDown={keys}>
      {showLabel && <label className="gp-inline-label" htmlFor={id}>{label}</label>}
      <div className="gp-inline-row">
        {multiline
          ? <Textarea id={id} value={text} autoFocus rows={2} resize="vertical" aria-label={showLabel ? undefined : label} placeholder={placeholder}
              onChange={(_, d) => setText(d.value)} />
          : <Input id={id} value={text} autoFocus aria-label={showLabel ? undefined : label} placeholder={placeholder} onChange={(_, d) => setText(d.value)} />}
        <span className="gp-inline-btns">
          <Button disabled={!ok} onClick={save}>{saveLabel}</Button>
          <Button onClick={onCancel}>Cancel</Button>
        </span>
      </div>
      {hint && <span className="gp-inline-hint">{hint}</span>}
    </div>
  );
}

/** Escape inside an in-place form closes that form only, never the modal around it. */
export const escapeCloses = (close: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
};
