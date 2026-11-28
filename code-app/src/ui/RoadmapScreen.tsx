/** Home: the stage-gated roadmap and the decisions strip. A click opens the record in the modal (Records.tsx). */
import {
  Button, Dropdown, Option, ToggleButton, Tooltip
} from "@fluentui/react-components";
import {
  Add20Regular, ArrowUndo20Regular, CalendarStar20Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, Person16Regular, TextDensity20Regular, ZoomIn20Regular, ZoomOut20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tempId } from "../data/store.ts";
import { assignments, filterAssignments } from "../domain/assignments.ts";
import { addDays, fmtDay, fmtRange } from "../domain/dates.ts";
import { buildModel, filterOptions, filterPortfolio, isFiltered, type SortOrder, type Zoom } from "../domain/roadmap.ts";
import { gateName, decisionsDue, indexPortfolio, reschedulePhase, setGateDate, type Outcome, type Programme } from "../domain/stageGate.ts";
import { saveMilestone } from "../domain/setup.ts";
import { GateStatus } from "../domain/choices.ts";
import { saveText, type Ctx } from "./ctx.ts";
import { SaveErrorBar } from "./bits.tsx";
import { myName } from "./Requirements.tsx";
import { DecisionsStrip } from "./DecisionsStrip.tsx";
import { scrollBehavior } from "./keys.ts";
import type { Route } from "./route.ts";
import { Filters, useWide } from "./Filters.tsx";
import { Legend } from "./Legend.tsx";
import { Timeline, type Selection, type TimelineEdit } from "./Timeline.tsx";

