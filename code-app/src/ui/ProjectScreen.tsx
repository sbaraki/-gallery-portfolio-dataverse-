/** Unified Project Sidebar body & tabs: Overview, Plan, Project log, Spending, Team — rendered inside the wide
 *  docked InspectorDrawer so the user stays on the Roadmap while doing full project work. */
import {
  Button, Dropdown, Input, Link, Option, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular,
  Board20Filled, Board20Regular,
  CalendarLtr20Filled, CalendarLtr20Regular,
  ChevronRight16Regular,
  ClipboardTextLtr20Filled, ClipboardTextLtr20Regular,
  LockClosed12Regular,
  Money20Filled, Money20Regular,
  PanelRight16Regular,
  People20Filled, People20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { teamOf } from "../domain/access.ts";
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
import { filterPortfolio, galleryCollisions } from "../domain/roadmap.ts";
import { scrollBehavior } from "./keys.ts";
import type { Expense, ISODay, Project, RaidItem } from "../domain/types.ts";
import type { PhasePlan, Programme } from "../domain/stageGate.ts";
import { BudgetMeter, EssenceLine, FindBox, MeterKey, PanelTitle, SaveErrorBar, ShowAll, money, rowActivate, useShowAll } from "./bits.tsx";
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

/** Ordered project list for stepping across projects inside the Project Sidebar without returning to Roadmap. */
export function useOrderedProjects(ctx: Ctx, id: string) {
  const orderedProjects = useMemo(() => {
    const filtered = filterPortfolio(ctx.data, ctx.filter, { me: ctx.me, today: ctx.today }).projects;
    const list = filtered.some((p) => p.id === id) ? filtered : ctx.data.projects;
    let sortByOpening = true;
    try { sortByOpening = localStorage.getItem("gp.roadmapSort") !== "timeline"; } catch { /* ignore */ }
    const key = sortByOpening ? (p: typeof list[number]) => p.opening ?? "9999" : (p: typeof list[number]) => p.start ?? "";
    return [...list].sort((a, b) => key(a).localeCompare(key(b)) || a.name.localeCompare(b.name));
  }, [ctx.data, ctx.filter, ctx.me, ctx.today, id]);

  const projIdx = orderedProjects.findIndex((p) => p.id === id);
  const prevProject = projIdx > 0 ? orderedProjects[projIdx - 1] : undefined;
  const nextProject = projIdx >= 0 && projIdx < orderedProjects.length - 1 ? orderedProjects[projIdx + 1] : undefined;
  return { orderedProjects, projIdx, prevProject, nextProject };
}

/** Concise subtitle for the Project Sidebar header: type, schedule span, run dates, and late flag. */
export function ProjectMetaLine({ project, programme, view, today }: {
  project: Project; programme: Programme; view: ProjectView; today: ISODay;
}) {
  return (
    <>
      {PROJECT_TYPE_LABEL[project.type ?? ProjectType.Traveller] ?? "Project"} · {project.start || programme?.start ? fmtRange(project.start ?? programme?.start, project.end ?? programme?.end) : "No dates yet"}
      {project.opening && !countsDown(programme.project, today) && <> · {project.type === ProjectType.Permanent ? `Opens ${fmtDay(project.opening)}`
        : project.closing && project.closing >= project.opening ? `Run ${fmtRange(project.opening, project.closing)}` : `Opens ${fmtDay(project.opening)}`}</>}
      {view.late && <span className="gp-rel is-overdue"> · past its end date</span>}
    </>
  );
}

export interface ProjectTabCounts {
  openRaid: number;
  raidAlerts: number;
  spending: number;
  waitingSpend: number;
  team: number;
}

const TAB_ITEMS: {
  value: ProjectTab;
  label: string;
  regular: typeof Board20Regular;
  filled: typeof Board20Filled;
}[] = [
  { value: "overview", label: "Overview", regular: Board20Regular, filled: Board20Filled },
  { value: "plan", label: "Plan", regular: CalendarLtr20Regular, filled: CalendarLtr20Filled },
  { value: "raid", label: "Project log", regular: ClipboardTextLtr20Regular, filled: ClipboardTextLtr20Filled },
  { value: "spending", label: "Spending", regular: Money20Regular, filled: Money20Filled },
  { value: "team", label: "Team", regular: People20Regular, filled: People20Filled }
];

/** Far-right vertical tab rail (desktop) or horizontal header tab bar (narrow viewports).
 *  Clicking the already-selected tab while viewing a drilled-in sub-record pops back out to that tab. */
export function ProjectTabRail({ tab, drilled, orientation, counts, onSelect }: {
  tab: ProjectTab;
  drilled?: boolean;
  orientation: "vertical" | "horizontal";
  counts: ProjectTabCounts;
  onSelect(t: ProjectTab): void;
}) {
  const badgeFor = (v: ProjectTab): { count: number; tone: "bad" | "due" | "muted" } | undefined => {
    if (v === "raid" && counts.openRaid > 0) {
      return { count: counts.openRaid, tone: counts.raidAlerts > 0 ? "bad" : "muted" };
    }
    if (v === "spending") {
      if (counts.waitingSpend > 0) return { count: counts.waitingSpend, tone: "due" };
      if (counts.spending > 0) return { count: counts.spending, tone: "muted" };
    }
    if (v === "team" && counts.team > 0) {
      return { count: counts.team, tone: "muted" };
    }
    return undefined;
  };

  const vertical = orientation === "vertical";
  return (
    <TabList
      vertical={vertical}
      size={vertical ? "medium" : "small"}
      selectedValue={tab}
      onTabSelect={(_, d) => onSelect(d.value as ProjectTab)}
      className={vertical ? "gp-vtablist" : undefined}
    >
      {TAB_ITEMS.map(({ value, label, regular: RegularIcon, filled: FilledIcon }) => {
        const selected = tab === value;
        const badge = badgeFor(value);
        const iconEl = selected ? <FilledIcon /> : <RegularIcon />;
        if (vertical) {
          return (
            <Tab
              key={value}
              value={value}
              className="gp-vtab"
              aria-label={badge ? `${label} (${badge.count})` : label}
              onClick={() => { if (drilled && selected) onSelect(value); }}
              icon={
                <span className="gp-vtab-icon">
                  {iconEl}
                  {badge && (
                    <span className={"gp-vtab-badge" + (badge.tone !== "muted" ? ` is-${badge.tone}` : "")} aria-hidden="true">
                      {badge.count}
                    </span>
                  )}
                </span>
              }
            >
              {label}
            </Tab>
          );
        }
        return (
          <Tab
            key={value}
            value={value}
            onClick={() => { if (drilled && selected) onSelect(value); }}
          >
            {label}
            {badge && (
              <span className={"gp-tabcount" + (badge.tone !== "muted" ? ` is-${badge.tone}` : "")}>
                {badge.count}
              </span>
            )}
          </Tab>
        );
      })}
    </TabList>
  );
}

/** Main body for the wide Project Sidebar across all 5 tabs + edit/create dialogs. */
export function ProjectBody({ ctx, project, programme, tab, item, editingProject, onCloseEdit, onDeleted, onTabChange }: {
  ctx: Ctx;
  project: Project;
  programme: Programme;
  tab: ProjectTab;
  item?: string;
  editingProject: boolean;
  onCloseEdit(): void;
  onDeleted(): void;
  onTabChange(t: ProjectTab): void;
}) {
  const { data, today } = ctx;
  const view = useMemo(() => projectView(data, project, today, programme.end), [data, project, today, programme.end]);
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();
  const [lineEdit, setLineEdit] = useState<LineEdit>();

  useEffect(() => {
    setRaidEdit(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
  }, [project.id]);

  return (
    <>
      <SaveErrorBar ctx={ctx} />
      <div className="gp-project-tab">
        {tab === "overview" && <Overview ctx={ctx} view={view} setTab={onTabChange} programme={programme} />}
        {tab === "plan" && <PlanTab ctx={ctx} project={project} programme={programme} />}
        {(tab === "raid" || tab === "spending" || tab === "team") && (
          <h2 className="gp-sr-only">{tab === "raid" ? "Project log" : tab === "spending" ? "Spending" : "Team"}</h2>
        )}
        {tab === "raid" && <RaidTab ctx={ctx} view={view} onNew={() => setRaidEdit("new")} spot={item} />}
        {tab === "spending" && <SpendingTab ctx={ctx} view={view} item={item} onEdit={setExpEdit} onLog={setLineEdit} />}
        {tab === "team" && <TeamTab ctx={ctx} project={project} />}
      </div>

      {editingProject && (
        <ProjectDetailsForm ctx={ctx} project={project} onCancel={onCloseEdit} onDeleted={onDeleted} />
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
    </>
  );
}

/* --------------------------------------------------------------- overview */

function Overview({ ctx, view, setTab, programme }: {
  ctx: Ctx; view: ProjectView; setTab(t: ProjectTab): void; programme: Programme;
}) {
  const { data, today } = ctx;
  const b = view.budget;
  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = view.expenses.filter(isAwaiting);
  const openConditions = openGateConditions(programme);
  const roomConflicts = useMemo(() => {
    const gid = view.project.galleryId;
    if (!gid) return [];
    const ix = indexPortfolio(data);
    const siblings = data.projects
      .filter((p) => p.galleryId === gid)
      .map((p) => (p.id === view.project.id ? programme : planProject(p, ix, today)));
    return (galleryCollisions(siblings).get(gid) ?? [])
      .filter((c) => c.a.id === view.project.id || c.b.id === view.project.id);
  }, [data, programme, today, view.project.galleryId, view.project.id]);
  const attnTotal = roomConflicts.length + alerts.length + waiting.length + openConditions.length + (view.late ? 1 : 0);
  const activeInsp = inspectorOfRoute(ctx.route);
  const members = useMemo(() => teamOf(data, view.project.id), [data, view.project.id]);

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

      {/* What to act on comes straight after where the project stands; every item drills in-place inside the sidebar. */}
      <section className="gp-panel gp-panel-wide">
        <header><h2>Needs attention</h2><span className="gp-count">{attnTotal}</span></header>
        {attnTotal === 0 && <p className="gp-muted">All clear.</p>}
        <ul className="gp-attn">
          {roomConflicts.map((c) => {
            const other = c.a.id === view.project.id ? c.b : c.a;
            return (
              <li key={`rc:${c.a.id}:${c.b.id}`}>
                <button type="button" className="gp-attn-row" onClick={() => ctx.open({ type: "project", id: other.id })}>
                  <span className="gp-pill is-warn">Room conflict</span>
                  <span className="gp-attn-name">{other.name}</span>
                  <span className="gp-muted">{fmtRange(c.start, c.end)} ({c.days}d)</span>
                  <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                </button>
              </li>
            );
          })}
          {view.late && (
            <li className="gp-attn-static">
              <span className="gp-pill is-bad">Late</span>
              <span>Past its end date ({fmtDay(programme.end ?? view.project.end)})</span>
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

      <section className="gp-panel gp-panel-wide">
        <header>
          <PanelTitle level={2} onClick={() => setTab("team")}>Team</PanelTitle>
          <span className="gp-count">{members.length}</span>
        </header>
        {members.length === 0 ? (
          <p className="gp-muted">No team assigned yet.</p>
        ) : (
          <ul className="gp-ov-team">
            {members.map((m) => (
              <li key={m.id} className="gp-ov-team-chip">
                <span className="gp-ov-team-name">{m.name}</span>
                {m.role && <span className="gp-ov-team-role">{m.role}</span>}
              </li>
            ))}
          </ul>
        )}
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
              const openDetail = () => ctx.open({ type: "raid", id: r.id });
              return (
                <TableRow key={r.id} ref={(el) => { grid.rowRefs.current[i] = el; }}
                  tabIndex={i === grid.anchor && !grid.edit ? 0 : -1}
                  className={"gp-explog-row" + (alert ? " is-alert" : "") + (isOpenRaid(r) ? "" : " is-closed")
                    + (canEdit ? " is-editable" : " gp-row-link") + (editing ? " is-editing" : "") + (grid.savedId === r.id ? " is-saved" : "")
                    + (spotted === r.id ? " is-spot" : "") + (openRaidId === r.id ? " is-selected" : "")}
                  onClick={() => { if (canEdit && !grid.edit) grid.open(r); else if (!canEdit) openDetail(); }}
                  onKeyDown={(e) => (editing ? grid.onEditKey(e, () => grid.focusRow(i)) : canEdit ? grid.onRowKey(e, i, r) : rowActivate(openDetail)(e))}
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
                        onFormEdit={openDetail}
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
