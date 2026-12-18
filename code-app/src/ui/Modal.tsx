/** The app's overlay & docked inspector shells:
 *  - InspectorDrawer: docked right-side rail (>=1024px, no backdrop) in two sizes ("project" or "compact"),
 *    falling back to a Fluent OverlayDrawer on smaller viewports.
 *  - FormModal: action forms — supports both centered Dialog mode and `inline` mode inside the inspector
 *    (so routine edits never stack a modal on top of the inspector).
 *  - DiscardDialog: small centered alert dialog when leaving unsaved typing. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogSurface, DialogTitle,
  DrawerBody, DrawerFooter, DrawerHeader, DrawerHeaderTitle,
  MessageBar, MessageBarBody, OverlayDrawer, Tooltip
} from "@fluentui/react-components";
import { hasDrafts } from "./InlineEdit.tsx";
import { Dismiss20Regular } from "@fluentui/react-icons";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type Ref } from "react";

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
  const inFlight = useRef(false);
  const savedRef = useRef(onSaved);
  useEffect(() => { savedRef.current = onSaved; }, [onSaved]);
  const run = useCallback((apply: (onDone: (ok: boolean) => void) => void, andThen?: () => void) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true); setFailed(false);
    apply((ok) => { inFlight.current = false; setSaving(false); if (ok) (andThen ?? savedRef.current)(); else setFailed(true); });
  }, []);
  return { saving, failed, run };
}

/** The inline note a form shows when its save was refused: the entries are still there. */
export const SaveRefusedNote = () => (
  <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>
);

