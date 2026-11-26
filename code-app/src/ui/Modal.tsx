/** The app's two modal shells: everything opens centred, over the screen you were on, and Escape or the close button
 *  puts you back exactly where you were. (DESIGN.md · "Modals: one rule")
 *
 *  - RecordModal: a record to look at and work in — a project (with its tabs), a gate, a phase, a gallery. Large;
 *    the record's place (site · gallery › project) sits above its name, and Back returns to the record you came from.
 *  - FormModal: entering or changing a record — New project, Edit details, a phase, a gate, a RAID item, a request,
 *    an expense, a site, a gallery, a key date. Medium; fields scroll, Save and Cancel stay pinned at the foot.
 *  - Small centred dialogs (ConfirmDialog, DecisionDialog, ApproveDialog) stay for one answer: a decision that commits
 *    something, a confirmation, or a one-field change.
 *  A form opened from a record stacks on top of it; one Escape closes one layer. */
import { Button, Dialog, DialogActions, DialogBody, DialogSurface, DialogTitle, Tooltip } from "@fluentui/react-components";
import { hasDrafts } from "./InlineEdit.tsx";
import { ArrowLeft20Regular, Dismiss20Regular } from "@fluentui/react-icons";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";

/** An open form holds typing: register the ones that changed, so refresh asks before dropping them (InlineEdit's
 *  hasDrafts covers in-place fields). */
const formDrafts = new Set<string>();
export const hasFormDrafts = () => formDrafts.size > 0;

/** Register one form's "has unsaved typing" flag with the page; refreshes warn while any is live (App.tsx). */
export function useFormDraft(dirty: boolean) {
  const id = useId();
  useEffect(() => {
    if (dirty) formDrafts.add(id); else formDrafts.delete(id);
    return () => { formDrafts.delete(id); };
  }, [dirty, id]);
}

/** After Fluent has placed its own first focus (and its focus restorer has run, when the content was swapped), move
 *  it to the element we want. */
function useFocusOn(get: () => HTMLElement | null | undefined, key: unknown) {
  useEffect(() => {
    const id = setTimeout(() => get()?.focus({ preventScroll: true }), 50);
    return () => clearTimeout(id);
  }, [key]);
}

export type ModalSize = "small" | "medium" | "large" | "full";

export function RecordModal({ title, kicker, size = "large", onClose, onBack, actions, foot, children, className, recordKey }: {
  title: ReactNode;
  /** Which record is showing: when it changes (a link to another record, Back), focus moves to the new title, so the
   *  keyboard stays inside the modal and Escape keeps working. */
  recordKey?: string;
  /** Where the record lives, above its name: plain text or links (site · gallery › project). */
  kicker?: ReactNode;
  size?: ModalSize;
  onClose(): void;
  /** Back to the record this one was opened from. */
  onBack?(): void;
  /** Header tools to the left of Close (Show on roadmap, Files, Edit). */
  actions?: ReactNode;
  /** A quiet strip pinned at the foot (save status, undo). */
  foot?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  // Focus starts on the record's name (read first by a screen reader, no ring drawn), not on the first link above it.
  const titleRef = useRef<HTMLHeadingElement>(null);
  useFocusOn(() => titleRef.current, recordKey);
  // Leaving with unsaved typing in a field asks first; nothing else does.
  const [leaving, setLeaving] = useState<() => void>();
  const guard = (go: () => void) => () => { if (hasDrafts()) setLeaving(() => go); else go(); };
  const close = guard(onClose);
  const back = onBack && guard(onBack);
  return (
    <>
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface className={`gp-modal is-${size}${className ? " " + className : ""}`}>
        <header className="gp-modal-head">
          {onBack && (
            <Tooltip content="Back" relationship="label">
              <Button appearance="subtle" icon={<ArrowLeft20Regular />} onClick={back} className="gp-modal-back" />
            </Tooltip>
          )}
          <div className="gp-modal-titles">
            {kicker && <div className="gp-modal-kicker">{kicker}</div>}
            <DialogTitle as="h2" className="gp-modal-title" ref={titleRef} tabIndex={-1}>{title}</DialogTitle>
          </div>
          <div className="gp-modal-tools">
            {actions}
            <Tooltip content="Close" relationship="label">
              <Button appearance="subtle" icon={<Dismiss20Regular />} onClick={close} />
            </Tooltip>
          </div>
        </header>
        <div className="gp-modal-body">{children}</div>
        {foot && <footer className="gp-modal-foot">{foot}</footer>}
      </DialogSurface>
    </Dialog>
    {leaving && (
      <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) setLeaving(undefined); }}>
        <DialogSurface className="gp-dialog">
          <DialogBody>
            <DialogTitle>Discard what you typed?</DialogTitle>
            <DialogActions>
              <Button appearance="primary" onClick={() => { const go = leaving; setLeaving(undefined); go(); }}>Discard</Button>
              <Button onClick={() => setLeaving(undefined)}>Keep typing</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    )}
    </>
  );
}

export function FormModal({ title, kicker, onCancel, onSubmit, actions, noValidate, formRef, wide, dirty, children }: {
  title: ReactNode;
  /** One quiet line above the title: what the record belongs to. */
  kicker?: ReactNode;
  onCancel(): void;
  onSubmit(e: FormEvent<HTMLFormElement>): void;
  /** The primary button (type="submit"); Cancel follows it. */
  actions: ReactNode;
  noValidate?: boolean;
  formRef?: Ref<HTMLFormElement>;
  /** Room for a table of fields (a phase plan). */
  wide?: boolean;
  /** Something in this form differs from the saved record, so a refresh should ask before dropping it. */
  dirty?: boolean;
  children: ReactNode;
}) {
  useFormDraft(!!dirty);
  // A form starts in its first field, not on Close.
  const bodyRef = useRef<HTMLDivElement>(null);
  useFocusOn(() => bodyRef.current?.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), textarea:not([disabled]), [role=combobox]:not([aria-disabled=true])"), "form");
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className={"gp-modal gp-form-modal " + (wide ? "is-medium" : "is-small")}>
        <form className="gp-modal-form" noValidate={noValidate} ref={formRef} onSubmit={onSubmit}>
          <header className="gp-modal-head">
            <div className="gp-modal-titles">
              {kicker && <div className="gp-modal-kicker">{kicker}</div>}
              <DialogTitle as="h2" className="gp-modal-title">{title}</DialogTitle>
            </div>
          </header>
          <div className="gp-modal-body gp-dialog-body" ref={bodyRef}>{children}</div>
          <footer className="gp-modal-foot gp-modal-actions">
            {actions}
            <Button onClick={onCancel}>Cancel</Button>
          </footer>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
