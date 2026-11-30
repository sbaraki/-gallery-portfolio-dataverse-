/** The app's overlay shells:
 *  - InspectorDrawer: right-side drawer for sub-project records (Gate, Phase, Gallery, Spending request, RAID item).
 *    Never navigates away from the underlying screen or Project workspace; closing always returns right where you were.
 *  - FormModal: explicit action forms — New project, Edit project, Add phase, Edit gate, New request, Expense details,
 *    Site, Gallery. Fields scroll; Cancel and primary action stay pinned at the foot.
 *  - DiscardDialog / ConfirmDialog / DecisionDialog: small centred dialogs for one commitment or confirmation.
 *  A form opened from a drawer stacks on top of it; one Escape closes one layer. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogSurface, DialogTitle,
  DrawerBody, DrawerFooter, DrawerHeader, DrawerHeaderTitle,
  MessageBar, MessageBarBody, OverlayDrawer, Tooltip
} from "@fluentui/react-components";
import { hasDrafts } from "./InlineEdit.tsx";
import { ArrowLeft16Regular, Dismiss20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";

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

/** "Discard what you typed?" — the one question any leaving-with-typing asks, whatever shell carries the typing.
 *  Discard throws the typing away: it wears the danger red, not the brand blue that marks the way forward. */
export function DiscardDialog({ onDiscard, onKeep }: { onDiscard(): void; onKeep(): void }) {
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onKeep(); }}>
      <DialogSurface className="gp-dialog">
        <DialogBody>
          <DialogTitle>Discard what you typed?</DialogTitle>
          <DialogActions>
            <Button onClick={onKeep}>Keep typing</Button>
            <Button className="gp-btn-danger" onClick={onDiscard}>Discard</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** The save-outcome state every writing form shares: the submit disables while the write is in flight, a refused
 *  save is said inline, and the form never closes before the outcome — the typing is never eaten. The write itself
 *  stays the caller's: `run` only hands it `onDone`, so the same hook serves admin and member flows. */
export function useFormSave(onSaved: () => void) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // The save answers after the render that started it; reach the success handler of the moment, not the closure.
  const savedRef = useRef(onSaved);
  useEffect(() => { savedRef.current = onSaved; }, [onSaved]);
  const run = useCallback((apply: (onDone: (ok: boolean) => void) => void, andThen?: () => void) => {
    setSaving(true); setFailed(false);
    apply((ok) => { setSaving(false); if (ok) (andThen ?? savedRef.current)(); else setFailed(true); });
  }, []);
  return { saving, failed, run };
}

/** The inline note a form shows when its save was refused: the entries are still there. */
export const SaveRefusedNote = () => (
  <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>
);

export function FormModal({ title, kicker, onCancel, onSubmit, actions, noValidate, formRef, wide, dirty, busy, children }: {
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
  /** Something in this form differs from the saved record, so a refresh — or leaving it — asks before dropping it. */
  dirty?: boolean;
  /** A write is in flight: the form stays put until its outcome arrives, so Escape or Cancel can't eat it. */
  busy?: boolean;
  children: ReactNode;
}) {
  useFormDraft(!!dirty);
  // A form starts in its first field, not on Close.
  const bodyRef = useRef<HTMLDivElement>(null);
  useFocusOn(() => bodyRef.current?.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), textarea:not([disabled]), [role=combobox]:not([aria-disabled=true])"), "form");
  // Leaving a dirty form asks before it discards, exactly as a single typed field does on a record (one rule).
  const [leaving, setLeaving] = useState(false);
  const close = () => { if (busy) return; dirty ? setLeaving(true) : onCancel(); };
  return (
    <>
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !busy) close(); }}>
      <DialogSurface className={"gp-modal gp-form-modal " + (wide ? "is-medium" : "is-small")}>
        <form className="gp-modal-form" noValidate={noValidate} ref={formRef} onSubmit={onSubmit}>
          <header className="gp-modal-head">
            <div className="gp-modal-titles">
              <DialogTitle as="h2" className="gp-modal-title">{title}</DialogTitle>
              {kicker && <div className="gp-modal-sub">{kicker}</div>}
            </div>
            <div className="gp-modal-tools">
              <Tooltip content="Close" relationship="label">
                <Button appearance="subtle" icon={<Dismiss20Regular />} onClick={close} disabled={busy} />
              </Tooltip>
            </div>
          </header>
          <div className="gp-modal-body gp-dialog-body" ref={bodyRef}>{children}</div>
          <footer className="gp-modal-foot gp-modal-actions">
            <Button onClick={close} disabled={busy}>Cancel</Button>
            {actions}
          </footer>
        </form>
      </DialogSurface>
    </Dialog>
    {leaving && <DiscardDialog onDiscard={onCancel} onKeep={() => setLeaving(false)} />}
    </>
  );
}

export type DrawerKind = "gate" | "phase" | "gallery" | "request" | "raid";

