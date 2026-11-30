/** Home: the stage-gated roadmap and the decisions strip. A click opens the record in the modal (Records.tsx). */
import {
  Button, Popover, PopoverSurface, PopoverTrigger, Spinner, Switch, ToggleButton, Tooltip
} from "@fluentui/react-components";
import {
  Add20Regular, ArrowUndo20Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, ChevronDown16Regular, ClipboardTaskListLtrRegular, Options20Regular, Person16Regular, QuestionCircle20Regular, ZoomIn20Regular, ZoomOut20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tempId } from "../data/store.ts";
import { myProjectIds } from "../domain/access.ts";
import { addDays, daysBetween, fmtDay, fmtRange } from "../domain/dates.ts";
import { buildModel, filterPortfolio, isFiltered, type SortOrder, type Zoom } from "../domain/roadmap.ts";
import { gateName, decisionsDue, indexPortfolio, reschedulePhase, setGateDate, type Outcome, type Programme } from "../domain/stageGate.ts";
import { saveMilestone } from "../domain/setup.ts";
import { GateStatus, PhaseType } from "../domain/choices.ts";
import type { ISODay } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { saveText } from "./ctx.ts";
import { SaveErrorBar } from "./bits.tsx";
import { DecisionsStrip } from "./DecisionsStrip.tsx";
import { scrollBehavior } from "./keys.ts";
import { inspectorOfRoute, type Route } from "./route.ts";
import { Filters, useWide } from "./Filters.tsx";
import { LegendContent } from "./Legend.tsx";
import { MyWorkSidebar, useAdminQueue, useMyAssignments } from "./MyWorkSidebar.tsx";
import { Timeline, type DragPreview, type Selection, type TimelineEdit } from "./Timeline.tsx";