export function RoadmapScreen({ ctx, route, active }: { ctx: Ctx; route: Route; active: boolean }) {
  const { data, today } = ctx;
  const [zoom, setZoom] = useState<Zoom>("quarter");
  const [triage, setTriage] = useState<"all" | "attention" | "due-soon">("all");
  // The filter is the shell's (shared with the portfolio, kept in the link and per browser).
  const { filter, setFilter } = ctx;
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
  // Picking one project means looking at its phases.
  useEffect(() => {
    const id = filter.project;
    if (id) setExpanded((e) => (e.has(id) ? e : new Set([...e, id])));
  }, [filter.project]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  // Under 900px (a tablet held upright, a phone) New project is its icon, so the toolbar keeps to one line.
  const compact = !useWide(900);
  const canEdit = ctx.can("admin");
  const [stripCollapsed, setStripCollapsed] = useState(initialStripCollapsed);
  const toggleStrip = () => setStripCollapsed((c) => { rememberStrip(!c); return !c; });
  // Compact rows fit more of the portfolio on one screen: the viewer's choice, remembered per browser.
  const [dense, setDense] = useState(initialDense);
  const toggleDense = () => setDense((d) => { rememberDense(!d); return !d; });
  // Key dates (holidays, events) on the chart: shown unless the viewer hides them, remembered per browser.
  const [showKeyDates, setShowKeyDates] = useState(initialKeyDates);
  const toggleKeyDates = () => setShowKeyDates((s) => { rememberKeyDates(!s); return !s; });
  // How the projects order inside their galleries (site → gallery grouping stays): remembered per browser.
  const [sortOrder, setSortOrder] = useState<SortOrder>(initialSort);
  const changeSort = useCallback((s: SortOrder) => { setSortOrder(s); rememberSort(s); }, []);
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

  const ix = useMemo(() => indexPortfolio(data), [data]);
  const baseModel = useMemo(() => buildModel(data, { today, zoom, collapsed, expanded, filter, sort: sortOrder, minWidth: chartWidth }),
    [data, today, zoom, collapsed, expanded, filter, sortOrder, chartWidth, canEdit]);
  const triageStats = useMemo(() => {
    const shownIds = isFiltered(filter)
      ? new Set(filter.project ? [filter.project] : filterOptions(data, filter).projects.map((p) => p.id))
      : undefined;
    const activeProgs = shownIds ? baseModel.programmes.filter((p) => shownIds.has(p.project.id)) : baseModel.programmes;
    const attentionIds = new Set<string>();
    const dueSoonIds = new Set<string>();
    for (const p of activeProgs) {
      const st = p.currentGate?.assessment?.state;
      if (st === "hold" || st === "overdue" || st === "failed") { attentionIds.add(p.project.id); dueSoonIds.add(p.project.id); }
      else if (st === "due-soon") dueSoonIds.add(p.project.id);
    }
    return { total: activeProgs.length, attentionIds, dueSoonIds };
  }, [baseModel.programmes, data, filter]);
  const triagedData = useMemo(() => {
    if (triage === "all") return data;
    const keep = triage === "attention" ? triageStats.attentionIds : triageStats.dueSoonIds;
    return { ...data, projects: data.projects.filter((p) => keep.has(p.id)) };
  }, [data, triage, triageStats]);
  const model = useMemo(() => triage === "all" ? baseModel : buildModel(triagedData, { today, zoom, collapsed, expanded, filter, sort: sortOrder, minWidth: chartWidth }),
    [triage, baseModel, triagedData, today, zoom, collapsed, expanded, filter, sortOrder, chartWidth]);
  const chartModel = useMemo(() => showKeyDates ? model : { ...model, keyDates: [] }, [model, showKeyDates]);
  // The chart's callbacks read the latest context through a ref, so they keep one identity and the (memoised) chart
  // re-renders only when what it draws changes: not on every route change or toast.
  const latest = useRef({ ctx, ix });
  latest.current = { ctx, ix };
  // Dragging on the chart runs the same rules as the record modals: refusals explain themselves, cascades are applied.
  const edit = useMemo<TimelineEdit | undefined>(() => {
    if (!canEdit) return undefined;
    const run = (label: string, out: Outcome) => {
      const { ctx } = latest.current;
      if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
      if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, "admin");
    };
    const phasesOf = (p: Programme) => latest.current.ix.phasesByProject.get(p.project.id) ?? [];
    return {
      phase: (pl, p, start, end) => { const { ix } = latest.current; run(`${pl.phase.name} moved to ${fmtRange(start, end)}`,
        reschedulePhase(phasesOf(p), ix.gateByPhase, pl.phase.id, start, end, ix.milestones)); },
      gate: (pl, p, date) => { const { ix } = latest.current; run(`${gateName(pl.gate!)} moved to ${fmtDay(date)}`,
        setGateDate(phasesOf(p), ix.gateByPhase, pl.gate!.id, date, ix.milestones)); },
      milestone: (pl, m, date) => run(`${m.name} moved to ${fmtDay(date)}`, saveMilestone(m, pl.phase, pl.gate, { name: m.name, date }, tempId)),
      run: (p, opening, closing) => {
        const pr = p.project;
        if (closing && closing < opening) { latest.current.ctx.toast("The run would close before it opens.", "warning"); return; }
        run(closing ? `${pr.name} runs ${fmtRange(opening, closing)}` : `${pr.name} opens ${fmtDay(opening)}`, {
          ok: true, creates: [], summary: [],
          patches: [{ collection: "projects", id: pr.id, set: { opening, closing }, prev: { opening: pr.opening, closing: pr.closing } }]
        });
      }
    };
  }, [canEdit]);
  // The cards follow the filters: only the projects the timeline shows.
  const shownProgrammes = useMemo(() => {
    if (!isFiltered(filter)) return model.programmes;
    const shown = new Set(filter.project ? [filter.project] : filterOptions(data, filter).projects.map((p) => p.id));
    return model.programmes.filter((p) => shown.has(p.project.id));
  }, [model, filter, data]);
  const agenda = useMemo(() => decisionsDue(shownProgrammes), [shownProgrammes]);
  const me = myName(ctx);
  const myTodo = useMemo(() => {
    if (canEdit || !me) return 0;
    const list = assignments(data, model.programmes, today);
    return filterAssignments(list, { status: "todo", owner: { kind: "person", name: me } }).length;
  }, [canEdit, me, data, model.programmes, today]);

  const scrolled = useRef(false);
  useEffect(() => {
    if (!active || scrolled.current || !scrollRef.current) return;
    scrolled.current = true;
    scrollRef.current.scrollLeft = Math.max(0, Math.round(model.scale.x(today) - scrollRef.current.clientWidth * 0.35));
  }, [model, today, active]);
  // A new zoom (or a scale that starts elsewhere) keeps the day in the middle of the chart in the middle, instead of
  // leaving the scroll offset pointing at a different date.
  const prevScale = useRef(model.scale);
  useLayoutEffect(() => {
    const prev = prevScale.current, next = model.scale, el = scrollRef.current;
    prevScale.current = next;
    if (!el || !scrolled.current || (prev.start === next.start && prev.pxPerDay === next.pxPerDay)) return;
    const col = parseFloat(getComputedStyle(el).getPropertyValue("--gp-outline")) || 0;
    const half = Math.max(0, el.clientWidth - col) / 2;
    const centre = addDays(prev.start, Math.round((el.scrollLeft + half) / prev.pxPerDay));
    el.scrollLeft = Math.max(0, Math.round(next.x(centre) - half));
  }, [model.scale]);

  // What the timeline highlights: the record open over it, or what "Show on roadmap" pointed at (until the next click).
  const opened = route.view === "roadmap" && route.select ? { type: route.select.type, id: route.select.id } : undefined;
  const [spot, setSpot] = useState<Selection>();
  useEffect(() => {
    if (!ctx.spot) return;
    const s = { type: ctx.spot.type, id: ctx.spot.id };
    setSpot(s);
    // Something the filter hides: show it rather than point at a row that isn't on screen.
    if (hiddenByFilter(data, filter, s)) { setFilter({}); ctx.toast("Filters cleared to show it.", "info"); }
    // Once the modal has closed and the row is drawn: centre it and put the keyboard on it.
    const t = setTimeout(() => {
      const el = scrollRef.current?.querySelector<HTMLElement>(".is-selected");
      if (!el) return;
      el.scrollIntoView?.({ block: "center", inline: "nearest", behavior: scrollBehavior() });
      (el.matches("button") ? el : el.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(t);
  }, [ctx.spot]);
  const picked: Selection = opened ?? spot;
  // One object per selected record, so the memoised chart isn't redrawn for an equal selection.
  const selection = useMemo<Selection>(() => picked && { type: picked.type, id: picked.id }, [picked?.type, picked?.id]);
  // Whatever is highlighted shows its project's phases.
  useEffect(() => {
    if (!selection) return;
    const projectId = projectOf(data, selection);
    if (projectId) setExpanded((e) => (e.has(projectId) ? e : new Set([...e, projectId])));
  }, [selection?.type, selection?.id]);
  const select = useCallback((s: Selection) => { setSpot(undefined); latest.current.ctx.open(s); }, []);
  const toggleLocation = useCallback((id: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const toggleProject = useCallback((id: string) => setExpanded((e) => { const n = new Set(e); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);

  const goToday = () => { if (scrollRef.current) scrollRef.current.scrollTo({ left: Math.max(0, Math.round(model.scale.x(today) - scrollRef.current.clientWidth * 0.35)), behavior: scrollBehavior() }); };
  const allExpanded = model.programmes.every((p) => expanded.has(p.project.id));


  /* Dedicated Roadmap command bar: Filters + Triage Lens on the left, view & edit controls on the right. */
  const tools = (
        <div className="gp-toolbar gp-roadmap-tools gp-commandbar" role="toolbar" aria-label="Roadmap tools">
          <Filters data={data} filter={filter} onChange={setFilter} />
          <div className="gp-triage-seg" role="group" aria-label="Gate triage filter">
            <button type="button" className={"gp-triage-btn" + (triage === "all" ? " is-active" : "")} aria-pressed={triage === "all"} onClick={() => setTriage("all")}>
              All <span className="gp-triage-count">{triageStats.total}</span>
            </button>
            <button type="button" className={"gp-triage-btn is-bad" + (triage === "attention" ? " is-active" : "")} aria-pressed={triage === "attention"} onClick={() => setTriage("attention")}>
              Held / Late <span className="gp-triage-count">{triageStats.attentionIds.size}</span>
            </button>
            <button type="button" className={"gp-triage-btn is-warn" + (triage === "due-soon" ? " is-active" : "")} aria-pressed={triage === "due-soon"} onClick={() => setTriage("due-soon")}>
              Due soon <span className="gp-triage-count">{triageStats.dueSoonIds.size}</span>
            </button>
          </div>
          <span className="gp-spacer" />
          {!canEdit && (
            <span className="gp-readonly-group">
              <span className="gp-readonly gp-small" title="Ask an admin to assign you to a project on its Team tab to edit work there">Read-only</span>
              {me && (
                <Button appearance="subtle" size="small" icon={<Person16Regular />}
                  onClick={() => ctx.go({ view: "portfolio", tab: "assignments", mine: true })}>
                  My work{myTodo > 0 ? ` (${myTodo})` : ""}
                </Button>
              )}
            </span>
          )}
          {/* View: where the timeline looks (Today, zoom) in one framed control, then the quieter view toggles. */}
          <div className="gp-toolgroup" role="group" aria-label="View">
            <div className="gp-timenav" role="group" aria-label="Time">
              <Button appearance="subtle" size="small" onClick={goToday}>Today</Button>
              <span className="gp-timenav-rule" aria-hidden="true" />
              <Tooltip content="Zoom out" relationship="label">
                <Button appearance="subtle" size="small" icon={<ZoomOut20Regular />} disabled={ZOOMS.indexOf(zoom) === ZOOMS.length - 1}
                  onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])} />
              </Tooltip>
              <span className="gp-timenav-word" aria-live="polite">{ZOOM_LABEL[zoom]}</span>
              <Tooltip content="Zoom in" relationship="label">
                <Button appearance="subtle" size="small" icon={<ZoomIn20Regular />} disabled={ZOOMS.indexOf(zoom) === 0}
                  onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])} />
              </Tooltip>
            </div>
            {/* Order: how the projects sort inside their galleries. The grouping (site → gallery) is fixed. */}
            <Dropdown size="small" className="gp-filter" listbox={{ className: "gp-filter-list" }} aria-label="Sort projects by"
              value={SORT_LABEL[sortOrder]}
              button={{ children: <span className="gp-filter-value" title={SORT_LABEL[sortOrder]}>{SORT_LABEL[sortOrder]}</span> }}
              selectedOptions={[sortOrder]} onOptionSelect={(_, d) => changeSort(d.optionValue as SortOrder)}>
              <Option value="timeline" text="Timeline">Timeline</Option>
              <Option value="opening" text="Opening date">Opening date</Option>
            </Dropdown>
            <Tooltip content={allExpanded ? "Collapse all" : "Expand all"} relationship="label">
              <Button appearance="subtle" size="small" icon={allExpanded ? <ChevronDoubleUp20Regular /> : <ChevronDoubleDown20Regular />}
                onClick={() => setExpanded(allExpanded ? new Set() : new Set(model.programmes.map((p) => p.project.id)))} />
            </Tooltip>
            <Tooltip content="Compact rows" relationship="label">
              <ToggleButton appearance="subtle" size="small" icon={<TextDensity20Regular />} checked={dense} onClick={toggleDense} />
            </Tooltip>
            <Tooltip content="Key dates" relationship="label">
              <ToggleButton appearance="subtle" size="small" icon={<CalendarStar20Regular />} checked={showKeyDates} onClick={toggleKeyDates} />
            </Tooltip>
            <Legend />
          </div>
          {/* Edit: changes to the plan. Undo sits beside the one primary action. */}
          <div className="gp-toolgroup" role="group" aria-label="Edit">
            {(ctx.save.kind === "saving" || ctx.save.kind === "saved") && (
              <span className="gp-save-status gp-small" role="status" aria-live="polite">{saveText(ctx.save)}</span>
            )}
            <Tooltip content={"Undo · Ctrl/⌘ Z"} relationship="label">
              <Button appearance="subtle" size="small" icon={<ArrowUndo20Regular />} disabled={!ctx.canUndo} onClick={ctx.undo} />
            </Tooltip>
            {canEdit && (compact
              ? <Tooltip content="New project" relationship="label"><Button appearance="primary" size="small" icon={<Add20Regular />} onClick={() => ctx.newProject(filter.gallery)} /></Tooltip>
              : <Button appearance="primary" size="small" icon={<Add20Regular />} onClick={() => ctx.newProject(filter.gallery)}>New project</Button>)}
          </div>
        </div>
  );

  return (
    <div className="gp-main gp-roadmap-shell" hidden={!active}>
      <h1 className="gp-sr-only">Roadmap</h1>
      <div className="gp-pageheader gp-pageheader-slim">
        <div className="gp-pageheader-inner gp-pageheader-fluid">
          {tools}
        </div>
      </div>
      <div className="gp-work">
        <SaveErrorBar ctx={ctx} />
        <DecisionsStrip items={agenda} selection={selection} today={today} collapsed={stripCollapsed} onToggle={toggleStrip} onSelect={select} />
        {model.shown === 0 && (
          <div className="gp-empty-state" role="status">
            <p>{triage !== "all" ? "No exhibitions match this triage view." : isFiltered(filter) ? "No projects match these filters." : "No projects yet."}</p>
            {triage !== "all" && <Button size="small" onClick={() => setTriage("all")}>Show all</Button>}
            {isFiltered(filter) && <Button size="small" onClick={() => setFilter({})}>Clear filters</Button>}
            {canEdit && <Button size="small" appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject(filter.gallery)}>New project</Button>}
          </div>
        )}
        <Timeline model={chartModel} zoom={zoom} today={today} selection={selection} onSelect={select} scrollRef={scrollRef}
          collapsed={collapsed} edit={edit} outline={outline} onOutline={changeOutline} compact={dense}
          onToggleLocation={toggleLocation} onToggleProject={toggleProject} />
      </div>
    </div>
  );
}

