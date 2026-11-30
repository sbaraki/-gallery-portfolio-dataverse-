/** Shell: header and navigation, data, role, toasts; the screens below it. */
import {
  Badge, Button, MessageBar, MessageBarActions, MessageBarBody, Spinner, Tab, TabList, Toast, ToastFooter, ToastTitle, Toaster, ToggleButton, Tooltip,
  useId, useToastController
} from "@fluentui/react-components";
import { ArrowSync20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../data/store.ts";
import type { Source } from "../data/sources.ts";
import { todayISO } from "../domain/dates.ts";
import { assessDataHealth } from "../domain/dataHealth.ts";
import { indexPortfolio, planProject, type Changes } from "../domain/stageGate.ts";
import { canWorkOn, mayApply, type Me } from "../domain/access.ts";
import { saveText, type ApplyOptions, type ChartSpotType, type Ctx, type Need, type Role } from "./ctx.ts";
import { formatSyncTime } from "./bits.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { hasDrafts } from "./InlineEdit.tsx";
import { PortfolioScreen } from "./PortfolioScreen.tsx";
import { ProjectWorkspace } from "./ProjectScreen.tsx";
import { OpenRecord, useRecordTrail } from "./Records.tsx";
import { DiscardDialog, hasFormDrafts } from "./Modal.tsx";
import { RoadmapScreen } from "./RoadmapScreen.tsx";
import { SetupScreen } from "./SetupScreen.tsx";
import { NewProjectForm } from "./setupForms.tsx";
import { inspectorOfRoute, projectOfRoute, useRoute, withoutInspector, withOpen, type Open, type Route } from "./route.ts";
import { notifyAssignees } from "./notify.ts";
import { isFiltered } from "../domain/roadmap.ts";
import { useSharedFilter } from "./Filters.tsx";
import { Logo } from "./Logo.tsx";

export type { Role } from "./ctx.ts";


import type { User } from "../domain/types.ts";

export function App({ source }: { source: Source }) {
  const store = useStore(source.adapter);
  const [route, goRoute] = useRoute();
  // Any routing counts as a choice made: the member landing (below) fires only while the opening screen is still untouched.
  const routed = useRef(false);
  const go = useCallback((r: Route) => { routed.current = true; goRoute(r); }, [goRoute]);
  const [filter, setFilter] = useSharedFilter(store.data, route);
  // Dataverse decides the role (source.access); until it answers, the safer member view. The UI check mirrors the
  // security roles; it is never the boundary itself.
  const [role, setRole] = useState<Role>("member");
  const [accessLoaded, setAccessLoaded] = useState(false);
  const [me, setMe] = useState<Me>({});
  const [user, setUser] = useState<string>();
  const [users, setUsers] = useState<User[]>([]);
  /* The same build runs in DEV and PROD: DEV says so in the header, so test work is never mistaken for the real thing. */
  const [isDev, setIsDev] = useState(false);
  useEffect(() => {
    if (source.kind !== "dataverse") return;
    let live = true;
    source.mail?.dev().then((d) => { if (live) setIsDev(d); }, () => {});
    return () => { live = false; };
  }, [source]);
  const [today] = useState(() => new URLSearchParams(location.search).get("today") ?? todayISO());
  const [creating, setCreating] = useState<{ galleryId?: string }>();
  const [spot, setSpot] = useState<Ctx["spot"]>();
  const [pendingRoute, setPendingRoute] = useState<Route>();
  const projectOpen = projectOfRoute(route);
  const inspectorOpen = inspectorOfRoute(route);
  const trail = useRecordTrail(inspectorOpen, projectOpen?.id);
  // The link carries the live filter (the screens keep it in the address without re-routing), so opening a record
  // never brings back an older one.
  const here = useCallback((): Route => (route.view === "settings" ? route : { ...route, filter: isFiltered(filter) ? filter : undefined }), [route, filter]);
  // Separate focus returners for the two overlay layers: closing an inspector drawer returns focus to the button
  // inside the active screen/project, and closing a project workspace returns focus to the row that opened it.
  const projectOpener = useRef<HTMLElement | null>(null);
  const inspectorOpener = useRef<HTMLElement | null>(null);
  const open = useCallback((o: Open | undefined) => {
    if (!o) {
      inspectorOpener.current = null;
    } else if (o.type === "project") {
      if (!projectOpen) projectOpener.current = document.activeElement as HTMLElement | null;
      inspectorOpener.current = null;
    } else if (!inspectorOpen) {
      inspectorOpener.current = document.activeElement as HTMLElement | null;
    }
    go(withOpen(here(), o));
  }, [go, here, projectOpen, inspectorOpen]);
  const closeInspector = useCallback(() => {
    go(withoutInspector(here()));
  }, [go, here]);
  useEffect(() => {
    if (inspectorOpen || !inspectorOpener.current) return;
    const el = inspectorOpener.current;
    inspectorOpener.current = null;
    setTimeout(() => { if (el.isConnected) el.focus(); }, 0);
  }, [inspectorOpen]);
  useEffect(() => {
    if (projectOpen || !projectOpener.current) return;
    const el = projectOpener.current;
    projectOpener.current = null;
    setTimeout(() => { if (el.isConnected) el.focus(); }, 0);
  }, [projectOpen]);
  const showOnRoadmap = useCallback((o: { type: ChartSpotType; id: string }) => {
    // Focus goes to the record on the chart (RoadmapScreen), not back to whatever opened the modal.
    projectOpener.current = null;
    inspectorOpener.current = null;
    setSpot({ ...o, at: Date.now() });
    const work = route.view === "roadmap" ? route.work : undefined;
    go({ view: "roadmap", ...(work ? { work: true } : {}), filter: isFiltered(filter) ? filter : undefined });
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
      setRole(a.role); setMe(a.me); setAccessLoaded(true);
    }).catch(() => { setAccessLoaded(true); });
  }, [source]);

  // Members stay in the Roadmap: redirect away from admin-only sections (Portfolio, Settings) once access resolves.
  useEffect(() => {
    if (!accessLoaded || role !== "member") return;
    if (route.view === "portfolio") go({ view: "roadmap", ...(route.tab === "assignments" ? { work: true } : {}), select: route.select, filter: route.filter });
    else if (route.view === "settings") go({ view: "roadmap", select: route.select });
  }, [accessLoaded, role, route, go]);

  const toast = useCallback((title: string, intent: "success" | "warning" | "error" | "info" = "success") =>
    dispatchToast(<Toast><ToastTitle>{title}</ToastTitle></Toast>, { intent, timeout: 6000 }), [dispatchToast]);

  /** Admin work needs an admin; project work (need "member") needs the project: admins everywhere, members where assigned. */
  const can = useCallback((need: Need, projectId?: string) =>
    role === "admin" || (need === "member" && !!store.data && canWorkOn(role, store.data, projectId, me)), [role, me, store.data]);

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
    // One check for every change: a member's change must stay inside projects they're assigned to.
    if (!store.data || !mayApply(role, store.data, c, me, need)) {
      toast(need === "admin" ? "Only an admin can do that." : "Only people assigned to this project can change it.", "warning");
      opts?.onDone?.(false);
      return;
    }
    if (!c.patches.length && !c.creates.length && !c.removes?.length) { opts?.onDone?.(true); return; }
    const done = opts?.onDone;
    store.apply(label, c, { ...opts, onDone: (ok) => {
      done?.(ok);
      // Once the work landed, tell whoever it was assigned to (ui/notify.ts; store.data is the portfolio as it was).
      if (ok) void notifyAssignees({ mail: source.mail, users, data: store.data!, today }, c).then((r) => {
        if (r.told.length) toast(`Emailed ${r.told.join(", ")} about their new assignment.`, "info");
        if (r.noEmail.length) toast(`${r.noEmail.join(", ")} ${r.noEmail.length === 1 ? "has" : "have"} no email address in the directory — not notified.`, "warning");
        if (r.failed.length) toast(`${r.failed.join(", ")}: the assignment email didn't send.`, "error");
      }, () => {});
    } });
    if (!opts?.quiet) {
      const title = c.summary.length ? c.summary.join(" ") : label;
      // Undo is offered only where it is honest: a removal never joins the journal, and the changes it drops
      // with it belong to other rows. Final writes (an emailed approval) have nothing to take back either.
      const undoable = !opts?.final && !c.removes?.length;
      undoable ? appliedToast(title, opts?.undoHint) : toast(title, "success");
    }
  }, [role, me, store, source, users, today, toast, appliedToast]);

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
    if (!can("admin")) { toast("Only an admin can add a project.", "warning"); return; }
    setCreating({ galleryId });
  }, [can, toast]);

  const refresh = useCallback(async () => {
    const res = await store.refresh();
    if (!res.ok && res.message) toast(`Couldn't refresh: ${res.message}`, "warning");
  }, [store, toast]);

  const programmes = useMemo(() => {
    if (!store.data) return [];
    const ix = indexPortfolio(store.data);
    return store.data.projects.map((p) => planProject(p, ix, today));
  }, [store.data, today]);

  const dataHealthCount = useMemo(() => {
    if (role !== "admin" || !store.data) return 0;
    const h = assessDataHealth(programmes, store.diagnostics);
    const missingCols = Object.values(h.missingFields).filter((fs) => fs && fs.length > 0).length;
    return h.hasIssues ? h.warningCount + h.dropped + h.skippedTables.length + missingCols : 0;
  }, [role, store.data, programmes, store.diagnostics]);

  const ctx: Ctx | undefined = useMemo(() => store.data && {
    data: store.data, today, role, me, user, users, source, save: store.save, refreshing: store.refreshing,
    lastLoadedAt: store.lastLoadedAt, refresh, dismissError: store.dismissError, diagnostics: store.diagnostics,
    canUndo: store.canUndo, undoLabel: store.undoLabel,
    undo, can, apply, toast, go, route, open, closeInspector, showOnRoadmap, spot, newProject, resolveId: store.resolveId, filter, setFilter
  }, [filter, setFilter, store.data, store.save, store.refreshing, store.lastLoadedAt, store.diagnostics, refresh, store.dismissError, store.canUndo, store.undoLabel, undo, today, role, me, user, users, source, can, apply, toast, go, route, open, closeInspector, showOnRoadmap, spot, newProject, store.resolveId]);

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

  const section = role === "admin" ? route.view : "roadmap";
  const syncTip = store.refreshing
    ? "Refreshing…"
    : [saveText(store.save), formatSyncTime(store.lastLoadedAt) ? `Updated ${formatSyncTime(store.lastLoadedAt)}` : undefined, "Refresh"]
        .filter(Boolean)
        .join(" · ");
  /* Clean M365-native top bar: brand mark, primary sections (Roadmap | Portfolio | Settings), utilities. */
  const header = (
    <header className="gp-header">
      {/* The brand is home: the roadmap. */}
      <button type="button" className="gp-brand" aria-label="Exhibitions Roadmap Home"
        onClick={() => guardedGo({ view: "roadmap", filter: isFiltered(filter) ? filter : undefined })}>
        <Logo className="gp-logo" />
      </button>
      {isDev && (
        <span className="gp-envtag" role="note" aria-label="Development environment">DEV</span>
      )}
      <TabList className="gp-nav" selectedValue={projectOpen ? "__project__" : section} aria-label="Sections"
        onTabSelect={(_, d) => {
          const f = isFiltered(filter) ? filter : undefined;
          if (d.value === "portfolio" && role === "admin") guardedGo({ view: "portfolio", filter: f });
          else if (d.value === "settings" && role === "admin") guardedGo({ view: "settings" });
          else guardedGo({ view: "roadmap", filter: f });
        }}>
        <Tab value="roadmap" className={projectOpen && section === "roadmap" ? "is-origin" : undefined}>Roadmap</Tab>
        {role === "admin" && <Tab value="portfolio" className={projectOpen && section === "portfolio" ? "is-origin" : undefined}>Portfolio</Tab>}
        {role === "admin" && <Tab value="settings" className={projectOpen && section === "settings" ? "is-origin" : undefined}>Settings{dataHealthCount > 0 && <span className="gp-tabcount is-due">{dataHealthCount}</span>}</Tab>}
      </TabList>
      <div className="gp-header-end">
        {source.kind === "sample" ? (
          <>
            <Badge appearance="tint" color="informative" title={source.badge.title}>{source.badge.label}</Badge>
            <ToggleButton size="small" appearance="subtle" checked={role === "member"} onClick={() => setRole(role === "admin" ? "member" : "admin")}>
              {role === "admin" ? "Admin" : "Member"}<span className="gp-hide-xs">&nbsp;view</span>
            </ToggleButton>
          </>
        ) : role === "admin" ? <Badge appearance="tint" color="brand" title={user}>Admin</Badge> : null}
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
      </div>
    </header>
  );

  if (store.loadError) {
    return (
      <div className="gp-app">{header}
        <div className="gp-center">
          <MessageBar intent="error" layout="multiline">
            <MessageBarBody><b>Couldn't load the portfolio.</b> {store.loadError.message} {store.loadError.hint}</MessageBarBody>
            <MessageBarActions><Button onClick={() => void store.load()}>Try again</Button></MessageBarActions>
          </MessageBar>
        </div>
      </div>
    );
  }
  if (!ctx) return <div className="gp-app">{header}<div className="gp-center"><Spinner label="Loading the portfolio…" /></div></div>;

  return (
    <div className="gp-app">
      {header}
      <Toaster toasterId={toasterId} position="bottom-end" />
      {/* The roadmap stays mounted so its scroll, zoom and expansion survive a trip to a project. */}
      {/* One main landmark around whichever screen is showing, so a screen reader can jump past the header. */}
      <main className="gp-body">
        <RoadmapScreen ctx={ctx} route={route} active={(role !== "admin" || route.view === "roadmap") && !projectOpen} />
        {role === "admin" && route.view === "portfolio" && !projectOpen && <PortfolioScreen ctx={ctx} tab={route.tab ?? "overview"} assignView={route.assignView} mine={route.mine} />}
        {role === "admin" && route.view === "settings" && !projectOpen && <SetupScreen ctx={ctx} />}
        {projectOpen && (
          <ErrorBoundary scope="app" resetKey={`project:${projectOpen.id}`} recoverLabel="Back to roadmap" onRecover={() => open(undefined)}>
            <ProjectWorkspace key={projectOpen.id} ctx={ctx} id={projectOpen.id} tab={projectOpen.tab ?? "overview"} item={projectOpen.item}
              from={role === "admin" ? route.view : "roadmap"}
              onBack={() => open(undefined)} />
          </ErrorBoundary>
        )}
      </main>
      {/* Sub-project records (Gate, Phase, Gallery, Spending request, RAID item) open in a right-side Inspector drawer
          over whichever screen or Project workspace is currently showing. */}
      {inspectorOpen && (
        <ErrorBoundary scope="modal" resetKey={`${inspectorOpen.type}:${inspectorOpen.id}`} recoverLabel="Close inspector" onRecover={closeInspector}>
          <OpenRecord ctx={ctx} open={inspectorOpen} trail={trail} />
        </ErrorBoundary>
      )}
      {creating && (
        <NewProjectForm ctx={ctx} galleryId={creating.galleryId} onCancel={() => setCreating(undefined)}
          onCreated={(id) => { setCreating(undefined); if (id) open({ type: "project", id: store.resolveId(id), tab: "plan" }); }} />
      )}
      {pendingRoute && (
        <DiscardDialog
          onDiscard={() => { const next = pendingRoute; setPendingRoute(undefined); go(next); }}
          onKeep={() => setPendingRoute(undefined)} />
      )}
    </div>
  );
}
