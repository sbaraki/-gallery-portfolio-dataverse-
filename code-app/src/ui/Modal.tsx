/** The app's overlay & docked inspector shells:
 *  - InspectorDrawer: docked right-side rail (>=1024px, resizable 380–560px, default 440px, no backdrop) that keeps
 *    the Roadmap live and interactive; automatically falls back to a single-layer OverlayDrawer under 1024px.
 *  - FormModal: action forms — supports both centered Dialog mode and `inline` mode inside the docked inspector rail
 *    (so routine edits never stack a modal on top of the inspector).
 *  - DiscardDialog: small centered alert dialog when leaving unsaved typing. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogSurface, DialogTitle,
  DrawerBody, DrawerFooter, DrawerHeader, DrawerHeaderTitle,
  MessageBar, MessageBarBody, OverlayDrawer, Tooltip
} from "@fluentui/react-components";
import { hasDrafts } from "./InlineEdit.tsx";
import { Dismiss20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type Ref } from "react";

/** An open form holds typing: register the ones that changed, so refresh asks before dropping them (InlineEdit's
 *  hasDrafts covers in-place fields). */
const formDrafts = new Set<string>();
export const hasFormDrafts = () => formDrafts.size > 0;
export const hasAnyDrafts = () => hasDrafts() || hasFormDrafts();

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

/** "Discard what you typed?" — the one question any leaving-with-typing asks, whatever shell carries the typing. */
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
 *  save is said inline, and the form never closes before the outcome — the typing is never eaten. */
export function useFormSave(onSaved: () => void) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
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

export function FormModal({ title, kicker, onCancel, onSubmit, actions, noValidate, formRef, wide, dirty, busy, inline, children }: {
  title: ReactNode;
  /** One quiet line above or below the title: what the record belongs to. */
  kicker?: ReactNode;
  onCancel(): void;
  onSubmit(e: FormEvent<HTMLFormElement>): void;
  /** The primary button (type="submit"); Cancel accompanies it. */
  actions: ReactNode;
  noValidate?: boolean;
  formRef?: Ref<HTMLFormElement>;
  /** Room for a table of fields (a phase plan). */
  wide?: boolean;
  /** Something in this form differs from the saved record, so a refresh — or leaving it — asks before dropping it. */
  dirty?: boolean;
  /** A write is in flight: the form stays put until its outcome arrives, so Escape or Cancel can't eat it. */
  busy?: boolean;
  /** Render in-place inside the docked right-side inspector instead of stacking a centered modal dialog. */
  inline?: boolean;
  children: ReactNode;
}) {
  useFormDraft(!!dirty);
  const bodyRef = useRef<HTMLDivElement>(null);
  useFocusOn(() => bodyRef.current?.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), textarea:not([disabled]), [role=combobox]:not([aria-disabled=true])"), "form");
  const [leaving, setLeaving] = useState(false);
  const close = useCallback(() => { if (busy) return; dirty ? setLeaving(true) : onCancel(); }, [busy, dirty, onCancel]);

  useEffect(() => {
    if (!inline) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy || leaving) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("[role=listbox], [role=menu], [role=alertdialog]")) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [inline, busy, leaving, close]);

  if (inline) {
    return (
      <>
        <form className="gp-inline-form" noValidate={noValidate} ref={formRef} onSubmit={onSubmit}>
          <div className="gp-inline-form-head">
            <h3 className="gp-inline-form-title">{title}</h3>
            {kicker && <span className="gp-inline-form-kicker">{kicker}</span>}
          </div>
          <div className="gp-inline-form-body gp-dialog-body" ref={bodyRef}>{children}</div>
          <div className="gp-panel-foot gp-inline-form-foot">
            {actions}
            <Button onClick={close} disabled={busy}>Cancel</Button>
          </div>
        </form>
        {leaving && <DiscardDialog onDiscard={onCancel} onKeep={() => setLeaving(false)} />}
      </>
    );
  }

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

export type DrawerKind = "gate" | "phase" | "gallery" | "request" | "raid" | "project";

const RAIL_WIDTH_KEY = "gp.inspectorRailWidth";
const DEFAULT_RAIL_W = 440;
const MIN_RAIL_W = 380;
const MAX_RAIL_W = 560;

function readRailWidth(): number {
  try {
    const v = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (v >= MIN_RAIL_W && v <= MAX_RAIL_W) return v;
  } catch { /* ignore */ }
  return DEFAULT_RAIL_W;
}

function saveRailWidth(w: number) {
  try { localStorage.setItem(RAIL_WIDTH_KEY, String(w)); } catch { /* ignore */ }
}