export function RoadmapScreen({ ctx, route, active }: { ctx: Ctx; route: Route; active: boolean }) {
  const { data, today } = ctx;
  const [zoom, setZoom] = useState<Zoom>(initialZoom);
  const changeZoom = useCallback((z: Zoom) => { setZoom(z); rememberZoom(z); }, []);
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
  const routeWork = route.view === "roadmap" && !!route.work;
  const [workOpen, setWorkOpen] = useState(() => routeWork || initialWorkOpen(ctx.role));
  useEffect(() => {
    setWorkOpen(routeWork || initialWorkOpen(ctx.role));
  }, [ctx.role, routeWork]);
  const toggleWork = useCallback((next: boolean) => {
    setWorkOpen(next);
    rememberWorkOpen(ctx.role, next);
    if (!next && route.view === "roadmap" && route.work) ctx.go({ ...route, work: undefined });
  }, [ctx, route]);
  const myWork = useMyAssignments(ctx);
  const memberAutoFiltered = useRef(false);
  const [stripCollapsed, setStripCollapsed] = useState(initialStripCollapsed);
  const toggleStrip = () => setStripCollapsed((c) => { rememberStrip(!c); return !c; });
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
  }, [outline, active, workOpen]);

  const ix = useMemo(() => indexPortfolio(data), [data]);
  const myCount = useMemo(() => myProjectIds(data, ctx.me).size, [data, ctx.me]);
  const model = useMemo(() => buildModel(data, { today, zoom, collapsed, expanded, filter, sort: sortOrder, minWidth: chartWidth, me: ctx.me }),
    [data, today, zoom, collapsed, expanded, filter, sortOrder, chartWidth, ctx.me]);
  const chartModel = useMemo(() => showKeyDates ? model : { ...model, keyDates: [] }, [model, showKeyDates]);
  // The chart's callbacks read the latest context through a ref, so they keep one identity and the (memoised) chart
  // re-renders only when what it draws changes: not on every route change or toast.
  const latest = useRef({ ctx, ix });
  latest.current = { ctx, ix };
  // Dragging on the chart runs the same rules as the record modals: refusals explain themselves, cascades preview live before drop.
  const edit = useMemo<TimelineEdit | undefined>(() => {
    if (!canEdit) return undefined;
    const run = (label: string, out: Outcome) => {
      const { ctx } = latest.current;
      if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
      if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, "admin");
    };
    const phasesOf = (p: Programme) => latest.current.ix.phasesByProject.get(p.project.id) ?? [];
    const summarizePreview = (p: Programme, out: Outcome, movedPhaseId?: string): DragPreview => {
      if (!out.ok) return { ok: false, reason: out.reason, pushedPhases: 0, openingSlipDays: 0 };
      const phasePatch = new Map<string, { start?: ISODay; end?: ISODay }>();
      const gatePatch = new Map<string, { due?: ISODay }>();
      for (const pt of out.patches) {
        if (pt.collection === "phases") phasePatch.set(pt.id, pt.set as { start?: ISODay; end?: ISODay });
        if (pt.collection === "gates") gatePatch.set(pt.id, pt.set as { due?: ISODay });
      }
      let pushedPhases = 0;
      for (const id of phasePatch.keys()) if (id !== movedPhaseId) pushedPhases++;
      let ready: ISODay | undefined;
      for (const pl of p.phases) {
        if (pl.phase.type === PhaseType.Deinstall) continue;
        const g = pl.gate;
        const gDue = g ? (gatePatch.get(g.id)?.due ?? g.due) : undefined;
        const pEnd = phasePatch.get(pl.phase.id)?.end ?? pl.phase.end;
        const cand = (g && !pl.assessment?.open ? gDue : undefined) ?? pEnd;
        if (cand && (!ready || cand > ready)) ready = cand;
      }
      const opening = p.project.opening;
      const openingSlipDays = opening && ready && ready > opening ? daysBetween(opening, ready) : 0;
      return { ok: true, pushedPhases, ready, openingSlipDays };
    };
    return {
      phase: (pl, p, start, end) => { const { ix } = latest.current; run(`${pl.phase.name} moved to ${fmtRange(start, end)}`,
        reschedulePhase(phasesOf(p), ix.gateByPhase, pl.phase.id, start, end, ix.milestones)); },
      previewPhase: (pl, p, start, end) => { const { ix } = latest.current;
        return summarizePreview(p, reschedulePhase(phasesOf(p), ix.gateByPhase, pl.phase.id, start, end, ix.milestones), pl.phase.id); },
      gate: (pl, p, date) => { const { ix } = latest.current; run(`${gateName(pl.gate!)} moved to ${fmtDay(date)}`,
        setGateDate(phasesOf(p), ix.gateByPhase, pl.gate!.id, date, ix.milestones)); },
      previewGate: (pl, p, date) => { const { ix } = latest.current;
        return summarizePreview(p, setGateDate(phasesOf(p), ix.gateByPhase, pl.gate!.id, date, ix.milestones), pl.phase.id); },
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
    const shown = new Set(filterPortfolio(data, filter, { me: ctx.me, today }).projects.map((p) => p.id));
    return model.programmes.filter((p) => shown.has(p.project.id));
  }, [model, filter, data, ctx.me, today]);
  const shownProjectIds = useMemo(() => new Set(shownProgrammes.map((p) => p.project.id)), [shownProgrammes]);
  const adminQueue = useAdminQueue(ctx, shownProjectIds);
  const agenda = useMemo(() => decisionsDue(shownProgrammes), [shownProgrammes]);

  // Member landing: if a member has 0 open tasks in My Work, auto-filter the roadmap to their projects once.
  useEffect(() => {
    if (ctx.role !== "member") { memberAutoFiltered.current = false; return; }
    if (memberAutoFiltered.current || !myWork.me) return;
    memberAutoFiltered.current = true;
    if (myWork.counts.todo === 0 && myCount > 0 && !isFiltered(filter)) {
      setFilter({ mine: true });
    }
  }, [ctx.role, myWork.me, myWork.counts.todo, myCount, filter, setFilter]);

  const scrolled = useRef(false);
  useEffect(() => {
    if (!active || scrolled.current || !scrollRef.current) return;
    scrolled.current = true;
    scrollRef.current.scrollLeft = Math.max(0, Math.round(model.scale.x(today) - scrollRef.current.clientWidth * 0.35));
  }, [model, today, active]);
  // PageDown / PageUp scrolls the roadmap vertically; T jumps to Today, +/- zooms in and out.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable || t.closest("[role=dialog], [role=alertdialog], [role=listbox], [role=menu]"))) return;
      if (e.key === "PageDown" || e.key === "PageUp") {
        if (e.shiftKey) return;
        const el = scrollRef.current;
        if (!el || el.scrollHeight <= el.clientHeight) return;
        e.preventDefault();
        const step = Math.max(120, Math.round(el.clientHeight * 0.8));
        el.scrollBy({ top: e.key === "PageDown" ? step : -step, behavior: scrollBehavior() });
      } else if ((e.key === "t" || e.key === "T") && !e.shiftKey) {
        e.preventDefault();
        if (scrollRef.current) scrollRef.current.scrollTo({ left: Math.max(0, Math.round(model.scale.x(today) - scrollRef.current.clientWidth * 0.35)), behavior: scrollBehavior() });
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        changeZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)]);
      } else if (e.key === "-" && !e.shiftKey) {
        e.preventDefault();
        changeZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, model.scale, today, zoom, changeZoom]);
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

  // What the timeline highlights: the record open over it, or what "Locate on roadmap" pointed at (until the next click).
  const insp = route.view === "roadmap" ? inspectorOfRoute(route) : undefined;
  const opened: Selection = useMemo(() => {
    if (!insp) return undefined;
    if (insp.type === "gate" || insp.type === "phase" || insp.type === "gallery") return { type: insp.type, id: insp.id };
    const projectId = insp.type === "request"
      ? data.expenses.find((e) => e.id === insp.id)?.projectId
      : data.raidItems.find((r) => r.id === insp.id)?.projectId;
    return projectId ? { type: "project", id: projectId } : undefined;
  }, [insp, data.expenses, data.raidItems]);
  const [spot, setSpot] = useState<Selection>();
  useEffect(() => {
    if (!ctx.spot) return;
    const s = { type: ctx.spot.type, id: ctx.spot.id };
    setSpot(s);
    // Something the filter hides: show it rather than point at a row that isn't on screen.
    if (hiddenByFilter(data, filter, s, ctx.me, today)) { setFilter({}); ctx.toast("Filters cleared to show it.", "info"); }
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

  // The save status, for sighted viewers only (the header's sr-only live region announces it to assistive tech,
  // so the chip is aria-hidden and never double-speaks). "Saved" shows for a beat after a save lands, then steps
  // back out; a failure stays until it clears.
  const [savedShown, setSavedShown] = useState(false);
  const lastSave = useRef(ctx.save);
  useEffect(() => {
    const was = lastSave.current;
    lastSave.current = ctx.save;
    if (ctx.save.kind === "saved" && was.kind !== "saved") {
      setSavedShown(true);
      const t = setTimeout(() => setSavedShown(false), 2000);
      return () => clearTimeout(t);
    }
    setSavedShown(false);
  }, [ctx.save]);
  const showSaveChip = ctx.save.kind === "saving" || ctx.save.kind === "error" || savedShown;


  /* Dedicated Roadmap command bar: Filters on the left, time/view & edit controls on the right. */
  const tools = (
        <div className="gp-toolbar gp-roadmap-tools gp-commandbar" role="toolbar" aria-label="Roadmap tools">
          <Filters data={data} filter={filter} onChange={setFilter} triage={{ mineCount: myCount }} compact />
          <span className="gp-spacer" />
          {!canEdit && (
            <span className="gp-readonly-group">
              {/* The member chip toggles the member's own projects right on the roadmap. */}
              {myCount > 0 ? (
                <Tooltip content="Filter the roadmap to your assigned projects (where you can edit RAID, spending, and milestones)" relationship="description">
                  <ToggleButton appearance="subtle" size="small" className="gp-triage-toggle" icon={<Person16Regular />}
                    aria-label="Show my projects on the roadmap" checked={!!filter.mine}
                    onClick={() => setFilter({ ...filter, mine: filter.mine ? undefined : true })}>
                    Member · {myCount} {myCount === 1 ? "project" : "projects"}
                  </ToggleButton>
                </Tooltip>
              ) : (
                <Tooltip content="Ask an admin to assign you to a project on its Team tab to edit work there" relationship="description">
                  <Button appearance="subtle" size="small" disabled>Read-only</Button>
                </Tooltip>
              )}
            </span>
          )}
          {/* View: where the timeline looks (Today, zoom) in one framed control, then the quieter view popover. */}
          <div className="gp-toolgroup" role="group" aria-label="View">
            <Tooltip content={workOpen ? (canEdit ? "Hide My Work & Queue sidebar" : "Hide My Work sidebar") : (canEdit ? "Show My Work & Queue sidebar" : "Show My Work sidebar")} relationship="description">
              <Button appearance={workOpen ? "primary" : "subtle"} size="small" icon={<ClipboardTaskListLtrRegular fontSize={16} />}
                aria-pressed={workOpen} onClick={() => toggleWork(!workOpen)}>
                My Work{(myWork.counts.todo + adminQueue.total) > 0 && (
                  <span className={"gp-toolcount" + (myWork.counts.overdue > 0 || adminQueue.raids.length > 0 ? " is-bad" : "")}>
                    {myWork.counts.todo + adminQueue.total}
                  </span>
                )}
              </Button>
            </Tooltip>
            <div className="gp-timenav" role="group" aria-label="Time">
              <Button appearance="subtle" size="small" onClick={goToday}>Today</Button>
              <span className="gp-timenav-rule" aria-hidden="true" />
              <Tooltip content="Zoom out" relationship="label">
                <Button appearance="subtle" size="small" icon={<ZoomOut20Regular />} disabled={ZOOMS.indexOf(zoom) === ZOOMS.length - 1}
                  onClick={() => changeZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])} />
              </Tooltip>
              <span className="gp-timenav-word" aria-live="polite">{ZOOM_LABEL[zoom]}</span>
              <Tooltip content="Zoom in" relationship="label">
                <Button appearance="subtle" size="small" icon={<ZoomIn20Regular />} disabled={ZOOMS.indexOf(zoom) === 0}
                  onClick={() => changeZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])} />
              </Tooltip>
            </div>
            {/* View popover: display preferences and expansion in one calm menu. */}
            <Popover positioning="below-end">
              <PopoverTrigger disableButtonEnhancement>
                <Button appearance="subtle" size="small" className={"gp-view-trigger" + (!showKeyDates || sortOrder !== "timeline" ? " has-custom" : "")} icon={<Options20Regular />}>
                  View <ChevronDown16Regular className="gp-view-caret" aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverSurface className="gp-viewpop" aria-label="Roadmap view options">
                <div className="gp-viewpop-sec">
                  <div className="gp-viewpop-label">Sort projects</div>
                  <div className="gp-seg gp-viewpop-seg" role="group" aria-label="Sort projects by">
                    <button type="button" className="gp-seg-btn" aria-pressed={sortOrder === "timeline"} onClick={() => changeSort("timeline")}>Timeline</button>
                    <button type="button" className="gp-seg-btn" aria-pressed={sortOrder === "opening"} onClick={() => changeSort("opening")}>Opening date</button>
                  </div>
                </div>
                <div className="gp-viewpop-sec gp-viewpop-switches">
                  <label className="gp-viewpop-row">
                    <span>Key dates</span>
                    <Switch checked={showKeyDates} onChange={toggleKeyDates} aria-label="Show key dates" />
                  </label>
                </div>
                <div className="gp-viewpop-sec">
                  <Button appearance="subtle" size="small" className="gp-viewpop-btn" icon={allExpanded ? <ChevronDoubleUp20Regular /> : <ChevronDoubleDown20Regular />}
                    onClick={() => setExpanded(allExpanded ? new Set() : new Set(model.programmes.map((p) => p.project.id)))}>
                    {allExpanded ? "Collapse all projects" : "Expand all projects"}
                  </Button>
                </div>
              </PopoverSurface>
            </Popover>
            {/* The "?" keeps the visual key and the keyboard nearby without weighing the View menu down. */}
            <Popover positioning="below-end">
              <PopoverTrigger disableButtonEnhancement>
                <Button appearance="subtle" size="small" icon={<QuestionCircle20Regular />} aria-label="Legend and shortcuts" />
              </PopoverTrigger>
              <PopoverSurface className="gp-viewpop" aria-label="Legend and shortcuts">
                <div className="gp-viewpop-sec gp-viewpop-legend">
                  <div className="gp-viewpop-label">Legend</div>
                  <LegendContent />
                </div>
                <div className="gp-viewpop-sec">
                  <div className="gp-viewpop-label">Shortcuts</div>
                  <dl className="gp-keys">
                    <div><dt><kbd>T</kbd></dt><dd>Jump to today</dd></div>
                    <div><dt><kbd>+</kbd> <kbd>−</kbd></dt><dd>Zoom timeline</dd></div>
                    <div><dt><kbd>[</kbd> <kbd>]</kbd></dt><dd>Prev / next gate or project (while a record is open)</dd></div>
                    <div><dt><kbd>Alt</kbd> <kbd>←</kbd> <kbd>→</kbd> <kbd>[</kbd> <kbd>]</kbd></dt><dd>Nudge a focused bar by a workday; brackets resize its end (Shift: a week)</dd></div>
                    <div><dt><kbd>Ctrl/⌘ Z</kbd></dt><dd>Undo last change</dd></div>
                  </dl>
                </div>
              </PopoverSurface>
            </Popover>
          </div>
          {/* Edit: changes to the plan. The save status sits beside them as quiet furniture; Undo appears only when there is something to undo. */}
          <div className="gp-toolgroup" role="group" aria-label="Edit">
            {showSaveChip && (
              <span className={"gp-savechip" + (ctx.save.kind === "error" ? " is-bad" : "")} aria-hidden="true">
                {ctx.save.kind === "saving" && <Spinner size="tiny" />}
                {saveText(ctx.save)}
              </span>
            )}
            {ctx.canUndo && (
              <Tooltip content={`Undo ${ctx.undoLabel ?? ""} · Ctrl/⌘ Z`} relationship="label">
                <Button appearance="subtle" size="small" icon={<ArrowUndo20Regular />} onClick={ctx.undo} />
              </Tooltip>
            )}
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
      <div className="gp-roadmap-split">
        <div className="gp-work">
          <SaveErrorBar ctx={ctx} />
          <DecisionsStrip items={agenda} selection={selection} today={today}
            collapsed={stripCollapsed} onToggle={toggleStrip} onSelect={select} />
          {model.shown === 0 && (
            <div className="gp-empty-state" role="status">
              <p>{isFiltered(filter) ? "No projects match these filters." : "No projects yet."}</p>
              {isFiltered(filter) && <Button size="small" onClick={() => setFilter({})}>Clear filters</Button>}
              {canEdit && <Button size="small" appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject(filter.gallery)}>New project</Button>}
            </div>
          )}
          <Timeline model={chartModel} zoom={zoom} today={today} selection={selection} onSelect={select} scrollRef={scrollRef}
            collapsed={collapsed} edit={edit} outline={outline} onOutline={changeOutline}
            onToggleLocation={toggleLocation} onToggleProject={toggleProject} />
        </div>
        {workOpen && <MyWorkSidebar ctx={ctx} projectIds={shownProjectIds} onClose={() => toggleWork(false)} />}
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
function hiddenByFilter(data: Ctx["data"], filter: Ctx["filter"], s: Selection, me?: Ctx["me"], today?: ISODay): boolean {
  if (!s || !isFiltered(filter)) return false;
  const shown = filterPortfolio(data, filter, { me, today });
  if (s.type === "gallery") return !shown.galleries.some((g) => g.id === s.id);
  const projectId = projectOf(data, s);
  return !!projectId && !shown.projects.some((p) => p.id === projectId);
}

