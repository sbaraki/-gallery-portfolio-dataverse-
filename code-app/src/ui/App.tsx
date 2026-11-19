/** Shell: header, the Roadmap (home), the side panel, the decision dialog, toasts. */
import {
  Badge, Button, Drawer, DrawerBody, DrawerHeader, DrawerHeaderTitle, Input, Link, MessageBar, MessageBarActions, MessageBarBody,
  Spinner, Tab, TabList, Toast, ToastTitle, Toaster, ToggleButton, Tooltip, useId, useToastController
} from "@fluentui/react-components";
import {
  Alert20Regular, ArrowUndo20Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, Dismiss20Regular, Search20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore, tempId } from "../data/store.ts";
import type { Source } from "../data/sources.ts";
import { fmtDay, todayISO } from "../domain/dates.ts";
import { buildModel, type Focus, type Zoom } from "../domain/roadmap.ts";
import { decisionsDue, indexPortfolio, type Changes, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { DecisionsStrip } from "./DecisionsStrip.tsx";
import { Details, detailsTitle } from "./Details.tsx";
import { Timeline, type Selection } from "./Timeline.tsx";

export type Role = "admin" | "member";

function readRole(source: Source): Role {
  const r = new URLSearchParams(location.search).get("role");
  if (r === "member" || r === "admin") return r;
  // Until security-role checks are wired, everyone is treated as an admin (one editor today); ?role=member previews
  // the read-only view. A UI check is never the security boundary: Dataverse roles are.
  void source;
  return "admin";
}

function useWide(min = 900) {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= min);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= min);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [min]);
  return wide;
}

