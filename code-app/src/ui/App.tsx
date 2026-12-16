/** Shell: header and navigation, data, role, toasts; the screens below it. */
import {
  Badge, Button, Menu, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarActions, MessageBarBody, Spinner, Toast, ToastFooter, ToastTitle, Toaster, Tooltip,
  useId, useToastController
} from "@fluentui/react-components";
import { ArrowSync20Regular, ChevronDown16Regular, Eye16Regular, LockClosed20Regular, LockOpen20Filled, Settings20Filled, Settings20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../data/store.ts";
import type { Source } from "../data/sources.ts";
import { isISODay, todayISO } from "../domain/dates.ts";
import type { Changes } from "../domain/stageGate.ts";
import { canWorkOn, mayApply, type Me } from "../domain/access.ts";
import { isCustomizer, saveText, type ApplyOptions, type ChartSpotType, type Ctx, type Need, type Role } from "./ctx.ts";
import { formatSyncTime } from "./bits.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { hasDrafts } from "./InlineEdit.tsx";
import { OpenRecord, type RailRecord } from "./Records.tsx";
import { DiscardDialog, hasFormDrafts } from "./Modal.tsx";
import { RoadmapScreen } from "./RoadmapScreen.tsx";
import { MyWorkSidebar } from "./MyWorkSidebar.tsx";
import { SetupDialog } from "./SetupDialog.tsx";
import { NewProjectForm } from "./setupForms.tsx";
import { routeFromParams, sanitizeRoute, useRoute, withoutInspector, withOpen, type Open, type Route } from "./route.ts";
import { notifyAssignees } from "./notify.ts";
import { filterPortfolio, isFiltered } from "../domain/roadmap.ts";
import { useSharedFilter } from "./Filters.tsx";

/** Docked right-side inspector and My Work rail host; the Roadmap stays live beside the rail. */

import type { Portfolio, User } from "../domain/types.ts";

function recordProjectId(data: Portfolio, o: Open): string | undefined {
  if (o.type === "gate") return data.gates.find((g) => g.id === o.id)?.projectId;
  if (o.type === "phase") return data.phases.find((p) => p.id === o.id)?.projectId;
  if (o.type === "request") return data.expenses.find((e) => e.id === o.id)?.projectId;
  if (o.type === "raid") return data.raidItems.find((r) => r.id === o.id)?.projectId;
  if (o.type === "workplan") {
    const c = data.gateCriteria.find((x) => x.id === o.id);
    return c ? data.gates.find((g) => g.id === c.gateId)?.projectId : undefined;
  }
  return undefined;
}

export function App({ source }: { source: Source }) {
  const store = useStore(source.adapter);
  const [rawRoute, goRoute] = useRoute();
  const route = useMemo(() => sanitizeRoute(rawRoute), [rawRoute]);
  // Any routing counts as a choice made: the member landing (below) fires only while the opening screen is still untouched.
  const routed = useRef(false);
  const go = useCallback((r: Route) => { routed.current = true; goRoute(r); }, [goRoute]);
  const routeRef = useRef(route);
  routeRef.current = route;
  useEffect(() => {
    if (!source.launchParams) return;
    let live = true;
    source.launchParams().then((params) => {
      if (!live || !params || routed.current) return;
      const cur = routeRef.current;
      if (cur.select || cur.work) return;
      const launched = routeFromParams(params);
      if (launched) go(launched);
    }, () => {});
    return () => { live = false; };
  }, [source, go]);
  const [filter, setFilter] = useSharedFilter(store.data, route);
  // Dataverse decides the role (source.access); until it answers, the safer member view. The UI check mirrors the
  // security roles; it is never the boundary itself. The maker/customizer can toggle "View as member" to preview member UX.
  type PreviewMode = "customizer" | "admin" | "member" | "viewer";
  const [actualRole, setActualRole] = useState<Role>("member");
  const [previewMode, setPreviewMode] = useState<PreviewMode>(() => {
    if (source.kind !== "sample") return "customizer";
    const r = new URLSearchParams(location.search).get("role");
    return r === "admin" || r === "member" || r === "viewer" ? r : "customizer";
  });
  const [, setAccessLoaded] = useState(false);
  const [me, setMe] = useState<Me>({});
  const [user, setUser] = useState<string>();
  const [users, setUsers] = useState<User[]>([]);
  const isLiveCustomizer = actualRole === "admin" && isCustomizer({ user, me, users });
  const canPreview = source.kind === "sample" || isLiveCustomizer;
  const baseRole: Role = source.kind === "sample" ? "customizer" : isLiveCustomizer ? "customizer" : actualRole;
  const role: Role = canPreview
    ? (previewMode === "customizer" ? "customizer" : previewMode === "admin" ? "admin" : "member")
    : baseRole;
  const effectiveMe: Me = useMemo(() => (canPreview && previewMode === "viewer" ? { name: "Institutional Viewer" } : me), [canPreview, previewMode, me]);
  /* The same build runs in DEV and PROD: DEV says so in the header, so test work is never mistaken for the real thing. */
  const [isDev, setIsDev] = useState(false);
  useEffect(() => {
    if (source.kind !== "dataverse") return;
    let live = true;
    source.mail?.dev().then((d) => { if (live) setIsDev(d); }, () => {});
    return () => { live = false; };
  }, [source]);
  const [today] = useState(() => {
    const raw = new URLSearchParams(location.search).get("today");
    return raw && isISODay(raw) ? raw : todayISO();
  });
  const [creating, setCreating] = useState<{ galleryId?: string }>();
  const [spot, setSpot] = useState<Ctx["spot"]>();
  const [pendingRoute, setPendingRoute] = useState<Route>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editingDates, setEditingDates] = useState(false);
  // Centered modals for projects, sub-records, and Assigned to Me; the Roadmap stays full-width behind them.
  const railRecord: RailRecord | undefined = route.select;
  const [fromMyWork, setFromMyWork] = useState(false);
  const routeWork = !!route.work;
  const [workOpen, setWorkOpen] = useState(() => routeWork);
  useEffect(() => {
    setWorkOpen(routeWork);
  }, [routeWork]);
  const here = useCallback((): Route => ({ ...route, filter: isFiltered(filter) ? filter : undefined }), [route, filter]);
  const inspectorOpener = useRef<HTMLElement | null>(null);
  const open = useCallback((o: Open | undefined) => {
    const activeEl = document.activeElement as HTMLElement | null;
    if (!o) {
      inspectorOpener.current = null;
      setFromMyWork(false);
    } else if (!railRecord) {
      inspectorOpener.current = activeEl;
      const openedFromWork = !!activeEl?.closest(".gp-mywork, .gp-mywork-dialog");
      setFromMyWork(openedFromWork);
      if (openedFromWork && !route.work) setWorkOpen(false);
    }
    if (o && o.type !== "project" && route.select?.type === "project") {
      const sameProject = o.type !== "gallery" && !!store.data && recordProjectId(store.data, o) === route.select.id;
      go(withOpen(here(), o, !sameProject));
      return;
    }
    go(withOpen(here(), o));
  }, [go, here, railRecord, route.select, route.work, store.data]);
  const closeModal = useCallback(() => {
    setFromMyWork(false);
    go(withOpen(here(), undefined));
  }, [go, here]);
  const closeInspector = useCallback(() => {
    go(withoutInspector(here()));
  }, [go, here]);
  const backToProject = useCallback(() => {
    go(withoutInspector(here()));
  }, [go, here]);
  const toggleWork = useCallback((next: boolean) => {
    setWorkOpen(next);
    if (!next && route.work) go({ ...route, work: undefined });
  }, [go, route]);
  const returnToMyWork = useCallback(() => {
    setFromMyWork(false);
    setWorkOpen(true);
    go(withOpen(here(), undefined));
  }, [go, here]);
  useEffect(() => {
    if (railRecord || !inspectorOpener.current) return;
    const el = inspectorOpener.current;
    inspectorOpener.current = null;
    setTimeout(() => { if (el.isConnected) el.focus(); }, 0);
  }, [railRecord]);
  const showOnRoadmap = useCallback((o: { type: ChartSpotType; id: string }) => {
    // Focus goes to the record on the chart (RoadmapScreen), not back to whatever opened the modal.
    inspectorOpener.current = null;
    setSpot({ ...o, at: Date.now() });
    go({ view: "roadmap", ...(route.work ? { work: true } : {}), filter: isFiltered(filter) ? filter : undefined });
  }, [go, filter, route]);
  const guardedGo = useCallback((next: Route) => {
    if (hasDrafts() || hasFormDrafts()) { setPendingRoute(next); return; }
    go(next);
  }, [go]);
  const toasterId = useId("toaster");
  const { dispatchToast, dismissToast } = useToastController(toasterId);
  // Each undoable toast gets its own id, so its Undo can dismiss exactly that toast.
  const toastSeq = useRef(0);

  useEffect(() => {
    source.user().then(setUser).catch(() => undefined);
    source.users().then(setUsers).catch(() => undefined);
    source.access().then((a) => {
      setActualRole(a.role); setMe(a.me); setAccessLoaded(true);
    }).catch(() => { setAccessLoaded(true); });
  }, [source]);

  const toast = useCallback((title: string, intent: "success" | "warning" | "error" | "info" = "success") =>
    dispatchToast(<Toast><ToastTitle>{title}</ToastTitle></Toast>, { intent, timeout: 6000 }), [dispatchToast]);

  /** Customizer can do everything; Admin runs governance without setup/schedule mutations; Member works on assigned projects. */
  const can = useCallback((need: Need, projectId?: string) => {
    if (role === "customizer") return true;
    if (need === "customizer") return false;
    if (role === "admin") return true;
    return need === "member" && !!store.data && canWorkOn(role, store.data, projectId, effectiveMe);
  }, [role, effectiveMe, store.data]);

  /** Undo says what it did — it is the safety net for every irreversible click. */
  const undo = useCallback(() => {
    const label = store.undoLabel;
    if (!store.canUndo) return;
    store.undo();
    toast(`Undid: ${label}`, "info");
  }, [store, toast]);

  // A toast outlives the render that made it: its Undo must reach the undo of the moment of the click, not the
  // render-time closure (whose `store.canUndo` predates the change it just applied — an empty stack stays empty).
  const latestUndo = useRef(undo);
  useEffect(() => { latestUndo.current = undo; }, [undo]);

  /** The change toast carries its own way back: the same quiet Undo link as the record foot, one click from the act
   *  itself — a roadmap drag lands here too. It pauses while the pointer is on it, so reaching for Undo keeps it open. */
  const appliedToast = useCallback((title: string, undoHint?: string) => {
    const id = `gp-toast-${++toastSeq.current}`;
    dispatchToast(
      <Toast>
        <ToastTitle>{title}</ToastTitle>
        <ToastFooter>
          <button type="button" className="gp-link-btn gp-undo" onClick={() => { dismissToast(id); latestUndo.current(); }}>Undo</button>
          {undoHint && <span className="gp-toast-hint">— {undoHint}</span>}
        </ToastFooter>
      </Toast>,
      { intent: "success", timeout: 6000, pauseOnHover: true, toastId: id }
    );
  }, [dispatchToast, dismissToast]);

  const apply = useCallback((label: string, c: Changes, need: Need = "admin", opts?: ApplyOptions) => {
    // One check for every change: customizer owns setup/schedule, admin owns governance, member stays inside assigned projects.
    if (!store.data || !mayApply(role, store.data, c, effectiveMe, need)) {
      toast(
        need === "customizer" ? "Only the System Customizer can change institutional setup or the master schedule."
          : need === "admin" ? "Only an admin can do that."
          : "Only people assigned to this project can change it.",
        "warning"
      );
      opts?.onDone?.(false);
      return;
    }
    if (!c.patches.length && !c.creates.length && !c.removes?.length) { opts?.onDone?.(true); return; }
    const done = opts?.onDone;
    // Members have no Delete privilege on shared tables, so undoing a shared create would 403 in Dataverse.
    const memberSharedCreate = role === "member" && c.creates.length > 0;
    const isFinal = !!opts?.final || memberSharedCreate;
    store.apply(label, c, { ...opts, final: isFinal, onDone: (ok) => {
      done?.(ok);
      // Once the work landed, tell whoever it was assigned to (ui/notify.ts; store.data is the portfolio as it was).
      if (ok) void notifyAssignees({ mail: source.mail, users, data: store.data!, today, assignedBy: me.name }, c).then((r) => {
        if (r.told.length) toast(`Emailed ${r.told.join(", ")} about their new assignment.`, "info");
        if (r.noEmail.length) toast(`${r.noEmail.join(", ")} ${r.noEmail.length === 1 ? "has" : "have"} no email address in the directory — not notified.`, "warning");
        if (r.failed.length) toast(`${r.failed.join(", ")}: the assignment email didn't send.`, "error");
      }, () => {});
    } });
    if (!opts?.quiet) {
      const title = c.summary.length ? c.summary.join(" ") : label;
      // Undo is offered only where it is honest: a removal never joins the journal, and the changes it drops
      // with it belong to other rows. Final writes (an emailed approval, or a member's shared create) have nothing to take back either.
      const undoable = !isFinal && !c.removes?.length;
      undoable ? appliedToast(title, opts?.undoHint) : toast(title, "success");
    }
  }, [role, me, effectiveMe, store, source, users, today, toast, appliedToast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && !typing && store.canUndo) { e.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store, undo]);

  // Refreshing with unsaved typing or an in-flight write would lose or interrupt it: ask first.
  const savingRef = useRef(false);
  savingRef.current = store.save.kind === "saving";
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (savingRef.current || hasDrafts() || hasFormDrafts()) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  // Fluent's unselected tabs reserve their label width with a duplicate text node; hide the copy from assistive tech.
  useEffect(() => {
    let queued = false;
    const hide = () => { queued = false; document.querySelectorAll(".fui-Tab__content--reserved-space").forEach((el) => el.setAttribute("aria-hidden", "true")); };
    hide();
    const mo = new MutationObserver(() => { if (!queued) { queued = true; queueMicrotask(hide); } });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);

  const newProject = useCallback((galleryId?: string) => {
    if (!can("customizer")) { toast("Only the System Customizer can add a project.", "warning"); return; }
    setSettingsOpen(false);
    setCreating({ galleryId });
  }, [can, toast]);
  useEffect(() => {
    if (role !== "customizer") {
      if (editingDates) setEditingDates(false);
      if (settingsOpen) setSettingsOpen(false);
      if (creating) setCreating(undefined);
    }
  }, [role, editingDates, settingsOpen, creating]);

  const refresh = useCallback(async () => {
    const res = await store.refresh();
    if (!res.ok && res.message) toast(`Couldn't refresh: ${res.message}`, "warning");
  }, [store, toast]);

  const shownProjectIds = useMemo(() => {
    if (!store.data) return undefined;
    const list = isFiltered(filter) ? filterPortfolio(store.data, filter, { me: effectiveMe, today }).projects : store.data.projects;
    return new Set(list.map((p) => p.id));
  }, [store.data, filter, effectiveMe, today]);

  const openSettings = useCallback(() => { if (role === "customizer") setSettingsOpen(true); }, [role]);
  const effectiveUser = canPreview && previewMode === "viewer" ? effectiveMe.name : user;
  const ctx: Ctx | undefined = useMemo(() => store.data && {
    data: store.data, today, role, me: effectiveMe, user: effectiveUser, users, source, save: store.save, refreshing: store.refreshing,
    lastLoadedAt: store.lastLoadedAt, refresh, dismissError: store.dismissError, diagnostics: store.diagnostics,
    canUndo: store.canUndo, undoLabel: store.undoLabel,
    undo, can, apply, toast, go, route, open, closeInspector, showOnRoadmap, spot, newProject, openSettings, resolveId: store.resolveId, filter, setFilter
  }, [filter, setFilter, store.data, store.save, store.refreshing, store.lastLoadedAt, store.diagnostics, refresh, store.dismissError, store.canUndo, store.undoLabel, undo, today, role, effectiveMe, effectiveUser, users, source, can, apply, toast, go, route, open, closeInspector, showOnRoadmap, spot, newProject, openSettings, store.resolveId]);

  // A record opened under its temporary id (a project or child record just created) moves to the id Dataverse issued once it lands.
  useEffect(() => {
    if (!route.select || !store.data) return;
    if (route.select.type === "project") {
      const realProj = store.resolveId(route.select.id);
      const realInsp = route.select.inspect ? store.resolveId(route.select.inspect.id) : undefined;
      if (realProj !== route.select.id || (route.select.inspect && realInsp !== route.select.inspect.id)) {
        go({
          ...route,
          select: {
            ...route.select,
            id: realProj,
            ...(route.select.inspect ? { inspect: { ...route.select.inspect, id: realInsp! } } : {})
          }
        });
      }
    } else {
      const real = store.resolveId(route.select.id);
      if (real !== route.select.id) go({ ...route, select: { ...route.select, id: real } });
    }
  }, [route, store.data, store.resolveId, go]);

  const syncTip = store.refreshing
    ? "Refreshing…"
    : [saveText(store.save), formatSyncTime(store.lastLoadedAt) ? `Updated ${formatSyncTime(store.lastLoadedAt)}` : undefined, "Refresh"]
        .filter(Boolean)
        .join(" · ");
  /* Clean M365-native top bar: the wordmark is Home (the Roadmap is the app), utilities on the right. */
  const header = (
    <header className="gp-header">
      <div className="gp-topnav">
        <button
          type="button"
          className="gp-topnav-item gp-topnav-home is-solo"
          onClick={() => guardedGo({ view: "roadmap", filter: isFiltered(filter) ? filter : undefined })}
        >
          <svg className="gp-brand-mark" viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
            <rect x="1.5" y="2.5" width="7" height="2.4" rx="1" fill="currentColor" />
            <rect x="4.5" y="6.8" width="8" height="2.4" rx="1" fill="currentColor" />
            <rect x="7" y="11.1" width="6.5" height="2.4" rx="1" fill="currentColor" />
          </svg>
          <span className="gp-wordmark">Exhibitions Roadmap</span>
        </button>
        {isDev && (
          <span className="gp-envtag" role="note" aria-label="Development environment">DEV</span>
        )}
      </div>
      <div className="gp-header-end">
        {source.kind === "sample" && (
          <Badge appearance="tint" color="informative" title={source.badge.title}>{source.badge.label}</Badge>
        )}
        {canPreview ? (
          <Menu
            checkedValues={{ audience: [previewMode] }}
            onCheckedValueChange={(_, d) => {
              const v = d.checkedItems[0] as PreviewMode | undefined;
              if (v) setPreviewMode(v);
            }}
          >
            <MenuTrigger disableButtonEnhancement>
              <Button
                size="small"
                appearance="subtle"
                className={"gp-preview-toggle" + (previewMode !== "customizer" ? " is-previewing" : "")}
                icon={<Eye16Regular />}
                iconPosition="before"
              >
                {previewMode === "customizer" ? "Customizer" : previewMode === "admin" ? "Admin" : previewMode === "member" ? "Member" : "Viewer"}
                <span className="gp-hide-xs">&nbsp;view</span>
                <ChevronDown16Regular style={{ marginLeft: 4 }} aria-hidden="true" />
              </Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItemRadio name="audience" value="customizer">Customizer view (setup &amp; schedule)</MenuItemRadio>
                <MenuItemRadio name="audience" value="admin">Admin view (governance only)</MenuItemRadio>
                <MenuItemRadio name="audience" value="member">Assigned member</MenuItemRadio>
                <MenuItemRadio name="audience" value="viewer">Institutional viewer (0 projects)</MenuItemRadio>
              </MenuList>
            </MenuPopover>
          </Menu>
        ) : actualRole === "admin" ? (
          <Badge appearance="tint" color="brand" title={user}>Admin</Badge>
        ) : null}
        {store.data && (
          <span className="gp-sr-only" role="status" aria-live="polite">
            {store.save.kind === "saving" || store.save.kind === "saved" ? saveText(store.save) : ""}
          </span>
        )}
        {store.data && (
          <Tooltip content={syncTip} relationship="label">
            <Button appearance="subtle" icon={<ArrowSync20Regular className={store.refreshing ? "gp-spin" : undefined} />}
              disabled={store.refreshing || store.save.kind === "saving"} onClick={() => void refresh()} />
          </Tooltip>
        )}
        {role === "customizer" && (
          <>
            <Tooltip content={editingDates ? "Timeline dates unlocked — click to lock" : "Unlock timeline dates"} relationship="label">
              <Button
                appearance="subtle"
                size={editingDates ? "small" : undefined}
                className={editingDates ? "gp-editdates-pill" : undefined}
                aria-label="Edit timeline dates"
                aria-pressed={editingDates}
                icon={editingDates ? <LockOpen20Filled /> : <LockClosed20Regular />}
                onClick={() => setEditingDates((v) => !v)}
              >
                {editingDates ? "Editing dates" : undefined}
              </Button>
            </Tooltip>
            <Tooltip content="Settings" relationship="label">
              <Button
                appearance="subtle"
                className={settingsOpen ? "gp-icon-active" : undefined}
                aria-label="Settings"
                aria-expanded={settingsOpen}
                icon={settingsOpen ? <Settings20Filled /> : <Settings20Regular />}
                onClick={() => setSettingsOpen((v) => !v)}
              />
            </Tooltip>
          </>
        )}
      </div>
    </header>
  );

  if (store.loadError) {
    return (
      <div className="gp-app">{header}
        <div className="gp-center">
          <MessageBar intent="error" layout="multiline">
            <MessageBarBody><b>Couldn't load the roadmap.</b> {store.loadError.message} {store.loadError.hint}</MessageBarBody>
            <MessageBarActions><Button onClick={() => void store.load()}>Try again</Button></MessageBarActions>
          </MessageBar>
        </div>
      </div>
    );
  }
  if (!ctx) return <div className="gp-app">{header}<div className="gp-center"><Spinner label="Loading the roadmap…" /></div></div>;

  const overlayRecord: RailRecord | undefined = railRecord;

  return (
    <div className="gp-app">
      {header}
      <Toaster toasterId={toasterId} position="bottom-end" />
      <main className="gp-body">
        <RoadmapScreen ctx={ctx} route={route} active
          railOpen={!!overlayRecord} workOpen={workOpen} onToggleWork={toggleWork} editingDates={editingDates} />
        {overlayRecord && (
          <ErrorBoundary scope="modal" resetKey={`${overlayRecord.type}:${overlayRecord.id}`} recoverLabel="Back to Roadmap"
            onRecover={closeModal}>
            <OpenRecord key={`${overlayRecord.type}:${overlayRecord.id}`} ctx={ctx} open={overlayRecord}
              onClose={closeModal}
              onBackToProject={backToProject} fromMyWork={fromMyWork || routeWork} onReturnMyWork={returnToMyWork} />
          </ErrorBoundary>
        )}
      </main>
      {workOpen && !overlayRecord && (
        <MyWorkSidebar ctx={ctx} projectIds={shownProjectIds} onClose={() => toggleWork(false)} />
      )}
      {creating && (
        <NewProjectForm ctx={ctx} galleryId={creating.galleryId} onCancel={() => setCreating(undefined)}
          onCreated={(id) => { setCreating(undefined); if (id) open({ type: "project", id: store.resolveId(id), tab: "plan" }); }} />
      )}
      {role === "customizer" && settingsOpen && ctx && (
        <SetupDialog ctx={ctx} onClose={() => setSettingsOpen(false)} />
      )}
      {pendingRoute && (
        <DiscardDialog
          onDiscard={() => { const next = pendingRoute; setPendingRoute(undefined); go(next); }}
          onKeep={() => setPendingRoute(undefined)} />
      )}
    </div>
  );
}
