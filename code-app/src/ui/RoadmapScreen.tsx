/** Home: the stage-gated roadmap, the decisions strip, the side panel and the decision dialog. */
import {
  Button, Drawer, DrawerBody, DrawerHeader, DrawerHeaderTitle, Dropdown, Link, MessageBar, MessageBarBody, Option, Tooltip
} from "@fluentui/react-components";
import {
  Add20Regular, ArrowUndo20Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, Dismiss20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearPersistedUndo, tempId } from "../data/store.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { buildModel, cleanFilter, filterOptions, isFiltered, type FilterOption, type RoadmapFilter, type Zoom } from "../domain/roadmap.ts";
import { decisionsDue, indexPortfolio, reschedulePhase, setGateDate, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { placePhase, saveMilestone } from "../domain/setup.ts";
import { GateStatus, PHASE_TYPE_LABEL } from "../domain/choices.ts";
import { saveText, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { DecisionsStrip } from "./DecisionsStrip.tsx";
import { Details, detailsTitle } from "./Details.tsx";
import { GateMark } from "./GateMark.tsx";
import { UndoLink } from "./bits.tsx";
import { ConfirmDialog, SaveTemplateDialog } from "./setupForms.tsx";
import { escapeClosesPanel } from "./keys.ts";
import { formatRoute, type Route } from "./route.ts";
import { Timeline, type Selection, type TimelineEdit } from "./Timeline.tsx";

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
  // The filter in the link wins; otherwise this browser's last one. Either is cleaned against the data (stale ids drop).
  const [filter, setFilterRaw] = useState<RoadmapFilter>(() =>
    cleanFilter(data, (route.view === "roadmap" && route.filter) || initialFilter()));
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    // Projects with an undecided gate start expanded: the work in flight is what the roadmap is for.
    const ix = indexPortfolio(data);
    const open = new Set<string>();
    for (const pr of data.projects) {
      const phases = ix.phasesByProject.get(pr.id) ?? [];
      if (phases.some((ph) => { const gate = ix.gateByPhase.get(ph.id); return gate && gate.status !== GateStatus.Passed; })) open.add(pr.id);
    }
    return open;
  });
  const setFilter = useCallback((f: RoadmapFilter) => {
    const clean = cleanFilter(data, f);
    setFilterRaw(clean);
    rememberFilter(clean);
    // Picking one project means looking at its phases.
    if (clean.project) setExpanded((e) => (e.has(clean.project!) ? e : new Set([...e, clean.project!])));
  }, [data]);
  // A pasted link with a filter, while the app is already open.
  const routeFilter = route.view === "roadmap" ? route.filter : undefined;
  useEffect(() => { if (routeFilter) setFilter(routeFilter); }, [routeFilter]);
  // A record deleted under the filter (or a temp id swapped for a real one) cleans the filter.
  useEffect(() => {
    const clean = cleanFilter(data, filter);
    if (JSON.stringify(clean) !== JSON.stringify(filter)) setFilterRaw(clean);
  }, [data, filter]);
  // The link follows the filter, without adding history entries or re-running the route.
  useEffect(() => {
    if (!active || route.view !== "roadmap") return;
    const h = formatRoute({ view: "roadmap", select: route.select, filter: isFiltered(filter) ? filter : undefined });
    if (location.hash !== h && (location.hash || h !== "#/")) history.replaceState(history.state, "", h);
  }, [filter, active, route]);
  const [selection, setSelection] = useState<Selection>();
  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const canEdit = ctx.can("admin");
  const [stripCollapsed, setStripCollapsed] = useState(initialStripCollapsed);
  const [resetting, setResetting] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState<string>();
  const toggleStrip = () => setStripCollapsed((c) => { rememberStrip(!c); return !c; });
  // The project column's width: the viewer's own (remembered per browser) on wide screens, the stylesheet's otherwise.
  const [outlinePref, setOutlinePref] = useState<number | undefined>(initialOutline);
  const outline = wide ? outlinePref : undefined;
  const changeOutline = useCallback((px: number | undefined) => { setOutlinePref(px); rememberOutline(px); }, []);
  // The chart's visible width, so the time scale can stretch to fill the frame.
  const [chartWidth, setChartWidth] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const col = parseFloat(getComputedStyle(el).getPropertyValue("--gp-outline")) || 0;
      setChartWidth(Math.max(0, Math.floor(el.clientWidth - col)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [outline, active]);

  const model = useMemo(() => buildModel(data, { today, zoom, collapsed, expanded, filter, minWidth: chartWidth, slots: canEdit }),
    [data, today, zoom, collapsed, expanded, filter, chartWidth, canEdit]);
  const ix = useMemo(() => indexPortfolio(data), [data]);
  // Dragging on the chart runs the same rules as the side panel: refusals explain themselves, cascades are applied.
  const edit = useMemo<TimelineEdit | undefined>(() => {
    if (!canEdit) return undefined;
    const run = (label: string, out: Outcome) => {
      if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
      if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, "admin");
    };
    const phasesOf = (p: Programme) => ix.phasesByProject.get(p.project.id) ?? [];
    return {
      phase: (pl, p, start, end) => run(`${pl.phase.name} moved to ${fmtRange(start, end)}`,
        reschedulePhase(phasesOf(p), ix.gateByPhase, pl.phase.id, start, end, ix.milestones)),
      gate: (pl, p, date) => run(`${pl.gate!.label ?? pl.gate!.name} moved to ${fmtDay(date)}`,
        setGateDate(phasesOf(p), ix.gateByPhase, pl.gate!.id, date, ix.milestones)),
      milestone: (pl, m, date) => run(`${m.name} moved to ${fmtDay(date)}`, saveMilestone(m, pl.phase, pl.gate, { name: m.name, date }, tempId)),
      place: (p, type, start, end) => {
        const out = placePhase(p.project, data, type, start, end, tempId);
        const added = out.ok ? out.creates[0]?.record : undefined;
        run(added ? `${PHASE_TYPE_LABEL[type]} added · ${fmtRange(String(added.start), String(added.end))}` : `${PHASE_TYPE_LABEL[type]} added`, out);
      },
      run: (p, opening, closing) => {
        const pr = p.project;
        if (closing && closing < opening) { ctx.toast("The run would close before it opens.", "warning"); return; }
        run(closing ? `${pr.name} runs ${fmtRange(opening, closing)}` : `${pr.name} opens ${fmtDay(opening)}`, {
          ok: true, creates: [], summary: [],
          patches: [{ collection: "projects", id: pr.id, set: { opening, closing }, prev: { opening: pr.opening, closing: pr.closing } }]
        });
      }
    };
  }, [canEdit, ctx, ix, data]);
  // The cards and the footer follow the filters: only the projects the timeline shows.
  const shownProgrammes = useMemo(() => {
    if (!isFiltered(filter)) return model.programmes;
    const shown = new Set(filter.project ? [filter.project] : filterOptions(data, filter).projects.map((p) => p.id));
    return model.programmes.filter((p) => shown.has(p.project.id));
  }, [model, filter, data]);
  const agenda = useMemo(() => decisionsDue(shownProgrammes), [shownProgrammes]);

  const scrolled = useRef(false);
  useEffect(() => {
    if (!active || scrolled.current || !scrollRef.current) return;
    scrolled.current = true;
    scrollRef.current.scrollLeft = Math.max(0, model.scale.x(today) - scrollRef.current.clientWidth * 0.35);
  }, [model, today, active]);

  const selectionRef = useRef<Selection>(undefined);
  const openerRef = useRef<HTMLElement | null>(null);
  const select = useCallback((s: Selection) => {
    // Track who opened the drawer so closing returns focus there (keyboard flow).
    if (s && !selectionRef.current) openerRef.current = document.activeElement as HTMLElement | null;
    selectionRef.current = s;
    setSelection(s);
    if (s) {
      const projectId = s.type === "project" ? s.id
        : s.type === "phase" ? data.phases.find((p) => p.id === s.id)?.projectId
          : s.type === "gate" ? data.gates.find((g) => g.id === s.id)?.projectId : undefined;
      if (projectId) setExpanded((e) => (e.has(projectId) ? e : new Set([...e, projectId])));
    }
  }, [data]);
  // A record selected under its temporary id (a project just created) follows it to the id Dataverse issues.
  useEffect(() => {
    if (!selection) return;
    const list = selection.type === "project" ? data.projects : selection.type === "phase" ? data.phases : selection.type === "gate" ? data.gates : data.galleries;
    if (list.some((x) => x.id === selection.id)) return;
    const real = ctx.resolveId(selection.id);
    if (real !== selection.id) setSelection({ ...selection, id: real });
  }, [data, selection, ctx]);
  useEffect(() => {
    selectionRef.current = selection;
    if (!selection && openerRef.current?.isConnected) { openerRef.current.focus?.(); openerRef.current = null; }
  }, [selection]);

  // Deep links: #/?gate=<id> opens that gate (from the portfolio and project pages).
  const routeSel = route.view === "roadmap" ? route.select : undefined;
  // Identity, not type/id: after closing the drawer, going to the same deep link re-requests it.
  useEffect(() => { if (routeSel) select(routeSel); }, [routeSel]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (selection && !deciding && escapeClosesPanel(e)) setSelection(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, deciding, active]);

  const goToday = () => { if (scrollRef.current) scrollRef.current.scrollTo({ left: Math.max(0, model.scale.x(today) - scrollRef.current.clientWidth * 0.35), behavior: "smooth" }); };
  const allExpanded = model.programmes.every((p) => expanded.has(p.project.id));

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
        <Details ctx={ctx} data={data} ix={ix} programmes={model.programmes} selection={selection} today={today} canEdit={canEdit}
          onSelect={select} apply={(l, c) => ctx.apply(l, c, "admin")} refuse={(r) => ctx.toast(r, "warning")}
          onDecide={(plan, programme) => setDeciding({ plan, programme })}
          onOpenProject={(id) => ctx.go({ view: "project", id, tab: "overview" })}
          onSaveTemplate={(id) => setSavingTemplate(id)} />
      </DrawerBody>
    </Drawer>
  );

  const nextOpening = shownProgrammes.map((p) => p.project.opening).filter((d): d is string => !!d && d >= today).sort()[0];

  return (
    <div className="gp-main" hidden={!active}>
      <div className="gp-work">
        <div className="gp-toolbar" role="toolbar" aria-label="Roadmap tools">
          <h1 className="gp-sr-only">Roadmap</h1>
          <Filters data={data} filter={filter} onChange={setFilter} />
          {isFiltered(filter) && <Button appearance="transparent" size="small" onClick={() => setFilter({})}>Clear filters</Button>}
          <span className="gp-spacer" />
          {/* View: how the timeline is framed. */}
          <div className="gp-toolgroup" role="group" aria-label="View">
            <Tooltip content={allExpanded ? "Collapse all projects" : "Expand all projects"} relationship="label">
              <Button appearance="subtle" size="small" icon={allExpanded ? <ChevronDoubleUp20Regular /> : <ChevronDoubleDown20Regular />}
                onClick={() => setExpanded(allExpanded ? new Set() : new Set(model.programmes.map((p) => p.project.id)))} />
            </Tooltip>
            <Button appearance="subtle" size="small" onClick={goToday}>Today</Button>
            <Dropdown size="small" className="gp-zoom" aria-label="Zoom" value={ZOOM_LABEL[zoom]}
              selectedOptions={[zoom]} onOptionSelect={(_, d) => setZoom(d.optionValue as Zoom)}>
              {ZOOMS.map((z) => <Option key={z} value={z} text={ZOOM_LABEL[z]}>{ZOOM_LABEL[z]}</Option>)}
            </Dropdown>
          </div>
          {/* Edit: changes to the plan. */}
          <div className="gp-toolgroup" role="group" aria-label="Edit">
            <Tooltip content={ctx.canUndo ? `Undo: ${ctx.undoLabel}` : "Nothing to undo"} relationship="label">
              <Button appearance="subtle" size="small" icon={<ArrowUndo20Regular />} disabled={!ctx.canUndo} onClick={ctx.undo} />
            </Tooltip>
            {canEdit && <Button appearance="primary" size="small" icon={<Add20Regular />} onClick={() => ctx.newProject()}>New project</Button>}
          </div>
        </div>
        {ctx.save.kind === "error" && (
          <MessageBar intent="error"><MessageBarBody>{ctx.save.message}. The change was undone.</MessageBarBody></MessageBar>
        )}
        <DecisionsStrip items={agenda} selection={selection} today={today} collapsed={stripCollapsed} onToggle={toggleStrip} onSelect={select} />
        <Timeline model={model} zoom={zoom} today={today} selection={selection} onSelect={select} scrollRef={scrollRef}
          collapsed={collapsed} edit={edit} outline={outline} onOutline={changeOutline}
          onToggleLocation={(id) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
          onToggleProject={(id) => setExpanded((e) => { const n = new Set(e); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />
        <footer className="gp-status" role="status">
          <span>{saveText(ctx.save)}</span>
          <UndoLink ctx={ctx} />
          <span>{model.shown === model.total ? `${model.total} projects` : `${model.shown} of ${model.total} projects`}</span>
          {nextOpening && <span className="gp-status-next">Next opening {fmtDay(nextOpening)}</span>}
          <span className="gp-spacer" />
          <Legend />
          {!canEdit && <span className="gp-readonly">Read-only</span>}
          {ctx.source.kind === "sample" && <Link as="button" onClick={() => setResetting(true)}>Reset sample</Link>}
        </footer>
      </div>
      {panel}
      {resetting && <ConfirmDialog title="Reset sample data?" action="Reset sample"
        body="Your edits in this browser will be cleared."
        onCancel={() => setResetting(false)} onConfirm={() => {
        clearPersistedUndo(); // the journal holds seed-row ids: stale undo would re-edit the fresh rows
        (ctx.source.adapter as { reset?: () => void }).reset?.();
        location.reload();
      }} />}
      {savingTemplate && data.projects.some((p) => p.id === savingTemplate) && (
        <SaveTemplateDialog ctx={ctx} project={data.projects.find((p) => p.id === savingTemplate)!} onCancel={() => setSavingTemplate(undefined)} />
      )}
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

/** Site → gallery → project drill-down. Each list is narrowed by the level above; the caller cleans what no longer fits. */
function Filters({ data, filter, onChange }: { data: Ctx["data"]; filter: RoadmapFilter; onChange: (f: RoadmapFilter) => void }) {
  const opts = useMemo(() => filterOptions(data, filter), [data, filter]);
  const pick = (label: string, all: string, list: FilterOption[], value: string | undefined, set: (v?: string) => void) => {
    const current = list.find((o) => o.id === value);
    return (
      <Dropdown size="small" className="gp-filter" listbox={{ className: "gp-filter-list" }} aria-label={label} value={current?.name ?? all} selectedOptions={[value ?? ""]}
        onOptionSelect={(_, d) => set(d.optionValue || undefined)}>
        <Option value="" text={all}>{all}</Option>
        {list.map((o) => (
          <Option key={o.id} value={o.id} text={o.name}>
            {o.hint ? <span className="gp-filter-opt">{o.name}<span className="gp-muted">{o.hint}</span></span> : o.name}
          </Option>
        ))}
      </Dropdown>
    );
  };
  return (
    <div className="gp-toolgroup gp-filters" role="group" aria-label="Filter">
      {pick("Site", "All sites", opts.sites, filter.site, (site) => onChange({ ...filter, site }))}
      {pick("Gallery", "All galleries", opts.galleries, filter.gallery, (gallery) => onChange({ ...filter, gallery }))}
      {pick("Project", "All projects", opts.projects, filter.project, (project) => onChange({ ...filter, project }))}
    </div>
  );
}

/* The roadmap filter, remembered per browser (a viewer convenience; a link with a filter overrides it). */
const FILTER_KEY = "gp.roadmapFilter";
function initialFilter(): RoadmapFilter {
  try {
    const v = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "{}");
    return v && typeof v === "object" ? { site: str(v.site), gallery: str(v.gallery), project: str(v.project) } : {};
  } catch { return {}; }
}
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
function rememberFilter(f: RoadmapFilter) {
  try { if (isFiltered(f)) localStorage.setItem(FILTER_KEY, JSON.stringify(f)); else localStorage.removeItem(FILTER_KEY); } catch { /* not remembered */ }
}

const ZOOMS: Zoom[] = ["day", "month", "quarter", "year"];
const ZOOM_LABEL: Record<Zoom, string> = { day: "Days", month: "Months", quarter: "Quarters", year: "Years" };

/* The decisions strip remembers being collapsed per browser (a viewer convenience, not shared state). Until the
   viewer chooses, it starts collapsed on short screens, where the cards would leave the timeline a few rows. */
const STRIP_KEY = "gp.decisionsStrip";
function initialStripCollapsed(): boolean {
  try {
    const v = localStorage.getItem(STRIP_KEY);
    if (v === "collapsed") return true;
    if (v === "open") return false;
  } catch { /* storage blocked: fall back to the screen-height default */ }
  return typeof window !== "undefined" && window.innerHeight < 820;
}
function rememberStrip(collapsed: boolean) {
  try { localStorage.setItem(STRIP_KEY, collapsed ? "collapsed" : "open"); } catch { /* not remembered; still works */ }
}

/* The project column's width, remembered per browser once the viewer drags it. */
const OUTLINE_KEY = "gp.outlineWidth";
function initialOutline(): number | undefined {
  try {
    const v = Number(localStorage.getItem(OUTLINE_KEY));
    return v >= 120 && v <= 1000 ? v : undefined;
  } catch { return undefined; }
}
function rememberOutline(px: number | undefined) {
  try { if (px) localStorage.setItem(OUTLINE_KEY, String(px)); else localStorage.removeItem(OUTLINE_KEY); } catch { /* not remembered */ }
}

function Legend() {
  return (
    <details className="gp-legend">
      <summary>Legend</summary>
      <div className="gp-legend-pop">
        <span><i className="gp-key-bar is-done" />Phase done</span>
        <span><i className="gp-key-bar is-active" />Phase underway</span>
        <span><i className="gp-key-bar is-locked" />Locked</span>
        <span><i className="gp-key-bar is-ghost" />Original dates</span>
        <span><i className="gp-key-bar gp-key-run" />Open to public</span>
        <span className="gp-legend-gates">
          <span><GateMark state="passed" size={14} /> Passed</span>
          <span><GateMark state="conditional" size={14} /> Passed with conditions</span>
          <span><GateMark state="upcoming" readiness={40} size={14} /> Upcoming (fill = requirements met)</span>
          <span><GateMark state="overdue" size={14} /> Overdue or on hold</span>
        </span>
        <span className="gp-legend-gates">
          <span><i className="gp-key-kd is-closure" /> Closure</span>
          <span><i className="gp-key-kd is-holiday" /> Holiday</span>
          <span><i className="gp-key-kd is-event" /> Special event</span>
          <span><i className="gp-key-kd is-other" /> Other key date</span>
        </span>
      </div>
    </details>
  );
}
