/** A project: where its gallery stands in the stage-gates, its budget and requests, its RAID log. */
import {
  Button, Link, MessageBar, MessageBarBody, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow
} from "@fluentui/react-components";
import { Add20Regular, ChevronRight20Regular, Edit20Regular, Folder20Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import {
  PRIORITY_LABEL, Priority, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RECORD_STATUS_LABEL, RaidStatus
} from "../domain/choices.ts";
import { fmtDay, fmtRange, relDays, daysBetween } from "../domain/dates.ts";
import {
  isAwaiting, isOpenRaid, nextReference, isRaidAlert, isOverdueRaid, projectView, spentOf, stageOf, STAGE_LABEL,
  type ProjectView
} from "../domain/project.ts";
import { gateName, gateTiming, indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import type { PhasePlan, Programme } from "../domain/stageGate.ts";
import { BudgetMeter, FindBox, HealthPill, MeterKey, PanelTitle, ShowAll, gateTitle, money, rowActivate, useShowAll } from "./bits.tsx";
import { QUEUE_PAGE, SEARCH_FROM, TABLE_PAGE, matchesSearch, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { ProjectTab } from "./route.ts";
import { PlanTab } from "./PlanTab.tsx";
import { SpendingTab, type LineEdit } from "./SpendingTab.tsx";
import { TeamTab } from "./TeamTab.tsx";
import { teamOf } from "../domain/access.ts";
import { ProjectDetailsForm } from "./setupForms.tsx";



/** A project, as the record modal shows it: where it stands, then its tabs. Opened from the roadmap or the portfolio,
 *  it sits over the screen you were on; closing it puts you back there. */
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
  // A link to one RAID item or spending request (from Assignments) opens it over its tab.
  useEffect(() => {
    if (!item) return;
    if (tab === "raid") { const r = data.raidItems.find((x) => x.id === item); if (r) setRaidEdit(r); }
    if (tab === "spending") { const e = data.expenses.find((x) => x.id === item); if (e) setExpEdit(e); }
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
        <p className="gp-page-meta">
          {project.start || programme?.start ? fmtRange(project.start ?? programme?.start, project.end ?? programme?.end) : "No dates yet"} · {RECORD_STATUS_LABEL[project.status ?? 0] ?? "No status"} · {project.progress ?? 0}%
          {project.opening && <> · {project.type === ProjectType.Permanent ? `Opens ${fmtDay(project.opening)}`
            : project.closing && project.closing >= project.opening ? `Run ${fmtRange(project.opening, project.closing)}` : `Opens ${fmtDay(project.opening)}`}</>}
          {view.late && <span className="gp-rel is-overdue"> · past its end date</span>}
        </p>
        <div className="gp-page-pills">
          <HealthPill health={view.schedule} label="Schedule" />
          <HealthPill health={view.budget.health} label="Budget" />
          {project.libraryUrl && (
            <Button as="a" href={project.libraryUrl} target="_blank" rel="noopener noreferrer" icon={<Folder20Regular />}
              title="Open the project's SharePoint library in a new tab">Files</Button>
          )}
          {ctx.can("admin") && <Button icon={<Edit20Regular />} onClick={() => setDetailsOpen(true)}>Edit details</Button>}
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

      {ctx.save.kind === "error" && <MessageBar intent="error"><MessageBarBody>{ctx.save.message}. The change was undone.</MessageBarBody></MessageBar>}

      <div className="gp-project-tab">
        {tab === "overview" && <Overview ctx={ctx} view={view} setTab={setTab} onRaid={setRaidEdit} programme={programme} />}
        {tab === "plan" && <PlanTab ctx={ctx} project={project} programme={programme} />}
        {/* The table tabs have no visible heading; this one lets heading navigation land on them. */}
        {(tab === "raid" || tab === "spending" || tab === "team") && <h3 className="gp-sr-only">{tab === "raid" ? "RAID" : tab === "spending" ? "Spending" : "Team"}</h3>}
        {tab === "raid" && <RaidTab ctx={ctx} view={view} onEdit={setRaidEdit} />}
        {tab === "team" && <TeamTab ctx={ctx} project={project} />}
        {tab === "spending" && <SpendingTab ctx={ctx} view={view} onEdit={setExpEdit} onLog={setLineEdit} />}
      </div>

      {detailsOpen && (
        <ProjectDetailsForm ctx={ctx} project={project} onCancel={() => setDetailsOpen(false)}
          onDeleted={() => { setDetailsOpen(false); ctx.open(undefined); }} />
      )}
      {raidEdit && (
        <RaidForm item={raidEdit === "new" ? undefined : raidEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setRaidEdit(undefined)}
          onSave={(l, c) => { ctx.apply(l, c, "member"); setRaidEdit(undefined); }} />
      )}
      {expEdit && (
        <ExpenseForm expense={expEdit === "new" ? undefined : expEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={view.budget.remaining - view.budget.inApproval} refFor={(fy) => nextReference(project, fy, data.expenses)}
          onCancel={() => setExpEdit(undefined)} onSave={(l, c) => { ctx.apply(l, c, "member"); setExpEdit(undefined); }} />
      )}
      {lineEdit && (
        <ExpenseLineForm expense={lineEdit.expense} line={lineEdit.line} today={today} users={ctx.users} me={ctx.user}
          committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)} onSave={(l, c) => { ctx.apply(l, c, "member"); setLineEdit(undefined); }} />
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
    <div className="gp-cards">
      <section className="gp-panel gp-panel-wide">
        <header><PanelTitle level={3} onClick={() => setTab("plan")}>Stage gates</PanelTitle></header>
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
            <dl className="gp-figs">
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

/** Every phase and the gate that closes it, in order, then the public run: each opens in the modal. */
function StageSteps({ ctx, programme }: { ctx: Ctx; programme: Programme }) {
  const pr = programme.project;
  const permanent = pr.type === ProjectType.Permanent;
  if (!programme.phases.length) return <p className="gp-muted">No phases yet.</p>;
  // In date order: the public run sits between the work before opening and the deinstall after it.
  const after = (pl: PhasePlan) => !!pr.opening && !!pl.forecastStart && pl.forecastStart >= pr.opening;
  // The opening is at risk when the last gate before it is forecast to pass after opening day: the run says so.
  const lastGate = [...programme.phases].filter((pl) => !after(pl) && pl.gate && !pl.assessment?.open).pop();
  const ready = lastGate?.gateForecast;
  const risk = !!pr.opening && !!ready && ready > pr.opening ? daysBetween(pr.opening, ready) : 0;
  const step = (pl: PhasePlan) => (
        <li key={pl.phase.id} className={(pl.assessment?.open ? "is-done" : pl.locked ? "is-locked" : "is-current") + (pl === programme.currentGate ? " is-now" : "")}>
          <button className="gp-step-phase" onClick={() => ctx.open({ type: "phase", id: pl.phase.id })}>
            <span className="gp-step-num" aria-hidden="true" />
            <span><b>{pl.phase.name}</b><span className="gp-muted">{fmtRange(pl.forecastStart, pl.forecastEnd)}{pl.slip ? " · late" : ""}</span></span>
            {pl.locked && <LockClosed16Regular className="gp-lock" aria-label="Locked" />}
          </button>
          {pl.gate && pl.assessment ? (
            <button className="gp-step-gate" onClick={() => ctx.open({ type: "gate", id: pl.gate!.id })}>
              <GateMark state={pl.assessment.state} readiness={pl.assessment.readiness} size={16} locked={pl.locked} />
              <span><b>{gateTitle(pl.gate)}</b>
                {/* The current gate's state and timing are in the bar above the tabs. */}
                {pl !== programme.currentGate && <span className="gp-muted">{GATE_STATE_LABEL[pl.assessment.state]} · {gateTiming(pl, ctx.today, programme)!.short}</span>}</span>
            </button>
          ) : <span />}
        </li>
  );
  return (
    <ol className="gp-stepper gp-stepper-wide">
      {programme.phases.filter((pl) => !after(pl)).map(step)}
      {pr.opening && (
        <li className={"is-run" + (risk ? " is-risk" : "")}>
          <span className="gp-step-phase"><span className="gp-step-num gp-run-swatch" />
            <span><b>{permanent ? "Opens to public" : "Open to public"}</b>
              <span className="gp-muted">{permanent ? `${fmtDay(pr.opening)} · permanent` : pr.closing ? fmtRange(pr.opening, pr.closing) : `${fmtDay(pr.opening, true)} – closing to confirm`}</span>
              {risk > 0 && <span className="gp-step-risk">Ready {fmtDay(ready!, true)} · {risk} {risk === 1 ? "day" : "days"} after opening</span>}</span>
          </span>
        </li>
      )}
      {programme.phases.filter(after).map(step)}
    </ol>
  );
}

/* -------------------------------------------------------------------- RAID */

type RaidFilter = "open" | "alerts" | "closed" | "all";

function RaidTab({ ctx, view, onEdit }: { ctx: Ctx; view: ProjectView; onEdit(r: RaidItem | "new"): void }) {
  const { today } = ctx;
  const [filter, setFilter] = useState<RaidFilter>("open");
  const [search, setSearch] = useState("");
  const rows = view.raid
    .filter((r) => filter === "all" ? true : filter === "closed" ? !isOpenRaid(r) : filter === "alerts" ? isRaidAlert(r, today) : isOpenRaid(r))
    .filter((r) => matchesSearch(search, [r.name, r.details, r.assignee, RAID_TYPE_LABEL[r.type ?? 100000000]]));
  const [showAll, onShowAll] = useShowAll(filter, search);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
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
        <Button appearance="primary" icon={<Add20Regular />} onClick={() => onEdit("new")} disabled={!ctx.can("member", view.project.id)}>New item</Button>
      </div>
      <Table size="small" aria-label="RAID log" className="gp-table">
        <TableHeader><TableRow>
          <TableHeaderCell className="gp-col-type">Type</TableHeaderCell>
          <TableHeaderCell>Item</TableHeaderCell>
          <TableHeaderCell className="gp-col-s">Priority</TableHeaderCell>
          <TableHeaderCell className="gp-col-s">Status</TableHeaderCell>
          <TableHeaderCell className="gp-col-s">Due</TableHeaderCell>
        </TableRow></TableHeader>
        <TableBody>
          {shown.map((r) => {
            const alert = isRaidAlert(r, today);
            return (
              <TableRow key={r.id} className={(alert ? "is-alert " : "") + (isOpenRaid(r) ? "" : "is-closed")} onClick={() => onEdit(r)}
                onKeyDown={rowActivate(() => onEdit(r))} tabIndex={0} aria-label={`${RAID_TYPE_LABEL[r.type ?? 100000000]}: ${r.name}${alert ? ", alert" : ""}`}>
                <TableCell>{RAID_TYPE_LABEL[r.type ?? 100000000]}</TableCell>
                <TableCell>
                  <span className="gp-cell-main">{r.name}{r.assignee && <span className="gp-assignee" title={`Owner: ${r.assignee}`}>{r.assignee}</span>}</span>
                  {r.details && <span className="gp-cell-sub">{r.details}</span>}
                </TableCell>
                <TableCell><span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : r.priority === Priority.Medium ? "is-warn" : "is-neutral")}>{PRIORITY_LABEL[r.priority ?? 0] ?? "—"}</span></TableCell>
                <TableCell>{RAID_STATUS_LABEL[r.status ?? RaidStatus.Open]}</TableCell>
                <TableCell className={isOverdueRaid(r, today) ? "gp-cell-bad" : undefined}>{fmtDay(r.due, true)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!rows.length && <p className="gp-empty">{search ? "Nothing matches." : filter === "alerts" ? "No alerts." : "Nothing here."}</p>}
      <ShowAll more={more} total={rows.length} onShow={onShowAll} />
    </section>
  );
}
