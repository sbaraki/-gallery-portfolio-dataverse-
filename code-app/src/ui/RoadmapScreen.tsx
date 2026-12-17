/** Home: the stage-gated roadmap and the next-gates agenda bar. Clicking a record opens it in the docked right rail (Records.tsx). */
import {
  Button, Dropdown, Option, Popover, PopoverSurface, PopoverTrigger, Spinner, Switch, Tooltip
} from "@fluentui/react-components";
import {
  ArrowUndo16Regular, ChevronDown16Regular, ClipboardTaskListLtrRegular, Options16Regular, Warning16Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { myProjectIds } from "../domain/access.ts";
import { RECORD_STATUS_LABEL } from "../domain/choices.ts";
import { assessDataHealth, weeklyHygiene, type HygieneItem } from "../domain/dataHealth.ts";
import { addDays, buildNonWorkingSet, fmtDay, fmtRange } from "../domain/dates.ts";
import { buildModel, filterPortfolio, isFiltered, type SortOrder, type Zoom } from "../domain/roadmap.ts";
import { gateName, decisionsDue, indexPortfolio, previewScheduleChange, reschedulePhase, setGateDate, setPhaseStatus, type Outcome, type Programme } from "../domain/stageGate.ts";
import { updateCriterionDetails } from "../domain/setup.ts";
import type { ISODay } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { saveText } from "./ctx.ts";
import { SaveErrorBar } from "./bits.tsx";
import { DecisionsStrip } from "./DecisionsStrip.tsx";
import { ExportPdfDialog } from "./ExportPdfDialog.tsx";
import { scrollBehavior } from "./keys.ts";
import { inspectorOfRoute, type Route } from "./route.ts";
import { Filters, useWide } from "./Filters.tsx";
import { LegendContent } from "./Legend.tsx";
import { useAdminQueue, useMyAssignments } from "./MyWorkSidebar.tsx";
import { Timeline, type DragPreview, type Selection, type TimelineEdit } from "./Timeline.tsx";

export function RoadmapScreen({ ctx, route, active, railOpen, workOpen, onToggleWork, editingDates = false }: {
  ctx: Ctx; route: Route; active: boolean; railOpen?: boolean; workOpen: boolean; onToggleWork(next: boolean): void; editingDates?: boolean;
}) {
  const { data, today } = ctx;
  const [zoom, setZoom] = useState<Zoom>(initialZoom);
  const changeZoom = useCallback((z: Zoom) => { setZoom(z); rememberZoom(z); }, []);
  // The filter is the shell's (shared with the portfolio, kept in the link and per browser).
  const { filter, setFilter } = ctx;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set<string>());
  // Picking one project means looking at its phases.
  useEffect(() => {
    const id = filter.project;
    if (id) setExpanded((e) => (e.has(id) ? e : new Set([...e, id])));
  }, [filter.project]);
  const roadmapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (roadmapRef.current) roadmapRef.current.inert = !!railOpen;
  }, [railOpen]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const canEdit = ctx.can("customizer");
  const toggleWork = onToggleWork;
  const myWork = useMyAssignments(ctx);
  // Key dates (holidays, events) on the chart: shown unless the viewer hides them, remembered per browser.
  const [showKeyDates, setShowKeyDates] = useState(initialKeyDates);
  const toggleKeyDates = () => setShowKeyDates((s) => { rememberKeyDates(!s); return !s; });
  // Show phases, gates, and milestones on the roadmap: on by default.
  const [hidePhases, setHidePhases] = useState(initialHidePhases);
  const toggleHidePhases = () => setHidePhases((s) => { rememberHidePhases(!s); return !s; });
  const [exportOpen, setExportOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const [healthOpen, setHealthOpen] = useState(false);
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
  const myIds = useMemo(() => myProjectIds(data, ctx.me), [data, ctx.me]);
  const myCount = myIds.size;
  const assignedProjectIds = ctx.role === "member" ? myIds : undefined;
  const effectiveExpanded = useMemo(() => {
    if (hidePhases) return EMPTY_SET;
    if (!assignedProjectIds) return expanded;
    const filtered = new Set<string>();
    for (const id of expanded) if (assignedProjectIds.has(id)) filtered.add(id);
    return filtered;
  }, [hidePhases, assignedProjectIds, expanded]);
  const model = useMemo(() => buildModel(data, { today, zoom, collapsed, expanded: effectiveExpanded, filter, sort: sortOrder, minWidth: chartWidth, me: ctx.me }),
    [data, today, zoom, collapsed, effectiveExpanded, filter, sortOrder, chartWidth, ctx.me]);
  const chartModel = useMemo(() => showKeyDates ? model : { ...model, keyDates: [] }, [model, showKeyDates]);
  // The chart's callbacks read the latest context through a ref, so they keep one identity and the (memoised) chart
  // re-renders only when what it draws changes: not on every route change or toast.
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const latest = useRef({ ctx, ix, nonWorking });
  latest.current = { ctx, ix, nonWorking };
  // Dragging on the chart runs the same rules as the record modals: refusals explain themselves, cascades preview live before drop.
  const edit = useMemo<TimelineEdit | undefined>(() => {
    if (!canEdit || !editingDates) return undefined;
    const run = (label: string, out: Outcome) => {
      const { ctx } = latest.current;
      if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
      if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, "customizer");
    };
    const phasesOf = (p: Programme) => latest.current.ix.phasesByProject.get(p.project.id) ?? [];
    const summarizePreview = (p: Programme, out: Outcome, movedPhaseId?: string): DragPreview =>
      previewScheduleChange(p, latest.current.ix, out, latest.current.ctx.today, movedPhaseId, latest.current.nonWorking);
    return {
      phase: (pl, p, start, end) => { const { ix, nonWorking: nw } = latest.current; run(`${pl.phase.name} moved to ${fmtRange(start, end)}`,
        reschedulePhase(phasesOf(p), ix.gateByPhase, pl.phase.id, start, end, ix.milestones, undefined, { nonWorking: nw })); },
      previewPhase: (pl, p, start, end) => { const { ix, nonWorking: nw } = latest.current;
        return summarizePreview(p, reschedulePhase(phasesOf(p), ix.gateByPhase, pl.phase.id, start, end, ix.milestones, undefined, { nonWorking: nw }), pl.phase.id); },
      gate: (pl, p, date) => { const { ix, nonWorking: nw } = latest.current; run(`${gateName(pl.gate!)} moved to ${fmtDay(date)}`,
        setGateDate(phasesOf(p), ix.gateByPhase, pl.gate!.id, date, ix.milestones, nw)); },
      previewGate: (pl, p, date) => { const { ix, nonWorking: nw } = latest.current;
        return summarizePreview(p, setGateDate(phasesOf(p), ix.gateByPhase, pl.gate!.id, date, ix.milestones, nw), pl.phase.id); },
      milestone: (pl, m, date) => {
        const { ix: curIx } = latest.current;
        const crit = pl.gate ? (curIx.criteriaByGate.get(pl.gate.id) ?? []).find((c) => c.id === m.id) : undefined;
        if (crit && pl.gate) {
          const all = curIx.criteriaByGate.get(pl.gate.id) ?? [];
          run(`${crit.name} moved to ${fmtDay(date)}`, updateCriterionDetails(pl.gate, crit, all, { name: crit.name, due: date, category: crit.category, description: crit.description }));
        }
      },
      run: (p, opening, closing) => {
        const pr = p.project;
        if (closing && closing < opening) { latest.current.ctx.toast("The run would close before it opens.", "warning"); return; }
        run(closing ? `${pr.name} runs ${fmtRange(opening, closing)}` : `${pr.name} opens ${fmtDay(opening)}`, {
          ok: true, creates: [], summary: [],
          patches: [{ collection: "projects", id: pr.id, set: { opening, closing }, prev: { opening: pr.opening, closing: pr.closing } }]
        });
      },
      projectStatus: (p, status) => {
        const pr = p.project;
        if (pr.status === status) return;
        run(`${pr.name} marked ${RECORD_STATUS_LABEL[status] ?? "updated"}`, {
          ok: true, creates: [], summary: [],
          patches: [{ collection: "projects", id: pr.id, set: { status }, prev: { status: pr.status } }]
        });
      },
      phaseStatus: (pl, status) => {
        if (pl.phase.status === status) return;
        run(`${pl.phase.name} marked ${RECORD_STATUS_LABEL[status] ?? "updated"}`, setPhaseStatus(pl, status));
      }
    };
  }, [canEdit, editingDates]);
  const lockedHintAt = useRef(0);
  const onLockedDragAttempt = useCallback(() => {
    const now = Date.now();
    if (now - lockedHintAt.current < 8000) return;
    lockedHintAt.current = now;
    ctx.toast("Timeline is locked — click the lock icon in the header to edit dates.", "info");
  }, [ctx]);
  // The cards follow the filters: only the projects the timeline shows.
  const shownProgrammes = useMemo(() => {
    if (!isFiltered(filter)) return model.programmes;
    const shown = new Set(filterPortfolio(data, filter, { me: ctx.me, today }).projects.map((p) => p.id));
    return model.programmes.filter((p) => shown.has(p.project.id));
  }, [model, filter, data, ctx.me, today]);
  const shownProjectIds = useMemo(() => new Set(shownProgrammes.map((p) => p.project.id)), [shownProgrammes]);
  const adminQueue = useAdminQueue(ctx, shownProjectIds);
  const hygiene = useMemo(() => weeklyHygiene(data, shownProgrammes, today), [data, shownProgrammes, today]);
  const dataHealth = useMemo(() => assessDataHealth(shownProgrammes, ctx.diagnostics), [shownProgrammes, ctx.diagnostics]);
  const healthCount = hygiene.total + dataHealth.warningCount;
  const agenda = useMemo(
    () => decisionsDue(assignedProjectIds ? shownProgrammes.filter((p) => assignedProjectIds.has(p.project.id)) : shownProgrammes),
    [shownProgrammes, assignedProjectIds]
  );

  const todayScrollLeft = useCallback((el: HTMLElement) => {
    const col = parseFloat(getComputedStyle(el).getPropertyValue("--gp-outline")) || 0;
    const chartW = Math.max(0, el.clientWidth - col);
    return Math.max(0, Math.round(model.scale.x(today) - chartW * 0.35));
  }, [model.scale, today]);

  const scrolled = useRef(false);
  useEffect(() => {
    if (!active || scrolled.current || !scrollRef.current) return;
    scrolled.current = true;
    scrollRef.current.scrollLeft = todayScrollLeft(scrollRef.current);
  }, [todayScrollLeft, active]);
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
        if (scrollRef.current) scrollRef.current.scrollTo({ left: todayScrollLeft(scrollRef.current), behavior: scrollBehavior() });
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
  }, [active, todayScrollLeft, zoom, changeZoom]);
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

  // What the timeline highlights: the record open in the docked rail, or what "Locate on roadmap" pointed at.
  const insp = route.view === "roadmap" ? inspectorOfRoute(route) : undefined;
  const opened: Selection = useMemo(() => {
    if (insp) {
      if (insp.type === "gate" || insp.type === "phase" || insp.type === "gallery") return { type: insp.type, id: insp.id };
      const projectId = insp.type === "request"
        ? data.expenses.find((e) => e.id === insp.id)?.projectId
        : data.raidItems.find((r) => r.id === insp.id)?.projectId;
      return projectId ? { type: "project", id: projectId } : undefined;
    }
    if (route.view === "roadmap" && route.select?.type === "project") {
      return { type: "project", id: route.select.id };
    }
    return undefined;
  }, [insp, route, data.expenses, data.raidItems]);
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
  const expandTarget: Selection = opened ?? spot;
  // Whatever is opened in the inspector or located on the chart shows its project's phases.
  useEffect(() => {
    if (!expandTarget) return;
    const projectId = projectOf(data, expandTarget);
    if (projectId) setExpanded((e) => (e.has(projectId) ? e : new Set([...e, projectId])));
  }, [expandTarget?.type, expandTarget?.id]);
  const select = useCallback((s: Selection) => {
    setSpot(undefined);
    latest.current.ctx.open(s);
  }, []);
  const toggleLocation = useCallback((id: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const toggleProject = useCallback((id: string) => setExpanded((e) => { const n = new Set(e); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);

  const goToday = () => { if (scrollRef.current) scrollRef.current.scrollTo({ left: todayScrollLeft(scrollRef.current), behavior: scrollBehavior() }); };
  const expandableProgrammes = assignedProjectIds ? model.programmes.filter((p) => assignedProjectIds.has(p.project.id)) : model.programmes;
  const canExpandPhases = expandableProgrammes.length > 0;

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


  const workPressed = workOpen && !railOpen;
  const workCount = myWork.counts.todo + adminQueue.total;

  /* Dedicated Roadmap command bar: Filters on the left; view controls, admin actions, and My Work on the right. */
  const tools = (
        <div className="gp-toolbar gp-roadmap-tools gp-commandbar" role="toolbar" aria-label="Roadmap tools">
          <Filters
            data={data}
            filter={filter}
            onChange={setFilter}
            triage={myCount > 0 || filter.mine ? { mineCount: myCount } : undefined}
            ariaLabel="Filter roadmap"
          />
          <span className="gp-spacer" />
          {/* Quiet save status and Undo appear only when relevant. */}
          {(showSaveChip || ctx.canUndo) && (
            <div className="gp-toolgroup" role="group" aria-label="History">
              {showSaveChip && (
                <span className={"gp-savechip" + (ctx.save.kind === "error" ? " is-bad" : "")} aria-hidden="true">
                  {ctx.save.kind === "saving" && <Spinner size="tiny" />}
                  {saveText(ctx.save)}
                </span>
              )}
              {ctx.canUndo && (
                <Tooltip content={`Undo ${ctx.undoLabel ?? ""} · Ctrl/⌘ Z`} relationship="label">
                  <Button appearance="subtle" size="small" icon={<ArrowUndo16Regular />} aria-label="Undo" onClick={ctx.undo} />
                </Tooltip>
              )}
            </div>
          )}
          {/* View: Today + zoom dropdown, Expand/Collapse all, and View options (with Legend & shortcuts). */}
          <div className="gp-toolgroup" role="group" aria-label="View">
            <div className="gp-timenav" role="group" aria-label="Time">
              <Button appearance="subtle" size="small" onClick={goToday}>Today</Button>
              <span className="gp-timenav-rule" aria-hidden="true" />
              <Dropdown size="small" className="gp-zoom-select" aria-label="Time scale"
                value={ZOOM_LABEL[zoom]} selectedOptions={[zoom]}
                onOptionSelect={(_, d) => d.optionValue && changeZoom(d.optionValue as Zoom)}>
                {ZOOMS.map((z) => (
                  <Option key={z} value={z}>{ZOOM_LABEL[z]}</Option>
                ))}
              </Dropdown>
            </div>
            {/* View popover: display preferences, legend, and PDF export in one calm menu. */}
            <Popover open={viewOpen} onOpenChange={(_, d) => setViewOpen(d.open)} positioning="below-end">
              <PopoverTrigger disableButtonEnhancement>
                <Button appearance="subtle" size="small" className={"gp-view-trigger" + (!showKeyDates || (canExpandPhases && hidePhases) || sortOrder !== "opening" ? " has-custom" : "")} icon={<Options16Regular />}>
                  View <ChevronDown16Regular className="gp-view-caret" aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverSurface className="gp-viewpop" aria-label="Roadmap view options">
                <div className="gp-viewpop-sec">
                  <div className="gp-viewpop-label">Sort projects</div>
                  <Dropdown size="small" className="gp-viewpop-select" aria-label="Sort projects by"
                    value={SORT_LABEL[sortOrder]} selectedOptions={[sortOrder]}
                    onOptionSelect={(_, d) => d.optionValue && changeSort(d.optionValue as SortOrder)}>
                    {SORTS.map((s) => (
                      <Option key={s} value={s}>{SORT_LABEL[s]}</Option>
                    ))}
                  </Dropdown>
                </div>
                <div className="gp-viewpop-sec gp-viewpop-switches">
                  {canExpandPhases && (
                    <label className="gp-viewpop-row">
                      <span>Show phases</span>
                      <Switch checked={!hidePhases} onChange={toggleHidePhases} aria-label="Show phases" />
                    </label>
                  )}
                  <label className="gp-viewpop-row">
                    <span>Key dates</span>
                    <Switch checked={showKeyDates} onChange={toggleKeyDates} aria-label="Show key dates" />
                  </label>
                </div>
                <details className="gp-viewpop-details">
                  <summary>Legend</summary>
                  <div className="gp-viewpop-sec gp-viewpop-legend">
                    <LegendContent />
                  </div>
                </details>
                <div className="gp-viewpop-sec gp-viewpop-actions">
                  <Button
                    appearance="subtle"
                    size="small"
                    disabled={model.shown === 0}
                    onClick={() => { setViewOpen(false); setExportOpen(true); }}
                  >
                    Export PDF
                  </Button>
                </div>
              </PopoverSurface>
            </Popover>
            {ctx.can("admin") && healthCount > 0 && (
              <Popover open={healthOpen} onOpenChange={(_, d) => setHealthOpen(d.open)} positioning="below-end">
                <PopoverTrigger disableButtonEnhancement>
                  <Button appearance="subtle" size="small" icon={<Warning16Regular />} aria-label={`Portfolio health (${healthCount})`}>
                    Health <span className={"gp-toolcount" + (hygiene.overdueGates.length > 0 ? " is-bad" : "")}>{healthCount}</span>
                  </Button>
                </PopoverTrigger>
                <PopoverSurface className="gp-viewpop gp-healthpop" aria-label="Weekly portfolio hygiene">
                  {[
                    { title: "Overdue & held gates", items: hygiene.overdueGates },
                    { title: "Missing opening dates", items: hygiene.missingOpenings },
                    { title: "Unassigned active items", items: hygiene.unassignedItems },
                    { title: "Stale projects (14+ days)", items: hygiene.staleProjects }
                  ].filter((g) => g.items.length > 0).map((g) => (
                    <div key={g.title} className="gp-viewpop-sec">
                      <div className="gp-viewpop-label">{g.title}</div>
                      <ul className="gp-healthpop-list">
                        {g.items.slice(0, 8).map((item: HygieneItem) => (
                          <li key={`${item.kind}:${item.target.id}`}>
                            <button
                              type="button"
                              className="gp-link-btn gp-healthpop-item"
                              onClick={() => { setHealthOpen(false); ctx.open(item.target); }}
                            >
                              <span>{item.projectName}{item.label !== item.projectName ? ` · ${item.label}` : ""}</span>
                              <span className="gp-muted">{item.detail}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  {dataHealth.projectIssues.length > 0 && (
                    <div className="gp-viewpop-sec">
                      <div className="gp-viewpop-label">Schedule &amp; model warnings</div>
                      <ul className="gp-healthpop-list">
                        {dataHealth.projectIssues.slice(0, 6).map((pi) => (
                          <li key={`warn:${pi.project.id}`}>
                            <button
                              type="button"
                              className="gp-link-btn gp-healthpop-item"
                              onClick={() => { setHealthOpen(false); ctx.open({ type: "project", id: pi.project.id }); }}
                            >
                              <span>{pi.project.name}</span>
                              <span className="gp-muted">{pi.warnings[0]}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </PopoverSurface>
              </Popover>
            )}
          </div>
          {/* My work modal trigger: anchored at the far right. */}
          <div className="gp-toolgroup" role="group" aria-label="My work">
            <Tooltip
              content={workPressed ? "Close My work" : "My work"}
              relationship="description">
              <Button appearance="subtle" size="small" className="gp-work-toggle" icon={<ClipboardTaskListLtrRegular fontSize={16} />}
                aria-pressed={workPressed} onClick={() => toggleWork(!workPressed)}>
                My work{workCount > 0 && (
                  <span className={"gp-toolcount" + (myWork.counts.overdue > 0 || adminQueue.raids.length > 0 ? " is-bad" : "")}>
                    {workCount}
                  </span>
                )}
              </Button>
            </Tooltip>
          </div>
        </div>
  );

  return (
    <div className="gp-main gp-roadmap-shell" hidden={!active} ref={roadmapRef}>
      <h1 className="gp-sr-only">Roadmap</h1>
      <div className="gp-pageheader gp-pageheader-slim">
        <div className="gp-pageheader-inner gp-pageheader-fluid">
          {tools}
        </div>
      </div>
      <div className="gp-roadmap-split">
        <div className="gp-work">
          <SaveErrorBar ctx={ctx} />
          <DecisionsStrip items={agenda} selection={selection} today={today} onSelect={select} />
          {model.shown === 0 && (
            <div className="gp-empty-state" role="status">
              <p>{isFiltered(filter) ? "No projects match these filters." : ctx.role === "customizer" ? "No projects yet. Create one in Settings." : "No projects yet."}</p>
              {isFiltered(filter) && <Button size="small" onClick={() => setFilter({})}>Clear filters</Button>}
            </div>
          )}
          <Timeline model={chartModel} zoom={zoom} today={today} selection={selection} onSelect={select} scrollRef={scrollRef}
            collapsed={collapsed} showPhases={!hidePhases} assignedProjectIds={assignedProjectIds} edit={edit} onLockedDragAttempt={canEdit && !editingDates ? onLockedDragAttempt : undefined} outline={outline} onOutline={changeOutline}
            onToggleLocation={toggleLocation} onToggleProject={toggleProject} />
        </div>
      </div>
      {exportOpen && (
        <ExportPdfDialog
          data={data}
          today={today}
          filter={filter}
          sort={sortOrder}
          sortLabel={SORT_LABEL[sortOrder]}
          collapsed={collapsed}
          expanded={effectiveExpanded}
          me={ctx.me}
          defaultShowKeyDates={showKeyDates}
          canExpand={canExpandPhases}
          onClose={() => setExportOpen(false)}
          onExported={(fileName, pages) => ctx.toast(`Exported ${fileName} (${pages} ${pages === 1 ? "page" : "pages"}).`, "success")}
          onError={(msg) => ctx.toast(msg, "error")}
        />
      )}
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

const EMPTY_SET = new Set<string>();

/* Hide phases, gates, and milestones on the roadmap: off by default; hiding them is remembered per browser. */
const HIDE_PHASES_KEY = "gp.roadmapHidePhases";
function initialHidePhases(): boolean {
  try { return localStorage.getItem(HIDE_PHASES_KEY) === "hidden"; } catch { return false; }
}
function rememberHidePhases(hide: boolean) {
  try { if (hide) localStorage.setItem(HIDE_PHASES_KEY, "hidden"); else localStorage.removeItem(HIDE_PHASES_KEY); } catch { /* not remembered */ }
}



/* The projects' order inside their galleries, remembered per browser once the viewer chooses; Opening date is the default. */
const SORTS: SortOrder[] = ["opening", "gate", "name"];
const SORT_LABEL: Record<SortOrder, string> = {
  opening: "Opening date",
  gate: "Next gate",
  name: "Name (A\u2013Z)"
};
const SORT_ORDER_KEY = "gp.roadmapSort";
function initialSort(): SortOrder {
  try {
    const v = localStorage.getItem(SORT_ORDER_KEY) as SortOrder | null;
    if (v && SORTS.includes(v)) return v;
  } catch { /* storage off */ }
  return "opening";
}
function rememberSort(sort: SortOrder) {
  try { if (sort !== "opening") localStorage.setItem(SORT_ORDER_KEY, sort); else localStorage.removeItem(SORT_ORDER_KEY); } catch { /* not remembered */ }
}
