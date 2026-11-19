/** A project: where its gallery stands in the stage-gates, its budget and requests, its RAID log. */
import {
  Breadcrumb, BreadcrumbButton, BreadcrumbDivider, BreadcrumbItem, Button, Input, Link, MessageBar, MessageBarBody, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add20Regular, ArrowUndo20Regular, ChevronDown16Regular, ChevronRight16Regular } from "@fluentui/react-icons";
import { Fragment, useMemo, useState } from "react";
import {
  BUDGET_LINE_LABEL, PRIORITY_LABEL, Priority, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RECORD_STATUS_LABEL, RaidStatus
} from "../domain/choices.ts";
import { fmtDay, fmtRange, relDays, daysBetween } from "../domain/dates.ts";
import {
  applyApproval, approvalActions, canLogExpenses, isAwaiting, isOpenRaid, isRaidAlert, isOverdueRaid, linesTotal, projectView, saveLine, stageOf, STAGE_LABEL,
  type ProjectView
} from "../domain/project.ts";
import { indexPortfolio, planGallery } from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { tempId } from "../data/store.ts";
import { BudgetMeter, HealthPill, UndoLink, approveImpact, money, rowActivate } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { ExpenseDialog, RaidDialog } from "./forms.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { ProjectTab } from "./route.ts";

export function ProjectScreen({ ctx, id, tab }: { ctx: Ctx; id: string; tab: ProjectTab }) {
  const { data, today } = ctx;
  const project = data.projects.find((p) => p.id === id);
  const view = useMemo(() => project && projectView(data, project, today), [data, project, today]);
  const gallery = project && data.galleries.find((g) => g.id === project.galleryId);
  const location = gallery && data.locations.find((l) => l.id === gallery.locationId);
  const programme = useMemo(() => gallery && planGallery(gallery, indexPortfolio(data), today), [data, gallery, today]);
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();

  if (!project || !view || !gallery || !programme) {
    return (
      <div className="gp-page"><MessageBar intent="warning"><MessageBarBody>That project isn't in the portfolio (it may have been removed).</MessageBarBody></MessageBar>
        <Button onClick={() => ctx.go({ view: "portfolio" })}>Back to portfolio</Button></div>
    );
  }
  const setTab = (t: ProjectTab) => ctx.go({ view: "project", id, tab: t });
  const cg = programme.currentGate;
  const awaiting = view.expenses.filter(isAwaiting).length;

  return (
    <div className="gp-page">
      <Breadcrumb aria-label="Location" size="small">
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
            {fmtRange(project.start, project.end)} · {RECORD_STATUS_LABEL[project.status ?? 0] ?? "No status"} · {project.progress ?? 0}% complete
            {view.late && <span className="gp-rel is-overdue"> · past its end date</span>}
          </p>
        </div>
        <div className="gp-page-pills">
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
            <b>{gallery.name.split(" · ")[0]} is in {cg.phase.name}</b>, waiting on <b>{cg.gate.label} {cg.gate.name}</b> ·{" "}
            {fmtDay(cg.gateForecast ?? cg.gate.due)} ({cg.assessment.daysToDecision !== undefined ? relDays(cg.assessment.daysToDecision) : "undated"}) ·{" "}
            {cg.assessment.total ? `${cg.assessment.met + cg.assessment.waived}/${cg.assessment.total} criteria` : GATE_STATE_LABEL[cg.assessment.state]}
            {programme.opening?.atRisk && <em className="gp-card-risk"> · opening at risk</em>}
          </span>
          <span className="gp-stagebar-link">Open in roadmap</span>
        </button>
      )}

      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as ProjectTab)} className="gp-page-tabs">
        <Tab value="overview">Overview</Tab>
        <Tab value="raid">RAID log <span className="gp-tabcount">{view.counts.open}</span></Tab>
        <Tab value="spending">Spending {awaiting > 0 && <span className="gp-tabcount is-due">{awaiting}</span>}</Tab>
      </TabList>

      {ctx.save.kind === "error" && <MessageBar intent="error"><MessageBarBody>{ctx.save.message}. The change was undone on screen.</MessageBarBody></MessageBar>}

      {tab === "overview" && <Overview ctx={ctx} view={view} setTab={setTab} onRaid={setRaidEdit} />}
      {tab === "raid" && <RaidTab ctx={ctx} view={view} onEdit={setRaidEdit} />}
      {tab === "spending" && <SpendingTab ctx={ctx} view={view} onEdit={setExpEdit} />}

      <footer className="gp-page-foot">
        <span>{saveText(ctx.save)}</span>
        <UndoLink ctx={ctx} />
      </footer>

      {raidEdit && (
        <RaidDialog item={raidEdit === "new" ? undefined : raidEdit} projectId={project.id} today={today} onCancel={() => setRaidEdit(undefined)}
          onSave={(l, c) => { ctx.apply(l, c, "member"); setRaidEdit(undefined); }} />
      )}
      {expEdit && (
        <ExpenseDialog expense={expEdit === "new" ? undefined : expEdit} projectId={project.id} today={today} remaining={view.budget.remaining - view.budget.inApproval}
          onCancel={() => setExpEdit(undefined)} onSave={(l, c) => { ctx.apply(l, c, "member"); setExpEdit(undefined); }} />
      )}
    </div>
  );
}

