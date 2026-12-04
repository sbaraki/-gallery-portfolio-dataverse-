/** Unified Project Sidebar body & 4 focused tabs: Overview, Schedule, Spending, Log — rendered inside the
 *  docked fixed-width Project Sidebar (540px) with high-density, function-first hairline layouts. */
import { Button, Dropdown, Input, Link, Option, Tab, TabList, Tooltip } from "@fluentui/react-components";
import { Add16Regular, Checkmark16Regular, ChevronRight16Regular, Delete16Regular, LockClosed12Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CommentTarget, CriterionStatus, PHASE_TYPE_LABEL, PRIORITY_LABEL, Priority, PROJECT_TYPE_LABEL,
  ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType
} from "../domain/choices.ts";
import { tempId } from "../data/store.ts";
import { commentCounts } from "../domain/comments.ts";
import { CommentCountBadge } from "./CommentThread.tsx";
import { fmtDay, fmtRange, relDays, daysBetween } from "../domain/dates.ts";
import {
  isAwaiting, isOpenRaid, nextReference, isRaidAlert, isOverdueRaid, projectView, removeRaid, saveRaid, spentOf, stageOf, STAGE_LABEL,
  type ProjectView, type SpendFilter
} from "../domain/project.ts";
import {
  checksOf, isSettled, markRequirement, requirementActions, requirementProgress, setRequirementLink, statusOf, type Actor
} from "../domain/requirements.ts";
import {
  gateName, gateTiming, indexPortfolio, openingGap, openGateConditions, planProject, scheduleVariance, sortCriteria,
  type PhasePlan, type Programme
} from "../domain/stageGate.ts";
import { filterPortfolio, galleryCollisions } from "../domain/roadmap.ts";
import { scrollBehavior } from "./keys.ts";
import type { Expense, ISODay, Project, RaidItem } from "../domain/types.ts";
import { BudgetMeter, EssenceLine, FindBox, MeterKey, PanelTitle, SaveErrorBar, ShowAll, money, useShowAll } from "./bits.tsx";
import { QUEUE_PAGE, SEARCH_FROM, TABLE_PAGE, matchesSearch, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { inspectorOfRoute, type ProjectTab } from "./route.ts";
import { PlanTab, runner } from "./PlanTab.tsx";
import { myName, RefLink } from "./Requirements.tsx";
import { SpendingTab, type LineEdit } from "./SpendingTab.tsx";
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

const TAB_ITEMS: { value: ProjectTab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "plan", label: "Schedule" },
  { value: "spending", label: "Spending" },
  { value: "raid", label: "Log" }
];