export function FormModal({ title, kicker, onCancel, onSubmit, actions, noValidate = true, formRef, wide, dirty, busy, inline, children }: {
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
            <Button onClick={close} disabled={busy}>Cancel</Button>
            {actions}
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
              <Tooltip content="Close (Esc)" relationship="label">
                <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} disabled={busy} />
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

export type DrawerSize = "compact" | "project";

export function useDesktopDock(): boolean {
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

/** Right-side inspector rail for Roadmap & Portfolio records (Unified Stage, Project Sidebar, Gallery, Spending, RAID).
 *  Docks inline on desktop (>=1024px) at one consistent width (--gp-rail-w) with no dark backdrop so the Roadmap
 *  stays live and steady; falls back to a single-layer OverlayDrawer on narrower viewports. */
export function InspectorDrawer({
  title, subtitle, heroEnd, crumb, tabs, size = "compact",
  onClose, onEscape, actions, foot, children, className, accent, recordKey, ariaLabel = "Inspector"
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  heroEnd?: ReactNode;
  crumb?: ReactNode;
  tabs?: ReactNode;
  size?: DrawerSize;
  recordKey?: string;
  onClose(): void;
  onEscape?: () => void;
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
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [recordKey]);

  const [leaving, setLeaving] = useState<() => void>();
  const guard = useCallback((go: () => void) => () => {
    if (hasDrafts() || hasFormDrafts()) setLeaving(() => go);
    else go();
  }, []);
  const close = useCallback(() => { guard(onClose)(); }, [guard, onClose]);

  // Escape closes the docked rail (or steps back via onEscape) when no dialog, menu, or text input is handling it.
  useEffect(() => {
    if (!desktopDock) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as HTMLElement | null;
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable
        || t.closest("[role=dialog], [role=alertdialog], [role=listbox], [role=menu]"))) return;
      if (document.querySelector("[role=dialog], [role=alertdialog]")) return;
      e.preventDefault();
      if (onEscape) onEscape();
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktopDock, close, onEscape]);

  if (desktopDock) {
    return (
      <>
        <aside
          className={"gp-rail gp-inspector is-size-" + size + (className ? " " + className : "")}
          style={accent ? { "--gp-rail-accent": accent } as CSSProperties : undefined}
          aria-label={ariaLabel}
        >
          <header className={"gp-rail-head" + (tabs ? " has-tabs" : "")}>
            {crumb && (
              <div className="gp-inspector-bar">
                <div className="gp-inspector-crumb">{crumb}</div>
                <div className="gp-modal-tools">
                  {actions}
                  <Tooltip content={onEscape ? "Close sidebar" : "Close (Esc)"} relationship="label">
                    <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
                  </Tooltip>
                </div>
              </div>
            )}
            {(title || subtitle || heroEnd || !crumb) && (
              <div className="gp-rail-hero">
                <div className="gp-rail-hero-main">
                  {title && <h2 className="gp-rail-title">{title}</h2>}
                  {subtitle && <p className="gp-inspector-meta">{subtitle}</p>}
                </div>
                {heroEnd && <div className="gp-rail-hero-end">{heroEnd}</div>}
                {!crumb && (
                  <div className="gp-modal-tools gp-rail-hero-tools">
                    {actions}
                    <Tooltip content={onEscape ? "Close sidebar" : "Close (Esc)"} relationship="label">
                      <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
                    </Tooltip>
                  </div>
                )}
              </div>
            )}
            {tabs && <div className="gp-rail-tabs">{tabs}</div>}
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
          {crumb && (
            <div className="gp-inspector-bar">
              <div className="gp-inspector-crumb">{crumb}</div>
              <div className="gp-modal-tools">
                {actions}
                <Tooltip content="Close (Esc)" relationship="label">
                  <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
                </Tooltip>
              </div>
            </div>
          )}
          {(title || subtitle || heroEnd || !crumb) && (
            <div className="gp-rail-hero">
              <div className="gp-rail-hero-main">
                {title && (
                  <DrawerHeaderTitle heading={{ as: "h2", className: "gp-rail-title" }}>
                    {title}
                  </DrawerHeaderTitle>
                )}
                {subtitle && <p className="gp-inspector-meta">{subtitle}</p>}
              </div>
              {heroEnd && <div className="gp-rail-hero-end">{heroEnd}</div>}
              {!crumb && (
                <div className="gp-modal-tools gp-rail-hero-tools">
                  {actions}
                  <Tooltip content="Close (Esc)" relationship="label">
                    <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
                  </Tooltip>
                </div>
              )}
            </div>
          )}
          {tabs && <div className="gp-rail-tabs">{tabs}</div>}
        </DrawerHeader>
        <DrawerBody className="gp-rail-body" ref={bodyRef}>{children}</DrawerBody>
        {foot && <DrawerFooter className="gp-rail-foot">{foot}</DrawerFooter>}
      </OverlayDrawer>
      {leaving && <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />}
    </>
  );
}

type SheetMode = "overlay" | "docked";
const SheetModeContext = createContext<SheetMode>("overlay");

function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    setMatches(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

/** Wide centered 2-column Project Modal with an optional in-modal Slide-Over Details Sheet (or compact read-only card). */
export function ProjectModal({
  title, subtitle, crumb, actions, foot, onClose, sheet, defaultSheet, compact, ariaLabel, children
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  crumb?: ReactNode;
  actions?: ReactNode;
  foot?: ReactNode;
  onClose(): void;
  sheet?: ReactNode;
  defaultSheet?: ReactNode;
  compact?: boolean;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const headRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const isWide = useMinWidth(1280);
  const sheetMode: SheetMode = !compact && isWide ? "docked" : "overlay";
  const hadSheetOnMount = useRef(!!sheet);
  useEffect(() => {
    if (hadSheetOnMount.current) return;
    const id = setTimeout(() => {
      if (headRef.current?.inert) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && contentRef.current?.contains(active)) return;
      headRef.current?.querySelector<HTMLElement>(".gp-modal-title")?.focus({ preventScroll: true });
    }, 50);
    return () => clearTimeout(id);
  }, []);
  const [leaving, setLeaving] = useState(false);
  const close = useCallback(() => {
    if (hasAnyDrafts()) setLeaving(true);
    else onClose();
  }, [onClose]);

  useEffect(() => {
    const inert = !!sheet && sheetMode === "overlay";
    if (headRef.current) headRef.current.inert = inert;
    if (contentRef.current) contentRef.current.inert = inert;
    if (footRef.current) footRef.current.inert = inert;
  }, [sheet, sheetMode]);

  useEffect(() => {
    if (sheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || leaving) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("[role=listbox], [role=menu], [role=alertdialog], .gp-inline-form, .gp-inline-edit, .gp-plan-card-edit, .gp-check-form, .gp-check-quickadd, .gp-cat-plan-input")) return;
      if (document.querySelectorAll("[role=dialog], [role=alertdialog]").length > 1) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [sheet, leaving, close]);

  if (!compact) {
    return (
      <>
        <section className="gp-project-page" aria-label={ariaLabel} aria-labelledby={ariaLabel ? undefined : titleId}>
          <div className="gp-pm-top" ref={headRef}>
            <header className="gp-pm-head">
              <div className="gp-pm-head-main">
                <h1 id={titleId} className="gp-modal-title" tabIndex={-1}>{title}</h1>
                {(crumb || subtitle) && (
                  <div className="gp-modal-sub gp-pm-sub">
                    {crumb}
                    {crumb && subtitle && <span className="gp-crumb-sep" aria-hidden="true">·</span>}
                    {subtitle}
                  </div>
                )}
              </div>
              <div className="gp-modal-tools">
                {actions}
                <Tooltip content="Back to Roadmap (Esc)" relationship="label">
                  <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
                </Tooltip>
              </div>
            </header>
          </div>
          <div className="gp-pm-body">
            <div className="gp-pm-content" ref={contentRef}>{children}</div>
            <SheetModeContext.Provider value={sheetMode}>
              {sheet ?? (sheetMode === "docked" ? defaultSheet : undefined)}
            </SheetModeContext.Provider>
          </div>
          {foot !== undefined && <footer className="gp-modal-foot" ref={footRef}>{foot}</footer>}
        </section>
        {leaving && <DiscardDialog onDiscard={onClose} onKeep={() => setLeaving(false)} />}
      </>
    );
  }

  return (
    <>
      <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !(sheet && d.type === "escapeKeyDown")) close(); }}>
        <DialogSurface
          className="gp-modal gp-project-modal is-compact"
          aria-label={ariaLabel}
        >
          <div className="gp-pm-top" ref={headRef}>
            <header className="gp-pm-head">
              <div className="gp-pm-head-main">
                <DialogTitle as="h2" className="gp-modal-title" tabIndex={-1}>{title}</DialogTitle>
                {(crumb || subtitle) && (
                  <div className="gp-modal-sub gp-pm-sub">
                    {crumb}
                    {crumb && subtitle && <span className="gp-crumb-sep" aria-hidden="true">·</span>}
                    {subtitle}
                  </div>
                )}
              </div>
              <div className="gp-modal-tools">
                {actions}
                <Tooltip content="Close (Esc)" relationship="label">
                  <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close" onClick={close} />
                </Tooltip>
              </div>
            </header>
          </div>
          <div className="gp-pm-body">
            <div className="gp-pm-content" ref={contentRef}>{children}</div>
            <SheetModeContext.Provider value={sheetMode}>
              {sheet ?? (sheetMode === "docked" ? defaultSheet : undefined)}
            </SheetModeContext.Provider>
          </div>
          {foot !== undefined && <footer className="gp-modal-foot" ref={footRef}>{foot}</footer>}
        </DialogSurface>
      </Dialog>
      {leaving && <DiscardDialog onDiscard={onClose} onKeep={() => setLeaving(false)} />}
    </>
  );
}

