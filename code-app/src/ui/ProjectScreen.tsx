/** A project: where its gallery stands in the stage-gates, its budget and requests, its RAID log. */
import {
  Breadcrumb, BreadcrumbButton, BreadcrumbDivider, BreadcrumbItem, Button, Link, MessageBar, MessageBarBody, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add20Regular, ArrowUndo20Regular, ChevronDown16Regular, ChevronRight16Regular, DocumentPdf16Regular, Edit20Regular, Folder20Regular } from "@fluentui/react-icons";
import { Fragment, useMemo, useState } from "react";
import {
  BUDGET_LINE_LABEL, PRIORITY_LABEL, Priority, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RECORD_STATUS_LABEL, RaidStatus
} from "../domain/choices.ts";
import { fmtDay, fmtRange, relDays, daysBetween } from "../domain/dates.ts";
import {
  applyApproval, approvalActions, canLogExpenses, isAwaiting, isOpenRaid, isRaidAlert, isOverdueRaid, projectView, spentOf, stageOf, STAGE_LABEL,
  type ApprovalAction, type ProjectView
} from "../domain/project.ts";
import { APPROVALS_INBOX, hasRecord, nextRecordStep } from "../domain/approvalRecord.ts";
import { approvalLog, approve, downloadRecord, keepsRecords, runRecord } from "./approval.ts";
import { gateTiming, indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense, ExpenseLine, Gallery, Location, RaidItem } from "../domain/types.ts";
import type { Programme } from "../domain/stageGate.ts";
import { BudgetMeter, HealthPill, UndoLink, approveImpact, money, rowActivate } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { ApproveDialog, ExpenseDialog, ExpenseLineDialog, RaidDialog, type ApprovalExtras } from "./forms.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { ProjectTab } from "./route.ts";
import { PlanTab } from "./PlanTab.tsx";
import { TeamTab } from "./TeamTab.tsx";
import { teamOf } from "../domain/access.ts";
import { ProjectDetailsDialog } from "./setupForms.tsx";

/** A logged expense being recorded (line undefined) or corrected (line set). */
type LineEdit = { expense: Expense; line?: ExpenseLine };