/** Top horizontal tab bar inside the Project Sidebar header. */
export function ProjectTabRail({ tab, counts, onSelect }: {
  tab: ProjectTab;
  counts: ProjectTabCounts;
  onSelect(t: ProjectTab): void;
}) {
  const selectedTab: ProjectTab = tab === "team" ? "overview" : tab;
  const badgeFor = (v: ProjectTab): { count: number; tone: "bad" | "due" | "muted" } | undefined => {
    if (v === "raid" && counts.openRaid > 0) {
      return { count: counts.openRaid, tone: counts.raidAlerts > 0 ? "bad" : "muted" };
    }
    if (v === "spending") {
      if (counts.waitingSpend > 0) return { count: counts.waitingSpend, tone: "due" };
      if (counts.spending > 0) return { count: counts.spending, tone: "muted" };
    }
    return undefined;
  };

  return (
    <TabList size="small" selectedValue={selectedTab} onTabSelect={(_, d) => onSelect(d.value as ProjectTab)}>
      {TAB_ITEMS.map(({ value, label }) => {
        const badge = badgeFor(value);
        return (
          <Tab key={value} value={value}>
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

/** Main body for the Project Sidebar across all 4 tabs + edit/create dialogs. */
export function ProjectBody({ ctx, project, programme, tab, item, editingProject, onCloseEdit, onDeleted, onTabChange, onDecide }: {
  ctx: Ctx;
  project: Project;
  programme: Programme;
  tab: ProjectTab;
  item?: string;
  editingProject: boolean;
  onCloseEdit(): void;
  onDeleted(): void;
  onTabChange(t: ProjectTab): void;
  onDecide(plan: PhasePlan, programme: Programme): void;
}) {
  const { data, today } = ctx;
  const view = useMemo(() => projectView(data, project, today, programme.end), [data, project, today, programme.end]);
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [raidFilter, setRaidFilter] = useState<RaidFilter>("open");
  const [raidSearch, setRaidSearch] = useState("");
  const [spendFilter, setSpendFilter] = useState<SpendFilter>("all");
  const [spendSearch, setSpendSearch] = useState("");
  const [spendYear, setSpendYear] = useState<number>();
  const [spendExpanded, setSpendExpanded] = useState<Set<string>>(() => new Set());
  const activeTab: "overview" | "plan" | "spending" | "raid" = tab === "team" ? "overview" : tab;

  useEffect(() => {
    setRaidEdit(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
    setRaidFilter("open");
    setRaidSearch("");
    setSpendFilter("all");
    setSpendSearch("");
    setSpendYear(undefined);
    setSpendExpanded(new Set());
  }, [project.id]);

  return (
    <>
      <SaveErrorBar ctx={ctx} />
      <div className="gp-project-tab">
        {activeTab === "overview" && (
          <OverviewTab ctx={ctx} view={view} programme={programme} setTab={onTabChange} onDecide={onDecide} />
        )}
        {activeTab === "plan" && (
          <ScheduleAndGatesTab ctx={ctx} project={project} programme={programme} view={view} onOpenSpending={() => onTabChange("spending")} />
        )}
        {activeTab === "spending" && (
          <>
            <h2 className="gp-sr-only">Spending</h2>
            <SpendingTab ctx={ctx} view={view} item={item} filter={spendFilter} onFilter={setSpendFilter}
              search={spendSearch} onSearch={setSpendSearch} year={spendYear} onYear={setSpendYear}
              expanded={spendExpanded} onExpanded={setSpendExpanded} onEdit={setExpEdit} onLog={setLineEdit} />
          </>
        )}
        {activeTab === "raid" && (
          <>
            <h2 className="gp-sr-only">Project log</h2>
            <RaidTab ctx={ctx} view={view} filter={raidFilter} onFilter={setRaidFilter}
              search={raidSearch} onSearch={setRaidSearch} onNew={() => setRaidEdit("new")} spot={item}
              adding={raidEdit === "new"}
              composer={raidEdit ? (
                <RaidForm item={raidEdit === "new" ? undefined : raidEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user} inline
                  onCancel={() => setRaidEdit(undefined)}
                  onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setRaidEdit(undefined); } })} />
              ) : undefined} />
          </>
        )}
      </div>

      {editingProject && (
        <ProjectDetailsForm ctx={ctx} project={project} onCancel={onCloseEdit} onDeleted={onDeleted} />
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

function OverviewTab({ ctx, view, programme, setTab, onDecide }: {
  ctx: Ctx; view: ProjectView; programme: Programme; setTab(t: ProjectTab): void;
  onDecide(plan: PhasePlan, programme: Programme): void;
}) {
  const { data, today } = ctx;
  const b = view.budget;
  const canApprove = ctx.can("admin");
  const isMember = ctx.can("member", view.project.id);
  const run = runner(ctx);
  const who: Actor = { by: myName(ctx) ?? "", today };

  const cur = programme.currentGate;
  const curGate = cur?.gate;
  const curAss = cur?.assessment;
  const curTiming = cur && curGate ? gateTiming(cur, today, programme) : undefined;
  const curCriteria = useMemo(
    () => (curGate ? sortCriteria(data.gateCriteria.filter((c) => c.gateId === curGate.id)) : []),
    [curGate, data.gateCriteria]
  );
  const openReqs = curCriteria.filter((r) => !isSettled(r));
  const shownReqs = openReqs.slice(0, 4);

  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = canApprove ? view.expenses.filter(isAwaiting) : [];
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
  const showBudget = canApprove || b.budget > 0 || view.expenses.length > 0;

  return (
    <div className="gp-sb-overview">
      <OpeningCountdown programme={programme} today={today} />
      {cur && curGate && curAss && (
        <section className={"gp-ov-gatecard is-" + curAss.state} aria-label="Next gate">
          <div className="gp-ov-gatecard-head">
            <GateMark state={curAss.state} readiness={curAss.readiness} size={18} locked={cur.locked} />
            <div className="gp-ov-gatecard-titles">
              <button type="button" className="gp-link-btn gp-ov-gatecard-name"
                onClick={() => ctx.open({ type: "gate", id: curGate.id })}>
                {gateName(curGate)}
              </button>
              <div className="gp-ov-gatecard-meta">
                <span>{GATE_STATE_LABEL[curAss.state]}</span>
                {curTiming?.phrase && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{curTiming.phrase}</span>
                  </>
                )}
                {curGate.forum && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{curGate.forum}</span>
                  </>
                )}
              </div>
            </div>
            {curAss.total > 0 && (
              <span className="gp-ov-gatecard-count" aria-label={`${curAss.met + curAss.waived} of ${curAss.total} complete`}>
                {curAss.met + curAss.waived}/{curAss.total} complete
              </span>
            )}
          </div>

          {curAss.total > 0 && (
            <CriteriaBar met={curAss.met} waived={curAss.waived} notMet={curAss.notMet} pending={curAss.pending} className="gp-stage-strip-bar" />
          )}

          {cur.locked && (
            <p className="gp-summary-lock">
              <LockClosed12Regular aria-hidden="true" /> Waits on {cur.waitsOn ? gateName(cur.waitsOn) : "previous gate"}
            </p>
          )}

          {curCriteria.length > 0 && (
            shownReqs.length > 0 ? (
              <ul className="gp-ov-reqs" aria-label="Open gate requirements">
                {shownReqs.map((r) => {
                  const checks = checksOf(r, data.acceptanceCriteria);
                  const p = requirementProgress(checks);
                  const status = statusOf(r);
                  const act = requirementActions(curGate, r, checks, { admin: canApprove, member: isMember });
                  return (
                    <li key={r.id} className="gp-ov-req">
                      <div className="gp-ov-req-main">
                        <span className="gp-ov-req-name">
                          {status === CriterionStatus.NotMet && <span className="gp-ov-req-flag">Incomplete · </span>}
                          {r.name}
                          {r.assignee && <span className="gp-ov-req-who"> · {r.assignee}</span>}
                        </span>
                        <span className="gp-ov-req-acts">
                          <RefLink url={r.documentUrl} what={r.name} canEdit={act.link} label
                            onSave={(url) => run(url ? `Link saved on ${r.name}` : `Link removed from ${r.name}`, setRequirementLink(curGate, r, url), "member")} />
                          {act.mark && status !== CriterionStatus.Met && (
                            <Button size="small" appearance="transparent" className="gp-req-cta" icon={<Checkmark16Regular />}
                              aria-label={`Mark ${r.name} complete`}
                              onClick={() => run(`${r.name} complete`, markRequirement(curGate, r, checks, true, who))}>
                              Mark complete
                            </Button>
                          )}
                          {p.total > 0 && (
                            <button type="button" className="gp-link-btn gp-req-checkcount" onClick={() => ctx.open({ type: "gate", id: curGate.id })}>
                              Checklist {p.done}/{p.total}
                            </button>
                          )}
                        </span>
                      </div>
                    </li>
                  );
                })}
                {openReqs.length > shownReqs.length && (
                  <li className="gp-ov-req-more">
                    <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "gate", id: curGate.id })}>
                      +{openReqs.length - shownReqs.length} more on gate
                    </button>
                  </li>
                )}
              </ul>
            ) : (
              <p className="gp-muted gp-small gp-ov-allmet">All requirements complete — ready for decision.</p>
            )
          )}

          <div className="gp-ov-gatecard-acts">
            {canApprove && !cur.locked && (
              <Button appearance="primary" size="small" onClick={() => onDecide(cur, programme)}>
                {curAss.open ? "Change decision" : "Record decision"}
              </Button>
            )}
            <Button appearance="subtle" size="small" onClick={() => ctx.open({ type: "gate", id: curGate.id })}>
              Open gate
            </Button>
          </div>
        </section>
      )}

      {attnTotal > 0 && (
        <section className="gp-sec gp-sec-rule">
          <div className="gp-sec-rowhead">
            <h3>Needs attention</h3>
            <span className="gp-count">{attnTotal}</span>
          </div>
          <ul className="gp-attn">
            {roomConflicts.map((c) => {
              const other = c.a.id === view.project.id ? c.b : c.a;
              return (
                <li key={`rc:${c.a.id}:${c.b.id}`}>
                  <button type="button" className="gp-attn-row" onClick={() => ctx.open({ type: "project", id: other.id })}>
                    <span className="gp-attn-kind is-warn">Conflict</span>
                    <span className="gp-attn-name">{other.name}</span>
                    <span className="gp-muted">{fmtRange(c.start, c.end)} ({c.days}d)</span>
                    <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
            {view.late && (
              <li className="gp-attn-static">
                <span className="gp-attn-kind is-bad">Late</span>
                <span>Past end date ({fmtDay(programme.end ?? view.project.end, true)})</span>
              </li>
            )}
            {openConditions.map((pl) => (
              <li key={"cond:" + pl.gate!.id}>
                <button type="button" className={"gp-attn-row" + (activeInsp?.type === "gate" && activeInsp.id === pl.gate!.id ? " is-selected" : "")}
                  onClick={() => ctx.open({ type: "gate", id: pl.gate!.id })}>
                  <span className="gp-attn-kind is-warn">Condition</span>
                  <span className="gp-attn-name">{gateName(pl.gate!)}</span>
                  <span className="gp-muted">{pl.assessment!.blockers.length} open</span>
                  <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                </button>
              </li>
            ))}
            {alerts.slice(0, QUEUE_PAGE).map((r) => (
              <li key={r.id}>
                <button type="button" className={"gp-attn-row" + (activeInsp?.type === "raid" && activeInsp.id === r.id ? " is-selected" : "")}
                  onClick={() => ctx.open({ type: "raid", id: r.id })}>
                  <span className={"gp-attn-kind " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>{RAID_TYPE_LABEL[r.type ?? 100000000]}</span>
                  <span className="gp-attn-name">{r.name}</span>
                  <span className="gp-muted">{isOverdueRaid(r, today) ? relDays(daysBetween(today, r.due!)) : PRIORITY_LABEL[r.priority ?? 0]}</span>
                  <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                </button>
              </li>
            ))}
            {waiting.slice(0, QUEUE_PAGE).map((e) => (
              <li key={e.id}>
                <button type="button" className={"gp-attn-row" + (activeInsp?.type === "request" && activeInsp.id === e.id ? " is-selected" : "")}
                  onClick={() => ctx.open({ type: "request", id: e.id })}>
                  <span className="gp-attn-kind">{STAGE_LABEL[stageOf(e)]}</span>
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
      )}

      {showBudget && (
        <section className="gp-sec gp-sec-rule">
          <div className="gp-sec-rowhead">
            <PanelTitle level={3} onClick={() => setTab("spending")}>Budget</PanelTitle>
            {b.budget > 0 && <span className="gp-count">{money(b.committed)} / {money(b.budget)}</span>}
          </div>
          {b.budget > 0 ? (
            <>
              <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
              <dl className="gp-ov-figs">
                <div><dt><MeterKey kind="committed" health={b.health} />Committed</dt><dd>{money(b.committed)}</dd></div>
                <div><dt><MeterKey kind="spent" health={b.health} />Spent</dt><dd>{money(b.spent)}</dd></div>
                {b.inApproval > 0 && <div><dt><MeterKey kind="pending" />Pending</dt><dd>{money(b.inApproval)}</dd></div>}
                <div><dt>Remaining</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
              </dl>
            </>
          ) : <p className="gp-muted gp-small">No budget recorded.</p>}
        </section>
      )}

      <section className="gp-sec gp-sec-rule">
        <div className="gp-sec-rowhead gp-ov-phaseshead">
          <PanelTitle level={3} onClick={() => setTab("plan")}>Schedule</PanelTitle>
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
                { label: "Slipped", value: sv.slippedPhases > 0 ? <span className="gp-rel is-due-soon">{sv.slippedPhases}</span> : undefined }
              ]} />
            );
          })()}
        </div>
        <StageSteps ctx={ctx} programme={programme} />
      </section>
    </div>
  );
}

/** In date order: the public run sits between the work before opening and the deinstall after it. */
const afterOpening = (opening: string | undefined, pl: PhasePlan) => !!opening && !!pl.forecastStart && pl.forecastStart >= opening;

function StageSteps({ ctx, programme }: { ctx: Ctx; programme: Programme }) {
  const pr = programme.project;
  const permanent = pr.type === ProjectType.Permanent;
  if (!programme.phases.length) return <p className="gp-muted">No phases yet.</p>;
  const after = (pl: PhasePlan) => afterOpening(pr.opening, pl);
  const { days: risk } = openingGap(programme);
  const activeInsp = inspectorOfRoute(ctx.route);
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

  const compactGateLabel = (pl: PhasePlan): string => {
    const a = pl.assessment!;
    const t = gateTiming(pl, ctx.today, programme);
    if (a.state === "conditional") return "Conditional";
    if (a.open) return GATE_STATE_LABEL[a.state];
    if (a.state === "overdue" || a.state === "hold" || a.state === "failed") return GATE_STATE_LABEL[a.state];
    if (pl === programme.currentGate && a.total) return `${a.met + a.waived}/${a.total}`;
    return t?.date ? fmtDay(t.date, true) : GATE_STATE_LABEL[a.state];
  };

  const renderRow = (pl: PhasePlan, sub = false) => {
    const g = pl.gate, a = pl.assessment;
    const isNow = pl === programme.currentGate;
    const done = !!a?.open;
    const hue = phaseHue(pl);
    const statusText = g && a ? gateStatus(pl, ctx.today, programme) : "No gate";
    const phaseSelected = activeInsp?.type === "phase" && activeInsp.id === pl.phase.id;
    const gateSelected = !!g && activeInsp?.type === "gate" && activeInsp.id === g.id;
    return (
      <div
        key={pl.phase.id}
        className={
          "gp-ov-ph-row " + hue
          + (isNow ? " is-now" : done ? " is-done" : pl.locked ? " is-locked" : "")
          + (sub ? " is-sub" : "")
          + (phaseSelected || gateSelected ? " is-selected" : "")
        }
      >
        <div className="gp-ov-ph-main">
          <span className="gp-ov-ph-pip" aria-hidden="true" />
          <span className="gp-ov-ph-name">{pl.phase.name}</span>
          {pl.locked && <LockClosed12Regular className="gp-ov-ph-lock" aria-label="Locked" />}
          {!pl.locked && isNow && <span className="gp-ov-ph-tag is-now">Current</span>}
          {pl.slip > 0 && !done && !(!pl.locked && isNow) && <span className="gp-ov-ph-tag is-risk">+{pl.slip}d</span>}
          <span className="gp-ov-ph-dates">{fmtRange(pl.forecastStart, pl.forecastEnd)}</span>
        </div>
        {g && a ? (
          <Tooltip content={`${gateName(g)} · ${statusText}`} relationship="label">
            <button
              type="button"
              className={"gp-ov-ph-gate is-" + a.state}
              aria-label={`${gateName(g)}: ${statusText}`}
              onClick={() => ctx.open({ type: "gate", id: g.id })}
            >
              <GateMark state={a.state} readiness={a.readiness} size={13} locked={pl.locked} />
              <span className="gp-ov-ph-gatelabel">{compactGateLabel(pl)}</span>
            </button>
          </Tooltip>
        ) : (
          <span className="gp-ov-ph-nogate">No gate</span>
        )}
      </div>
    );
  };

  const renderGroups = (list: PhasePlan[], offset: number) =>
    groupPhases(list, offset).map((grp) => {
      if (grp.items.length === 1) return renderRow(grp.items[0].pl);
      const groupTitle = (grp.type !== undefined ? PHASE_TYPE_LABEL[grp.type] : undefined) || "Phase group";
      return (
        <div key={`grp:${grp.items[0].pl.phase.id}`} className="gp-ov-ph-group">
          <div className="gp-ov-ph-grouphead">
            <span className="gp-ov-ph-grouptitle">{groupTitle}</span>
            <span className="gp-ov-ph-groupcount">{grp.items.length} sub-phases</span>
          </div>
          {grp.items.map(({ pl }) => renderRow(pl, true))}
        </div>
      );
    });

  return (
    <div className="gp-ov-phases" role="region" aria-label="Stage-gate process flow">
      {beforePhases.length > 0 && (
        <div className="gp-ov-ph-list">
          {renderGroups(beforePhases, 0)}
        </div>
      )}
      {pr.opening && (
        <div className={"gp-ov-runbar" + (risk > 0 ? " is-risk" : "")}>
          <span className="gp-ov-runmark" aria-hidden="true" />
          <span className="gp-ov-runtitle">{permanent ? "Opens to public" : "Open to public"}</span>
          <span className="gp-ov-rundates">
            {permanent ? fmtDay(pr.opening, true) : pr.closing ? fmtRange(pr.opening, pr.closing) : `${fmtDay(pr.opening, true)} – TBC`}
          </span>
          <span className="gp-spacer" />
          {risk > 0 ? (
            <span className="gp-ov-ph-tag is-risk">{risk}d late</span>
          ) : (
            <span className="gp-ov-runsub">{permanent ? "Permanent gallery" : "Exhibition run"}</span>
          )}
        </div>
      )}
      {afterPhases.length > 0 && (
        <div className="gp-ov-ph-list">
          {renderGroups(afterPhases, beforePhases.length)}
        </div>
      )}
    </div>
  );
}

function gateStatus(pl: PhasePlan, today: string, programme: Programme): string {
  const a = pl.assessment!;
  const t = gateTiming(pl, today, programme)!;
  const day = t.date ? fmtDay(t.date, true) : undefined;
  if (a.open) return [GATE_STATE_LABEL[a.state], day].filter(Boolean).join(" · ");
  if (a.state === "hold" || a.state === "failed" || a.state === "overdue") return a.state === "failed" ? GATE_STATE_LABEL[a.state] : `${GATE_STATE_LABEL[a.state]} · ${t.short}`;
  const due = !day ? "Undated" : `${t.dateLabel} ${day}`;
  return pl === programme.currentGate && a.total ? `${a.met + a.waived} of ${a.total} complete · ${due}` : due;
}

/* ----------------------------------------------------- schedule & gates */

function ScheduleAndGatesTab({ ctx, project, programme, view, onOpenSpending: _onOpenSpending }: {
  ctx: Ctx; project: Project; programme: Programme; view: ProjectView; onOpenSpending?(): void;
}) {
  const { data, today } = ctx;
  const openConditions = openGateConditions(programme);
  const sv = scheduleVariance(programme);
  const roomConflicts = useMemo(() => {
    const gid = project.galleryId;
    if (!gid) return [];
    const ix = indexPortfolio(data);
    const siblings = data.projects
      .filter((p) => p.galleryId === gid)
      .map((p) => (p.id === project.id ? programme : planProject(p, ix, today)));
    return (galleryCollisions(siblings).get(gid) ?? [])
      .filter((c) => c.a.id === project.id || c.b.id === project.id);
  }, [data, programme, today, project.galleryId, project.id]);

  const hasBaselineSlip = (sv.maxBaselineSlip ?? 0) > 0;
  const hasExceptions = roomConflicts.length > 0 || view.late || openConditions.length > 0 || hasBaselineSlip;

  return (
    <>
      {hasExceptions && (
        <div className="gp-plan-exceptions" role="status">
          {roomConflicts.map((c) => {
            const other = c.a.id === project.id ? c.b : c.a;
            return (
              <button key={`rc:${c.a.id}:${c.b.id}`} type="button" className="gp-plan-exc is-warn"
                onClick={() => ctx.open({ type: "project", id: other.id })}>
                Gallery conflict with {other.name} ({fmtRange(c.start, c.end)})
              </button>
            );
          })}
          {view.late && (
            <span className="gp-plan-exc is-bad">
              Past end date ({fmtDay(programme.end ?? project.end, true)})
            </span>
          )}
          {openConditions.map((pl) => (
            <button key={`cond:${pl.gate!.id}`} type="button" className="gp-plan-exc is-warn"
              onClick={() => ctx.open({ type: "gate", id: pl.gate!.id })}>
              {gateName(pl.gate!)}: {pl.assessment!.blockers.length} open condition{pl.assessment!.blockers.length === 1 ? "" : "s"}
            </button>
          ))}
          {hasBaselineSlip && (
            <span className="gp-plan-exc is-bad">
              +{sv.maxBaselineSlip}d behind baseline
            </span>
          )}
        </div>
      )}
      <PlanTab ctx={ctx} project={project} programme={programme} />
    </>
  );
}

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

/* -------------------------------------------------------------------- RAID */

type RaidFilter = "open" | "alerts" | "closed" | "all";

function RaidTab({ ctx, view, filter, onFilter, search, onSearch, onNew, spot, adding, composer }: {
  ctx: Ctx; view: ProjectView; filter: RaidFilter; onFilter(f: RaidFilter): void;
  search: string; onSearch(s: string): void; onNew(): void; /** A RAID item to land on (a link from elsewhere). */ spot?: string;
  adding?: boolean; composer?: React.ReactNode;
}) {
  const { today } = ctx;
  const canEdit = ctx.can("member", view.project.id);
  const isAdmin = ctx.can("admin");
  const [removing, setRemoving] = useState<RaidItem>();
  const [quickTitle, setQuickTitle] = useState("");
  const [quickType, setQuickType] = useState<number>(RaidType.Risk);
  const quickAdd = () => {
    if (!quickTitle.trim()) return;
    const out = saveRaid(undefined, view.project.id, {
      name: quickTitle.trim(),
      type: quickType,
      priority: Priority.Medium,
      status: RaidStatus.Open,
      assignee: ctx.user ?? ctx.me.name ?? ""
    }, () => tempId("raid"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply("Log item added", out, "member");
    setQuickTitle("");
  };
  const activeInsp = inspectorOfRoute(ctx.route);
  const openRaidId = activeInsp?.type === "raid" ? activeInsp.id : undefined;
  const rows = useMemo(() => view.raid
    .filter((r) => filter === "all" ? true : filter === "closed" ? !isOpenRaid(r) : filter === "alerts" ? isRaidAlert(r, today) : isOpenRaid(r))
    .filter((r) => matchesSearch(search, [r.name, r.details, r.assignee, RAID_TYPE_LABEL[r.type ?? 100000000]])),
  [view.raid, filter, search, today]);
  const [showAll, onShowAll] = useShowAll(filter, search);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const cmtCounts = useMemo(() => commentCounts(ctx.data.comments, CommentTarget.Raid), [ctx.data.comments]);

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
    if (rows.some((r) => r.id === spot)) onShowAll();
    else if (view.raid.some((r) => r.id === spot)) onFilter("all");
  }, [spot, shown, rows, view.raid, onFilter]);
  useEffect(() => {
    if (!spotted) return;
    const i = shown.findIndex((r) => r.id === spotted);
    const el = i >= 0 ? itemRefs.current[i] : undefined;
    if (!el) return;
    el.scrollIntoView?.({ block: "center", inline: "nearest", behavior: scrollBehavior() });
    el.focus({ preventScroll: true });
  }, [spotted, shown]);

  return (
    <section className="gp-sb-section">
      <div className="gp-tabletools gp-sb-tools">
        <div className="gp-seg" role="group" aria-label="Filter log items">
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "open"} onClick={() => onFilter("open")}>
            Open <span className="gp-count">{view.counts.open}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "alerts"} onClick={() => onFilter("alerts")}>
            Alerts <span className="gp-count">{view.counts.alerts}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "closed"} onClick={() => onFilter("closed")}>
            Closed <span className="gp-count">{view.raid.length - view.counts.open}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "all"} onClick={() => onFilter("all")}>
            All
          </button>
        </div>
        <span className="gp-spacer" />
        {(view.raid.length > SEARCH_FROM || search) && <FindBox label="Find an item" value={search} onChange={onSearch} />}
        {canEdit && !adding && <Button appearance="subtle" size="small" icon={<Add16Regular />} onClick={onNew}>New item</Button>}
      </div>

      {canEdit && !adding && (
        <form className="gp-log-quick" onSubmit={(e) => { e.preventDefault(); quickAdd(); }}>
          <Dropdown size="small" className="gp-log-quick-type" aria-label="Log item type"
            value={RAID_TYPE_LABEL[quickType]} selectedOptions={[String(quickType)]}
            onOptionSelect={(_, d) => d.optionValue && setQuickType(Number(d.optionValue))}>
            {[RaidType.Risk, RaidType.Issue, RaidType.Decision, RaidType.Action].map((t) => (
              <Option key={t} value={String(t)}>{RAID_TYPE_LABEL[t]}</Option>
            ))}
          </Dropdown>
          <Input size="small" className="gp-log-quick-input" placeholder="Add a risk, issue, or decision…"
            aria-label="New log item title" value={quickTitle} onChange={(_, d) => setQuickTitle(d.value)} />
          <Button size="small" appearance="primary" type="submit" disabled={!quickTitle.trim()}>Add</Button>
        </form>
      )}

      {composer && <div className="gp-log-composer">{composer}</div>}

      {shown.length > 0 ? (
        <ul className="gp-sb-list" aria-label="Project log">
          {shown.map((r, i) => {
            const open = isOpenRaid(r);
            const alert = isRaidAlert(r, today);
            const overdue = isOverdueRaid(r, today);
            const openDetail = () => ctx.open({ type: "raid", id: r.id });
            const label = `${RAID_TYPE_LABEL[r.type ?? 100000000]}: ${r.name}${alert ? ", alert" : ""}`;
            return (
              <li
                key={r.id}
                className={"gp-sb-row" + (alert ? " is-alert" : "") + (open ? "" : " is-closed")
                  + (spotted === r.id ? " is-spot" : "") + (openRaidId === r.id ? " is-selected" : "")}
              >
                <div className="gp-sb-main">
                  <div className="gp-sb-top">
                    <span className="gp-log-kind">
                      {RAID_TYPE_LABEL[r.type ?? 100000000]}
                    </span>
                    <button type="button" ref={(el) => { itemRefs.current[i] = el; }} className="gp-sb-rowbtn" onClick={openDetail} aria-label={label}>
                      <span className="gp-sb-title">
                        {r.name}
                        <CommentCountBadge count={cmtCounts.get(r.id) ?? 0} />
                      </span>
                    </button>
                    <span className="gp-sb-end">
                      {r.due ? (
                        <span className={overdue ? "gp-cell-bad gp-small" : "gp-muted gp-small"}>
                          {overdue ? relDays(daysBetween(today, r.due)) : fmtDay(r.due, true)}
                        </span>
                      ) : null}
                      {r.priority === Priority.High && <span className="gp-cell-bad gp-small">High</span>}
                      {isAdmin && (
                        <span className="gp-sb-hoveracts">
                          <Tooltip content={`Delete ${r.name}`} relationship="label">
                            <Button size="small" appearance="subtle" icon={<Delete16Regular />}
                              aria-label={`Delete ${r.name}`} onClick={() => setRemoving(r)} />
                          </Tooltip>
                        </span>
                      )}
                      <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                    </span>
                  </div>
                  <div className="gp-sb-meta">
                    <span>{r.assignee || "Unassigned"}</span>
                    {!open && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{RAID_STATUS_LABEL[r.status ?? RaidStatus.Closed]}</span>
                      </>
                    )}
                    {r.details && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="gp-log-snip">{r.details}</span>
                      </>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="gp-empty">{search ? "Nothing matches." : filter === "alerts" ? "No alerts." : "Nothing here."}</p>
      )}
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