/** In-workspace Details Sheet: docked side-by-side on wide screens (>=1280px), or slide-over overlay on narrow screens & inside modals. */
export function DetailsSheet({
  crumb, overlayCrumb, title, subtitle, actions, onClose, closeLabel = "Close details", recordKey, ariaLabel = "Details", children
}: {
  crumb?: ReactNode;
  overlayCrumb?: ReactNode;
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  onClose(): void;
  closeLabel?: string;
  recordKey?: string;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const mode = useContext(SheetModeContext);
  const docked = mode === "docked";
  const effectiveCrumb = overlayCrumb && crumb
    ? <>{overlayCrumb}<span className="gp-crumb-sep" aria-hidden="true">›</span>{crumb}</>
    : (overlayCrumb ?? crumb);
  const sheetRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
  useLayoutEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [recordKey]);

  useEffect(() => {
    const id = setTimeout(() => {
      const sheet = sheetRef.current;
      if (!sheet) return;
      if (sheet.contains(document.activeElement) && document.activeElement !== sheet) return;
      if (docked) {
        const titleEl = sheet.querySelector<HTMLElement>(".gp-ds-title");
        (titleEl ?? sheet).focus({ preventScroll: true });
        return;
      }
      const first = sheet.querySelector<HTMLElement>(
        "input:not([type=hidden]):not([disabled]), textarea:not([disabled]), [role=combobox]:not([aria-disabled=true]), .gp-ds-title"
      );
      (first ?? sheet).focus({ preventScroll: true });
    }, 0);
    return () => {
      clearTimeout(id);
      const prev = returnFocusRef.current;
      if (prev && prev.isConnected) setTimeout(() => prev.focus({ preventScroll: true }), 0);
    };
  }, [docked]);

  const [leaving, setLeaving] = useState(false);
  const close = useCallback(() => {
    if (hasAnyDrafts()) setLeaving(true);
    else onClose();
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!docked && e.key === "Tab" && !leaving && sheetRef.current) {
        if (document.querySelectorAll(".fui-DialogSurface").length > 1 || document.querySelector("[role=alertdialog]")) return;
        if (target?.closest("[role=listbox], [role=menu], .fui-PopoverSurface, .fui-Calendar")) return;
        const focusable = Array.from(sheetRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )).filter((el) => el.offsetParent !== null);
        if (focusable.length > 0) {
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const active = document.activeElement as HTMLElement | null;
          if (e.shiftKey && (active === first || !sheetRef.current.contains(active))) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && (active === last || !sheetRef.current.contains(active))) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (e.key !== "Escape" || leaving) return;
      if (target?.closest("[role=listbox], [role=menu], [role=alertdialog], [aria-expanded=true], .fui-PopoverSurface, .fui-Calendar, .gp-inline-form, .gp-inline-edit, .gp-plan-card-edit, .gp-check-form, .gp-check-quickadd, .gp-cat-plan-input")) return;
      if (document.querySelectorAll(".fui-DialogSurface").length > 1 || document.querySelector("[role=alertdialog]")) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [docked, leaving, close]);

  return (
    <>
      {!docked && <div className="gp-details-scrim" onClick={close} aria-hidden="true" />}
      <section ref={sheetRef} className={"gp-details-sheet" + (docked ? " is-docked" : "")} role="region" tabIndex={-1} aria-label={ariaLabel}>
        <header className="gp-ds-head">
          {effectiveCrumb ? (
            <div className="gp-inspector-bar">
              <div className="gp-inspector-crumb">{effectiveCrumb}</div>
              <div className="gp-modal-tools">
                {actions}
                <Tooltip content={`${closeLabel} (Esc)`} relationship="label">
                  <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label={closeLabel} onClick={close} />
                </Tooltip>
              </div>
            </div>
          ) : (
            <div className="gp-ds-hero">
              <div className="gp-ds-hero-row">
                {title && <h3 className="gp-ds-title" tabIndex={-1}>{title}</h3>}
                <div className="gp-modal-tools">
                  {actions}
                  <Tooltip content={`${closeLabel} (Esc)`} relationship="label">
                    <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label={closeLabel} onClick={close} />
                  </Tooltip>
                </div>
              </div>
              {subtitle && <p className="gp-inspector-meta">{subtitle}</p>}
            </div>
          )}
        </header>
        <div className="gp-ds-body" ref={bodyRef}>
          {effectiveCrumb && (title || subtitle) && (
            <div className="gp-ds-hero gp-ds-hero-body">
              {title && <h3 className="gp-ds-title" tabIndex={-1}>{title}</h3>}
              {subtitle && <p className="gp-inspector-meta">{subtitle}</p>}
            </div>
          )}
          {children}
        </div>
      </section>
      {leaving && <DiscardDialog onDiscard={onClose} onKeep={() => setLeaving(false)} />}
    </>
  );
}