export function ProjectScreen({ ctx, id, tab }: { ctx: Ctx; id: string; tab: ProjectTab }) {
  const { data, today } = ctx;
  const project = data.projects.find((p) => p.id === id);
  const view = useMemo(() => project && projectView(data, project, today), [data, project, today]);
  const gallery = project && data.galleries.find((g) => g.id === project.galleryId);
  const location = gallery && data.locations.find((l) => l.id === gallery.locationId);
  const programme = useMemo(() => project && planProject(project, indexPortfolio(data), today), [data, project, today]);
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [detailsOpen, setDetailsOpen] = useState(false);

  if (!project || !view || !gallery || !programme) {
    return (
      <div className="gp-page"><MessageBar intent="warning"><MessageBarBody>Project not found.</MessageBarBody></MessageBar>
        <Button onClick={() => ctx.go({ view: "portfolio" })}>Back to portfolio</Button></div>
    );
  }
  const setTab = (t: ProjectTab) => ctx.go({ view: "project", id, tab: t });
  const cg = programme.currentGate;
  const awaiting = view.expenses.filter(isAwaiting).length;

  return (
    <div className="gp-page">
      <Breadcrumb aria-label="Breadcrumb" size="small">
        <BreadcrumbItem><BreadcrumbButton onClick={() => ctx.go({ view: "portfolio" })}>Portfolio</BreadcrumbButton></BreadcrumbItem>
        <BreadcrumbDivider />
        <BreadcrumbItem><BreadcrumbButton onClick={() => ctx.go({ view: "roadmap", select: { type: "gallery", id: gallery.id } })}>{location ? `${location.name} · ` : ""}{gallery.name}</BreadcrumbButton></BreadcrumbItem>
        <BreadcrumbDivider />
        <BreadcrumbItem><BreadcrumbButton current>{project.name}</BreadcrumbButton></BreadcrumbItem>
      </Breadcrumb>

      <header className="gp-page-head">
        <div>
          <h1 className="gp-page-title">{project.name}</h1>
          <p className="gp-page-meta">
            {project.start || programme?.start ? fmtRange(project.start ?? programme?.start, project.end ?? programme?.end) : "No dates yet"} · {RECORD_STATUS_LABEL[project.status ?? 0] ?? "No status"} · {project.progress ?? 0}%
            {view.late && <span className="gp-rel is-overdue"> · past its end date</span>}
          </p>
        </div>
        <div className="gp-page-pills">
          {project.libraryUrl && (
            <Button as="a" href={project.libraryUrl} target="_blank" rel="noopener noreferrer" icon={<Folder20Regular />}
              title="Open the project's SharePoint library in a new tab">Files</Button>
          )}
          {ctx.can("admin") && <Button icon={<Edit20Regular />} onClick={() => setDetailsOpen(true)}>Edit details</Button>}
          <HealthPill health={view.schedule} label="Schedule" />
          <HealthPill health={view.budget.health} label="Budget" />
          <Tooltip content={ctx.canUndo ? `Undo: ${ctx.undoLabel}` : "Nothing to undo"} relationship="label">
            <Button appearance="subtle" icon={<ArrowUndo20Regular />} disabled={!ctx.canUndo} onClick={ctx.undo} />
          </Tooltip>
        </div>
      </header>

      {cg?.gate && cg.assessment && (
        <button className={"gp-stagebar is-" + cg.assessment.state} onClick={() => ctx.go({ view: "roadmap", select: { type: "gate", id: cg.gate!.id } })}>
          <GateMark state={cg.assessment.state} readiness={cg.assessment.readiness} size={18} />
          <span>
            <b>{cg.phase.name}</b> · Next: <b>{cg.gate.label}</b> {(() => { const t = gateTiming(cg, today, programme)!; return t.date ? fmtDay(t.date, true) : t.phrase; })()} ·{" "}
            {cg.assessment.total ? `${cg.assessment.met + cg.assessment.waived}/${cg.assessment.total} met` : GATE_STATE_LABEL[cg.assessment.state]}
          </span>
          <span className="gp-stagebar-link">Roadmap</span>
        </button>
      )}

      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as ProjectTab)} className="gp-page-tabs">
        <Tab value="overview">Overview</Tab>
        <Tab value="plan">Plan <span className="gp-tabcount">{programme.phases.length}</span></Tab>
        <Tab value="raid">RAID <span className="gp-tabcount">{view.counts.open}</span></Tab>
        <Tab value="spending">Spending {awaiting > 0 && <span className="gp-tabcount is-due">{awaiting}</span>}</Tab>
        <Tab value="team">Team <span className="gp-tabcount">{teamOf(data, project.id).length}</span></Tab>
      </TabList>

      {ctx.save.kind === "error" && <MessageBar intent="error"><MessageBarBody>{ctx.save.message}. The change was undone.</MessageBarBody></MessageBar>}

      {tab === "overview" && <Overview ctx={ctx} view={view} setTab={setTab} onRaid={setRaidEdit} programme={programme} gallery={gallery} location={location ?? undefined} />}
      {tab === "plan" && <PlanTab ctx={ctx} project={project} programme={programme} />}
      {tab === "raid" && <RaidTab ctx={ctx} view={view} onEdit={setRaidEdit} />}
      {tab === "team" && <TeamTab ctx={ctx} project={project} />}
      {tab === "spending" && <SpendingTab ctx={ctx} view={view} onEdit={setExpEdit} onLog={setLineEdit} />}

      <footer className="gp-page-foot">
        <span>{saveText(ctx.save)}</span>
        <UndoLink ctx={ctx} />
      </footer>

      {detailsOpen && (
        <ProjectDetailsDialog ctx={ctx} project={project} onCancel={() => setDetailsOpen(false)}
          onDeleted={() => { setDetailsOpen(false); ctx.go({ view: "portfolio" }); }} />
      )}
      {raidEdit && (
        <RaidDialog item={raidEdit === "new" ? undefined : raidEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setRaidEdit(undefined)}
          onSave={(l, c) => { ctx.apply(l, c, "member"); setRaidEdit(undefined); }} />
      )}
      {expEdit && (
        <ExpenseDialog expense={expEdit === "new" ? undefined : expEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={view.budget.remaining - view.budget.inApproval}
          onCancel={() => setExpEdit(undefined)} onSave={(l, c) => { ctx.apply(l, c, "member"); setExpEdit(undefined); }} />
      )}
      {lineEdit && (
        <ExpenseLineDialog expense={lineEdit.expense} line={lineEdit.line} today={today} users={ctx.users} me={ctx.user}
          committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)} onSave={(l, c) => { ctx.apply(l, c, "member"); setLineEdit(undefined); }} />
      )}
    </div>
  );
}

/* --------------------------------------------------------------- overview */