export function App({ source }: { source: Source }) {
  const store = useStore(source.adapter);
  const [role, setRole] = useState<Role>(() => readRole(source));
  const [user, setUser] = useState<string>();
  const [today] = useState(() => new URLSearchParams(location.search).get("today") ?? todayISO());
  const [zoom, setZoom] = useState<Zoom>("quarter");
  const [focus, setFocus] = useState<Focus>("all");
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string> | undefined>();
  const [selection, setSelection] = useState<Selection>();
  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const toasterId = useId("toaster");
  const { dispatchToast } = useToastController(toasterId);
  const wide = useWide();
  const canEdit = role === "admin";

  useEffect(() => { source.user().then(setUser).catch(() => undefined); }, [source]);

  const data = store.data;
  // Galleries with an undecided gate start expanded: the work in flight is what the roadmap is for.
  useEffect(() => {
    if (!data || expanded) return;
    const ix = indexPortfolio(data);
    const open = new Set<string>();
    for (const g of data.galleries) {
      const phases = ix.phasesByGallery.get(g.id) ?? [];
      if (phases.some((ph) => { const gate = ix.gateByPhase.get(ph.id); return gate && gate.status !== 100000002; })) open.add(g.id);
    }
    setExpanded(open);
  }, [data, expanded]);

  const model = useMemo(() => data && buildModel(data, { today, zoom, collapsed, expanded: expanded ?? new Set(), search, focus }),
    [data, today, zoom, collapsed, expanded, search, focus]);
  const ix = useMemo(() => data && indexPortfolio(data), [data]);
  const agenda = useMemo(() => model ? decisionsDue(model.programmes) : [], [model]);

  // Scroll so today sits a third of the way in, once.
  const scrolled = useRef(false);
  useEffect(() => {
    if (!model || scrolled.current || !scrollRef.current) return;
    scrolled.current = true;
    scrollRef.current.scrollLeft = Math.max(0, model.scale.x(today) - scrollRef.current.clientWidth * 0.35);
  }, [model, today]);

  const toast = useCallback((title: string, intent: "success" | "warning" | "error" | "info" = "success") =>
    dispatchToast(<Toast><ToastTitle>{title}</ToastTitle></Toast>, { intent, timeout: 4000 }), [dispatchToast]);

  const apply = useCallback((label: string, c: Changes) => {
    if (!canEdit) return toast("Only an admin can change the schedule.", "warning");
    if (!c.patches.length && !c.creates.length) return;
    store.apply(label, c);
    toast(c.summary.length ? c.summary.join(" ") : label, "success");
  }, [canEdit, store, toast]);

  const select = useCallback((s: Selection) => {
    setSelection(s);
    if (s && (s.type === "phase" || s.type === "gate" || s.type === "project") && data) {
      // Make sure the row is visible.
      const galleryId = s.type === "project" ? data.projects.find((p) => p.id === s.id)?.galleryId
        : s.type === "phase" ? data.phases.find((p) => p.id === s.id)?.galleryId : data.gates.find((g) => g.id === s.id)?.galleryId;
      if (galleryId && !expanded?.has(galleryId)) setExpanded((e) => new Set([...(e ?? []), galleryId]));
    }
  }, [data, expanded]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selection && !deciding) setSelection(undefined);
      if ((e.metaKey || e.ctrlKey) && e.key === "z" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && store.canUndo) {
        e.preventDefault(); store.undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, deciding, store]);

  const goToday = () => { if (model && scrollRef.current) scrollRef.current.scrollTo({ left: Math.max(0, model.scale.x(today) - scrollRef.current.clientWidth * 0.35), behavior: "smooth" }); };
  const allExpanded = !!model && model.programmes.every((p) => expanded?.has(p.gallery.id));

  const header = (
    <header className="gp-header">
      <div className="gp-brand">
        <span className="gp-logo" aria-hidden="true">◆</span>
        <span className="gp-appname">Gallery Portfolio</span>
      </div>
      <TabList className="gp-nav" selectedValue="roadmap" size="small" aria-label="Sections">
        <Tab value="roadmap">Roadmap</Tab>
        <Tooltip content="Portfolio rollups (spend, RAID, gates) come next" relationship="description"><Tab value="portfolio" disabled>Portfolio</Tab></Tooltip>
      </TabList>
      <div className="gp-header-end">
        <Tooltip content={source.badge.title} relationship="description">
          <Badge appearance="tint" color={source.kind === "dataverse" ? "success" : "informative"}>{source.badge.label}</Badge>
        </Tooltip>
        {source.kind === "sample" ? (
          <Tooltip content="Preview the app as an admin (edits schedule and gates) or a member (read-only roadmap)" relationship="description">
            <ToggleButton size="small" appearance="subtle" checked={role === "member"} onClick={() => setRole(role === "admin" ? "member" : "admin")}>
              {role === "admin" ? "Admin" : "Member"} view
            </ToggleButton>
          </Tooltip>
        ) : <span className="gp-user">{user ?? ""}{role === "admin" ? " · Admin" : ""}</span>}
        <Tooltip content="Notifications arrive in a later release" relationship="label">
          <Button appearance="subtle" icon={<Alert20Regular />} disabled />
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
  if (!data || !model || !ix) return <div className="gp-app">{header}<div className="gp-center"><Spinner label="Loading the portfolio…" /></div></div>;

  const t = selection ? detailsTitle(selection, data, model.programmes) : undefined;
  const panel = selection && t && (
    <Drawer type={wide ? "inline" : "overlay"} position="end" open size="medium" separator className="gp-drawer"
      onOpenChange={(_, d) => { if (!d.open) setSelection(undefined); }}>
      <DrawerHeader>
        <DrawerHeaderTitle action={<Button appearance="subtle" aria-label="Close" icon={<Dismiss20Regular />} onClick={() => setSelection(undefined)} />}>
          <span className="gp-kicker">{t.kicker}</span>
          <span className="gp-drawer-title">{t.title}</span>
        </DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody>
        <Details data={data} ix={ix} programmes={model.programmes} selection={selection} today={today} canEdit={canEdit}
          onSelect={select} apply={apply} refuse={(r) => toast(r, "warning")} onDecide={(plan, programme) => setDeciding({ plan, programme })} />
      </DrawerBody>
    </Drawer>
  );

  const saveText = store.save.kind === "saving" ? "Saving…" : store.save.kind === "saved" ? "All changes saved" : store.save.kind === "error" ? "Not saved" : "";
  const nextOpening = model.programmes.map((p) => p.gallery.opening).filter((d): d is string => !!d && d >= today).sort()[0];

  return (
    <div className="gp-app">
      {header}
      <Toaster toasterId={toasterId} position="bottom-end" />
      <div className="gp-main">
        <div className="gp-work">
          <div className="gp-toolbar" role="toolbar" aria-label="Roadmap tools">
            <h1 className="gp-title">Roadmap</h1>
            <Input className="gp-search" contentBefore={<Search20Regular />} placeholder="Search galleries, phases, gates" value={search}
              onChange={(_, d) => setSearch(d.value)} aria-label="Search" size="small" />
            <TabList className="gp-focus" size="small" selectedValue={focus} onTabSelect={(_, d) => setFocus(d.value as Focus)} aria-label="Focus">
              <Tab value="all">All</Tab>
              <Tab value="decisions">Decisions due</Tab>
              <Tab value="risk">At risk</Tab>
            </TabList>
            <span className="gp-spacer" />
            <Tooltip content={store.canUndo ? `Undo: ${store.undoLabel}` : "Nothing to undo"} relationship="label">
              <Button appearance="subtle" icon={<ArrowUndo20Regular />} disabled={!store.canUndo} onClick={store.undo} />
            </Tooltip>
            <Tooltip content={allExpanded ? "Collapse all galleries" : "Expand all galleries"} relationship="label">
              <Button appearance="subtle" icon={allExpanded ? <ChevronDoubleUp20Regular /> : <ChevronDoubleDown20Regular />}
                onClick={() => setExpanded(allExpanded ? new Set() : new Set(model.programmes.map((p) => p.gallery.id)))} />
            </Tooltip>
            <Button appearance="subtle" size="small" onClick={goToday}>Today</Button>
            <TabList size="small" selectedValue={zoom} onTabSelect={(_, d) => setZoom(d.value as Zoom)} aria-label="Zoom">
              <Tab value="month">Month</Tab><Tab value="quarter">Quarter</Tab><Tab value="year">Year</Tab>
            </TabList>
          </div>
          {store.save.kind === "error" && (
            <MessageBar intent="error"><MessageBarBody>{store.save.message}. The change was undone on screen.</MessageBarBody></MessageBar>
          )}
          {focus === "all" && !search && <DecisionsStrip items={agenda} selection={selection} onSelect={select} />}
          <Timeline model={model} zoom={zoom} today={today} selection={selection} onSelect={select} scrollRef={scrollRef}
            collapsed={collapsed}
            onToggleLocation={(id) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
            onToggleGallery={(id) => setExpanded((e) => { const n = new Set(e); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />
          <footer className="gp-status" role="status">
            <span>{saveText}</span>
            <span>{model.shown === model.total ? `${model.total} galleries` : `${model.shown} of ${model.total} galleries`}</span>
            <span>{agenda.length} gate decisions open</span>
            {nextOpening && <span>Next opening {fmtDay(nextOpening)}</span>}
            <span className="gp-spacer" />
            <Legend />
            {!canEdit && <span className="gp-readonly">Read-only</span>}
            {source.kind === "sample" && <Link as="button" onClick={() => { (source.adapter as { reset?: () => void }).reset?.(); location.reload(); }}>Reset sample</Link>}
          </footer>
        </div>
        {panel}
      </div>
      {deciding && (
        <DecisionDialog plan={deciding.plan} programme={deciding.programme} today={today} defaultBy={user ?? "Exhibitions committee"}
          onCancel={() => setDeciding(undefined)}
          onSubmit={(out) => {
            const g = deciding.plan.gate!;
            out.creates.forEach((c) => { c.record.id = tempId("gd"); });
            apply(`${g.label ?? g.name} decision recorded`, out);
            setDeciding(undefined);
          }} />
      )}
    </div>
  );
}

function Legend() {
  return (
    <details className="gp-legend">
      <summary>Key</summary>
      <div className="gp-legend-pop">
        <span><i className="gp-key-bar is-done" />Phase, gate passed</span>
        <span><i className="gp-key-bar is-active" />Phase in flight</span>
        <span><i className="gp-key-bar is-locked" />Locked until the gate before it passes</span>
        <span><i className="gp-key-bar is-ghost" />Planned dates, before a slip</span>
        <span><i className="gp-key-bar gp-key-run" />Open to public</span>
        <span>◆ Gate: filled ✓ passed (amber: conditional), outline fills with criteria met, red = overdue or on hold</span>
      </div>
    </details>
  );
}