/* --------------------------------------------------------------- overview */

function Overview({ ctx, view, setTab, onRaid }: { ctx: Ctx; view: ProjectView; setTab(t: ProjectTab): void; onRaid(r: RaidItem): void }) {
  const { today } = ctx;
  const b = view.budget;
  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = view.expenses.filter(isAwaiting);
  return (
    <div className="gp-cards">
      <section className="gp-panel">
        <header><h2>Budget</h2><HealthPill health={b.health} /></header>
        {b.budget > 0 ? (
          <>
            <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} health={b.health} />
            <dl className="gp-figs">
              <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
              <div><dt>Committed</dt><dd>{money(b.committed)}</dd></div>
              <div><dt>In approval</dt><dd>{money(b.inApproval)}</dd></div>
              <div><dt>Remaining</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
            </dl>
          </>
        ) : <p className="gp-muted">No budget recorded.</p>}
        <Link as="button" className="gp-panel-link" onClick={() => setTab("spending")}>Spending and approvals</Link>
      </section>

      <section className="gp-panel">
        <header><h2>RAID</h2><HealthPill health={view.schedule} label="Schedule" /></header>
        <dl className="gp-figs">
          <div><dt>Open</dt><dd>{view.counts.open}</dd></div>
          <div><dt>Alerts</dt><dd className={view.counts.alerts ? "is-bad" : undefined}>{view.counts.alerts}</dd></div>
          <div><dt>Overdue</dt><dd className={view.counts.overdue ? "is-bad" : undefined}>{view.counts.overdue}</dd></div>
          <div><dt>Risks · issues</dt><dd>{(view.counts.byType[100000000] ?? 0)} · {(view.counts.byType[100000002] ?? 0)}</dd></div>
        </dl>
        <p className="gp-muted gp-small">Schedule health is the larger of RAID alerts and late items: none on track, 1–2 at risk, 3+ off track.</p>
        <Link as="button" className="gp-panel-link" onClick={() => setTab("raid")}>Open the RAID log</Link>
      </section>

      <section className="gp-panel gp-panel-wide">
        <header><h2>Needs attention</h2><span className="gp-count">{alerts.length + waiting.length + (view.late ? 1 : 0)}</span></header>
        {!alerts.length && !waiting.length && !view.late && <p className="gp-muted">Nothing needs attention.</p>}
        <ul className="gp-attn">
          {view.late && <li><span className="gp-pill is-bad">Late</span><span>The project's end date ({fmtDay(view.project.end)}) has passed and it isn't complete.</span></li>}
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
        <Button appearance="primary" icon={<Add20Regular />} onClick={() => onEdit("new")} disabled={!ctx.can("member")}>New item</Button>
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
                <TableCell><span className="gp-cell-main">{r.name}</span>{r.details && <span className="gp-cell-sub">{r.details}</span>}</TableCell>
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

function SpendingTab({ ctx, view, onEdit }: { ctx: Ctx; view: ProjectView; onEdit(e: Expense | "new"): void }) {
  const { data, today } = ctx;
  const b = view.budget;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<string>(); // request id awaiting a second click on Approve
  const [lineDraft, setLineDraft] = useState<{ for: string; name: string; amount: string }>({ for: "", name: "", amount: "" });
  const toggleOpen = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const isAdmin = ctx.can("admin");
  const canLog = ctx.can("member");
  const decide = (e: Expense, action: ReturnType<typeof approvalActions>[number]) =>
    ctx.apply(`${e.name}: ${action.label}`, applyApproval(e, action, b, { today, by: ctx.user ?? "Admin" }), "admin");
  const logLine = (e: Expense) => {
    const amount = Number(lineDraft.amount.replace(/[$,\s]/g, ""));
    const out = saveLine(e, { name: lineDraft.name, amount }, () => tempId("line"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(out.summary.join(" "), out, "member");
    setLineDraft((d) => ({ ...d, name: "", amount: "" }));
  };
  return (
    <>
      <section className="gp-panel gp-budgetstrip">
        <div className="gp-budgetstrip-meter">
          <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} health={b.health} />
          <span className="gp-muted gp-small">{b.budget > 0 ? `${Math.round(b.pctCommitted)}% committed · ${money(b.remaining)} remaining` : "No budget recorded"}</span>
        </div>
        <dl className="gp-figs">
          <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
          <div><dt>Committed</dt><dd>{money(b.committed)}</dd></div>
          <div><dt>In approval</dt><dd>{money(b.inApproval)}</dd></div>
          <div><dt>Health</dt><dd><HealthPill health={b.health} /></dd></div>
        </dl>
      </section>
      <section className="gp-panel gp-panel-flush">
        <div className="gp-tabletools">
          <span className="gp-spacer" />
          <Button appearance="primary" icon={<Add20Regular />} onClick={() => onEdit("new")} disabled={!ctx.can("member")}>New request</Button>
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
              const total = linesTotal(lines);
              const st = stageOf(e);
              const isOpen = open.has(e.id);
              const actions = isAdmin ? approvalActions(e) : [];
              const editable = st === "submitted" || st === "returned";
              const logging = canLogExpenses(e) && canLog;
              return (
                <Fragment key={e.id}>
                  <TableRow className={"is-" + st + (confirming === e.id ? " is-confirming" : "")}>
                    <TableCell>
                      <span className="gp-cell-main">
                        {(logging || lines.length > 0) && (
                          <button className="gp-twisty-sm" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} ${lines.length} ${lines.length === 1 ? "expense" : "expenses"}`}
                            onClick={() => toggleOpen(e.id)}>
                            {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                          </button>
                        )}
                        <span title={e.justification || undefined}>{e.name}</span>
                      </span>
                      <span className="gp-cell-sub">{[e.vendor, lines.length ? `${lines.length} ${lines.length === 1 ? "expense" : "expenses"}${total !== undefined ? ` · ${money(total)}` : ""}` : undefined].filter(Boolean).join(" · ")}</span>
                    </TableCell>
                    <TableCell>{BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "—"}</TableCell>
                    <TableCell>{fmtDay(e.date, true)}</TableCell>
                    <TableCell className="gp-num">{money(e.amount ?? 0)}</TableCell>
                    <TableCell>
                      <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                      {e.decisionDate && <span className="gp-cell-sub">{fmtDay(e.decisionDate, true)}{e.decisionBy ? ` · ${e.decisionBy}` : ""}</span>}
                      {confirming === e.id && <span className={"gp-cell-sub gp-impact" + ((e.amount ?? 0) > b.remaining ? " is-over" : "")}>{approveImpact(e.amount ?? 0, b.remaining, b.budget)}</span>}
                    </TableCell>
                    <TableCell><span className="gp-actions-cell">
                      {actions.map((a) => a.key === "approve" ? (
                        confirming === e.id ? (
                          <Fragment key={a.key}>
                            <Button size="small" appearance="subtle" onClick={() => setConfirming(undefined)}>Cancel</Button>
                            <Button size="small" appearance="primary" autoFocus
                              onClick={() => { setConfirming(undefined); decide(e, a); }}>Confirm {money(e.amount ?? 0)}</Button>
                          </Fragment>
                        ) : (
                          <Button key={a.key} size="small" appearance="primary" onClick={() => setConfirming(e.id)}>{a.label}</Button>
                        )
                      ) : (
                        <Button key={a.key} size="small" appearance="secondary" onClick={() => decide(e, a)}>{a.label}</Button>
                      ))}
                      {logging && <Button size="small" appearance="subtle" onClick={() => { if (!isOpen) toggleOpen(e.id); }}>Log expense</Button>}
                      {editable && <Button size="small" appearance="subtle" onClick={() => onEdit(e)}>Edit</Button>}
                    </span></TableCell>
                  </TableRow>
                  {isOpen && lines.map((l) => (
                    <TableRow key={l.id} className="gp-subrow">
                      <TableCell><span className="gp-cell-sub gp-indent-sm">{l.name}</span></TableCell>
                      <TableCell /><TableCell />
                      <TableCell className="gp-num gp-cell-sub">{money(l.amount ?? 0)}</TableCell>
                      <TableCell /><TableCell />
                    </TableRow>
                  ))}
                  {isOpen && logging && (
                    <TableRow className="gp-subrow gp-addline-row" key={e.id + ":add"}>
                      <TableCell colSpan={6}>
                        <form className="gp-addline" onSubmit={(ev) => { ev.preventDefault(); logLine(e); }}>
                          <Input size="small" placeholder="Expense" aria-label={`Expense against ${e.name}`}
                            value={lineDraft.for === e.id ? lineDraft.name : ""} onChange={(_, d) => setLineDraft((s) => ({ for: e.id, name: d.value, amount: s.for === e.id ? s.amount : "" }))} />
                          <Input size="small" placeholder="Amount" aria-label="Amount" inputMode="numeric" contentBefore="$"
                            value={lineDraft.for === e.id ? lineDraft.amount : ""} onChange={(_, d) => setLineDraft((s) => ({ for: e.id, name: s.for === e.id ? s.name : "", amount: d.value }))} />
                          <Button size="small" appearance="primary" type="submit" icon={<Add20Regular />}>Add</Button>
                        </form>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
        {!view.expenses.length && <p className="gp-empty">No spending requests yet.</p>}
      </section>
    </>
  );
}
