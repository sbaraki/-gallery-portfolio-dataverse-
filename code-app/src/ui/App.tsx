/** Shell: header and navigation, data, role, toasts; the screens below it. */
import {
  Badge, Button, MessageBar, MessageBarActions, MessageBarBody, Spinner, Tab, TabList, Toast, ToastTitle, Toaster, ToggleButton, Tooltip,
  useId, useToastController
} from "@fluentui/react-components";
import { Settings20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useStore } from "../data/store.ts";
import type { Source } from "../data/sources.ts";
import { todayISO } from "../domain/dates.ts";
import type { Changes } from "../domain/stageGate.ts";
import type { Ctx, Need, Role } from "./ctx.ts";
import { PortfolioScreen } from "./PortfolioScreen.tsx";
import { ProjectScreen } from "./ProjectScreen.tsx";
import { RoadmapScreen } from "./RoadmapScreen.tsx";
import { SetupScreen } from "./SetupScreen.tsx";
import { NewProjectDialog } from "./setupForms.tsx";
import { useRoute } from "./route.ts";

export type { Role } from "./ctx.ts";

function readRole(): Role {
  const r = new URLSearchParams(location.search).get("role");
  // Until security-role checks are wired, everyone is an admin (one editor today); ?role=member previews a member.
  // A UI check is never the security boundary: Dataverse roles are.
  return r === "member" ? "member" : "admin";
}

import type { User } from "../domain/types.ts";

export function App({ source }: { source: Source }) {
  const store = useStore(source.adapter);
  const [route, go] = useRoute();
  const [role, setRole] = useState<Role>(readRole);
  const [user, setUser] = useState<string>();
  const [users, setUsers] = useState<User[]>([]);
  const [today] = useState(() => new URLSearchParams(location.search).get("today") ?? todayISO());
  const [creating, setCreating] = useState<{ galleryId?: string }>();
  const toasterId = useId("toaster");
  const { dispatchToast } = useToastController(toasterId);

  useEffect(() => {
    source.user().then(setUser).catch(() => undefined);
    source.users().then(setUsers).catch(() => undefined);
  }, [source]);

  const toast = useCallback((title: string, intent: "success" | "warning" | "error" | "info" = "success") =>
    dispatchToast(<Toast><ToastTitle>{title}</ToastTitle></Toast>, { intent, timeout: 6000 }), [dispatchToast]);

  const can = useCallback((need: Need) => need === "member" || role === "admin", [role]);

  /** Undo says what it did — it is the safety net for every irreversible click. */
  const undo = useCallback(() => {
    const label = store.undoLabel;
    if (!store.canUndo) return;
    store.undo();
    toast(`Undid: ${label}`, "info");
  }, [store, toast]);

  const apply = useCallback((label: string, c: Changes, need: Need = "admin") => {
    if (!can(need)) { toast(need === "admin" ? "Only an admin can do that." : "You can't change this project.", "warning"); return; }
    if (!c.patches.length && !c.creates.length && !c.removes?.length) return;
    store.apply(label, c);
    toast(c.summary.length ? c.summary.join(" ") : label, "success");
  }, [can, store, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && !typing && store.canUndo) { e.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store, undo]);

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

  const ctx: Ctx | undefined = useMemo(() => store.data && {
    data: store.data, today, role, user, users, source, save: store.save, canUndo: store.canUndo, undoLabel: store.undoLabel,
    undo, can, apply, toast, go, newProject, resolveId: store.resolveId
  }, [store.data, store.save, store.canUndo, store.undoLabel, undo, today, role, user, users, source, can, apply, toast, go, newProject, store.resolveId]);

  // A project opened under its temporary id moves to the id Dataverse issued once the create lands.
  useEffect(() => {
    if (route.view !== "project" || !store.data || store.data.projects.some((p) => p.id === route.id)) return;
    const real = store.resolveId(route.id);
    if (real !== route.id) go({ ...route, id: real });
  }, [route, store.data, store.resolveId, go]);

  // Settings is not a section: it sits behind the gear, so no tab is selected while it is open.
  const section = route.view === "roadmap" ? "roadmap" : route.view === "settings" ? null : "portfolio";
  const header = (
    <header className="gp-header">
      <div className="gp-brand">
        <span className="gp-logo" aria-hidden="true">◆</span>
        <span className="gp-appname">Gallery Portfolio</span>
      </div>
      <TabList className="gp-nav" selectedValue={section} size="small" aria-label="Sections"
        onTabSelect={(_, d) => go(d.value === "portfolio" ? { view: "portfolio" } : { view: "roadmap" })}>
        <Tab value="roadmap">Roadmap</Tab>
        <Tab value="portfolio">Portfolio</Tab>
      </TabList>
      <div className="gp-header-end">
        <Tooltip content={source.badge.title} relationship="description">
          <Badge appearance="tint" color={source.kind === "dataverse" ? "success" : "informative"}>{source.badge.label}</Badge>
        </Tooltip>
        {source.kind === "sample" ? (
          <Tooltip content="Preview as an admin (schedule, gates, approvals) or a member (RAID and spending requests)" relationship="description">
            <ToggleButton size="small" appearance="subtle" checked={role === "member"} onClick={() => setRole(role === "admin" ? "member" : "admin")}>
              {role === "admin" ? "Admin" : "Member"} view
            </ToggleButton>
          </Tooltip>
        ) : <span className="gp-user">{user ?? ""}{role === "admin" ? " · Admin" : ""}</span>}
        <Tooltip content="Settings: sites and galleries" relationship="label">
          <Button appearance={route.view === "settings" ? "secondary" : "subtle"} icon={<Settings20Regular />}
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
      <RoadmapScreen ctx={ctx} route={route} active={route.view === "roadmap"} />
      {route.view === "portfolio" && <PortfolioScreen ctx={ctx} />}
      {route.view === "project" && <ProjectScreen ctx={ctx} id={route.id} tab={route.tab} />}
      {route.view === "settings" && <SetupScreen ctx={ctx} />}
      {creating && (
        <NewProjectDialog ctx={ctx} galleryId={creating.galleryId} onCancel={() => setCreating(undefined)}
          onCreated={(id) => { setCreating(undefined); go({ view: "project", id, tab: "plan" }); }} />
      )}
    </div>
  );
}