const ZOOMS: Zoom[] = ["day", "week", "month", "quarter", "year"];
const ZOOM_LABEL: Record<Zoom, string> = { day: "Days", week: "Weeks", month: "Months", quarter: "Quarters", year: "Years" };

const ZOOM_KEY = "gp.roadmapZoom";
function initialZoom(): Zoom {
  try {
    const v = localStorage.getItem(ZOOM_KEY) as Zoom | null;
    if (v && ZOOMS.includes(v)) return v;
  } catch { /* storage off */ }
  return "quarter";
}
function rememberZoom(z: Zoom) {
  try { localStorage.setItem(ZOOM_KEY, z); } catch { /* not remembered */ }
}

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

/* The projects' order inside their galleries, remembered per browser once the viewer chooses; Timeline is the default. */
const SORT_ORDER_KEY = "gp.roadmapSort";
function initialSort(): SortOrder {
  try { return localStorage.getItem(SORT_ORDER_KEY) === "opening" ? "opening" : "timeline"; } catch { return "timeline"; }
}
function rememberSort(sort: SortOrder) {
  try { if (sort === "opening") localStorage.setItem(SORT_ORDER_KEY, sort); else localStorage.removeItem(SORT_ORDER_KEY); } catch { /* not remembered */ }
}

/* My Work sidebar: open by default for members, closed by default for admins; remembered per role. */
function initialWorkOpen(role: Ctx["role"]): boolean {
  const key = role === "member" ? "gp.myWork.member" : "gp.myWork.admin";
  try {
    const v = localStorage.getItem(key);
    if (v === "open") return true;
    if (v === "closed") return false;
  } catch { /* storage blocked */ }
  return role === "member";
}
function rememberWorkOpen(role: Ctx["role"], open: boolean) {
  const key = role === "member" ? "gp.myWork.member" : "gp.myWork.admin";
  try { localStorage.setItem(key, open ? "open" : "closed"); } catch { /* not remembered */ }
}