/** The project a highlighted record belongs to (none for a gallery). */
function projectOf(data: Ctx["data"], s: NonNullable<Selection>): string | undefined {
  return s.type === "project" ? s.id : s.type === "phase" ? data.phases.find((p) => p.id === s.id)?.projectId
    : s.type === "gate" ? data.gates.find((g) => g.id === s.id)?.projectId : undefined;
}

/** Does the filter hide the record's row? (A gallery by itself; a project, phase or gate by its project.) */
function hiddenByFilter(data: Ctx["data"], filter: Ctx["filter"], s: Selection): boolean {
  if (!s || !isFiltered(filter)) return false;
  const shown = filterPortfolio(data, filter);
  if (s.type === "gallery") return !shown.galleries.some((g) => g.id === s.id);
  const projectId = projectOf(data, s);
  return !!projectId && !shown.projects.some((p) => p.id === projectId);
}

const ZOOMS: Zoom[] = ["day", "week", "month", "quarter", "year"];
const ZOOM_LABEL: Record<Zoom, string> = { day: "Days", week: "Weeks", month: "Months", quarter: "Quarters", year: "Years" };
const SORT_LABEL: Record<SortOrder, string> = { timeline: "Timeline", opening: "Opening date" };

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

/* Key dates on the chart, shown by default; hiding them is remembered per browser. */
const KEY_DATES_KEY = "gp.roadmapKeyDates";
function initialKeyDates(): boolean {
  try { return localStorage.getItem(KEY_DATES_KEY) !== "hidden"; } catch { return true; }
}
function rememberKeyDates(show: boolean) {
  try { if (show) localStorage.removeItem(KEY_DATES_KEY); else localStorage.setItem(KEY_DATES_KEY, "hidden"); } catch { /* not remembered */ }
}

/* Compact rows, remembered per browser once the viewer turns them on or off. */
const DENSE_KEY = "gp.roadmapRows";
function initialDense(): boolean {
  try { return localStorage.getItem(DENSE_KEY) === "compact"; } catch { return false; }
}
function rememberDense(compact: boolean) {
  try { if (compact) localStorage.setItem(DENSE_KEY, "compact"); else localStorage.removeItem(DENSE_KEY); } catch { /* not remembered */ }
}

/* The projects' order inside their galleries, remembered per browser once the viewer chooses; Timeline is the default. */
const SORT_ORDER_KEY = "gp.roadmapSort";
function initialSort(): SortOrder {
  try { return localStorage.getItem(SORT_ORDER_KEY) === "opening" ? "opening" : "timeline"; } catch { return "timeline"; }
}
function rememberSort(sort: SortOrder) {
  try { if (sort === "opening") localStorage.setItem(SORT_ORDER_KEY, sort); else localStorage.removeItem(SORT_ORDER_KEY); } catch { /* not remembered */ }
}