function useDesktopDock(): boolean {
  const [dock, setDock] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setDock(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dock;
}

/** Right-side inspector rail for Roadmap & Portfolio records (Unified Stage, Project, Gallery, Spending, RAID).
 *  Docks inline at 440px (resizable 380–560px) on desktop (>=1024px) with no dark backdrop so the Roadmap stays
 *  live and interactive; falls back to a single-layer OverlayDrawer on narrower viewports. */
export function InspectorDrawer({ title, subtitle, crumb, tabs, onClose, actions, foot, children, className, accent, recordKey, ariaLabel = "Inspector" }: {
  title?: ReactNode;
  subtitle?: ReactNode;
  crumb?: ReactNode;
  tabs?: ReactNode;
  recordKey?: string;
  onClose(): void;
  actions?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Optional accent colour for the top hairline (e.g., site colour on Project drawers). */
  accent?: string;
  /** Accessible landmark label for the docked rail. */
  ariaLabel?: string;
}) {
  const desktopDock = useDesktopDock();
  const [railWidth, setRailWidth] = useState<number>(readRailWidth);
  const [dragging, setDragging] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [recordKey]);

  const [leaving, setLeaving] = useState<() => void>();
  const guard = useCallback((go: () => void) => () => {
    if (hasDrafts() || hasFormDrafts()) setLeaving(() => go);
    else go();
  }, []);
  const close = useCallback(() => { guard(onClose)(); }, [guard, onClose]);

  // Escape closes the docked rail when no dialog, menu, or text input is handling it.
  useEffect(() => {
    if (!desktopDock) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as HTMLElement | null;
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable
        || t.closest("[role=dialog], [role=alertdialog], [role=listbox], [role=menu]"))) return;
      if (document.querySelector("[role=dialog], [role=alertdialog]")) return;
      e.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktopDock, close]);

  useEffect(() => () => { document.body.classList.remove("gp-resizing"); }, []);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    setDragging(true);
    document.body.classList.add("gp-resizing");
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(MIN_RAIL_W, Math.min(MAX_RAIL_W, Math.round(window.innerWidth - ev.clientX)));
      setRailWidth(next);
    };
    const onUp = (ev: MouseEvent) => {
      setDragging(false);
      document.body.classList.remove("gp-resizing");
      const finalW = Math.max(MIN_RAIL_W, Math.min(MAX_RAIL_W, Math.round(window.innerWidth - ev.clientX)));
      saveRailWidth(finalW);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const resetWidth = () => { setRailWidth(DEFAULT_RAIL_W); saveRailWidth(DEFAULT_RAIL_W); };

  const headerInner = (
    <>
      <div className="gp-inspector-bar">
        <div className="gp-inspector-crumb">{crumb}</div>
        <div className="gp-modal-tools">
          {actions}
          <Tooltip content="Close (Esc)" relationship="label">
            <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
          </Tooltip>
        </div>
      </div>
      {title && <h2 className="gp-rail-title">{title}</h2>}
      {subtitle && <p className="gp-inspector-meta">{subtitle}</p>}
      {tabs && <div className="gp-rail-tabs">{tabs}</div>}
    </>
  );

  if (desktopDock) {
    return (
      <>
        <div
          className={"gp-rail-splitter" + (dragging ? " is-dragging" : "")}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize inspector panel"
          title="Drag to resize (double-click to reset)"
          onMouseDown={startResize}
          onDoubleClick={resetWidth}
        >
          <span className="gp-rail-splitter-grip" aria-hidden="true" />
        </div>
        <aside
          className={"gp-rail gp-inspector" + (className ? " " + className : "")}
          style={{ width: `${railWidth}px`, ...(accent ? { "--gp-rail-accent": accent } as CSSProperties : {}) }}
          aria-label={ariaLabel}
        >
          <header className={"gp-rail-head" + (tabs ? " has-tabs" : "")}>
            {headerInner}
          </header>
          <div className="gp-rail-body" ref={bodyRef}>{children}</div>
          {foot && <footer className="gp-rail-foot">{foot}</footer>}
        </aside>
        {leaving && <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />}
      </>
    );
  }

  return (
    <>
      <OverlayDrawer open position="end" className={"gp-inspector gp-inspector-overlay" + (className ? " " + className : "")}
        style={accent ? { "--gp-rail-accent": accent } as CSSProperties : undefined}
        aria-label={ariaLabel}
        onOpenChange={(_, d) => { if (!d.open) close(); }}>
        <DrawerHeader className={"gp-rail-head" + (tabs ? " has-tabs" : "")}>
          <div className="gp-inspector-bar">
            <div className="gp-inspector-crumb">{crumb}</div>
            <div className="gp-modal-tools">
              {actions}
              <Tooltip content="Close (Esc)" relationship="label">
                <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
              </Tooltip>
            </div>
          </div>
          {title && (
            <DrawerHeaderTitle heading={{ as: "h2", className: "gp-rail-title" }}>
              {title}
            </DrawerHeaderTitle>
          )}
          {subtitle && <p className="gp-inspector-meta">{subtitle}</p>}
          {tabs && <div className="gp-rail-tabs">{tabs}</div>}
        </DrawerHeader>
        <DrawerBody className="gp-rail-body" ref={bodyRef}>{children}</DrawerBody>
        {foot && <DrawerFooter className="gp-rail-foot">{foot}</DrawerFooter>}
      </OverlayDrawer>
      {leaving && <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />}
    </>
  );
}
