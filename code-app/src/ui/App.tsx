/** Shell: header and navigation, data, role, toasts; the screens below it. */
import {
  Badge, Button, MessageBar, MessageBarActions, MessageBarBody, Spinner, Tab, TabList, Toast, ToastFooter, ToastTitle, Toaster, ToggleButton, Tooltip,
  useId, useToastController
} from "@fluentui/react-components";
import { ArrowSync20Regular, Search20Regular, Settings20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../data/store.ts";
import type { Source } from "../data/sources.ts";
import { todayISO } from "../domain/dates.ts";
import { assessDataHealth } from "../domain/dataHealth.ts";
import { indexPortfolio, planProject, type Changes } from "../domain/stageGate.ts";
import { canWorkOn, mayApply, type Me } from "../domain/access.ts";
import { saveText, type ApplyOptions, type Ctx, type Need, type Role } from "./ctx.ts";
import { formatSyncTime } from "./bits.tsx";
import { CommandPalette } from "./CommandPalette.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { hasDrafts } from "./InlineEdit.tsx";
import { PortfolioScreen } from "./PortfolioScreen.tsx";
import { ProjectWorkspace } from "./ProjectScreen.tsx";
import { OpenRecord, useRecordTrail } from "./Records.tsx";
import { hasFormDrafts } from "./Modal.tsx";
import { RoadmapScreen } from "./RoadmapScreen.tsx";
import { SetupScreen } from "./SetupScreen.tsx";
import { NewProjectForm } from "./setupForms.tsx";
import { useRoute, withOpen, type Open, type Route } from "./route.ts";
import { notifyAssignees } from "./notify.ts";
import { isFiltered } from "../domain/roadmap.ts";
import { assignments } from "../domain/assignments.ts";
import { useSharedFilter } from "./Filters.tsx";
import { Logo } from "./Logo.tsx";

export type { Role } from "./ctx.ts";


import type { User } from "../domain/types.ts";

export function App({ source }: { source: Source }) {
  const store = useStore(source.adapter);
  const [route, go] = useRoute();
  const [filter, setFilter] = useSharedFilter(store.data, route);
  // Dataverse decides the role (source.access); until it answers, the safer member view. The UI check mirrors the
  // security roles; it is never the boundary itself.
  const [role, setRole] = useState<Role>("member");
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
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [spot, setSpot] = useState<Ctx["spot"]>();
  const opened = route.view === "settings" ? undefined : route.select;
  const trail = useRecordTrail(opened);
  // The link carries the live filter (the screens keep it in the address without re-routing), so opening a record
  // never brings back an older one.
  const here = useCallback((): Route => (route.view === "settings" ? route : { ...route, filter: isFiltered(filter) ? filter : undefined }), [route, filter]);
  // Closing a record returns focus to whatever opened it (a gate card, a bar, a table row), for keyboard users.
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback((o: Open | undefined) => {
    if (o && !opened) opener.current = document.activeElement as HTMLElement | null;
    go(withOpen(here(), o));
  }, [go, here, opened]);
  useEffect(() => {
    if (opened || !opener.current) return;
    const el = opener.current;
    opener.current = null;
    // After the dialog has finished closing (it restores focus to its own idea of the trigger first).
    setTimeout(() => { if (el.isConnected) el.focus(); }, 0);
  }, [opened]);
  const showOnRoadmap = useCallback((o: { type: Open["type"]; id: string }) => {
    // Focus goes to the record on the chart (RoadmapScreen), not back to whatever opened the modal.
    opener.current = null;
    setSpot({ ...o, at: Date.now() });
    go({ view: "roadmap", filter: isFiltered(filter) ? filter : undefined });
  }, [go, filter]);
  const toasterId = useId("toaster");
  const { dispatchToast, dismissToast } = useToastController(toasterId);
  // Each undoable toast gets its own id, so its Undo can dismiss exactly that toast.
  const toastSeq = useRef(0);

  useEffect(() => {
    source.user().then(setUser).catch(() => undefined);
    source.users().then(setUsers).catch(() => undefined);
    source.access().then((a) => { setRole(a.role); setMe(a.me); }).catch(() => undefined);
  }, [source]);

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
  const appliedToast = useCallback((title: string) => {
    const id = `gp-toast-${++toastSeq.current}`;
    dispatchToast(
      <Toast>
        <ToastTitle>{title}</ToastTitle>
        <ToastFooter>
          <button type="button" className="gp-link-btn gp-undo" onClick={() => { dismissToast(id); latestUndo.current(); }}>Undo</button>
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
      undoable ? appliedToast(title) : toast(title, "success");
    }
  }, [role, me, store, source, users, today, toast, appliedToast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((o) => !o); return; }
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

  const dataHealthIssues = useMemo(
    () => (role === "admin" && store.data ? assessDataHealth(programmes, store.diagnostics).hasIssues : false),
    [role, store.data, programmes, store.diagnostics]
  );

  const ctx: Ctx | undefined = useMemo(() => store.data && {
    data: store.data, today, role, me, user, users, source, save: store.save, refreshing: store.refreshing,
    lastLoadedAt: store.lastLoadedAt, refresh, dismissError: store.dismissError, diagnostics: store.diagnostics,
    canUndo: store.canUndo, undoLabel: store.undoLabel,
    undo, can, apply, toast, go, route, open, showOnRoadmap, spot, newProject, resolveId: store.resolveId, filter, setFilter
  }, [filter, setFilter, store.data, store.save, store.refreshing, store.lastLoadedAt, store.diagnostics, refresh, store.dismissError, store.canUndo, store.undoLabel, undo, today, role, me, user, users, source, can, apply, toast, go, route, open, showOnRoadmap, spot, newProject, store.resolveId]);

  // A record opened under its temporary id (a project just created) moves to the id Dataverse issued once it lands.
  useEffect(() => {
    if (!opened || !store.data) return;
    const real = store.resolveId(opened.id);
    if (real !== opened.id) go(withOpen(route, { ...opened, id: real }));
  }, [opened, route, store.data, store.resolveId, go]);

  const todoCount = useMemo(
    () => (store.data ? assignments(store.data, programmes, today).filter((x) => x.state !== "done").length : 0),
    [store.data, programmes, today]
  );

  // Settings is not a section: it sits behind the gear, so no tab is selected while it is open.
  const section = route.view === "settings" ? null : route.view === "portfolio" && route.tab === "assignments" ? "assignments" : route.view;
  const projectOpen = opened?.type === "project" ? opened : undefined;
  const inspectorOpen = opened && opened.type !== "project" ? opened : undefined;
  /* Clean M365-native top bar: brand mark, primary sections (Roadmap | Portfolio | Assignments), utilities. */
  const header = (
    <header className="gp-header">
      <button type="button" className="gp-brand" aria-label="Exhibitions Roadmap Home" onClick={() => go({ view: "roadmap", filter: isFiltered(filter) ? filter : undefined })}>
        <Logo className="gp-logo" />
      </button>
      {isDev && (
        <span className="gp-envtag" role="note" aria-label="Development environment">DEV</span>
      )}
      <TabList className="gp-nav" selectedValue={section} aria-label="Sections"
        onTabSelect={(_, d) => {
          const f = isFiltered(filter) ? filter : undefined;
          if (d.value === "portfolio") go({ view: "portfolio", filter: f });
          else if (d.value === "assignments") go({ view: "portfolio", tab: "assignments", filter: f });
          else go({ view: "roadmap", filter: f });
        }}>
        <Tab value="roadmap">Roadmap</Tab>
        <Tab value="portfolio">Portfolio</Tab>
        <Tab value="assignments">Assignments{todoCount > 0 && <span className="gp-tabcount">{todoCount}</span>}</Tab>
      </TabList>
      <div className="gp-header-end">
        {store.data && (
          <Tooltip content="Quick jump (⌘K)" relationship="label">
            <Button appearance="subtle" icon={<Search20Regular />} onClick={() => setPaletteOpen(true)} />
          </Tooltip>
        )}
        {source.kind === "sample" ? (
          <>
            <Badge appearance="tint" color="informative" title={source.badge.title}>{source.badge.label}</Badge>
            <ToggleButton size="small" appearance="subtle" checked={role === "member"} onClick={() => setRole(role === "admin" ? "member" : "admin")}>
              {role === "admin" ? "Admin" : "Member"}<span className="gp-hide-xs">&nbsp;view</span>
            </ToggleButton>
          </>
        ) : role === "admin" ? <Badge appearance="tint" color="brand" title={user}>Admin</Badge> : null}
        {store.data && (store.save.kind === "saving" || store.save.kind === "saved") && (
          <span className="gp-save-status gp-small" role="status" aria-live="polite">{saveText(store.save)}</span>
        )}
        {store.data && (
          <Tooltip content={store.refreshing ? "Refreshing…" : formatSyncTime(store.lastLoadedAt) ? `Updated ${formatSyncTime(store.lastLoadedAt)} · Refresh` : "Refresh data"} relationship="label">
            <Button appearance="subtle" icon={<ArrowSync20Regular className={store.refreshing ? "gp-spin" : undefined} />}
              disabled={store.refreshing || store.save.kind === "saving"} onClick={() => void refresh()} />
          </Tooltip>
        )}
        <Tooltip content={dataHealthIssues ? "Settings · Data health checks need attention" : "Settings"} relationship="label">
          <Button appearance={route.view === "settings" ? "secondary" : "subtle"}
            className={dataHealthIssues ? "gp-settings-alert" : undefined}
            icon={<Settings20Regular />}
            aria-current={route.view === "settings" ? "page" : undefined} onClick={() => go({ view: "settings" })} />
        </Tooltip>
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
        <RoadmapScreen ctx={ctx} route={route} active={route.view === "roadmap" && !projectOpen} />
        {route.view === "portfolio" && !projectOpen && <PortfolioScreen ctx={ctx} tab={route.tab ?? "overview"} mine={route.mine} />}
        {route.view === "settings" && !projectOpen && <SetupScreen ctx={ctx} />}
        {projectOpen && (
          <ErrorBoundary scope="app" resetKey={`project:${projectOpen.id}`} recoverLabel="Back to roadmap" onRecover={() => open(undefined)}>
            <ProjectWorkspace key={projectOpen.id} ctx={ctx} id={projectOpen.id} tab={projectOpen.tab ?? "overview"} item={projectOpen.item}
              from={route.view === "portfolio" ? (route.tab === "assignments" ? "assignments" : "portfolio") : "roadmap"}
              onBack={() => open(undefined)} />
          </ErrorBoundary>
        )}
      </main>
      {/* Gates, phases, and galleries open in a right-side Inspector drawer over the active screen. */}
      {inspectorOpen && (
        <ErrorBoundary scope="modal" resetKey={`${inspectorOpen.type}:${inspectorOpen.id}`} recoverLabel="Close inspector" onRecover={() => open(undefined)}>
          <OpenRecord ctx={ctx} open={inspectorOpen} trail={trail} />
        </ErrorBoundary>
      )}
      {creating && (
        <NewProjectForm ctx={ctx} galleryId={creating.galleryId} onCancel={() => setCreating(undefined)}
          onCreated={(id) => { setCreating(undefined); if (id) open({ type: "project", id: store.resolveId(id), tab: "plan" }); }} />
      )}
      <CommandPalette ctx={ctx} open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
