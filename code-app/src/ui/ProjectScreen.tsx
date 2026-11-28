/** A project: where its gallery stands in the stage-gates, its budget and requests, its RAID log. */
import { scheduleHealth } from "../domain/portfolio.ts";
import {
  Breadcrumb, BreadcrumbButton, BreadcrumbDivider, BreadcrumbItem,
  Button, Dropdown, Input, Link, MessageBar, MessageBarBody, Option, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add20Regular, ArrowLeft20Regular, ChevronRight20Regular, Edit20Regular, Folder20Regular, GanttChart20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  PRIORITY_LABEL, Priority, PROJECT_TYPE_LABEL, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RECORD_STATUS_LABEL, RaidStatus, RaidType
} from "../domain/choices.ts";
import { fmtDay, fmtRange, relDays, daysBetween } from "../domain/dates.ts";
import {
  isAwaiting, isOpenRaid, nextReference, isRaidAlert, isOverdueRaid, projectView, saveRaid, spentOf, stageOf, STAGE_LABEL,
  type ProjectView
} from "../domain/project.ts";
import { tempId } from "../data/store.ts";
import { gateName, gateTiming, indexPortfolio, openingGap, planProject } from "../domain/stageGate.ts";
import type { Expense, ISODay, RaidItem } from "../domain/types.ts";
import type { PhasePlan, Programme } from "../domain/stageGate.ts";
import { BudgetMeter, FindBox, HealthPill, MeterKey, PanelTitle, SaveErrorBar, ShowAll, UndoLink, formatSyncTime, money, useShowAll } from "./bits.tsx";
import { LiveAddRow, LiveEditActions, LiveNoteRow, LiveRowActions, useLiveGrid } from "./LiveGrid.tsx";
import { QUEUE_PAGE, SEARCH_FROM, TABLE_PAGE, matchesSearch, pageOf } from "../domain/list.ts";
import { saveText, type Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { ProjectTab } from "./route.ts";
import { PlanTab } from "./PlanTab.tsx";
import { SpendingTab, type LineEdit } from "./SpendingTab.tsx";
import { TeamTab } from "./TeamTab.tsx";
import { teamOf } from "../domain/access.ts";
import { ProjectDetailsForm } from "./setupForms.tsx";



/** Full-page Project workspace: Breadcrumb navigation, Opening Countdown, Next Gate bar, and full-width tabs. */
export function ProjectWorkspace({ ctx, id, tab, item, from, onBack }: {
  ctx: Ctx; id: string; tab: ProjectTab; item?: string; from: "roadmap" | "portfolio" | "assignments"; onBack(): void;
}) {
  const { data } = ctx;
  const project = data.projects.find((p) => p.id === id);
  const gallery = project && data.galleries.find((g) => g.id === project.galleryId);
  const site = gallery && data.locations.find((l) => l.id === gallery.locationId);
  const backLabel = from === "assignments" ? "Assignments" : from === "portfolio" ? "Portfolio" : "Roadmap";
  return (
    <div className="gp-page gp-page-wide gp-project-page">
      <div className="gp-project-topbar">
        <div className="gp-project-crumbs">
          <Tooltip content={`Back to ${backLabel}`} relationship="label">
            <Button appearance="subtle" size="small" icon={<ArrowLeft20Regular />} onClick={onBack} />
          </Tooltip>
          <Breadcrumb aria-label="Breadcrumb" size="small">
            <BreadcrumbItem>
              <BreadcrumbButton onClick={onBack}>{backLabel}</BreadcrumbButton>
            </BreadcrumbItem>
            {site && (
              <>
                <BreadcrumbDivider />
                <BreadcrumbItem>
                  <BreadcrumbButton onClick={() => ctx.go({ view: "roadmap", filter: { site: site.id } })}>{site.name}</BreadcrumbButton>
                </BreadcrumbItem>
              </>
            )}
            {gallery && (
              <>
                <BreadcrumbDivider />
                <BreadcrumbItem>
                  <BreadcrumbButton onClick={() => ctx.open({ type: "gallery", id: gallery.id })}>{gallery.name}</BreadcrumbButton>
                </BreadcrumbItem>
              </>
            )}
            <BreadcrumbDivider />
            <BreadcrumbItem>
              <BreadcrumbButton current>{project?.name ?? "Project"}</BreadcrumbButton>
            </BreadcrumbItem>
          </Breadcrumb>
        </div>
        {project && (
          <div className="gp-project-topactions">
            <Button appearance="subtle" size="small" icon={<GanttChart20Regular />} onClick={() => ctx.showOnRoadmap({ type: "project", id: project.id })}>
              Show on roadmap
            </Button>
          </div>
        )}
      </div>
      {project && (
        <header className="gp-project-hero">
          <div className="gp-project-titleblock">
            <span className="gp-project-type">{PROJECT_TYPE_LABEL[project.type ?? ProjectType.Traveller] ?? "Project"}</span>
            <h1 className="gp-page-title">{project.name}</h1>
          </div>
        </header>
      )}
      <ProjectBody ctx={ctx} id={id} tab={tab} item={item} />
      <footer className="gp-page-foot">
        <span>{saveText(ctx.save) || (formatSyncTime(ctx.lastLoadedAt) ? `Updated ${formatSyncTime(ctx.lastLoadedAt)}` : "")}</span>
        <UndoLink ctx={ctx} />
      </footer>
    </div>
  );
}

/** A project's content: where it stands, then its tabs. */
export function ProjectBody({ ctx, id, tab, item }: { ctx: Ctx; id: string; tab: ProjectTab; item?: string }) {
  const { data, today } = ctx;
  const project = data.projects.find((p) => p.id === id);
  const view = useMemo(() => project && projectView(data, project, today), [data, project, today]);
  const gallery = project && data.galleries.find((g) => g.id === project.galleryId);
  const programme = useMemo(() => project && planProject(project, indexPortfolio(data), today), [data, project, today]);
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  // A link to one RAID item opens it over its tab (a linked spending request is opened by the Spending tab).
  useEffect(() => {
    if (!item) return;
    if (tab === "raid") { const r = data.raidItems.find((x) => x.id === item); if (r) setRaidEdit(r); }
  }, [item, tab]);

  if (!project || !view || !gallery || !programme) {
    return <MessageBar intent="warning"><MessageBarBody>This project isn't in the portfolio any more.</MessageBarBody></MessageBar>;
  }
  const setTab = (t: ProjectTab) => ctx.open({ type: "project", id, tab: t });
  const cg = programme.currentGate;
  const awaiting = view.expenses.filter(isAwaiting).length;

  return (
    <div className="gp-project">
      <div className="gp-project-head">
        <OpeningCountdown programme={programme} today={today} />
        <p className="gp-page-meta">
          {project.start || programme?.start ? fmtRange(project.start ?? programme?.start, project.end ?? programme?.end) : "No dates yet"} · {RECORD_STATUS_LABEL[project.status ?? 0] ?? "No status"} · {project.progress ?? 0}%
          {project.opening && !countsDown(programme.project, today) && <> · {project.type === ProjectType.Permanent ? `Opens ${fmtDay(project.opening)}`
            : project.closing && project.closing >= project.opening ? `Run ${fmtRange(project.opening, project.closing)}` : `Opens ${fmtDay(project.opening)}`}</>}
          {view.late && <span className="gp-rel is-overdue"> · past its end date</span>}
        </p>
        <div className="gp-page-pills">
          <HealthPill health={scheduleHealth(view.schedule, programme)} label="Schedule" />
          <HealthPill health={view.budget.health} label="Budget" />
          {project.libraryUrl && (
            <Button as="a" href={project.libraryUrl} target="_blank" rel="noopener noreferrer" icon={<Folder20Regular />}>Files</Button>
          )}
          {ctx.can("admin") && <Button icon={<Edit20Regular />} onClick={() => setDetailsOpen(true)}>Edit project</Button>}
        </div>
      </div>

      {cg?.gate && cg.assessment && (
        (() => {
          const a = cg.assessment!;
          const t = gateTiming(cg, today, programme)!;
          const name = gateName(cg.gate!);
          // "Design development gate" already names its phase; only a differently named gate needs the phase beside it.
          const sub = [
            name.toLowerCase().startsWith(cg.phase.name.toLowerCase()) ? "" : cg.phase.name,
            t.date ? `${t.dateLabel.toLowerCase()} ${fmtDay(t.date, true)}` : "",
          ].filter(Boolean).join(" · ");
          return (
            <button className={"gp-stagebar is-" + a.state} onClick={() => ctx.open({ type: "gate", id: cg.gate!.id })}>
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
        })()
      )}

      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as ProjectTab)} className="gp-page-tabs">
        <Tab value="overview">Overview</Tab>
        <Tab value="plan">Plan <span className="gp-tabcount">{programme.phases.length}</span></Tab>
        <Tab value="raid">RAID <span className="gp-tabcount">{view.counts.open}</span></Tab>
        <Tab value="spending">Spending {awaiting > 0 && <span className="gp-tabcount is-due">{awaiting}</span>}</Tab>
        <Tab value="team">Team <span className="gp-tabcount">{teamOf(data, project.id).length}</span></Tab>
      </TabList>

      <SaveErrorBar ctx={ctx} />

      <div className="gp-project-tab">
        {tab === "overview" && <Overview ctx={ctx} view={view} setTab={setTab} onRaid={setRaidEdit} programme={programme} />}
        {tab === "plan" && <PlanTab ctx={ctx} project={project} programme={programme} />}
        {/* The table tabs have no visible heading; this one lets heading navigation land on them. */}
        {(tab === "raid" || tab === "spending" || tab === "team") && <h3 className="gp-sr-only">{tab === "raid" ? "RAID" : tab === "spending" ? "Spending" : "Team"}</h3>}
        {tab === "raid" && <RaidTab ctx={ctx} view={view} onEdit={setRaidEdit} />}
        {tab === "team" && <TeamTab ctx={ctx} project={project} />}
        {tab === "spending" && <SpendingTab ctx={ctx} view={view} item={item} onEdit={setExpEdit} onLog={setLineEdit} />}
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
    </div>
  );
}

