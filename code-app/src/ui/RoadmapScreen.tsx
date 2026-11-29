/** Home: the stage-gated roadmap and the decisions strip. A click opens the record in the modal (Records.tsx). */
import {
  Button, Popover, PopoverSurface, PopoverTrigger, Switch, Tooltip
} from "@fluentui/react-components";
import {
  Add20Regular, ArrowUndo20Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, ChevronDown16Regular, Options20Regular, Person16Regular, ZoomIn20Regular, ZoomOut20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { tempId } from "../data/store.ts";
import { myProjectIds } from "../domain/access.ts";
import { assignments, filterAssignments } from "../domain/assignments.ts";
import { addDays, daysBetween, fmtDay, fmtRange } from "../domain/dates.ts";
import { buildModel, filterPortfolio, isFiltered, type SortOrder, type Zoom } from "../domain/roadmap.ts";
import { isAwaiting, isRaidAlert, nextReference, projectView, sortRaid, spendRows, spentOf } from "../domain/project.ts";
import { gateName, decisionsDue, indexPortfolio, reschedulePhase, setGateDate, type Outcome, type Programme } from "../domain/stageGate.ts";
import { saveMilestone } from "../domain/setup.ts";
import { GateStatus, PhaseType } from "../domain/choices.ts";
import type { Expense, ExpenseLine, ISODay, RaidItem } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { SaveErrorBar } from "./bits.tsx";
import { myName } from "./Requirements.tsx";
import { DecisionsStrip, type ApprovalAgendaItem, type RaidAgendaItem } from "./DecisionsStrip.tsx";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { scrollBehavior } from "./keys.ts";
import type { Route } from "./route.ts";
import { Filters, useWide } from "./Filters.tsx";
import { LegendContent } from "./Legend.tsx";
import { DecisionDialogs, RequestPanel } from "./SpendingTab.tsx";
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
  const agenda = useMemo(() => decisionsDue(shownProgrammes), [shownProgrammes]);
  const approvalAgenda = useMemo<ApprovalAgendaItem[]>(() => {
    const byId = new Map(shownProgrammes.map((p) => [p.project.id, p.project]));
    const awaiting = data.expenses.filter((e) => isAwaiting(e) && byId.has(e.projectId));
    return spendRows(awaiting, "awaiting").map((expense) => ({ expense, project: byId.get(expense.projectId)! }));
  }, [shownProgrammes, data.expenses]);
  const raidAgenda = useMemo<RaidAgendaItem[]>(() => {
    const byId = new Map(shownProgrammes.map((p) => [p.project.id, p.project]));
    const alerts = sortRaid(data.raidItems.filter((r) => isRaidAlert(r, today) && byId.has(r.projectId)), today);
    return alerts.map((item) => ({ item, project: byId.get(item.projectId)! }));
  }, [shownProgrammes, data.raidItems, today]);
  const [triageReq, setTriageReq] = useState<{ expenseId: string; projectId: string }>();
  const [triageRaid, setTriageRaid] = useState<{ item: RaidItem; projectId: string }>();
  const [triageDeciding, setTriageDeciding] = useState<{ expense: Expense; projectId: string; kind: "draft" | "approve" | "return" }>();
  const [triageExpEdit, setTriageExpEdit] = useState<{ expense: Expense; projectId: string }>();
  const [triageLineEdit, setTriageLineEdit] = useState<{ expense: Expense; projectId: string; line?: ExpenseLine }>();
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
  // PageDown / PageUp scrolls the roadmap vertically even when focus is on the toolbar rather than inside the grid.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "PageDown" && e.key !== "PageUp") return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable || t.closest("[role=dialog], [role=alertdialog], [role=listbox], [role=menu]"))) return;
      const el = scrollRef.current;
      if (!el || el.scrollHeight <= el.clientHeight) return;
      e.preventDefault();
      const step = Math.max(120, Math.round(el.clientHeight * 0.8));
      el.scrollBy({ top: e.key === "PageDown" ? step : -step, behavior: scrollBehavior() });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);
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
  const opened: Selection = route.view === "roadmap" && route.select
    ? (route.select.type === "project-peek"
      ? { type: "project-peek", id: route.select.id, focus: route.select.focus }
      : { type: route.select.type, id: route.select.id })
    : undefined;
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


  /* Dedicated Roadmap command bar: Filters on the left, time/view & edit controls on the right. */
  const tools = (
        <div className="gp-toolbar gp-roadmap-tools gp-commandbar" role="toolbar" aria-label="Roadmap tools">
          <Filters data={data} filter={filter} onChange={setFilter} triage={{ mineCount: myCount }} />
          <span className="gp-spacer" />
          {!canEdit && (
            <span className="gp-readonly-group">
              <Tooltip
                content={myCount > 0
                  ? "You can edit RAID, spending, and milestones on your assigned projects"
                  : "Ask an admin to assign you to a project on its Team tab to edit work there"}
                relationship="description">
                <span className="gp-readonly gp-small" tabIndex={0}>
                  {myCount > 0 ? `Member · ${myCount} ${myCount === 1 ? "project" : "projects"}` : "Read-only"}
                </span>
              </Tooltip>
              {me && (
                <Button appearance="subtle" size="small" icon={<Person16Regular />}
                  onClick={() => ctx.go({ view: "portfolio", tab: "assignments", mine: true })}>
                  My work{myTodo > 0 ? ` (${myTodo})` : ""}
                </Button>
              )}
            </span>
          )}
          {/* View: where the timeline looks (Today, zoom) in one framed control, then the quieter view popover. */}
          <div className="gp-toolgroup" role="group" aria-label="View">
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
            {/* Consolidated View popover: display preferences, expansion, and visual key in one calm menu. */}
            <Popover positioning="below-end">
              <PopoverTrigger disableButtonEnhancement>
                <Button appearance="subtle" size="small" className={"gp-view-trigger" + (dense || !showKeyDates || sortOrder !== "timeline" ? " has-custom" : "")} icon={<Options20Regular />}>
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
                    <span>Compact rows</span>
                    <Switch checked={dense} onChange={toggleDense} aria-label="Compact rows" />
                  </label>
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
                <div className="gp-viewpop-sec gp-viewpop-legend">
                  <div className="gp-viewpop-label">Legend</div>
                  <LegendContent />
                </div>
              </PopoverSurface>
            </Popover>
          </div>
          {/* Edit: changes to the plan. Undo appears only when there is something to undo. */}
          <div className="gp-toolgroup" role="group" aria-label="Edit">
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
      <div className="gp-work">
        <SaveErrorBar ctx={ctx} />
        <DecisionsStrip items={agenda} approvals={approvalAgenda} raids={raidAgenda} selection={selection} today={today}
          collapsed={stripCollapsed} onToggle={toggleStrip} onSelect={select}
          onSelectApproval={({ expense, project }) => setTriageReq({ expenseId: expense.id, projectId: project.id })}
          onSelectRaid={({ item, project }) => setTriageRaid({ item, projectId: project.id })} />
        {model.shown === 0 && (
          <div className="gp-empty-state" role="status">
            <p>{isFiltered(filter) ? "No projects match these filters." : "No projects yet."}</p>
            {isFiltered(filter) && <Button size="small" onClick={() => setFilter({})}>Clear filters</Button>}
            {canEdit && <Button size="small" appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject(filter.gallery)}>New project</Button>}
          </div>
        )}
        <Timeline model={chartModel} zoom={zoom} today={today} selection={selection} onSelect={select} scrollRef={scrollRef}
          collapsed={collapsed} edit={edit} outline={outline} onOutline={changeOutline} compact={dense}
          onToggleLocation={toggleLocation} onToggleProject={toggleProject} />
      </div>
      {(() => {
        const reqProj = triageReq && data.projects.find((p) => p.id === triageReq.projectId);
        const reqExp = triageReq && data.expenses.find((e) => e.id === triageReq.expenseId);
        const reqView = reqProj && projectView(data, reqProj, today);
        if (!reqProj || !reqExp || !reqView) return null;
        return (
          <RequestPanel ctx={ctx} view={reqView} e={reqExp} onClose={() => setTriageReq(undefined)}
            onDecide={(kind) => setTriageDeciding({ expense: reqExp, projectId: reqProj.id, kind })}
            onEdit={() => { setTriageReq(undefined); setTriageExpEdit({ expense: reqExp, projectId: reqProj.id }); }}
            onLog={(line) => setTriageLineEdit({ expense: reqExp, projectId: reqProj.id, line })}
            onOpenProject={() => { setTriageReq(undefined); ctx.open({ type: "project", id: reqProj.id, tab: "spending", item: reqExp.id }); }} />
        );
      })()}
      {(() => {
        const decProj = triageDeciding && data.projects.find((p) => p.id === triageDeciding.projectId);
        const decView = decProj && projectView(data, decProj, today);
        if (!triageDeciding || !decView) return null;
        return (
          <DecisionDialogs ctx={ctx} view={decView} d={{ expense: triageDeciding.expense, kind: triageDeciding.kind }}
            budget={decView.budget} onClose={() => setTriageDeciding(undefined)} />
        );
      })()}
      {triageRaid && (
        <RaidForm item={triageRaid.item} projectId={triageRaid.projectId} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setTriageRaid(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setTriageRaid(undefined); } })} />
      )}
      {(() => {
        const editProj = triageExpEdit && data.projects.find((p) => p.id === triageExpEdit.projectId);
        const editView = editProj && projectView(data, editProj, today);
        if (!triageExpEdit || !editProj || !editView) return null;
        return (
          <ExpenseForm expense={triageExpEdit.expense} projectId={editProj.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
            remaining={editView.budget.remaining - editView.budget.inApproval} refFor={(fy) => nextReference(editProj, fy, data.expenses)}
            onCancel={() => setTriageExpEdit(undefined)}
            onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setTriageExpEdit(undefined); } })} />
        );
      })()}
      {triageLineEdit && (
        <ExpenseLineForm expense={triageLineEdit.expense} line={triageLineEdit.line} today={today} users={ctx.users} me={ctx.user}
          committed={triageLineEdit.expense.amount ?? 0} spent={spentOf(triageLineEdit.expense, data.expenseLines).spent}
          onCancel={() => setTriageLineEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setTriageLineEdit(undefined); } })} />
      )}
    </div>
  );
}

/** The project a highlighted record belongs to (none for a gallery). */
function projectOf(data: Ctx["data"], s: NonNullable<Selection>): string | undefined {
  return s.type === "project" || s.type === "project-peek" ? s.id : s.type === "phase" ? data.phases.find((p) => p.id === s.id)?.projectId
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
