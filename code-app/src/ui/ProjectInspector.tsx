/** Tabbed Project Inspector Drawer: opens over the Roadmap timeline so admins and team members can manage
 *  Summary, Plan (phases/gates/baseline/templates), RAID, Spending (requests/approvals/expenses), and Team
 *  directly without leaving the Roadmap. Escalates cleanly to ProjectWorkspace when full-width grids are needed. */
import {
  Button, Dropdown, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Option, Tab, TabList, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ChevronLeft16Regular, ChevronRight16Regular, ChevronRight20Regular, Edit16Regular,
  Folder16Regular, GanttChart20Regular, LockClosed12Regular, MoreHorizontal20Regular, Open16Regular, Warning16Filled
} from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import { assignPerson, isMe, teamOf, unassign } from "../domain/access.ts";
import {
  PRIORITY_LABEL, Priority, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RecordStatus
} from "../domain/choices.ts";
import { daysBetween, fmtDay, fmtRange, relDays } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import { scheduleHealth } from "../domain/portfolio.ts";
import {
  approvalActions, canLogExpenses, isAwaiting, isOpenRaid, isOverdueRaid, isRaidAlert, nextReference,
  projectView, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL, type SpendFilter
} from "../domain/project.ts";
import { filterPortfolio } from "../domain/roadmap.ts";
import { clearBaseline, hasBaseline, setBaseline } from "../domain/setup.ts";
import {
  gateName, gateTiming, indexPortfolio, openGateConditions, openingGap, planProject, scheduleVariance,
  type PhasePlan, type Programme
} from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { BudgetMeter, EssenceLine, HealthPill, MeterKey, UndoLink, money } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { InspectorDrawer } from "./Modal.tsx";
import { runner } from "./PlanTab.tsx";
import { OpeningCountdown } from "./ProjectScreen.tsx";
import type { Open, PeekFocus } from "./route.ts";
import { AddPhaseForm, ConfirmDialog, ProjectDetailsForm, SaveTemplateDialog } from "./setupForms.tsx";
import { DecisionDialogs, RequestPanel, category, type LineEdit } from "./SpendingTab.tsx";
import { phaseHue } from "./Timeline.tsx";

type PeekTab = "overview" | "plan" | "raid" | "spending" | "team";
type RaidFilter = "open" | "alerts" | "closed" | "all";
type Confirm = { title: string; body?: string; action: string; run(): void };

const afterOpening = (opening: string | undefined, pl: PhasePlan) => !!opening && !!pl.forecastStart && pl.forecastStart >= opening;