function Overview({ ctx, view, setTab, onRaid, programme, gallery, location }: {
  ctx: Ctx; view: ProjectView; setTab(t: ProjectTab): void; onRaid(r: RaidItem): void;
  programme: Programme; gallery: Gallery; location: Location | undefined;
}) {
  const { today } = ctx;
  const b = view.budget;
  const project = view.project;
  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = view.expenses.filter(isAwaiting);
  return (
    <div className="gp-cards">
      <section className="gp-panel">
        <header><h2>Budget</h2><HealthPill health={b.health} /></header>
        {b.budget > 0 ? (
          <>
            <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
            <dl className="gp-figs">
              <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
              <div><dt>Committed</dt><dd>{money(b.committed)}</dd></div>
              <div><dt>In approval</dt><dd>{money(b.inApproval)}</dd></div>
              <div><dt>Spent</dt><dd>{money(b.spent)}</dd></div>
              <div><dt>Remaining</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
            </dl>
          </>
        ) : <p className="gp-muted">No budget.</p>}
        <Link as="button" className="gp-panel-link" onClick={() => setTab("spending")}>Spending</Link>
      </section>

      <section className="gp-panel">
        <header><h2>RAID</h2><HealthPill health={view.schedule} label="Schedule" /></header>
        <dl className="gp-figs">
          <div><dt>Open</dt><dd>{view.counts.open}</dd></div>
          <div><dt>Alerts</dt><dd className={view.counts.alerts ? "is-bad" : undefined}>{view.counts.alerts}</dd></div>
          <div><dt>Overdue</dt><dd className={view.counts.overdue ? "is-bad" : undefined}>{view.counts.overdue}</dd></div>
          <div><dt>Risks · issues</dt><dd>{(view.counts.byType[100000000] ?? 0)} · {(view.counts.byType[100000002] ?? 0)}</dd></div>
        </dl>
        <Link as="button" className="gp-panel-link" onClick={() => setTab("raid")}>RAID</Link>
      </section>

      <section className="gp-panel">
        <header><h2>Details</h2></header>
        <dl className="gp-figs">
          <div><dt>Site</dt><dd>{location ? location.name : "—"}</dd></div>
          <div><dt>Gallery</dt><dd>{gallery.name}</dd></div>
          <div><dt>{project.type === ProjectType.Permanent ? "Opens" : "Run"}</dt>
            <dd>{project.opening
              ? (project.type === ProjectType.Permanent
                ? <>{fmtDay(project.opening)}<span className="gp-muted"> · permanent</span></>
                : project.closing && project.closing >= project.opening ? fmtRange(project.opening, project.closing) : `From ${fmtDay(project.opening)}`)
              : "—"}</dd></div>
          <div><dt>Phase</dt>
            <dd>{programme.currentGate?.phase.name ?? (programme.phases.length ? "All gates passed" : "No phases")}</dd></div>
        </dl>
        <Link as="button" className="gp-panel-link" onClick={() => ctx.go({ view: "roadmap", select: { type: "project", id: project.id } })}>Roadmap</Link>
      </section>

      <section className="gp-panel gp-panel-wide">
        <header><h2>Needs attention</h2><span className="gp-count">{alerts.length + waiting.length + (view.late ? 1 : 0)}</span></header>
        {!alerts.length && !waiting.length && !view.late && <p className="gp-muted">All clear.</p>}
        <ul className="gp-attn">
          {view.late && <li><span className="gp-pill is-bad">Late</span><span>Past its end date ({fmtDay(view.project.end)})</span></li>}
          {alerts.map((r) => (
            <li key={r.id}><span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>{RAID_TYPE_LABEL[r.type ?? 100000000]}</span>
              <button className="gp-link-btn" onClick={() => onRaid(r)}>{r.name}</button>
              <span className="gp-muted">{isOverdueRaid(r, today) ? relDays(daysBetween(today, r.due!)) : PRIORITY_LABEL[r.priority ?? 0] + " priority"}</span></li>
          ))}
          {waiting.map((e) => (
            <li key={e.id}><span className="gp-pill is-neutral">{STAGE_LABEL[stageOf(e)]}</span>
              <button className="gp-link-btn" onClick={() => setTab("spending")}>{e.name}</button>
              <span className="gp-muted">{money(e.amount ?? 0)}</span></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------- RAID */

type RaidFilter = "open" | "alerts" | "closed" | "all";

function RaidTab({ ctx, view, onEdit }: { ctx: Ctx; view: ProjectView; onEdit(r: RaidItem | "new"): void }) {
  const { today } = ctx;
  const [filter, setFilter] = useState<RaidFilter>("open");
  const rows = view.raid.filter((r) => filter === "all" ? true : filter === "closed" ? !isOpenRaid(r) : filter === "alerts" ? isRaidAlert(r, today) : isOpenRaid(r));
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
          {rows.map((r) => {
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
      {!rows.length && <p className="gp-empty">{filter === "alerts" ? "No alerts." : "Nothing here."}</p>}
    </section>
  );
}

/* ---------------------------------------------------------------- spending */

function SpendingTab({ ctx, view, onEdit, onLog }: {
  ctx: Ctx; view: ProjectView; onEdit(e: Expense | "new"): void; onLog(x: LineEdit): void;
}) {
  const { data } = ctx;
  const b = view.budget;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [approving, setApproving] = useState<{ expense: Expense; action: ApprovalAction }>();
  const toggleOpen = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const isAdmin = ctx.can("admin");
  const canLog = ctx.can("member", view.project.id);
  const decide = (e: Expense, action: ApprovalAction, extras?: ApprovalExtras) =>
    ctx.apply(`${e.name}: ${action.label}`, applyApproval(e, action, b, approvalLog(ctx, extras)), "admin");
  return (
    <>
      <section className="gp-panel gp-budgetstrip">
        <div className="gp-budgetstrip-meter">
          <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
          <span className="gp-muted gp-small">
            {b.budget > 0
              ? `${Math.round(b.pctCommitted)}% committed · ${money(b.inApproval)} in approval · ${money(b.spent)} spent · ${money(b.remaining)} uncommitted`
              : "No budget recorded"}
          </span>
        </div>
        <dl className="gp-figs">
          <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
          <div><dt>Committed</dt><dd>{money(b.committed)}</dd></div>
          <div><dt>In approval</dt><dd>{money(b.inApproval)}</dd></div>
          <div><dt>Spent</dt><dd>{money(b.spent)}{b.unspentCommitted !== 0 && (
            <em className={b.unspentCommitted < 0 ? "gp-figs-note is-bad" : "gp-figs-note"}>
              {b.unspentCommitted < 0 ? ` · ${money(-b.unspentCommitted)} over commitments` : ` · ${money(b.unspentCommitted)} earmarked`}
            </em>
          )}</dd></div>
          <div><dt>Health</dt><dd><HealthPill health={b.health} /></dd></div>
        </dl>
      </section>
      <section className="gp-panel gp-panel-flush">
        <div className="gp-tabletools">
          <span className="gp-spacer" />
          <Button appearance="primary" icon={<Add20Regular />} onClick={() => onEdit("new")} disabled={!ctx.can("member", view.project.id)}>New request</Button>
        </div>
        <Table size="small" aria-label="Spending requests" className="gp-table gp-table-spend">
          <TableHeader><TableRow>
            <TableHeaderCell className="gp-col-req">Request</TableHeaderCell>
            <TableHeaderCell className="gp-col-cat">Category</TableHeaderCell>
            <TableHeaderCell className="gp-col-s">Date</TableHeaderCell>
            <TableHeaderCell className="gp-col-s gp-num">Commitment</TableHeaderCell>
            <TableHeaderCell className="gp-col-dec">Decision</TableHeaderCell>
            <TableHeaderCell className="gp-col-act"><span className="gp-sr">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {view.expenses.map((e) => {
              const lines = data.expenseLines.filter((l) => l.expenseId === e.id);
              const st = stageOf(e);
              const isOpen = open.has(e.id);
              const actions = isAdmin ? approvalActions(e) : [];
              const editable = st === "submitted" || st === "returned";
              const logging = canLogExpenses(e) && canLog;
              const { spent, over } = spentOf(e, data.expenseLines);
              return (
                <Fragment key={e.id}>
                  <TableRow className={"is-" + st}>
                    <TableCell>
                      <span className="gp-cell-main">
                        {(logging || lines.length > 0) && (
                          <button className="gp-twisty-sm" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} ${lines.length} ${lines.length === 1 ? "expense" : "expenses"}`}
                            onClick={() => toggleOpen(e.id)}>
                            {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                          </button>
                        )}
                        <span title={e.justification || undefined}>{e.name}</span>
                        {e.assignee && <span className="gp-assignee" title={`Owner: ${e.assignee}`}>{e.assignee}</span>}
                      </span>
                      <span className="gp-cell-sub">
                        {[
                          e.vendor,
                          lines.length ? `${lines.length} ${lines.length === 1 ? "expense" : "expenses"} · ${money(spent)} of ${money(e.amount ?? 0)} spent${over ? ` · ${money(spent - (e.amount ?? 0))} over` : ""}` : undefined
                        ].filter(Boolean).join(" · ")}
                        {over && <span className="gp-cell-bad"> · over its commitment</span>}
                      </span>
                    </TableCell>
                    <TableCell>{BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "—"}</TableCell>
                    <TableCell>{fmtDay(e.date, true)}</TableCell>
                    <TableCell className="gp-num">
                      {money(e.amount ?? 0)}
                      {st === "approved" && <BudgetMeter className="gp-meter-line" pctCommitted={Math.min(100, (spent / Math.max(1, e.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={over ? "off" : "ok"} />}
                    </TableCell>
                    <TableCell>
                      <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                      {e.decisionDate && <span className="gp-cell-sub">{fmtDay(e.decisionDate, true)}{e.decisionBy ? ` · ${e.decisionBy}` : ""}</span>}
                      {st === "approved" && e.recordStatus !== undefined && nextRecordStep(e.recordStatus) && isAdmin && (
                        <span className="gp-cell-sub gp-record-warn">
                          {nextRecordStep(e.recordStatus) === "save" ? "Record not saved" : "Email not sent"} ·{" "}
                          <Button size="small" appearance="transparent" className="gp-inline-btn" onClick={() => void runRecord(ctx, e)}>Try again</Button>
                        </span>
                      )}
                    </TableCell>
                    <TableCell><span className="gp-actions-cell">
                      {actions.map((a) => (
                        <Button key={a.key} size="small" appearance={a.key === "approve" ? "primary" : "secondary"}
                          onClick={() => a.key === "approve" ? setApproving({ expense: e, action: a }) : decide(e, a)}>{a.label}</Button>
                      ))}
                      {logging && <Button size="small" appearance="subtle" onClick={() => { if (!isOpen) toggleOpen(e.id); onLog({ expense: e }); }}>Log expense</Button>}
                      {editable && <Button size="small" appearance="subtle" onClick={() => onEdit(e)}>Edit</Button>}
                      {hasRecord(e) && (
                        <Tooltip content={e.recordSentAt ? `Approval record (PDF) · emailed ${fmtDay(e.recordSentAt.slice(0, 10), true)}` : "Approval record (PDF)"} relationship="label">
                          <Button size="small" appearance="subtle" icon={<DocumentPdf16Regular />} onClick={() => downloadRecord(ctx, e)} />
                        </Tooltip>
                      )}
                    </span></TableCell>
                  </TableRow>
                  {isOpen && lines.map((l) => (
                    <TableRow key={l.id} className="gp-subrow gp-row-link" tabIndex={0}
                      onClick={() => onLog({ expense: e, line: l })}
                      onKeyDown={rowActivate(() => onLog({ expense: e, line: l }))}
                      aria-label={`${l.name}, ${money(l.amount ?? 0)}${l.assignee ? `, recorded by ${l.assignee}` : ""}`}>
                      <TableCell>
                        <span className="gp-cell-sub gp-indent-sm gp-subrow-main">{l.name}</span>
                        <span className="gp-cell-sub gp-indent-sm">
                          {[l.assignee, l.vendor, l.reference, l.date ? fmtDay(l.date, true) : undefined].filter(Boolean).join(" · ")}
                        </span>
                      </TableCell>
                      <TableCell /><TableCell />
                      <TableCell className="gp-num gp-cell-sub">{money(l.amount ?? 0)}</TableCell>
                      <TableCell /><TableCell />
                    </TableRow>
                  ))}
                  {isOpen && logging && (
                    <TableRow className="gp-subrow gp-addline-row" key={e.id + ":add"}>
                      <TableCell colSpan={6}>
                        <Button size="small" icon={<Add20Regular />} onClick={() => onLog({ expense: e })}>Record an expense</Button>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
        {!view.expenses.length && <p className="gp-empty">No requests yet.</p>}
      </section>
      {approving && (
        <ApproveDialog expense={approving.expense} project={view.project.name} users={ctx.users}
          impact={approveImpact(approving.expense.amount ?? 0, b.remaining, b.budget)} over={(approving.expense.amount ?? 0) > b.remaining}
          onCancel={() => setApproving(undefined)}
          emailsTo={keepsRecords(ctx) ? APPROVALS_INBOX : undefined}
          onApprove={(x) => { approve(ctx, approving.expense, approving.action, b, x); setApproving(undefined); }} />
      )}
    </>
  );
}
