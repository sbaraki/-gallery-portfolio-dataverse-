/** A project: where its gallery stands in the stage-gates, its budget and requests, its RAID log. */
import {
  Breadcrumb, BreadcrumbButton, BreadcrumbDivider, BreadcrumbItem,
  Button, Dropdown, Input, Link, MessageBar, MessageBarBody, Option, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowLeft16Regular, ChevronLeft16Regular, ChevronRight16Regular, Edit16Regular, Folder16Regular,
  GanttChart16Regular, LockClosed12Regular, Open12Regular, PanelRight16Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CommentTarget, PHASE_TYPE_LABEL, PRIORITY_LABEL, Priority, PROJECT_TYPE_LABEL, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType
} from "../domain/choices.ts";
import { commentCounts } from "../domain/comments.ts";
import { CommentCountBadge } from "./CommentThread.tsx";
import { fmtDay, fmtRange, relDays, daysBetween } from "../domain/dates.ts";
import {
  isAwaiting, isOpenRaid, nextReference, isRaidAlert, isOverdueRaid, projectView, removeRaid, saveRaid, spentOf, stageOf, STAGE_LABEL,
  type ProjectView
} from "../domain/project.ts";
import { tempId } from "../data/store.ts";
import { gateName, gateTiming, indexPortfolio, openingGap, openGateConditions, planProject, scheduleVariance } from "../domain/stageGate.ts";
import { filterPortfolio } from "../domain/roadmap.ts";
import { hasDrafts } from "./InlineEdit.tsx";
import { scrollBehavior } from "./keys.ts";
import { DiscardDialog, hasFormDrafts } from "./Modal.tsx";
import type { Expense, ISODay, RaidItem } from "../domain/types.ts";
import type { PhasePlan, Programme } from "../domain/stageGate.ts";
import { BudgetMeter, EssenceLine, FindBox, MeterKey, PanelTitle, SaveErrorBar, ShowAll, SyncFooter, money, useShowAll } from "./bits.tsx";
import { LiveAddRow, LiveEditActions, LiveNoteRow, LiveRowActions, useLiveGrid } from "./LiveGrid.tsx";
import { QUEUE_PAGE, SEARCH_FROM, TABLE_PAGE, matchesSearch, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { inspectorOfRoute, type ProjectTab } from "./route.ts";
import { PlanTab } from "./PlanTab.tsx";
import { SpendingTab, type LineEdit } from "./SpendingTab.tsx";
import { TeamTab } from "./TeamTab.tsx";
import { phaseHue } from "./Timeline.tsx";
import { ConfirmDialog, ProjectDetailsForm } from "./setupForms.tsx";



/** Full-page Project workspace: unified white PageHeader band (Breadcrumb, Title, Countdown, Health, Actions, Tabs)
 *  above the working canvas. */
export function ProjectWorkspace({ ctx, id, tab, item, from, onBack }: {
  ctx: Ctx; id: string; tab: ProjectTab; item?: string; from: "roadmap" | "portfolio" | "settings" | "assignments"; onBack(): void;
}) {
  const { data, today } = ctx;
  const project = data.projects.find((p) => p.id === id);
  const view = useMemo(() => project && projectView(data, project, today), [data, project, today]);
  const gallery = project && data.galleries.find((g) => g.id === project.galleryId);
  const site = gallery && data.locations.find((l) => l.id === gallery.locationId);
  const programme = useMemo(() => project && planProject(project, indexPortfolio(data), today), [data, project, today]);
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<{ kind: "switch"; id: string } | { kind: "back" }>();

  // Ordered project list for stepping across projects in ProjectWorkspace without returning to Roadmap.
  const orderedProjects = useMemo(() => {
    const filtered = filterPortfolio(data, ctx.filter).projects;
    const list = filtered.some((p) => p.id === id) ? filtered : data.projects;
    let sortByOpening = true;
    try { sortByOpening = localStorage.getItem("gp.roadmapSort") !== "timeline"; } catch { /* ignore */ }
    const key = sortByOpening ? (p: typeof list[number]) => p.opening ?? "9999" : (p: typeof list[number]) => p.start ?? "";
    return [...list].sort((a, b) => key(a).localeCompare(key(b)) || a.name.localeCompare(b.name));
  }, [data, ctx.filter, id]);
  const projIdx = orderedProjects.findIndex((p) => p.id === id);
  const prevProject = projIdx > 0 ? orderedProjects[projIdx - 1] : undefined;
  const nextProject = projIdx >= 0 && projIdx < orderedProjects.length - 1 ? orderedProjects[projIdx + 1] : undefined;
  const switchProject = useCallback((targetId: string) => {
    if (hasDrafts() || hasFormDrafts()) { setPendingNav({ kind: "switch", id: targetId }); return; }
    ctx.open({ type: "project", id: targetId, tab });
  }, [ctx, tab]);
  const handleBack = useCallback(() => {
    if (hasDrafts() || hasFormDrafts()) { setPendingNav({ kind: "back" }); return; }
    onBack();
  }, [onBack]);

  const hasInspector = !!inspectorOfRoute(ctx.route);

  // Keyboard shortcuts in ProjectWorkspace: [ / ] steps across projects; Escape returns to origin when no overlay is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable || t.closest("[role=dialog], [role=alertdialog], [role=listbox], [role=menu]"))) return;
      if (hasInspector || detailsOpen || raidEdit || expEdit || lineEdit || pendingNav) return;
      if (e.key === "[" && prevProject) { e.preventDefault(); switchProject(prevProject.id); }
      else if (e.key === "]" && nextProject) { e.preventDefault(); switchProject(nextProject.id); }
      else if (e.key === "Escape") { e.preventDefault(); handleBack(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasInspector, detailsOpen, raidEdit, expEdit, lineEdit, pendingNav, prevProject, nextProject, switchProject, handleBack]);

  // A deep link or a row click elsewhere (Assignments, an emailed link) lands on tab + item: the RAID tab opens
  // with the item highlighted, not in edit mode — editing stays a deliberate click on the row (RaidTab spot).

  const backLabel = from === "settings" ? "Settings" : from === "assignments" ? "Assignments" : from === "portfolio" ? "Portfolio" : "Roadmap";

  if (!project || !view || !gallery || !programme) {
    return (
      <div className="gp-page gp-page-wide">
        <MessageBar intent="warning"><MessageBarBody>This project isn't in the portfolio any more.</MessageBarBody></MessageBar>
      </div>
    );
  }

  const setTab = (t: ProjectTab) => ctx.open({ type: "project", id, tab: t });
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (pageRef.current) pageRef.current.scrollTop = 0; }, [id, tab]);

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader gp-pageheader-tabs">
        <div className="gp-pageheader-inner">
          <div className="gp-project-topbar">
            <Breadcrumb aria-label="Breadcrumb" size="small" className="gp-project-crumbs">
              <BreadcrumbItem>
                <Tooltip content={`Back to ${backLabel} (Esc)`} relationship="description">
                  <BreadcrumbButton icon={<ArrowLeft16Regular />} onClick={handleBack}>{backLabel}</BreadcrumbButton>
                </Tooltip>
              </BreadcrumbItem>
              <BreadcrumbDivider />
              <BreadcrumbItem>
                <Tooltip content={`Inspect ${gallery.name} (drawer)`} relationship="description">
                  <BreadcrumbButton onClick={() => ctx.open({ type: "gallery", id: gallery.id })}>
                    {site ? `${site.name} · ${gallery.name}` : gallery.name}
                  </BreadcrumbButton>
                </Tooltip>
              </BreadcrumbItem>
              <BreadcrumbDivider />
              <BreadcrumbItem>
                <BreadcrumbButton current>{project.name}</BreadcrumbButton>
              </BreadcrumbItem>
            </Breadcrumb>
          </div>

          <div className="gp-project-hero">
            <div className="gp-project-titleblock">
              <h1 className="gp-page-title">{project.name}</h1>
              <p className="gp-page-meta">
                {PROJECT_TYPE_LABEL[project.type ?? ProjectType.Traveller] ?? "Project"} · {project.start || programme?.start ? fmtRange(project.start ?? programme?.start, project.end ?? programme?.end) : "No dates yet"}
                {project.opening && !countsDown(programme.project, today) && <> · {project.type === ProjectType.Permanent ? `Opens ${fmtDay(project.opening)}`
                  : project.closing && project.closing >= project.opening ? `Run ${fmtRange(project.opening, project.closing)}` : `Opens ${fmtDay(project.opening)}`}</>}
                {view.late && <span className="gp-rel is-overdue"> · past its end date</span>}
              </p>
            </div>
            <div className="gp-project-statusgroup">
              <OpeningCountdown programme={programme} today={today} />
            </div>
          </div>

          <div className="gp-project-tabrow">
            <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as ProjectTab)} className="gp-page-tabs">
              <Tab value="overview">Overview</Tab>
              <Tab value="plan">Plan</Tab>
              <Tab value="raid">Project log</Tab>
              <Tab value="spending">Spending</Tab>
              <Tab value="team">Team</Tab>
            </TabList>
            <span className="gp-spacer" />
            {/* The utilities, quiet on the tab row's right: the project stepper, then icon-only tools (tooltips carry the labels). */}
            <div className="gp-project-tabtools">
              {orderedProjects.length > 1 && projIdx >= 0 && (
                <div className="gp-queue-step" role="group" aria-label="Switch project">
                  <span className="gp-queue-pos">{projIdx + 1}/{orderedProjects.length}</span>
                  <Tooltip content={prevProject ? `Previous project ([): ${prevProject.name}` : "First project"} relationship="label">
                    <Button appearance="subtle" size="small" icon={<ChevronLeft16Regular />} disabled={!prevProject}
                      onClick={() => prevProject && switchProject(prevProject.id)} />
                  </Tooltip>
                  <Tooltip content={nextProject ? `Next project (]): ${nextProject.name}` : "Last project"} relationship="label">
                    <Button appearance="subtle" size="small" icon={<ChevronRight16Regular />} disabled={!nextProject}
                      onClick={() => nextProject && switchProject(nextProject.id)} />
                  </Tooltip>
                </div>
              )}
              <Tooltip content="Locate on roadmap" relationship="description">
                <Button appearance="subtle" size="small" icon={<GanttChart16Regular />} aria-label="Locate on roadmap"
                  onClick={() => ctx.showOnRoadmap({ type: "project", id: project.id })}>
                  <span className="gp-hide-narrow">On roadmap</span>
                </Button>
              </Tooltip>
              {project.libraryUrl && (
                <Tooltip content="Open SharePoint files in a new tab" relationship="description">
                  <Button as="a" size="small" appearance="subtle" href={project.libraryUrl} target="_blank" rel="noopener noreferrer"
                    icon={<Folder16Regular />} aria-label="Open project files (new tab)">
                    <span className="gp-hide-narrow">Files</span>
                    <Open12Regular className="gp-ext-icon" aria-hidden="true" />
                  </Button>
                </Tooltip>
              )}
              {ctx.can("admin") && (
                <Tooltip content="Edit project details" relationship="description">
                  <Button appearance="subtle" size="small" icon={<Edit16Regular />} aria-label="Edit project" onClick={() => setDetailsOpen(true)}>
                    <span className="gp-hide-narrow">Edit</span>
                  </Button>
                </Tooltip>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="gp-page gp-page-wide gp-project-page">
        <SaveErrorBar ctx={ctx} />

        <div className="gp-project-tab">
          {tab === "overview" && <Overview ctx={ctx} view={view} setTab={setTab} programme={programme} />}
          {tab === "plan" && <PlanTab ctx={ctx} project={project} programme={programme} />}
          {(tab === "raid" || tab === "spending" || tab === "team") && <h2 className="gp-sr-only">{tab === "raid" ? "Project log" : tab === "spending" ? "Spending" : "Team"}</h2>}
          {tab === "raid" && <RaidTab ctx={ctx} view={view} onNew={() => setRaidEdit("new")} spot={item} />}
          {tab === "team" && <TeamTab ctx={ctx} project={project} />}
          {tab === "spending" && <SpendingTab ctx={ctx} view={view} item={item} onEdit={setExpEdit} onLog={setLineEdit} />}
        </div>

        <SyncFooter ctx={ctx} />
      </div>

      {detailsOpen && (
        <ProjectDetailsForm ctx={ctx} project={project} onCancel={() => setDetailsOpen(false)}
          onDeleted={() => { setDetailsOpen(false); ctx.open(undefined); }} />
      )}
      {raidEdit && (
        <RaidForm item={raidEdit === "new" ? undefined : raidEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setRaidEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setRaidEdit(undefined); } })} />
      )}
      {expEdit && (
        <ExpenseForm expense={expEdit === "new" ? undefined : expEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={view.budget.remaining - view.budget.inApproval} refFor={(fy) => nextReference(project, fy, data.expenses)}
          onCancel={() => setExpEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })} />
      )}
      {lineEdit && (
        <ExpenseLineForm expense={lineEdit.expense} line={lineEdit.line} today={today} users={ctx.users} me={ctx.user}
          committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setLineEdit(undefined); } })} />
      )}
      {pendingNav && (
        <DiscardDialog
          onDiscard={() => {
            const next = pendingNav;
            setPendingNav(undefined);
            if (next.kind === "back") onBack();
            else ctx.open({ type: "project", id: next.id, tab });
          }}
          onKeep={() => setPendingNav(undefined)} />
      )}
    </div>
  );
}