/* --------------------------------------------------------------- overview */

function Overview({ ctx, view, setTab, onRaid, programme }: {
  ctx: Ctx; view: ProjectView; setTab(t: ProjectTab): void; onRaid(r: RaidItem): void; programme: Programme;
}) {
  const { today } = ctx;
  const b = view.budget;
  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = view.expenses.filter(isAwaiting);
  return (
    <div className="gp-cards gp-cards-ov">
      <section className="gp-panel gp-panel-wide">
        <header><PanelTitle level={3} onClick={() => setTab("plan")}>Phases</PanelTitle></header>
        <StageSteps ctx={ctx} programme={programme} />
      </section>

      {/* What to act on comes straight after where the project stands. */}
      <section className="gp-panel gp-panel-wide">
        <header><h3>Needs attention</h3><span className="gp-count">{alerts.length + waiting.length + (view.late ? 1 : 0)}</span></header>
        {!alerts.length && !waiting.length && !view.late && <p className="gp-muted">All clear.</p>}
        <ul className="gp-attn">
          {view.late && <li><span className="gp-pill is-bad">Late</span><span>Past its end date ({fmtDay(view.project.end)})</span></li>}
          {alerts.slice(0, QUEUE_PAGE).map((r) => (
            <li key={r.id}><span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>{RAID_TYPE_LABEL[r.type ?? 100000000]}</span>
              <button className="gp-link-btn" onClick={() => onRaid(r)}>{r.name}</button>
              <span className="gp-muted">{isOverdueRaid(r, today) ? relDays(daysBetween(today, r.due!)) : PRIORITY_LABEL[r.priority ?? 0] + " priority"}</span></li>
          ))}
          {waiting.slice(0, QUEUE_PAGE).map((e) => (
            <li key={e.id}><span className="gp-pill is-neutral">{STAGE_LABEL[stageOf(e)]}</span>
              <button className="gp-link-btn" onClick={() => ctx.open({ type: "project", id: e.projectId, tab: "spending", item: e.id })}>{e.name}</button>
              <span className="gp-muted">{money(e.amount ?? 0)}</span></li>
          ))}
        </ul>
        {(alerts.length > QUEUE_PAGE || waiting.length > QUEUE_PAGE) && (
          <p className="gp-attn-more">
            {alerts.length > QUEUE_PAGE && <Link as="button" onClick={() => setTab("raid")}>{alerts.length - QUEUE_PAGE} more RAID alerts</Link>}
            {waiting.length > QUEUE_PAGE && <Link as="button" onClick={() => setTab("spending")}>{waiting.length - QUEUE_PAGE} more awaiting approval</Link>}
          </p>
        )}
      </section>

      {/* The header's Schedule and Budget pills carry health; each card's title opens its tab. */}
      <section className="gp-panel">
        <header><PanelTitle level={3} onClick={() => setTab("spending")}>Budget</PanelTitle></header>
        {b.budget > 0 ? (
          <>
            <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
            <dl className="gp-figs gp-figs-5">
              <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
              <div><dt><MeterKey kind="committed" health={b.health} />Committed</dt><dd>{money(b.committed)}</dd></div>
              <div><dt><MeterKey kind="pending" />In approval</dt><dd>{money(b.inApproval)}</dd></div>
              <div><dt><MeterKey kind="spent" health={b.health} />Spent</dt><dd>{money(b.spent)}</dd></div>
              <div><dt>Remaining</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
            </dl>
          </>
        ) : <p className="gp-muted">No budget.</p>}
      </section>

      <section className="gp-panel">
        <header><PanelTitle level={3} onClick={() => setTab("raid")}>RAID</PanelTitle></header>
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
function OpeningCountdown({ programme, today }: { programme: Programme; today: string }) {
  const pr = programme.project;
  if (!pr.opening) return null;
  const permanent = pr.type === ProjectType.Permanent;
  const toOpen = daysBetween(today, pr.opening);
  const { ready, days: risk } = openingGap(programme);
  if (toOpen > 0) {
    return (
      <p className={"gp-countdown" + (risk > 0 ? " is-risk" : "")}>
        <span className="gp-countdown-num">{toOpen}</span>
        <span className="gp-countdown-label">
          <b>{toOpen === 1 ? "day" : "days"} to opening</b>
          <span>{!permanent && pr.closing && pr.closing >= pr.opening ? `Run ${fmtRange(pr.opening, pr.closing)}` : fmtDay(pr.opening)}{risk > 0 && <span className="gp-countdown-risk"> · ready {fmtDay(ready!, true)}</span>}</span>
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
      <span className="gp-countdown-label"><b>{toClose === 1 ? "day" : "days"} left in the run</b><span>Run {fmtRange(pr.opening, pr.closing)}</span></span>
    </p>
  );
}

/** One row per phase, in date order with the public run in its place: the phase, when it runs, and where its gate
 *  stands. A row opens the gate (the phase links from there), or the phase when it has none. */
function StageSteps({ ctx, programme }: { ctx: Ctx; programme: Programme }) {
  const pr = programme.project;
  const permanent = pr.type === ProjectType.Permanent;
  if (!programme.phases.length) return <p className="gp-muted">No phases yet.</p>;
  const after = (pl: PhasePlan) => afterOpening(pr.opening, pl);
  const { ready, days: risk } = openingGap(programme);
  const row = (pl: PhasePlan) => {
    const g = pl.gate, a = pl.assessment;
    // "Design development gate" only repeats its phase; a differently named gate is worth saying.
    const named = g && !gateName(g).toLowerCase().startsWith(pl.phase.name.toLowerCase()) ? gateName(g) : undefined;
    return (
      <li key={pl.phase.id} className={(pl === programme.currentGate ? "is-now" : pl.locked ? "is-locked" : "") + (a ? " is-" + a.state : "")}>
        <button className="gp-phaserow" onClick={() => ctx.open(g ? { type: "gate", id: g.id } : { type: "phase", id: pl.phase.id })}>
          <span className="gp-phaserow-mark">
            {g && a ? <GateMark state={a.state} readiness={a.readiness} size={18} locked={pl.locked} /> : null}
          </span>
          <span className="gp-phaserow-name"><b>{pl.phase.name}</b>{named && <span>{named}</span>}</span>
          <span className="gp-phaserow-when">{fmtRange(pl.forecastStart, pl.forecastEnd)}{pl.slip && !a?.open ? <span className="gp-phaserow-late"> · late</span> : null}</span>
          <span className="gp-phaserow-state">{g && a ? gateStatus(pl, ctx.today, programme) : "No gate"}</span>
        </button>
      </li>
    );
  };
  return (
    <ol className="gp-phaselist">
      {programme.phases.filter((pl) => !after(pl)).map(row)}
      {pr.opening && (
        <li className={"is-run" + (risk ? " is-risk" : "")}>
          <div className="gp-phaserow">
            <span className="gp-phaserow-mark"><span className="gp-run-swatch" /></span>
            <span className="gp-phaserow-name"><b>{permanent ? "Opens to public" : "Open to public"}</b></span>
            <span className="gp-phaserow-when">{permanent ? fmtDay(pr.opening, true) : pr.closing ? fmtRange(pr.opening, pr.closing) : `${fmtDay(pr.opening, true)} – TBC`}</span>
            <span className="gp-phaserow-state">{risk > 0 ? `Ready ${fmtDay(ready!, true)} · ${risk} ${risk === 1 ? "day" : "days"} late` : permanent ? "Permanent" : ""}</span>
          </div>
        </li>
      )}
      {programme.phases.filter(after).map(row)}
    </ol>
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

function RaidTab({ ctx, view, onEdit }: { ctx: Ctx; view: ProjectView; onEdit(r: RaidItem | "new"): void }) {
  const { today } = ctx;
  const canEdit = ctx.can("member", view.project.id);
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
    label: (_, r) => (r ? "RAID item updated" : "RAID item added")
  });

  const renderEditCells = (d: RaidDraft, cancelFocus?: () => void) => (
    <>
      <TableCell className="gp-col-type">
        <Dropdown size="small" className="gp-lg-select" aria-label="Type" value={RAID_TYPE_LABEL[d.type] ?? ""}
          selectedOptions={[String(d.type)]} onOptionSelect={(_, x) => x.optionValue && grid.patch({ type: Number(x.optionValue) })}>
          {Object.entries(RAID_TYPE_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
        </Dropdown>
      </TableCell>
      <TableCell>
        <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Item title" placeholder="Risk, assumption, issue or decision…"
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
        <TabList size="small" selectedValue={filter} onTabSelect={(_, d) => setFilter(d.value as RaidFilter)} aria-label="Filter">
          <Tab value="open">Open ({view.counts.open})</Tab>
          <Tab value="alerts">Alerts ({view.counts.alerts})</Tab>
          <Tab value="closed">Closed ({view.raid.length - view.counts.open})</Tab>
          <Tab value="all">All</Tab>
        </TabList>
        <span className="gp-spacer" />
        {(view.raid.length > SEARCH_FROM || search) && <FindBox label="Find an item" value={search} onChange={setSearch} />}
        {canEdit && (
          <Button appearance="primary" size="small" icon={<Add20Regular />} onClick={() => grid.open()}>Add item</Button>
        )}
      </div>
      <div className="gp-lg-wrap">
        <Table size="small" aria-label="RAID log" className="gp-table gp-lg-table">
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
                    + (canEdit ? " is-editable" : "") + (editing ? " is-editing" : "") + (grid.savedId === r.id ? " is-saved" : "")}
                  onClick={() => { if (canEdit && !grid.edit) grid.open(r); }}
                  onKeyDown={(e) => (editing ? grid.onEditKey(e, () => grid.focusRow(i)) : grid.onRowKey(e, i, r))}
                  onFocus={() => grid.setAnchor(i)}
                  aria-label={`${RAID_TYPE_LABEL[r.type ?? 100000000]}: ${r.name}${alert ? ", alert" : ""}`}>
                  {editing ? renderEditCells(grid.edit!.draft, () => grid.focusRow(i)) : (
                    <>
                      <TableCell>{RAID_TYPE_LABEL[r.type ?? 100000000]}</TableCell>
                      <TableCell>
                        <span className="gp-cell-main">{r.name}</span>
                        {r.details && <span className="gp-cell-sub">{r.details}</span>}
                      </TableCell>
                      <TableCell>{r.assignee ? <span className="gp-assignee">{r.assignee}</span> : <span className="gp-muted">—</span>}</TableCell>
                      <TableCell><span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : r.priority === Priority.Medium ? "is-warn" : "is-neutral")}>{PRIORITY_LABEL[r.priority ?? 0] ?? "—"}</span></TableCell>
                      <TableCell>{RAID_STATUS_LABEL[r.status ?? RaidStatus.Open]}</TableCell>
                      <TableCell className={isOverdueRaid(r, today) ? "gp-cell-bad" : undefined}>{r.due ? fmtDay(r.due, true) : <span className="gp-muted">—</span>}</TableCell>
                      <LiveRowActions onFormEdit={canEdit ? () => onEdit(r) : undefined} formLabel={`Open ${r.name} details`} />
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
              <LiveAddRow label="Add RAID item" colSpan={7} btnRef={grid.addBtnRef} onAdd={() => grid.open()} />
            )}
          </TableBody>
        </Table>
      </div>
      {!rows.length && !grid.edit && <p className="gp-empty">{search ? "Nothing matches." : filter === "alerts" ? "No alerts." : "Nothing here."}</p>}
      <ShowAll more={more} total={rows.length} onShow={onShowAll} />
    </section>
  );
}
