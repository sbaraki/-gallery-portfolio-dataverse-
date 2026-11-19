/** Home: the stage-gated roadmap, the decisions strip, the side panel and the decision dialog. */
import {
  Button, Drawer, DrawerBody, DrawerHeader, DrawerHeaderTitle, Input, Link, MessageBar, MessageBarBody, Tab, TabList, Tooltip
} from "@fluentui/react-components";
import {
  ArrowUndo20Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, Dismiss20Regular, Search20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { tempId } from "../data/store.ts";
import { fmtDay } from "../domain/dates.ts";
import { buildModel, type Focus, type Zoom } from "../domain/roadmap.ts";
import { decisionsDue, indexPortfolio, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { saveText, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { DecisionsStrip } from "./DecisionsStrip.tsx";
import { Details, detailsTitle } from "./Details.tsx";
import type { Route } from "./route.ts";
import { Timeline, type Selection } from "./Timeline.tsx";

export function useWide(min = 900) {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= min);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= min);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [min]);
  return wide;
}

export function RoadmapScreen({ ctx, route, active }: { ctx: Ctx; route: Route; active: boolean }) {
  const { data, today } = ctx;
  const [zoom, setZoom] = useState<Zoom>("quarter");
  const [focus, setFocus] = useState<Focus>("all");
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    // Galleries with an undecided gate start expanded: the work in flight is what the roadmap is for.
    const ix = indexPortfolio(data);
    const open = new Set<string>();
    for (const g of data.galleries) {
      const phases = ix.phasesByGallery.get(g.id) ?? [];
      if (phases.some((ph) => { const gate = ix.gateByPhase.get(ph.id); return gate && gate.status !== 100000002; })) open.add(g.id);
    }
    return open;
  });
  const [selection, setSelection] = useState<Selection>();
  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const canEdit = ctx.can("admin");

  const model = useMemo(() => buildModel(data, { today, zoom, collapsed, expanded, search, focus }), [data, today, zoom, collapsed, expanded, search, focus]);
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const agenda = useMemo(() => decisionsDue(model.programmes), [model]);

  const scrolled = useRef(false);
  useEffect(() => {
    if (!active || scrolled.current || !scrollRef.current) return;
    scrolled.current = true;
    scrollRef.current.scrollLeft = Math.max(0, model.scale.x(today) - scrollRef.current.clientWidth * 0.35);
  }, [model, today, active]);

  const select = useCallback((s: Selection) => {
    setSelection(s);
    if (s && (s.type === "phase" || s.type === "gate" || s.type === "project")) {
      const galleryId = s.type === "project" ? data.projects.find((p) => p.id === s.id)?.galleryId
        : s.type === "phase" ? data.phases.find((p) => p.id === s.id)?.galleryId : data.gates.find((g) => g.id === s.id)?.galleryId;
      if (galleryId) setExpanded((e) => (e.has(galleryId) ? e : new Set([...e, galleryId])));
    }
  }, [data]);

  // Deep links: #/?gate=<id> opens that gate (from the portfolio and project pages).
  const routeSel = route.view === "roadmap" ? route.select : undefined;
  useEffect(() => { if (routeSel) select(routeSel); }, [routeSel?.type, routeSel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selection && !deciding) setSelection(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, deciding, active]);

  const goToday = () => { if (scrollRef.current) scrollRef.current.scrollTo({ left: Math.max(0, model.scale.x(today) - scrollRef.current.clientWidth * 0.35), behavior: "smooth" }); };
  const allExpanded = model.programmes.every((p) => expanded.has(p.gallery.id));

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
          onSelect={select} apply={(l, c) => ctx.apply(l, c, "admin")} refuse={(r) => ctx.toast(r, "warning")}
          onDecide={(plan, programme) => setDeciding({ plan, programme })}
          onOpenProject={(id) => ctx.go({ view: "project", id, tab: "overview" })} />
      </DrawerBody>
    </Drawer>
  );

  const nextOpening = model.programmes.map((p) => p.gallery.opening).filter((d): d is string => !!d && d >= today).sort()[0];

  return (
    <div className="gp-main" hidden={!active}>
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
          <Tooltip content={ctx.canUndo ? `Undo: ${ctx.undoLabel}` : "Nothing to undo"} relationship="label">
            <Button appearance="subtle" icon={<ArrowUndo20Regular />} disabled={!ctx.canUndo} onClick={ctx.undo} />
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
        {ctx.save.kind === "error" && (
          <MessageBar intent="error"><MessageBarBody>{ctx.save.message}. The change was undone on screen.</MessageBarBody></MessageBar>
        )}
        {focus === "all" && !search && <DecisionsStrip items={agenda} selection={selection} onSelect={select} />}
        <Timeline model={model} zoom={zoom} today={today} selection={selection} onSelect={select} scrollRef={scrollRef}
          collapsed={collapsed}
          onToggleLocation={(id) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
          onToggleGallery={(id) => setExpanded((e) => { const n = new Set(e); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />
        <footer className="gp-status" role="status">
          <span>{saveText(ctx.save)}</span>
          <span>{model.shown === model.total ? `${model.total} galleries` : `${model.shown} of ${model.total} galleries`}</span>
          <span>{agenda.length} gate decisions open</span>
          {nextOpening && <span>Next opening {fmtDay(nextOpening)}</span>}
          <span className="gp-spacer" />
          <Legend />
          {!canEdit && <span className="gp-readonly">Read-only</span>}
          {ctx.source.kind === "sample" && <Link as="button" onClick={() => { (ctx.source.adapter as { reset?: () => void }).reset?.(); location.reload(); }}>Reset sample</Link>}
        </footer>
      </div>
      {panel}
      {deciding && (
        <DecisionDialog plan={deciding.plan} programme={deciding.programme} today={today} defaultBy={ctx.user ?? "Exhibitions committee"}
          onCancel={() => setDeciding(undefined)}
          onSubmit={(out) => {
            const g = deciding.plan.gate!;
            out.creates.forEach((c) => { c.record.id = tempId("gd"); });
            ctx.apply(`${g.label ?? g.name} decision recorded`, out, "admin");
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