/* --------------------------------------------------------------- overview */

function Overview({ ctx, view, setTab, programme }: {
  ctx: Ctx; view: ProjectView; setTab(t: ProjectTab): void; programme: Programme;
}) {
  const { today } = ctx;
  const b = view.budget;
  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = view.expenses.filter(isAwaiting);
  const openConditions = openGateConditions(programme);
  const attnTotal = alerts.length + waiting.length + openConditions.length + (view.late ? 1 : 0);
  const activeInsp = inspectorOfRoute(ctx.route);
  return (
    <div className="gp-cards gp-cards-ov">
      <section className="gp-panel-bare gp-panel-wide">
        <header className="gp-ov-phaseshead">
          <PanelTitle level={2} onClick={() => setTab("plan")}>Phases</PanelTitle>
          <span className="gp-spacer" />
          {(() => {
            const sv = scheduleVariance(programme);
            const baseText = sv.maxBaselineSlip === undefined ? undefined
              : sv.maxBaselineSlip > 0 ? <span className="gp-rel is-overdue">+{sv.maxBaselineSlip}d behind</span>
              : sv.maxBaselineSlip < 0 ? `${-sv.maxBaselineSlip}d ahead`
              : "On track";
            return (
              <EssenceLine className="gp-ov-variance" items={[
                { label: "Baseline", value: baseText },
                { label: "Slipped phases", value: sv.slippedPhases > 0 ? <span className="gp-rel is-due-soon">{sv.slippedPhases}</span> : undefined }
              ]} />
            );
          })()}
        </header>
        <StageSteps ctx={ctx} programme={programme} />
      </section>

      {/* What to act on comes straight after where the project stands; every item opens in the right-side Inspector drawer. */}
      <section className="gp-panel gp-panel-wide">
        <header><h2>Needs attention</h2><span className="gp-count">{attnTotal}</span></header>
        {attnTotal === 0 && <p className="gp-muted">All clear.</p>}
        <ul className="gp-attn">
          {view.late && (
            <li className="gp-attn-static">
              <span className="gp-pill is-bad">Late</span>
              <span>Past its end date ({fmtDay(view.project.end)})</span>
            </li>
          )}
          {openConditions.map((pl) => (
            <li key={"cond:" + pl.gate!.id}>
              <button type="button" className={"gp-attn-row" + (activeInsp?.type === "gate" && activeInsp.id === pl.gate!.id ? " is-selected" : "")}
                onClick={() => ctx.open({ type: "gate", id: pl.gate!.id })}>
                <span className="gp-pill is-warn">Condition</span>
                <span className="gp-attn-name">{gateName(pl.gate!)}</span>
                <span className="gp-muted">{pl.assessment!.blockers.length} open {pl.assessment!.blockers.length === 1 ? "requirement" : "requirements"}</span>
                <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
              </button>
            </li>
          ))}
          {alerts.slice(0, QUEUE_PAGE).map((r) => (
            <li key={r.id}>
              <button type="button" className={"gp-attn-row" + (activeInsp?.type === "raid" && activeInsp.id === r.id ? " is-selected" : "")}
                onClick={() => ctx.open({ type: "raid", id: r.id })}>
                <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>{RAID_TYPE_LABEL[r.type ?? 100000000]}</span>
                <span className="gp-attn-name">{r.name}</span>
                <span className="gp-muted">{isOverdueRaid(r, today) ? relDays(daysBetween(today, r.due!)) : PRIORITY_LABEL[r.priority ?? 0] + " priority"}</span>
                <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
              </button>
            </li>
          ))}
          {waiting.slice(0, QUEUE_PAGE).map((e) => (
            <li key={e.id}>
              <button type="button" className={"gp-attn-row" + (activeInsp?.type === "request" && activeInsp.id === e.id ? " is-selected" : "")}
                onClick={() => ctx.open({ type: "request", id: e.id })}>
                <span className="gp-pill is-neutral">{STAGE_LABEL[stageOf(e)]}</span>
                <span className="gp-attn-name">{e.name}</span>
                <span className="gp-muted gp-num">{money(e.amount ?? 0)}</span>
                <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        {(alerts.length > QUEUE_PAGE || waiting.length > QUEUE_PAGE) && (
          <p className="gp-attn-more">
            {alerts.length > QUEUE_PAGE && <Link as="button" onClick={() => setTab("raid")}>{alerts.length - QUEUE_PAGE} more log alerts</Link>}
            {waiting.length > QUEUE_PAGE && <Link as="button" onClick={() => setTab("spending")}>{waiting.length - QUEUE_PAGE} more pending approval</Link>}
          </p>
        )}
      </section>

      {/* The header's Schedule and Budget pills carry health; each card's title opens its tab. */}
      <section className="gp-panel">
        <header><PanelTitle level={2} onClick={() => setTab("spending")}>Budget</PanelTitle></header>
        {b.budget > 0 ? (
          <>
            <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
            <dl className="gp-figs gp-figs-5">
              <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
              <div><dt><MeterKey kind="committed" health={b.health} />Committed</dt><dd>{money(b.committed)}</dd></div>
              <div><dt><MeterKey kind="pending" />Pending approval</dt><dd>{money(b.inApproval)}</dd></div>
              <div><dt><MeterKey kind="spent" health={b.health} />Spent</dt><dd>{money(b.spent)}</dd></div>
              <div><dt>Remaining</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
            </dl>
          </>
        ) : <p className="gp-muted">No budget.</p>}
      </section>

      <section className="gp-panel">
        <header><PanelTitle level={2} onClick={() => setTab("raid")}>Project log</PanelTitle></header>
        <dl className="gp-figs">
          <div><dt>Open</dt><dd>{view.counts.open}</dd></div>
          <div><dt>Alerts</dt><dd className={view.counts.alerts ? "is-bad" : undefined}>{view.counts.alerts}</dd></div>
          <div><dt>Overdue</dt><dd className={view.counts.overdue ? "is-bad" : undefined}>{view.counts.overdue}</dd></div>
          <div><dt>Risks · issues</dt><dd>{(view.counts.byType[100000000] ?? 0)} · {(view.counts.byType[100000002] ?? 0)}</dd></div>
        </dl>
      </section>

    </div>
  );
}

/** In date order: the public run sits between the work before opening and the deinstall after it. */
const afterOpening = (opening: string | undefined, pl: PhasePlan) => !!opening && !!pl.forecastStart && pl.forecastStart >= opening;

/** Whether the header's countdown shows (it then carries the opening and run dates). */
const countsDown = (pr: Programme["project"], today: string) => !!pr.opening && (daysBetween(today, pr.opening) > 0
  || (pr.type !== ProjectType.Permanent && !!pr.closing && daysBetween(today, pr.closing) >= 0));

/** The header's countdown: days to opening as the project's headline figure, in the run's violet (the opening is the
 *  one warm note); red, with the date the work is ready, when that falls after opening. While the run is on, the days left in it. Nothing once it has closed, or with no opening set. */
export function OpeningCountdown({ programme, today }: { programme: Programme; today: string }) {
  const pr = programme.project;
  if (!pr.opening) return null;
  const permanent = pr.type === ProjectType.Permanent;
  const toOpen = daysBetween(today, pr.opening);
  const { days: risk } = openingGap(programme);
  if (toOpen > 0) {
    return (
      <p className={"gp-countdown" + (risk > 0 ? " is-risk" : "")}>
        <span className="gp-countdown-num">{toOpen}</span>
        <span className="gp-countdown-label">
          <b>{toOpen === 1 ? "day" : "days"} to opening</b>
          {risk > 0 && <span className="gp-countdown-risk">{risk}d late</span>}
        </span>
      </p>
    );
  }
  if (permanent || !pr.closing) return null;
  const toClose = daysBetween(today, pr.closing);
  if (toClose < 0) return null;
  return (
    <p className="gp-countdown is-open">
      <span className="gp-countdown-num">{toClose}</span>
      <span className="gp-countdown-label"><b>{toClose === 1 ? "day" : "days"} left in the run</b></span>
    </p>
  );
}

/** Distilled Stage-Gate Process Flow: responsive cards that wrap cleanly without squishing,
 *  grouping consecutive sub-phases of the same macro phase so large projects stay scannable. */
function StageSteps({ ctx, programme }: { ctx: Ctx; programme: Programme }) {
  const pr = programme.project;
  const permanent = pr.type === ProjectType.Permanent;
  if (!programme.phases.length) return <p className="gp-muted">No phases yet.</p>;
  const after = (pl: PhasePlan) => afterOpening(pr.opening, pl);
  const { days: risk } = openingGap(programme);
  const beforePhases = programme.phases.filter((pl) => !after(pl));
  const afterPhases = programme.phases.filter(after);

  type StageGroup = { type?: number; items: { pl: PhasePlan; idx: number }[] };
  const groupPhases = (list: PhasePlan[], offset: number): StageGroup[] => {
    const groups: StageGroup[] = [];
    list.forEach((pl, i) => {
      const t = pl.phase.type;
      const prev = groups[groups.length - 1];
      if (prev && t !== undefined && prev.type === t) prev.items.push({ pl, idx: offset + i });
      else groups.push({ type: t, items: [{ pl, idx: offset + i }] });
    });
    return groups;
  };

  const renderCard = (pl: PhasePlan, idx: number, subIndex?: number) => {
    const g = pl.gate, a = pl.assessment;
    const isNow = pl === programme.currentGate;
    const done = !!a?.open;
    const hue = phaseHue(pl);
    const statusText = g && a ? gateStatus(pl, ctx.today, programme) : "No gate";
    const stepLabel = subIndex !== undefined ? `Sub-phase ${subIndex + 1}` : `Phase ${idx + 1}`;
    return (
      <div key={pl.phase.id}
        className={"gp-flow-card " + hue + (isNow ? " is-now" : done ? " is-done" : pl.locked ? " is-locked" : "") + (a ? " is-" + a.state : "")}>
        <span className="gp-flow-accent" aria-hidden="true" />
        <button type="button" className="gp-flow-node" onClick={() => ctx.open({ type: "phase", id: pl.phase.id })}>
          <span className="gp-flow-top">
            <span className="gp-flow-step">
              {stepLabel}
              {pl.locked && <LockClosed12Regular className="gp-flow-lock" aria-label="Locked" />}
            </span>
            {!pl.locked && isNow && <span className="gp-flow-tag is-now">Current</span>}
            {pl.slip > 0 && !a?.open && !( !pl.locked && isNow ) && <span className="gp-flow-tag is-risk">+{pl.slip}d</span>}
          </span>
          <span className="gp-flow-name">{pl.phase.name}</span>
          <span className="gp-flow-dates">{fmtRange(pl.forecastStart, pl.forecastEnd)}</span>
        </button>
        {g && a ? (
          <Tooltip content={`${gateName(g)} · ${statusText}`} relationship="label">
            <button type="button" className={"gp-flow-gatebar is-" + a.state}
              aria-label={`${gateName(g)}: ${statusText}`}
              onClick={() => ctx.open({ type: "gate", id: g.id })}>
              <GateMark state={a.state} readiness={a.readiness} size={15} locked={pl.locked} />
              <span className="gp-flow-gatemain">
                <span className="gp-flow-gatename">{gateName(g)}</span>
                <span className="gp-flow-meta">{statusText}</span>
              </span>
            </button>
          </Tooltip>
        ) : (
          <div className="gp-flow-gatebar is-empty">
            <span className="gp-flow-meta">No gate</span>
          </div>
        )}
      </div>
    );
  };

  const renderGroups = (list: PhasePlan[], offset: number) =>
    groupPhases(list, offset).map((grp) => {
      if (grp.items.length === 1) {
        const { pl, idx } = grp.items[0];
        return renderCard(pl, idx);
      }
      const groupTitle = (grp.type !== undefined ? PHASE_TYPE_LABEL[grp.type] : undefined) || "Phase group";
      return (
        <div key={`grp:${grp.items[0].pl.phase.id}`} className="gp-flow-group">
          <div className="gp-flow-grouphead">
            <span className="gp-flow-grouptitle">{groupTitle}</span>
            <span className="gp-flow-groupcount">{grp.items.length} sub-phases</span>
          </div>
          <div className="gp-flow-groupsub">
            {grp.items.map(({ pl, idx }, subIdx) => renderCard(pl, idx, subIdx))}
          </div>
        </div>
      );
    });

  return (
    <div className="gp-flow-wrap" role="region" aria-label="Stage-gate process flow">
      {beforePhases.length > 0 && (
        <div className="gp-flow">
          {renderGroups(beforePhases, 0)}
        </div>
      )}
      {pr.opening && (
        <div className={"gp-flow-runbanner" + (risk > 0 ? " is-risk" : "")}>
          <span className="gp-flow-runmark" aria-hidden="true" />
          <div className="gp-flow-runmain">
            <span className="gp-flow-runtitle">{permanent ? "Opens to public" : "Open to public"}</span>
            <span className="gp-flow-rundates">
              {permanent ? fmtDay(pr.opening, true) : pr.closing ? fmtRange(pr.opening, pr.closing) : `${fmtDay(pr.opening, true)} – TBC`}
            </span>
          </div>
          <span className="gp-spacer" />
          {risk > 0 ? (
            <span className="gp-flow-tag is-risk">{risk}d late</span>
          ) : (
            <span className="gp-flow-runsub">{permanent ? "Permanent gallery" : "Exhibition run"}</span>
          )}
        </div>
      )}
      {afterPhases.length > 0 && (
        <div className="gp-flow-after">
          {afterPhases.map((pl, i) => (
            <div key={pl.phase.id} className={"gp-flow-afterchip" + (pl.locked ? " is-locked" : "")}>
              <button type="button" className="gp-flow-aftermain" onClick={() => ctx.open({ type: "phase", id: pl.phase.id })}>
                <span className="gp-flow-step">
                  Phase {beforePhases.length + i + 1}
                  {pl.locked && <LockClosed12Regular className="gp-flow-lock" aria-label="Locked" />}
                </span>
                <span className="gp-flow-aftertitle">{pl.phase.name}</span>
                <span className="gp-flow-afterdates">{fmtRange(pl.forecastStart, pl.forecastEnd)}</span>
              </button>
              {pl.gate && pl.assessment && (
                <button type="button" className="gp-flow-aftergate" onClick={() => ctx.open({ type: "gate", id: pl.gate!.id })}>
                  <GateMark state={pl.assessment.state} readiness={pl.assessment.readiness} size={13} locked={pl.locked} />
                  <span>{gateName(pl.gate)}</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A gate's one line: what was decided and when, or what it's waiting on. */
function gateStatus(pl: PhasePlan, today: string, programme: Programme): string {
  const a = pl.assessment!;
  const t = gateTiming(pl, today, programme)!;
  const day = t.date ? fmtDay(t.date, true) : undefined;
  if (a.open) return [GATE_STATE_LABEL[a.state], day].filter(Boolean).join(" · ");
  if (a.state === "hold" || a.state === "failed" || a.state === "overdue") return a.state === "failed" ? GATE_STATE_LABEL[a.state] : `${GATE_STATE_LABEL[a.state]} · ${t.short}`;
  const due = !day ? "Undated" : `${t.dateLabel} ${day}`;
  return pl === programme.currentGate && a.total ? `${a.met + a.waived} of ${a.total} complete · ${due}` : due;
}

/* -------------------------------------------------------------------- RAID */

type RaidFilter = "open" | "alerts" | "closed" | "all";
type RaidDraft = { type: number; name: string; assignee: string; priority: number; status: number; due: string; details: string };

function RaidTab({ ctx, view, onNew, spot }: { ctx: Ctx; view: ProjectView; onNew(): void; /** A RAID item to land on (a link from elsewhere): highlighted, not edited. */ spot?: string }) {
  const { today } = ctx;
  const canEdit = ctx.can("member", view.project.id);
  const isAdmin = ctx.can("admin");
  const [removing, setRemoving] = useState<RaidItem>();
  const activeInsp = inspectorOfRoute(ctx.route);
  const openRaidId = activeInsp?.type === "raid" ? activeInsp.id : undefined;
  const [filter, setFilter] = useState<RaidFilter>("open");
  const [search, setSearch] = useState("");
  const rows = useMemo(() => view.raid
    .filter((r) => filter === "all" ? true : filter === "closed" ? !isOpenRaid(r) : filter === "alerts" ? isRaidAlert(r, today) : isOpenRaid(r))
    .filter((r) => matchesSearch(search, [r.name, r.details, r.assignee, RAID_TYPE_LABEL[r.type ?? 100000000]])),
  [view.raid, filter, search, today]);
  const [showAll, onShowAll] = useShowAll(filter, search);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);

  const makeDraft = useCallback((r?: RaidItem): RaidDraft => ({
    type: r?.type ?? RaidType.Risk,
    name: r?.name ?? "",
    assignee: r?.assignee ?? ctx.user ?? "",
    priority: r?.priority ?? Priority.Medium,
    status: r?.status ?? RaidStatus.Open,
    due: r?.due ?? "",
    details: r?.details ?? ""
  }), [ctx.user]);

  const validate = useCallback((d: RaidDraft, r?: RaidItem) =>
    saveRaid(r, view.project.id, {
      name: d.name, type: d.type, priority: d.priority, status: d.status,
      due: (d.due || undefined) as ISODay | undefined, details: d.details, assignee: d.assignee
    }, () => tempId("raid")),
  [view.project.id]);

  const grid = useLiveGrid<RaidItem, RaidDraft>({
    ctx, rows: shown, canEdit, need: "member", makeDraft, validate,
    label: (_, r) => (r ? "Log item updated" : "Log item added")
  });

  // The spot lands as the saved-row flash: the row scrolls into view, flashes and takes focus (the roadmap spot
  // treatment). Editing stays a deliberate click on the row. Once per spot — later data changes don't re-flash.
  const [spotted, setSpotted] = useState<string>();
  const spottedOnce = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!spot || spottedOnce.current === spot) return;
    if (shown.some((r) => r.id === spot)) {
      spottedOnce.current = spot;
      setSpotted(spot);
      const t = setTimeout(() => setSpotted(undefined), 1800);
      return () => clearTimeout(t);
    }
    // The item exists but this view holds it back: widen filter and paging until the row lands on screen.
    if (rows.some((r) => r.id === spot)) onShowAll();
    else if (view.raid.some((r) => r.id === spot)) setFilter("all");
  }, [spot, shown, rows, view.raid]);
  useEffect(() => {
    if (!spotted) return;
    const i = shown.findIndex((r) => r.id === spotted);
    const el = i >= 0 ? grid.rowRefs.current[i] : undefined;
    if (!el) return;
    grid.setAnchor(i);
    el.scrollIntoView?.({ block: "center", inline: "nearest", behavior: scrollBehavior() });
    el.focus({ preventScroll: true });
  }, [spotted, shown]);

  const renderEditCells = (d: RaidDraft, cancelFocus?: () => void) => (
    <>
      <TableCell className="gp-col-type">
        <Dropdown size="small" className="gp-lg-select" aria-label="Type" value={RAID_TYPE_LABEL[d.type] ?? ""}
          selectedOptions={[String(d.type)]} onOptionSelect={(_, x) => x.optionValue && grid.patch({ type: Number(x.optionValue) })}>
          {Object.entries(RAID_TYPE_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
        </Dropdown>
      </TableCell>
      <TableCell>
        <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Item title" placeholder="Risk, action, issue or decision…"
          value={d.name} onChange={(_, x) => grid.patch({ name: x.value })} />
      </TableCell>
      <TableCell className="gp-col-m">
        {ctx.users.length ? (
          <Dropdown size="small" className="gp-lg-select" aria-label="Owner" value={d.assignee}
            selectedOptions={ctx.users.some((u) => u.name === d.assignee) ? [d.assignee] : []}
            onOptionSelect={(_, x) => grid.patch({ assignee: x.optionText ?? "" })}>
            {ctx.users.map((u) => <Option key={u.id} value={u.name} text={u.name}>{u.name}</Option>)}
          </Dropdown>
        ) : (
          <Input size="small" className="gp-lg-input" aria-label="Owner" placeholder="Owner"
            value={d.assignee} onChange={(_, x) => grid.patch({ assignee: x.value })} />
        )}
      </TableCell>
      <TableCell className="gp-col-s">
        <Dropdown size="small" className="gp-lg-select" aria-label="Priority" value={PRIORITY_LABEL[d.priority] ?? ""}
          selectedOptions={[String(d.priority)]} onOptionSelect={(_, x) => x.optionValue && grid.patch({ priority: Number(x.optionValue) })}>
          {Object.entries(PRIORITY_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
        </Dropdown>
      </TableCell>
      <TableCell className="gp-col-s">
        <Dropdown size="small" className="gp-lg-select" aria-label="Status" value={RAID_STATUS_LABEL[d.status] ?? ""}
          selectedOptions={[String(d.status)]} onOptionSelect={(_, x) => x.optionValue && grid.patch({ status: Number(x.optionValue) })}>
          {Object.entries(RAID_STATUS_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
        </Dropdown>
      </TableCell>
      <TableCell className="gp-col-date">
        <Input size="small" type="date" className="gp-lg-input" aria-label="Due date" value={d.due}
          onChange={(_, x) => grid.patch({ due: x.value })} />
      </TableCell>
      <LiveEditActions valid={!!grid.out?.ok} onSave={grid.save} onCancel={() => grid.close(cancelFocus)} />
    </>
  );

  return (
    <section className="gp-panel gp-panel-flush">
      <div className="gp-tabletools">
        <div className="gp-seg" role="group" aria-label="Filter log items">
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>
            Open <span className="gp-count">{view.counts.open}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "alerts"} onClick={() => setFilter("alerts")}>
            Alerts <span className="gp-count">{view.counts.alerts}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "closed"} onClick={() => setFilter("closed")}>
            Closed <span className="gp-count">{view.raid.length - view.counts.open}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
            All
          </button>
        </div>
        <span className="gp-spacer" />
        <span className="gp-muted gp-small">Risks · Actions · Issues · Decisions</span>
        {(view.raid.length > SEARCH_FROM || search) && <FindBox label="Find an item" value={search} onChange={setSearch} />}
        {canEdit && <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={onNew}>New item</Button>}
      </div>
      <div className="gp-lg-wrap">
        <Table size="small" aria-label="Project log" className="gp-table gp-lg-table">
          <TableHeader><TableRow>
            <TableHeaderCell className="gp-col-type">Type</TableHeaderCell>
            <TableHeaderCell>Item</TableHeaderCell>
            <TableHeaderCell className="gp-col-m">Owner</TableHeaderCell>
            <TableHeaderCell className="gp-col-s">Priority</TableHeaderCell>
            <TableHeaderCell className="gp-col-s">Status</TableHeaderCell>
            <TableHeaderCell className="gp-col-date">Due</TableHeaderCell>
            <TableHeaderCell className="gp-lg-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((r, i) => {
              const alert = isRaidAlert(r, today);
              const editing = grid.edit?.row?.id === r.id;
              return (
                <TableRow key={r.id} ref={(el) => { grid.rowRefs.current[i] = el; }}
                  tabIndex={i === grid.anchor && !grid.edit ? 0 : -1}
                  className={"gp-explog-row" + (alert ? " is-alert" : "") + (isOpenRaid(r) ? "" : " is-closed")
                    + (canEdit ? " is-editable" : "") + (editing ? " is-editing" : "") + (grid.savedId === r.id ? " is-saved" : "")
                    + (spotted === r.id ? " is-spot" : "") + (openRaidId === r.id ? " is-selected" : "")}
                  onClick={() => { if (canEdit && !grid.edit) grid.open(r); }}
                  onKeyDown={(e) => (editing ? grid.onEditKey(e, () => grid.focusRow(i)) : grid.onRowKey(e, i, r))}
                  onFocus={() => grid.setAnchor(i)}
                  aria-label={`${RAID_TYPE_LABEL[r.type ?? 100000000]}: ${r.name}${alert ? ", alert" : ""}`}>
                  {editing ? renderEditCells(grid.edit!.draft, () => grid.focusRow(i)) : (
                    <>
                      <TableCell className="gp-col-type">{RAID_TYPE_LABEL[r.type ?? 100000000]}</TableCell>
                      <TableCell>
                        <span className="gp-cell-main">{r.name}<CommentCountBadge count={commentCounts(ctx.data.comments, CommentTarget.Raid).get(r.id) ?? 0} /></span>
                        {r.details && <span className="gp-cell-sub">{r.details}</span>}
                      </TableCell>
                      <TableCell>{r.assignee ? <span className="gp-assignee">{r.assignee}</span> : <span className="gp-muted">—</span>}</TableCell>
                      <TableCell><span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : r.priority === Priority.Medium ? "is-warn" : "is-neutral")}>{PRIORITY_LABEL[r.priority ?? 0] ?? "—"}</span></TableCell>
                      <TableCell>{RAID_STATUS_LABEL[r.status ?? RaidStatus.Open]}</TableCell>
                      <TableCell className={isOverdueRaid(r, today) ? "gp-cell-bad" : undefined}>{r.due ? fmtDay(r.due, true) : <span className="gp-muted">—</span>}</TableCell>
                      <LiveRowActions
                        onFormEdit={() => ctx.open({ type: "raid", id: r.id })}
                        formIcon={<PanelRight16Regular />}
                        formLabel={`Inspect ${r.name}`}
                        onRemove={isAdmin ? () => setRemoving(r) : undefined}
                        removeLabel={`Delete ${r.name}`}
                      />
                    </>
                  )}
                </TableRow>
              );
            })}
            {grid.edit?.fresh && (
              <TableRow className="gp-explog-row is-editing" onKeyDown={(e) => grid.onEditKey(e, () => grid.addBtnRef.current?.focus())}>
                {renderEditCells(grid.edit.draft, () => grid.addBtnRef.current?.focus())}
              </TableRow>
            )}
            <LiveNoteRow reason={grid.reason} colSpan={7} noteRef={grid.noteRef} />
            {canEdit && !grid.edit && (
              <LiveAddRow label="Add risk, action, issue, or decision" colSpan={7} btnRef={grid.addBtnRef} onAdd={() => grid.open()} />
            )}
          </TableBody>
        </Table>
      </div>
      {!rows.length && !grid.edit && <p className="gp-empty">{search ? "Nothing matches." : filter === "alerts" ? "No alerts." : "Nothing here."}</p>}
      <ShowAll more={more} total={rows.length} onShow={onShowAll} />
      {removing && (
        <ConfirmDialog
          title={`Delete ${removing.name}?`}
          action="Delete item"
          body="Can't be undone."
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            const target = removing;
            setRemoving(undefined);
            ctx.apply("Log item deleted", removeRaid(target, ctx.data.comments), "admin");
          }}
        />
      )}
    </section>
  );
}