const DRAWER_KIND_LABEL: Record<DrawerKind, string> = {
  gate: "Gate",
  phase: "Phase",
  gallery: "Gallery",
  request: "Spending request",
  raid: "RAID item",
};

export interface DrawerTrailItem {
  key: string;
  kind: DrawerKind;
  title: string;
  kindLabel?: string;
  onSelect(): void;
}

const MAX_PEEK = 3;

/** Right-side inspector drawer for sub-project records (Gate, Phase, Gallery, Spending request, RAID item).
 *  Top bar holds navigation/window tools (`← Previous`, `Open project`, `On roadmap`, `✕`);
 *  when drilled down, ancestor pages peek out on the left like offset pages in a book. */
export function InspectorDrawer({ title, kind, kindLabel, meta, size = "large", onClose, onBack, backLabel, trail, actions, subHeader, foot, children, className, recordKey }: {
  title: ReactNode;
  kind?: DrawerKind;
  kindLabel?: string;
  recordKey?: string;
  /** Quiet location & project context rendered underneath the heading. */
  meta?: ReactNode;
  size?: "medium" | "large";
  onClose(): void;
  onBack?(): void;
  backLabel?: string;
  trail?: DrawerTrailItem[];
  actions?: ReactNode;
  subHeader?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useFocusOn(() => titleRef.current, recordKey);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [recordKey]);
  const [leaving, setLeaving] = useState<() => void>();
  const guard = (go: () => void) => () => { if (hasDrafts()) setLeaving(() => go); else go(); };
  const close = guard(onClose);
  const back = onBack && guard(onBack);
  const kindText = kind ? (kindLabel ?? DRAWER_KIND_LABEL[kind]) : undefined;
  const visibleTrail = trail && trail.length > 0 ? trail.slice(-MAX_PEEK) : [];
  const hiddenCount = trail ? Math.max(0, trail.length - MAX_PEEK) : 0;
  return (
    <>
      <OverlayDrawer open position="end" size={size}
        className={`gp-inspector is-${size}${visibleTrail.length ? " has-trail" : ""}${className ? " " + className : ""}`}
        onOpenChange={(_, d) => {
          if (d.open) return;
          if (d.type === "escapeKeyDown" && back) back();
          else close();
        }}>
        {visibleTrail.length > 0 && (
          <div className="gp-drawer-peeks" role="navigation" aria-label="Parent records">
            {visibleTrail.map((item, idx) => {
              const depthFromTop = visibleTrail.length - idx;
              const itemKind = item.kindLabel ?? DRAWER_KIND_LABEL[item.kind];
              return (
                <Tooltip key={item.key} content={`Back to ${itemKind.toLowerCase()}: ${item.title}`} relationship="label" positioning="before">
                  <button
                    type="button"
                    className={`gp-drawer-peek is-depth-${depthFromTop}`}
                    aria-label={`Back to ${item.title}`}
                    onClick={guard(item.onSelect)}>
                    <span className="gp-drawer-peek-icon" aria-hidden="true">
                      {idx === 0 && hiddenCount > 0 ? `+${hiddenCount}` : <ArrowLeft16Regular />}
                    </span>
                    <span className="gp-drawer-peek-label">
                      <span className="gp-drawer-peek-kind">{itemKind}</span>
                      <span className="gp-drawer-peek-title">{item.title}</span>
                    </span>
                  </button>
                </Tooltip>
              );
            })}
          </div>
        )}
        <DrawerHeader className={"gp-inspector-head" + (subHeader ? " has-sub" : "")}>
          <div className="gp-inspector-bar">
            {onBack ? (
              <Button appearance="subtle" size="small" icon={<ArrowLeft16Regular />} onClick={back} className="gp-inspector-back">
                {backLabel ?? "Back"}
              </Button>
            ) : <span />}
            <div className="gp-modal-tools">
              {actions}
              <Tooltip content={visibleTrail.length ? "Close all (Esc steps back)" : "Close (Esc)"} relationship="label">
                <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
              </Tooltip>
            </div>
          </div>
          <DrawerHeaderTitle heading={{ as: "h2", className: "gp-modal-title", ref: titleRef, tabIndex: -1 }}>
            {title}
          </DrawerHeaderTitle>
          {(kindText || meta) && (
            <p className="gp-inspector-meta">
              {kindText && <span className="gp-inspector-kind">{kindText}</span>}
              {kindText && meta && <span className="gp-essence-sep" aria-hidden="true">·</span>}
              {meta && <span>{meta}</span>}
            </p>
          )}
          {subHeader && <div className="gp-inspector-sub">{subHeader}</div>}
        </DrawerHeader>
        <DrawerBody className="gp-inspector-body" ref={bodyRef}>{children}</DrawerBody>
        {foot && <DrawerFooter className="gp-inspector-foot">{foot}</DrawerFooter>}
      </OverlayDrawer>
      {leaving && <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />}
    </>
  );
}