export function ProjectInspector({ ctx, id, focus, back, onClose }: {
  ctx: Ctx; id: string; focus?: PeekFocus; back?: Open; onClose(): void;
}) {
  const { data, today } = ctx;
  const project = data.projects.find((p) => p.id === id);
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programme = useMemo(() => project && planProject(project, ix, today), [project, ix, today]);
  const view = useMemo(() => project && projectView(data, project, today), [data, project, today]);
  const gallery = project && data.galleries.find((g) => g.id === project.galleryId);
  const site = gallery && data.locations.find((l) => l.id === gallery.locationId);

  const [tab, setTab] = useState<PeekTab>(() => (focus === "spending" ? "spending" : focus === "raid" ? "raid" : "overview"));
  const [raidFilter, setRaidFilter] = useState<RaidFilter>("open");
  const [spendFilter, setSpendFilter] = useState<SpendFilter>("all");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [addingPhase, setAddingPhase] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>();
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [openReqId, setOpenReqId] = useState<string>();
  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const [teamPick, setTeamPick] = useState<string>();
  const [removingMember, setRemovingMember] = useState<string>();

  // Ordered project list for stepping across projects inside the drawer.
  const orderedProjects = useMemo(() => {
    const filtered = filterPortfolio(data, ctx.filter, { me: ctx.me, today }).projects;
    const list = filtered.some((p) => p.id === id) ? filtered : data.projects;
    let sortByOpening = false;
    try { sortByOpening = localStorage.getItem("gp.roadmapSort") === "opening"; } catch { /* ignore */ }
    const key = sortByOpening ? (p: typeof list[number]) => p.opening ?? "9999" : (p: typeof list[number]) => p.start ?? "";
    return [...list].sort((a, b) => key(a).localeCompare(key(b)) || a.name.localeCompare(b.name));
  }, [data, ctx.filter, ctx.me, today, id]);
  const projIdx = orderedProjects.findIndex((p) => p.id === id);
  const prevProject = projIdx > 0 ? orderedProjects[projIdx - 1] : undefined;
  const nextProject = projIdx >= 0 && projIdx < orderedProjects.length - 1 ? orderedProjects[projIdx + 1] : undefined;

  useEffect(() => {
    setDetailsOpen(false);
    setAddingPhase(false);
    setSavingTemplate(false);
    setConfirm(undefined);
    setRaidEdit(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
    setOpenReqId(undefined);
    setDeciding(undefined);
    setTeamPick(undefined);
    setRemovingMember(undefined);
  }, [id]);

  useEffect(() => {
    if (focus === "spending") setTab("spending");
    else if (focus === "raid") setTab("raid");
  }, [focus, id]);

  // Keyboard stepping ([ / ]) across projects while inspecting a project drawer.
  useEffect(() => {
    if (orderedProjects.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)) return;
      if (e.key === "[" && prevProject) { e.preventDefault(); ctx.open({ type: "project-peek", id: prevProject.id }); }
      else if (e.key === "]" && nextProject) { e.preventDefault(); ctx.open({ type: "project-peek", id: nextProject.id }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [orderedProjects.length, prevProject, nextProject, ctx]);

  if (!project || !programme || !view) {
    return (
      <InspectorDrawer size="medium" title="Not found" onClose={onClose} recordKey={`project-peek:${id}`}>
        <p className="gp-muted">This project isn't in the portfolio any more.</p>
      </InspectorDrawer>
    );
  }

  const isAdmin = ctx.can("admin");
  const isMember = ctx.can("member", project.id);
  const onRoadmap = ctx.route.view === "roadmap";
  const cg = programme.currentGate;
  const b = view.budget;
  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = view.expenses.filter(isAwaiting);
  const openConditions = openGateConditions(programme);
  const attentionCount = alerts.length + waiting.length + openConditions.length + (view.late ? 1 : 0);
  const kicker = [site?.name, gallery?.name].filter(Boolean).join(" · ") || "Project";
  const openReq = openReqId ? view.expenses.find((e) => e.id === openReqId) : undefined;
  const team = teamOf(data, project.id);
  const freeUsers = ctx.users.filter((u) => !team.some((m) => m.userId === u.id));
  const run = runner(ctx);
  const based = hasBaseline(project, programme.phases.map((p) => p.phase));

  const onBaseline = () => {
    const out = setBaseline(project, programme.phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Set baseline?", action: "Set baseline", run: () => run("Baseline set", out) });
  };
  const onUnbaseline = () => {
    const out = clearBaseline(project, programme.phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Remove baseline?", action: "Remove baseline", run: () => run("Baseline removed", out) });
  };

  const raidRows = view.raid.filter((r) =>
    raidFilter === "all" ? true
      : raidFilter === "closed" ? !isOpenRaid(r)
        : raidFilter === "alerts" ? isRaidAlert(r, today)
          : isOpenRaid(r)
  );
  const sCounts = spendCounts(view.expenses);
  const sRows = spendRows(view.expenses, spendFilter, "", category);

  const fullTab = tab;

  return (
    <>
      <InspectorDrawer
        size="large"
        kicker={kicker}
        title={project.name}
        onClose={onClose}
        onBack={back ? () => ctx.open(back) : undefined}
        recordKey={`project-peek:${project.id}`}
        actions={(
          <>
            {orderedProjects.length > 1 && projIdx >= 0 && (
              <div className="gp-queue-step" role="group" aria-label="Switch project">
                <span className="gp-queue-pos">{projIdx + 1}/{orderedProjects.length}</span>
                <Tooltip content={prevProject ? `Previous project ([): ${prevProject.name}` : "First project"} relationship="label">
                  <Button appearance="subtle" size="small" icon={<ChevronLeft16Regular />} disabled={!prevProject}
                    onClick={() => prevProject && ctx.open({ type: "project-peek", id: prevProject.id })} />
                </Tooltip>
                <Tooltip content={nextProject ? `Next project (]): ${nextProject.name}` : "Last project"} relationship="label">
                  <Button appearance="subtle" size="small" icon={<ChevronRight16Regular />} disabled={!nextProject}
                    onClick={() => nextProject && ctx.open({ type: "project-peek", id: nextProject.id })} />
                </Tooltip>
              </div>
            )}
            {!onRoadmap && (
              <Tooltip content="Show on roadmap" relationship="label">
                <Button appearance="subtle" size="small" icon={<GanttChart20Regular />}
                  onClick={() => ctx.showOnRoadmap({ type: "project", id: project.id })} />
              </Tooltip>
            )}
            {project.libraryUrl && (
              <Tooltip content="Open project files" relationship="label">
                <Button as="a" appearance="subtle" size="small" icon={<Folder16Regular />}
                  href={project.libraryUrl} target="_blank" rel="noopener noreferrer" />
              </Tooltip>
            )}
            {isAdmin && (
              <Tooltip content="Edit project details" relationship="label">
                <Button appearance="subtle" size="small" icon={<Edit16Regular />} onClick={() => setDetailsOpen(true)} />
              </Tooltip>
            )}
            <Tooltip content="Open full workspace" relationship="label">
              <Button appearance="subtle" size="small" icon={<Open16Regular />}
                onClick={() => ctx.open({ type: "project", id: project.id, tab: fullTab })} />
            </Tooltip>
          </>
        )}
        subHeader={(
          <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as PeekTab)} aria-label="Project sections">
            <Tab value="overview">Overview</Tab>
            <Tab value="plan">Plan <span className="gp-tabcount">{programme.phases.length}</span></Tab>
            <Tab value="raid">RAID {view.counts.open > 0 && <span className={"gp-tabcount" + (view.counts.alerts > 0 ? " is-bad" : "")}>{view.counts.open}</span>}</Tab>
            <Tab value="spending">Spending {waiting.length > 0 && <span className="gp-tabcount is-due">{waiting.length}</span>}</Tab>
            <Tab value="team">Team <span className="gp-tabcount">{team.length}</span></Tab>
          </TabList>
        )}
        foot={saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined}>

        <div className="gp-peek">
          {!isAdmin && !isMember && (
            <p className="gp-muted gp-small gp-peek-ro">View only — you aren't on this project's team.</p>
          )}
          {tab === "overview" && (
            <>
              {/* 1. Compact status strip: OpeningCountdown + Schedule & Budget health */}
              <div className="gp-peek-status">
                <OpeningCountdown programme={programme} today={today} />
                <div className="gp-page-pills">
                  <HealthPill health={scheduleHealth(view.schedule, programme)} label="Schedule" />
                  <HealthPill health={b.health} label="Budget" />
                </div>
              </div>

              {/* 2. Next Gate card */}
              {cg?.gate && cg.assessment && (() => {
                const a = cg.assessment!;
                const t = gateTiming(cg, today, programme)!;
                const name = gateName(cg.gate!);
                const sub = [
                  name.toLowerCase().startsWith(cg.phase.name.toLowerCase()) ? "" : cg.phase.name,
                  t.date ? `${t.dateLabel.toLowerCase()} ${fmtDay(t.date, true)}` : "",
                ].filter(Boolean).join(" · ");
                return (
                  <button type="button" className={"gp-stagebar is-" + a.state}
                    onClick={() => ctx.open({ type: "gate", id: cg.gate!.id })}>
                    <GateMark state={a.state} readiness={a.readiness} size={22} />
                    <span className="gp-stagebar-main">
                      <span className="gp-stagebar-gate">Next: <b>{name}</b> <span className={"gp-rel is-" + a.state}>{t.phrase}</span></span>
                      {sub && <span className="gp-stagebar-sub">{sub}</span>}
                    </span>
                    <span className="gp-stagebar-progress">
                      {a.total ? <>
                        <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} />
                        <span>{a.met + a.waived} of {a.total} complete</span>
                      </> : <span>{GATE_STATE_LABEL[a.state]}</span>}
                    </span>
                    <span className="gp-stagebar-link"><span className="gp-sr-only">Open gate</span><ChevronRight20Regular aria-hidden="true" /></span>
                  </button>
                );
              })()}

              {/* 3. Needs Attention */}
              <section className="gp-sec gp-sec-rule gp-peek-sec" aria-label="Needs attention">
                <div className="gp-peek-head">
                  <h3>Needs attention</h3>
                  <span className="gp-count">{attentionCount}</span>
                  <span className="gp-spacer" />
                  {isMember && (
                    <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setRaidEdit("new")}>RAID</Button>
                  )}
                </div>
                {attentionCount === 0 ? (
                  <p className="gp-muted">All clear — no open alerts, pending approvals, or gate conditions.</p>
                ) : (
                  <ul className="gp-attn gp-peek-attn">
                    {view.late && (
                      <li>
                        <span className="gp-pill is-bad">Late</span>
                        <span>Past its end date ({fmtDay(project.end)})</span>
                      </li>
                    )}
                    {openConditions.map((pl) => (
                      <li key={"cond:" + pl.gate!.id}>
                        <span className="gp-pill is-warn">Condition</span>
                        <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "gate", id: pl.gate!.id })}>
                          {gateName(pl.gate!)}
                        </button>
                        <span className="gp-muted">
                          {pl.assessment!.blockers.length} open {pl.assessment!.blockers.length === 1 ? "requirement" : "requirements"}
                        </span>
                      </li>
                    ))}
                    {alerts.map((r) => (
                      <li key={r.id}>
                        <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>
                          {RAID_TYPE_LABEL[r.type ?? 100000000]}
                        </span>
                        <button type="button" className="gp-link-btn" onClick={() => setRaidEdit(r)}>{r.name}</button>
                        <span className="gp-muted">
                          {isOverdueRaid(r, today) ? relDays(daysBetween(today, r.due!)) : `${PRIORITY_LABEL[r.priority ?? 0] ?? ""} priority`}
                        </span>
                      </li>
                    ))}
                    {waiting.map((e) => {
                      const acts = isAdmin ? approvalActions(e).filter((a) => a.key === "draft" || a.key === "approve" || a.key === "return") : [];
                      return (
                        <li key={e.id} className="gp-peek-spendrow">
                          <span className="gp-pill is-neutral">{STAGE_LABEL[stageOf(e)]}</span>
                          <button type="button" className="gp-link-btn" onClick={() => setOpenReqId(e.id)}>{e.name}</button>
                          <span className="gp-muted gp-num">{money(e.amount ?? 0)}</span>
                          {acts.length > 0 && (
                            <span className="gp-peek-rowacts">
                              {acts.map((a) => (
                                <Button key={a.key} size="small"
                                  appearance={a.key === "return" ? "subtle" : a.key === acts[0].key ? "primary" : "secondary"}
                                  onClick={() => setDeciding({ expense: e, kind: a.key as "draft" | "approve" | "return" })}>
                                  {a.key === "draft" ? "Draft EO" : a.label}
                                </Button>
                              ))}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* 4. Budget */}
              <section className="gp-sec gp-sec-rule gp-peek-sec" aria-label="Budget">
                <div className="gp-peek-head">
                  <h3>Budget</h3>
                  <span className="gp-spacer" />
                  {isMember && (
                    <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setExpEdit("new")}>Request</Button>
                  )}
                </div>
                <div className="gp-peek-meter">
                  <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
                  {b.budget <= 0 && <span className="gp-muted gp-small">No budget recorded</span>}
                </div>
                <dl className="gp-figs gp-figs-4">
                  <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
                  <div><dt><MeterKey kind="committed" health={b.health} />Committed</dt><dd>{money(b.committed)}</dd></div>
                  <div><dt><MeterKey kind="spent" health={b.health} />Spent</dt><dd>{money(b.spent)}</dd></div>
                  <div><dt>Left</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
                </dl>
              </section>
            </>
          )}

          {tab === "plan" && (
            <PeekPlanTab
              ctx={ctx}
              programme={programme}
              isAdmin={isAdmin}
              based={based}
              onAddPhase={() => setAddingPhase(true)}
              onBaseline={onBaseline}
              onUnbaseline={onUnbaseline}
              onSaveTemplate={() => setSavingTemplate(true)}
            />
          )}

          {tab === "raid" && (
            <div className="gp-peek-tab">
              <div className="gp-peek-bar">
                <TabList size="small" selectedValue={raidFilter} onTabSelect={(_, d) => setRaidFilter(d.value as RaidFilter)} aria-label="RAID filter">
                  <Tab value="open">Open ({view.counts.open})</Tab>
                  <Tab value="alerts">Alerts ({view.counts.alerts})</Tab>
                  <Tab value="closed">Closed ({view.raid.length - view.counts.open})</Tab>
                  <Tab value="all">All</Tab>
                </TabList>
                <span className="gp-spacer" />
                {isMember && (
                  <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => setRaidEdit("new")}>Add RAID</Button>
                )}
              </div>
              {raidRows.length === 0 ? (
                <p className="gp-muted">
                  {raidFilter === "alerts" ? "No RAID alerts." : raidFilter === "closed" ? "No closed items." : "No RAID items."}
                </p>
              ) : (
                <ul className="gp-peek-list">
                  {raidRows.map((r) => {
                    const overdue = isOverdueRaid(r, today);
                    const alert = isRaidAlert(r, today);
                    return (
                      <li key={r.id} className={"gp-peek-item" + (alert ? " is-alert" : "") + (!isOpenRaid(r) ? " is-closed" : "")}>
                        <button type="button" className="gp-peek-itembtn" onClick={() => setRaidEdit(r)}>
                          <span className="gp-peek-itemtop">
                            <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : r.priority === Priority.Medium ? "is-warn" : "is-neutral")}>
                              {RAID_TYPE_LABEL[r.type ?? 100000000]}
                            </span>
                            <span className="gp-peek-itemname">{r.name}</span>
                            <span className={"gp-peek-itemmeta" + (overdue ? " is-bad" : "")}>
                              {r.due ? fmtDay(r.due, true) : RAID_STATUS_LABEL[r.status ?? 100000000]}
                            </span>
                          </span>
                          <span className="gp-peek-itemsub">
                            {[
                              r.assignee,
                              PRIORITY_LABEL[r.priority ?? 0] ? `${PRIORITY_LABEL[r.priority ?? 0]} priority` : undefined,
                              r.due ? RAID_STATUS_LABEL[r.status ?? 100000000] : undefined,
                              r.details
                            ].filter(Boolean).join(" · ")}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {tab === "spending" && (
            <div className="gp-peek-tab">
              <div className="gp-peek-meter">
                <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
                <dl className="gp-figs gp-figs-4">
                  <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
                  <div><dt><MeterKey kind="committed" health={b.health} />Committed</dt><dd>{money(b.committed)}</dd></div>
                  <div><dt><MeterKey kind="spent" health={b.health} />Spent</dt><dd>{money(b.spent)}</dd></div>
                  <div><dt>Left</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
                </dl>
              </div>
              <div className="gp-peek-bar">
                <TabList size="small" selectedValue={spendFilter} onTabSelect={(_, d) => setSpendFilter(d.value as SpendFilter)} aria-label="Spending filter">
                  <Tab value="all">All ({sCounts.all})</Tab>
                  <Tab value="awaiting">Awaiting ({sCounts.awaiting})</Tab>
                  <Tab value="approved">Approved ({sCounts.approved})</Tab>
                  {sCounts.returned > 0 && <Tab value="returned">Returned ({sCounts.returned})</Tab>}
                </TabList>
                <span className="gp-spacer" />
                {isMember && (
                  <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => setExpEdit("new")}>Request</Button>
                )}
              </div>
              {sRows.length === 0 ? (
                <p className="gp-muted">No spending requests in this view.</p>
              ) : (
                <ul className="gp-peek-list">
                  {sRows.map((e) => {
                    const st = stageOf(e);
                    const stale = st === "witheo" && isStale(e, today);
                    const acts = isAdmin ? approvalActions(e).filter((a) => a.key === "draft" || a.key === "approve" || a.key === "return") : [];
                    const logged = spentOf(e, data.expenseLines);
                    const canLog = isMember && canLogExpenses(e);
                    return (
                      <li key={e.id} className="gp-peek-item">
                        <div className="gp-peek-itemrow">
                          <button type="button" className="gp-peek-itembtn" onClick={() => setOpenReqId(e.id)}>
                            <span className="gp-peek-itemtop">
                              <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                              {stale && (
                                <Tooltip relationship="description" content={`Waiting ${waitingDays(e, today)} days`}>
                                  <Warning16Filled className="gp-record-flag" aria-label={`Waiting ${waitingDays(e, today)} days`} />
                                </Tooltip>
                              )}
                              <span className="gp-peek-itemname">{e.name}</span>
                              <span className="gp-peek-itemmeta gp-num">{money(e.amount ?? 0)}</span>
                            </span>
                            <span className="gp-peek-itemsub">
                              {[
                                e.reference,
                                category(e),
                                st === "approved" ? `${money(logged.spent)} spent` : undefined,
                                e.vendor
                              ].filter(Boolean).join(" · ")}
                            </span>
                          </button>
                          {(acts.length > 0 || canLog) && (
                            <div className="gp-peek-rowacts">
                              {acts.map((a) => (
                                <Button key={a.key} size="small"
                                  appearance={a.key === "return" ? "subtle" : a.key === acts[0].key ? "primary" : "secondary"}
                                  onClick={() => setDeciding({ expense: e, kind: a.key as "draft" | "approve" | "return" })}>
                                  {a.key === "draft" ? "Draft EO" : a.label}
                                </Button>
                              ))}
                              {canLog && (
                                <Button size="small" appearance="subtle" icon={<Add16Regular />}
                                  onClick={() => setLineEdit({ expense: e })}>
                                  Expense
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {tab === "team" && (
            <div className="gp-peek-tab">
              {isAdmin && (
                <div className="gp-peek-bar">
                  {ctx.users.length ? (
                    <>
                      <Dropdown size="small" aria-label="Person" placeholder="Add team member…"
                        value={ctx.users.find((u) => u.id === teamPick)?.name ?? ""}
                        selectedOptions={teamPick ? [teamPick] : []}
                        onOptionSelect={(_, d) => setTeamPick(d.optionValue)}>
                        {freeUsers.map((u) => (
                          <Option key={u.id} value={u.id} text={u.name}>{u.title ? `${u.name} · ${u.title}` : u.name}</Option>
                        ))}
                      </Dropdown>
                      <Button size="small" appearance="primary" icon={<Add16Regular />} disabled={!teamPick} onClick={() => {
                        const out = assignPerson(ctx.data, project.id, ctx.users.find((u) => u.id === teamPick), () => tempId("pm"));
                        if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
                        ctx.apply(out.summary[0], out);
                        setTeamPick(undefined);
                      }}>Add</Button>
                    </>
                  ) : <span className="gp-muted gp-small">Directory unavailable.</span>}
                </div>
              )}
              {team.length === 0 ? (
                <p className="gp-muted">No team members assigned yet.</p>
              ) : (
                <ul className="gp-peek-list">
                  {team.map((m) => (
                    <li key={m.id} className="gp-peek-item gp-peek-teamrow">
                      <span className="gp-peek-itemname">
                        {m.name}{isMe(m, ctx.me) && <span className="gp-pill is-info gp-ml">You</span>}
                        {!m.userId && <span className="gp-muted gp-small gp-ml">Not linked</span>}
                      </span>
                      {isAdmin && (
                        removingMember === m.id ? (
                          <span className="gp-inline-confirm">
                            <Button size="small" className="gp-btn-danger" onClick={() => { setRemovingMember(undefined); ctx.apply(`${m.name} removed`, unassign(m)); }}>Remove</Button>
                            <Button size="small" appearance="subtle" onClick={() => setRemovingMember(undefined)}>Keep</Button>
                          </span>
                        ) : (
                          <Button size="small" appearance="subtle" onClick={() => setRemovingMember(m.id)}>Remove</Button>
                        )
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </InspectorDrawer>

      {detailsOpen && (
        <ProjectDetailsForm ctx={ctx} project={project} onCancel={() => setDetailsOpen(false)}
          onDeleted={() => { setDetailsOpen(false); onClose(); }} />
      )}
      {addingPhase && (
        <AddPhaseForm ctx={ctx} project={project} onCancel={() => setAddingPhase(false)} />
      )}
      {savingTemplate && (
        <SaveTemplateDialog ctx={ctx} project={project} onCancel={() => setSavingTemplate(false)} />
      )}
      {confirm && (
        <ConfirmDialog title={confirm.title} body={confirm.body} action={confirm.action}
          onCancel={() => setConfirm(undefined)} onConfirm={() => { const fn = confirm.run; setConfirm(undefined); fn(); }} />
      )}
      {openReq && (
        <RequestPanel ctx={ctx} view={view} e={openReq} onClose={() => setOpenReqId(undefined)}
          onDecide={(kind) => setDeciding({ expense: openReq, kind })}
          onEdit={() => { setOpenReqId(undefined); setExpEdit(openReq); }}
          onLog={(line) => setLineEdit({ expense: openReq, line })} />
      )}
      {deciding && (
        <DecisionDialogs ctx={ctx} view={view} d={deciding} budget={b} onClose={() => setDeciding(undefined)} />
      )}
      {raidEdit && (
        <RaidForm item={raidEdit === "new" ? undefined : raidEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setRaidEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setRaidEdit(undefined); } })} />
      )}
      {expEdit && (
        <ExpenseForm expense={expEdit === "new" ? undefined : expEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={b.remaining - b.inApproval} refFor={(fy) => nextReference(project, fy, data.expenses)}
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

/** Compact Plan tab inside the Project Drawer: variance strip, admin actions (Add phase, Baseline, Template),
 *  and clickable phase + gate rows positioned around the Gallery Amethyst public run. */
function PeekPlanTab({ ctx, programme, isAdmin, based, onAddPhase, onBaseline, onUnbaseline, onSaveTemplate }: {
  ctx: Ctx; programme: Programme; isAdmin: boolean; based: boolean;
  onAddPhase(): void; onBaseline(): void; onUnbaseline(): void; onSaveTemplate(): void;
}) {
  const pr = programme.project;
  const permanent = pr.type === ProjectType.Permanent;
  const sv = scheduleVariance(programme);
  const { ready, days: risk } = openingGap(programme);
  const floatText = sv.floatDays === undefined ? undefined
    : sv.floatDays < 0 ? <span className="gp-rel is-overdue">{-sv.floatDays}d behind opening</span>
      : sv.floatDays === 0 ? "0d buffer"
        : `${sv.floatDays}d buffer`;
  const baseText = sv.maxBaselineSlip === undefined ? undefined
    : sv.maxBaselineSlip > 0 ? <span className="gp-rel is-overdue">+{sv.maxBaselineSlip}d behind baseline</span>
      : sv.maxBaselineSlip < 0 ? `${-sv.maxBaselineSlip}d ahead of baseline`
        : "On baseline";

  const beforePhases = programme.phases.filter((pl) => !afterOpening(pr.opening, pl));
  const afterPhases = programme.phases.filter((pl) => afterOpening(pr.opening, pl));

  const renderPhase = (pl: PhasePlan) => {
    const g = pl.gate, a = pl.assessment;
    const msDone = pl.milestones.filter((m) => m.done).length;
    const isNow = pl === programme.currentGate;
    const done = pl.phase.status === RecordStatus.Complete || !!a?.open;
    const t = g && a ? gateTiming(pl, ctx.today, programme) : undefined;
    return (
      <li key={pl.phase.id} className={"gp-peek-phase" + (isNow ? " is-now" : done ? " is-done" : pl.locked ? " is-locked" : "")}>
        <button type="button" className="gp-peek-phasebtn" onClick={() => ctx.open({ type: "phase", id: pl.phase.id })}>
          <span className={"gp-peek-phasebar " + phaseHue(pl)} aria-hidden="true" />
          <span className="gp-peek-phasemain">
            <span className="gp-peek-phasename">
              {pl.locked && <LockClosed12Regular className="gp-flow-lock" aria-label="Locked" />}
              {pl.phase.name}
              {!pl.locked && isNow && <span className="gp-flow-tag is-now">Current</span>}
            </span>
            <span className="gp-peek-itemsub">
              {fmtRange(pl.forecastStart, pl.forecastEnd)}
              {pl.slip > 0 && !a?.open && <span className="gp-phaserow-late"> · +{pl.slip}d</span>}
              {pl.milestones.length > 0 && ` · ${msDone}/${pl.milestones.length} milestones`}
            </span>
          </span>
        </button>
        {g && a && (
          <Tooltip content={`${gateName(g)} · ${GATE_STATE_LABEL[a.state]}${t?.short ? ` · ${t.short}` : ""}`} relationship="label">
            <button type="button" className={"gp-peek-gatebtn is-" + a.state}
              onClick={() => ctx.open({ type: "gate", id: g.id })}>
              <GateMark state={a.state} readiness={a.readiness} size={15} locked={pl.locked} />
              <span>{g.label || gateName(g)}</span>
            </button>
          </Tooltip>
        )}
      </li>
    );
  };

  return (
    <div className="gp-peek-tab">
      <div className="gp-peek-bar">
        <EssenceLine items={[
          { label: "Opening buffer", value: floatText },
          { label: "Baseline", value: baseText },
          { label: "Slipped", value: sv.slippedPhases > 0 ? <span className="gp-rel is-due-soon">{sv.slippedPhases}</span> : undefined }
        ]} />
        <span className="gp-spacer" />
        {isAdmin && (
          <div className="gp-peek-rowacts">
            <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={onAddPhase}>Phase</Button>
            <Menu positioning="below-end">
              <MenuTrigger disableButtonEnhancement>
                <Tooltip content="Plan actions" relationship="label">
                  <Button size="small" appearance="subtle" icon={<MoreHorizontal20Regular />} />
                </Tooltip>
              </MenuTrigger>
              <MenuPopover><MenuList>
                <MenuItem onClick={onBaseline}>{based ? "Reset baseline" : "Set baseline"}</MenuItem>
                {based && <MenuItem onClick={onUnbaseline}>Remove baseline</MenuItem>}
                <MenuDivider />
                <MenuItem onClick={onSaveTemplate}>Save as template…</MenuItem>
              </MenuList></MenuPopover>
            </Menu>
          </div>
        )}
      </div>

      {programme.phases.length === 0 ? (
        <p className="gp-muted">No phases planned yet.</p>
      ) : (
        <ol className="gp-peek-phases">
          {beforePhases.map(renderPhase)}
          {pr.opening && (
            <li className={"gp-peek-phase is-run" + (risk > 0 ? " is-risk" : "")}>
              <div className="gp-peek-phasebtn">
                <span className="gp-peek-phasebar is-run" aria-hidden="true" />
                <span className="gp-peek-phasemain">
                  <span className="gp-peek-phasename">
                    {permanent ? "Opens to public" : "Public run"}
                    {risk > 0 && <span className="gp-flow-tag is-risk">{risk}d late</span>}
                  </span>
                  <span className="gp-peek-itemsub">
                    {permanent ? fmtDay(pr.opening, true) : pr.closing ? fmtRange(pr.opening, pr.closing) : `${fmtDay(pr.opening, true)} – TBC`}
                    {risk > 0 && ready ? ` · forecast ready ${fmtDay(ready, true)}` : ""}
                  </span>
                </span>
              </div>
            </li>
          )}
          {afterPhases.map(renderPhase)}
        </ol>
      )}
    </div>
  );
}
