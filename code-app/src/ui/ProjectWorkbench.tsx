/** Full-screen Project Workbench (Portfolio takeover): spreadsheet-grade inline tables for Budget & Spending
 *  (with Budget Line rollup + expandable inline Expense Lines + quick-add), Schedule & Phase Checklist,
 *  Project Log (RAID), and Team — giving PMs and leaders a distinct analytical & bulk-editing surface from
 *  the Roadmap's 540px quick-triage sidebar. */
import {
  Button, Checkbox, Dropdown, Input, Option, Tab, TabList, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowDownload16Regular, ArrowLeft16Regular, Checkmark16Regular, ChevronDown16Regular,
  ChevronRight16Regular, Delete16Regular, Dismiss16Regular, Edit16Regular, Open16Regular,
  Timeline20Regular, Warning16Filled
} from "@fluentui/react-icons";
import { Fragment, useMemo, useState } from "react";
import {
  BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, CriterionStatus, PAYMENT_METHOD_LABEL, PaymentMethod,
  PRIORITY_LABEL, Priority, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType,
  RECORD_STATUS_LABEL, RecordStatus
} from "../domain/choices.ts";
import { tempId } from "../data/store.ts";
import { daysBetween, fiscalYearOf, fmtDay, fmtRange, inclusiveWorkdays, isISODay, relDays } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import { projectSpendingCsv } from "../domain/exportCsv.ts";
import {
  canLogExpenses, fiscalLabel, isOpenRaid, isOverdueRaid, isRaidAlert, nextReference,
  projectCode, projectView, removeExpenseLine, requestLines, requestYear, requestYears,
  saveExpense, saveLine, saveRaid, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL,
  type ProjectView, type SpendFilter
} from "../domain/project.ts";
import { isSettled, markRequirement, requirementActions, setRequirementLink, statusOf, type Actor } from "../domain/requirements.ts";
import {
  addCriterion, assignableNames, assignCriterion, removeCriterion, renamePhase,
  saveProjectDetails, subPhaseOf, updateCriterionDetails
} from "../domain/setup.ts";
import {
  gateName, indexPortfolio, isGateOpen, openingGap, planProject,
  reschedulePhase, setGateDate, setPhaseStatus, sortCriteria, type Outcome, type PhasePlan, type Programme
} from "../domain/stageGate.ts";
import { matchesSearch } from "../domain/list.ts";
import type { Expense, ExpenseLine, Gate, GateRequirement, ISODay, Project, RaidItem } from "../domain/types.ts";
import { BudgetMeter, FindBox, MeterKey, SaveErrorBar, money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { downloadBytes } from "./files.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { AssignMenu, runner } from "./PlanTab.tsx";
import { myName, RefLink } from "./Requirements.tsx";
import type { ProjectTab } from "./route.ts";
import { combine, ConfirmDialog, ProjectDetailsForm } from "./setupForms.tsx";
import { TeamTab } from "./TeamTab.tsx";
import { phaseHue } from "./Timeline.tsx";

type WorkbenchTab = "spending" | "plan" | "raid" | "team";

const toWorkbenchTab = (t?: ProjectTab): WorkbenchTab =>
  t === "plan" || t === "raid" || t === "team" || t === "spending" ? t : "spending";

export function ProjectWorkbench({ ctx, projectId, tab, onTab, onBack, onSwitchProject }: {
  ctx: Ctx; projectId: string; tab?: ProjectTab;
  onTab(t: WorkbenchTab): void;
  onBack(): void;
  onSwitchProject(id: string): void;
}) {
  const { data, today } = ctx;
  const project = data.projects.find((p) => p.id === projectId);
  const [editingProject, setEditingProject] = useState(false);
  const [editingBudget, setEditingBudget] = useState(false);
  const [budgetDraft, setBudgetDraft] = useState("");

  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programme = useMemo(() => (project ? planProject(project, ix, today) : undefined), [project, ix, today]);
  const view = useMemo(() => (project && programme ? projectView(data, project, today, programme.end) : undefined), [project, data, programme, today]);

  if (!project || !programme || !view) {
    return (
      <div className="gp-shell-page">
        <div className="gp-page gp-page-wide">
          <Button appearance="subtle" icon={<ArrowLeft16Regular />} onClick={onBack}>Portfolio</Button>
          <p className="gp-muted" style={{ marginTop: 12 }}>Project not found.</p>
        </div>
      </div>
    );
  }

  const activeTab = toWorkbenchTab(tab);
  const gallery = data.galleries.find((g) => g.id === project.galleryId);
  const site = gallery ? data.locations.find((l) => l.id === gallery.locationId) : undefined;
  const isAdmin = ctx.can("admin");
  const cur = programme.currentGate;
  const curGate = cur?.gate;
  const curAss = cur?.assessment;
  const b = view.budget;
  const openLogCount = view.counts.open;
  const alertCount = view.counts.alerts;
  const pendingSpend = view.expenses.filter((e) => stageOf(e) === "submitted" || stageOf(e) === "witheo").length;
  const permanent = project.type === ProjectType.Permanent;
  const gap = openingGap(programme);
  const toOpen = project.opening ? daysBetween(today, project.opening) : undefined;
  const toClose = !permanent && project.closing ? daysBetween(today, project.closing) : undefined;

  const saveBudgetInline = () => {
    const raw = budgetDraft.replace(/[^0-9]/g, "");
    const num = raw ? Number(raw) : undefined;
    const out = saveProjectDetails(project, {
      name: project.name,
      galleryId: project.galleryId,
      type: project.type ?? ProjectType.Traveller,
      status: project.status,
      opening: project.opening,
      closing: project.closing,
      budget: num,
      progress: project.progress,
      libraryUrl: project.libraryUrl,
      code: project.code
    }, data);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply("Project budget updated", out, "admin");
    setEditingBudget(false);
  };

  return (
    <div className="gp-shell-page gp-wb">
      <div className="gp-wb-header">
        <div className="gp-wb-top">
          <Button size="small" appearance="subtle" icon={<ArrowLeft16Regular />} onClick={onBack}>
            Portfolio
          </Button>
          <span className="gp-wb-sep" aria-hidden="true">/</span>
          {site && (
            <span className="gp-wb-crumb">
              <span className="gp-dot" style={{ background: site.color || "var(--gp-muted)" }} aria-hidden="true" />
              {site.name}
            </span>
          )}
          {gallery && (
            <>
              <span className="gp-wb-sep" aria-hidden="true">·</span>
              <span className="gp-wb-crumb">{gallery.name}</span>
            </>
          )}
          <span className="gp-spacer" />
          <Dropdown
            size="small"
            className="gp-wb-switcher"
            aria-label="Switch project"
            value={project.name}
            selectedOptions={[project.id]}
            onOptionSelect={(_, d) => d.optionValue && d.optionValue !== project.id && onSwitchProject(d.optionValue)}
          >
            {[...data.projects].sort((a, z) => a.name.localeCompare(z.name)).map((p) => (
              <Option key={p.id} value={p.id}>{p.name}</Option>
            ))}
          </Dropdown>
          <Button size="small" appearance="subtle" icon={<Timeline20Regular />}
            onClick={() => ctx.showOnRoadmap({ type: "project", id: project.id })}>
            Roadmap
          </Button>
          {isAdmin && (
            <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditingProject(true)}>
              Edit project
            </Button>
          )}
        </div>

        <div className="gp-wb-titlebar">
          <div className="gp-wb-title-left">
            <h1 className="gp-wb-title">{project.name}</h1>
            <span className="gp-wb-code">{projectCode(project)}</span>
            {project.opening && (
              <span className="gp-wb-runmeta">
                {permanent ? `Opens ${fmtDay(project.opening, true)}`
                  : project.closing ? `${fmtRange(project.opening, project.closing)}` : `Opens ${fmtDay(project.opening, true)}`}
              </span>
            )}
          </div>
          <div className="gp-wb-countdown">
            {toOpen !== undefined && toOpen >= 0 ? (
              <span className={"gp-wb-cd" + (gap.days > 0 ? " is-risk" : "")}>
                <b>{toOpen}</b> {toOpen === 1 ? "day" : "days"} to opening
                {gap.days > 0 && <em className="gp-wb-cd-risk"> · {gap.days}d late</em>}
              </span>
            ) : toClose !== undefined && toClose >= 0 ? (
              <span className="gp-wb-cd"><b>{toClose}</b> {toClose === 1 ? "day" : "days"} to close</span>
            ) : null}
          </div>
        </div>

        <dl className="gp-wb-kpis" aria-label="Project financial and gate summary">
          <div className="gp-wb-kpi">
            <dt>
              Approved budget
              {isAdmin && !editingBudget && (
                <button type="button" className="gp-wb-kpi-edit" aria-label="Edit approved budget"
                  onClick={() => { setBudgetDraft(b.budget ? String(b.budget) : ""); setEditingBudget(true); }}>
                  <Edit16Regular />
                </button>
              )}
            </dt>
            <dd>
              {editingBudget ? (
                <form className="gp-wb-budget-form" onSubmit={(e) => { e.preventDefault(); saveBudgetInline(); }}>
                  <Input size="small" autoFocus aria-label="Approved budget dollars" value={budgetDraft}
                    onChange={(_, d) => setBudgetDraft(d.value)} style={{ width: 108 }} />
                  <Button size="small" appearance="primary" type="submit" icon={<Checkmark16Regular />} aria-label="Save budget" />
                  <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel" onClick={() => setEditingBudget(false)} />
                </form>
              ) : (
                b.budget > 0 ? money(b.budget) : <span className="gp-muted">Not set</span>
              )}
            </dd>
          </div>
          <div className="gp-wb-kpi">
            <dt><MeterKey kind="committed" health={b.health} />Committed</dt>
            <dd>
              {money(b.committed)}
              {b.budget > 0 && <span className="gp-wb-kpi-sub">{Math.round((b.committed / b.budget) * 100)}%</span>}
            </dd>
          </div>
          <div className="gp-wb-kpi">
            <dt><MeterKey kind="pending" />Pending EO</dt>
            <dd>
              {money(b.inApproval)}
              {pendingSpend > 0 && <span className="gp-wb-kpi-sub">{pendingSpend} req</span>}
            </dd>
          </div>
          <div className="gp-wb-kpi">
            <dt><MeterKey kind="spent" health={b.health} />Spent (actuals)</dt>
            <dd>
              {money(b.spent)}
              {b.unspentCommitted < 0 && <span className="gp-wb-kpi-sub is-bad">+{money(-b.unspentCommitted)} over</span>}
            </dd>
          </div>
          <div className="gp-wb-kpi">
            <dt>Remaining</dt>
            <dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd>
          </div>
          {curGate && curAss && (
            <div className="gp-wb-kpi is-gate">
              <dt>Current gate</dt>
              <dd>
                <button type="button" className="gp-link-btn gp-wb-gate-link" onClick={() => ctx.open({ type: "gate", id: curGate.id })}>
                  <GateMark state={curAss.state} readiness={curAss.readiness} size={13} locked={cur.locked} />
                  <span>{gateName(curGate)}</span>
                  <span className="gp-wb-kpi-sub">{curAss.met + curAss.waived}/{curAss.total}</span>
                </button>
              </dd>
            </div>
          )}
        </dl>

        <TabList className="gp-page-tabs gp-wb-tabs" selectedValue={activeTab} aria-label="Project workbench sections"
          onTabSelect={(_, d) => onTab(d.value as WorkbenchTab)}>
          <Tab value="spending">
            Budget &amp; Spending
            {pendingSpend > 0 && <span className="gp-tabcount">{pendingSpend}</span>}
          </Tab>
          <Tab value="plan">
            Schedule &amp; Checklist
            <span className="gp-tabcount">{programme.phases.length}</span>
          </Tab>
          <Tab value="raid">
            Project Log
            {openLogCount > 0 && <span className={"gp-tabcount" + (alertCount > 0 ? " is-bad" : "")}>{openLogCount}</span>}
          </Tab>
          <Tab value="team">
            Team
          </Tab>
        </TabList>
      </div>

      <div className="gp-wb-body">
        <SaveErrorBar ctx={ctx} />
        {activeTab === "spending" && <SpendingSheet ctx={ctx} view={view} />}
        {activeTab === "plan" && <ScheduleSheet ctx={ctx} project={project} programme={programme} />}
        {activeTab === "raid" && <LogSheet ctx={ctx} view={view} />}
        {activeTab === "team" && <TeamTab ctx={ctx} project={project} />}
      </div>

      {editingProject && (
        <ProjectDetailsForm ctx={ctx} project={project} onCancel={() => setEditingProject(false)} onDeleted={() => { setEditingProject(false); onBack(); }} />
      )}
    </div>
  );
}

/* ============================================================================
   TAB 1: BUDGET & SPENDING SPREADSHEET WORKBENCH
   ============================================================================ */

function SpendingSheet({ ctx, view }: { ctx: Ctx; view: ProjectView }) {
  const { data, today } = ctx;
  const isMember = ctx.can("member", view.project.id);
  const isAdmin = ctx.can("admin");
  const years = requestYears(view.expenses, today);
  const [year, setYear] = useState<number>();
  const [filter, setFilter] = useState<SpendFilter>("all");
  const [search, setSearch] = useState("");
  const [showRollup, setShowRollup] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [editingId, setEditingId] = useState<string>();
  const [editDraft, setEditDraft] = useState<{
    name: string; budgetLine: number; vendor: string; assignee: string; amount: string; paymentMethod: number; sourceOfFunds: string;
  }>();
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();

  const defaultOwner = myName(ctx) ?? assignableNames(data, view.project.id)[0] ?? "";
  const [newReq, setNewReq] = useState({
    name: "", budgetLine: BUDGET_LINE_ORDER[0], vendor: "", assignee: defaultOwner,
    paymentMethod: PaymentMethod.PO as number, amount: ""
  });
  const [newLineByReq, setNewLineByReq] = useState<Record<string, { name: string; date: string; vendor: string; reference: string; amount: string }>>({});

  const expenses = year === undefined ? view.expenses : view.expenses.filter((e) => requestYear(e, today) === year);
  const counts = spendCounts(expenses);
  const catOf = (e: Expense) => BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "Uncategorized";
  const rows = useMemo(() => spendRows(expenses, filter, search, catOf), [expenses, filter, search]);

  const rollup = useMemo(() => {
    const map = new Map<string, { label: string; count: number; committed: number; pending: number; spent: number }>();
    for (const e of expenses) {
      const label = catOf(e);
      const st = stageOf(e);
      if (st === "returned") continue;
      const cur = map.get(label) ?? { label, count: 0, committed: 0, pending: 0, spent: 0 };
      cur.count += 1;
      if (st === "approved") {
        cur.committed += e.amount ?? 0;
        cur.spent += spentOf(e, data.expenseLines).spent;
      } else {
        cur.pending += e.amount ?? 0;
      }
      map.set(label, cur);
    }
    return [...map.values()].sort((a, b) => (b.committed + b.pending) - (a.committed + a.pending) || a.label.localeCompare(b.label));
  }, [expenses, data.expenseLines]);

  const rollupTotals = useMemo(() => rollup.reduce(
    (t, r) => ({ count: t.count + r.count, committed: t.committed + r.committed, pending: t.pending + r.pending, spent: t.spent + r.spent }),
    { count: 0, committed: 0, pending: 0, spent: 0 }
  ), [rollup]);

  const rowTotals = useMemo(() => {
    let amount = 0, spent = 0, unspent = 0;
    for (const e of rows) {
      amount += e.amount ?? 0;
      if (stageOf(e) === "approved") {
        const s = spentOf(e, data.expenseLines);
        spent += s.spent;
        unspent += (e.amount ?? 0) - s.spent;
      }
    }
    return { amount, spent, unspent };
  }, [rows, data.expenseLines]);

  const toggleExpand = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const startEdit = (e: Expense) => {
    setEditingId(e.id);
    setEditDraft({
      name: e.name,
      budgetLine: e.budgetLine ?? 100000006,
      vendor: e.vendor ?? "",
      assignee: e.assignee ?? defaultOwner,
      amount: e.amount ? String(e.amount) : "",
      paymentMethod: e.paymentMethod ?? PaymentMethod.PO,
      sourceOfFunds: e.sourceOfFunds ?? ""
    });
  };

  const commitEdit = (e: Expense) => {
    if (!editDraft) return;
    const amt = Math.round(Number(editDraft.amount.replace(/[^0-9.-]/g, "")));
    const out = saveExpense(e, view.project.id, {
      name: editDraft.name,
      amount: amt,
      budgetLine: editDraft.budgetLine,
      vendor: editDraft.vendor,
      assignee: editDraft.assignee,
      paymentMethod: editDraft.paymentMethod,
      sourceOfFunds: editDraft.sourceOfFunds,
      justification: e.justification,
      fiscalYear: e.fiscalYear ?? requestYear(e, today)
    }, () => tempId("exp"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`Saved “${editDraft.name.trim()}”`, out, "member");
    setEditingId(undefined);
    setEditDraft(undefined);
  };

  const addQuickRequest = () => {
    const amt = Math.round(Number(newReq.amount.replace(/[^0-9.-]/g, "")));
    const fy = year ?? fiscalYearOf(today);
    const reference = nextReference(view.project, fy, data.expenses);
    const out = saveExpense(undefined, view.project.id, {
      name: newReq.name,
      amount: amt,
      budgetLine: newReq.budgetLine,
      vendor: newReq.vendor,
      assignee: newReq.assignee || defaultOwner,
      paymentMethod: newReq.paymentMethod,
      fiscalYear: fy,
      reference,
      requestedById: ctx.me.id
    }, () => tempId("exp"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`Request “${newReq.name.trim()}” added`, out, "member");
    setNewReq({ ...newReq, name: "", vendor: "", amount: "" });
  };

  const addQuickLine = (e: Expense) => {
    const d = newLineByReq[e.id];
    if (!d?.name.trim()) return;
    const amt = Number(d.amount.replace(/[^0-9.-]/g, ""));
    const date = (d.date || today) as ISODay;
    const out = saveLine(e, {
      name: d.name,
      amount: amt,
      date,
      vendor: d.vendor || e.vendor,
      reference: d.reference,
      assignee: myName(ctx) ?? e.assignee ?? defaultOwner,
      fiscalYear: fiscalYearOf(date)
    }, () => tempId("line"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`Expense logged on ${e.name}`, out, "member");
    setNewLineByReq((prev) => ({ ...prev, [e.id]: { name: "", date: today, vendor: e.vendor ?? "", reference: "", amount: "" } }));
  };

  const b = view.budget;

  return (
    <div className="gp-wb-sec-stack">
      <div className="gp-wb-meter-bar">
        <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
      </div>

      <section className="gp-wb-card">
        <div className="gp-wb-card-head">
          <button type="button" className="gp-wb-collapse" aria-expanded={showRollup} onClick={() => setShowRollup((v) => !v)}>
            {showRollup ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
            <h2>Budget breakdown by category</h2>
            <span className="gp-count">{rollup.length} categories</span>
          </button>
          <span className="gp-spacer" />
          <span className="gp-muted gp-small gp-num">
            {b.budget > 0 ? `${Math.round((rollupTotals.committed / b.budget) * 100)}% committed · ${Math.round((rollupTotals.spent / b.budget) * 100)}% spent` : "Set approved budget above to track %"}
          </span>
        </div>
        {showRollup && (
          rollup.length > 0 ? (
            <div className="gp-sheet-wrap">
              <table className="gp-sheet">
                <thead>
                  <tr>
                    <th>Budget category</th>
                    <th className="is-num">Requests</th>
                    <th className="is-num">Committed</th>
                    <th className="is-num">Pending EO</th>
                    <th className="is-num">Spent (Actuals)</th>
                    <th className="is-num">Unspent Committed</th>
                    <th className="is-num">% of Budget</th>
                  </tr>
                </thead>
                <tbody>
                  {rollup.map((r) => {
                    const unspent = r.committed - r.spent;
                    const pct = b.budget > 0 ? Math.round(((r.committed + r.pending) / b.budget) * 100) : undefined;
                    return (
                      <tr key={r.label}>
                        <td className="gp-sheet-strong">{r.label}</td>
                        <td className="is-num">{r.count}</td>
                        <td className="is-num">{money(r.committed)}</td>
                        <td className="is-num">{r.pending > 0 ? money(r.pending) : <span className="gp-muted">—</span>}</td>
                        <td className="is-num">{money(r.spent)}</td>
                        <td className={"is-num" + (unspent < 0 ? " is-bad" : "")}>{money(unspent)}</td>
                        <td className="is-num">{pct !== undefined ? `${pct}%` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total{year !== undefined ? ` (${fiscalLabel(year)})` : ""}</td>
                    <td className="is-num">{rollupTotals.count}</td>
                    <td className="is-num">{money(rollupTotals.committed)}</td>
                    <td className="is-num">{money(rollupTotals.pending)}</td>
                    <td className="is-num">{money(rollupTotals.spent)}</td>
                    <td className={"is-num" + (rollupTotals.committed - rollupTotals.spent < 0 ? " is-bad" : "")}>
                      {money(rollupTotals.committed - rollupTotals.spent)}
                    </td>
                    <td className="is-num">
                      {b.budget > 0 ? `${Math.round(((rollupTotals.committed + rollupTotals.pending) / b.budget) * 100)}%` : "—"}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <p className="gp-empty">No spending requests yet — add your first request in the ledger below.</p>
          )
        )}
      </section>

      <section className="gp-wb-card">
        <div className="gp-wb-toolbar">
          <div className="gp-seg" role="group" aria-label="Filter spending requests">
            <button type="button" className="gp-seg-btn" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
              All <span className="gp-count">{counts.all}</span>
            </button>
            <button type="button" className="gp-seg-btn" aria-pressed={filter === "awaiting"} onClick={() => setFilter("awaiting")}>
              Pending <span className="gp-count">{counts.awaiting}</span>
            </button>
            <button type="button" className="gp-seg-btn" aria-pressed={filter === "approved"} onClick={() => setFilter("approved")}>
              Approved <span className="gp-count">{counts.approved}</span>
            </button>
            {counts.returned > 0 && (
              <button type="button" className="gp-seg-btn" aria-pressed={filter === "returned"} onClick={() => setFilter("returned")}>
                Returned <span className="gp-count">{counts.returned}</span>
              </button>
            )}
          </div>
          {(years.length > 1 || year !== undefined) && (
            <Dropdown size="small" className="gp-filter" aria-label="Fiscal year" value={year === undefined ? "All years" : fiscalLabel(year)}
              selectedOptions={[year === undefined ? "" : String(year)]}
              onOptionSelect={(_, d) => setYear(d.optionValue ? Number(d.optionValue) : undefined)}>
              <Option value="" text="All years">All years</Option>
              {years.map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
            </Dropdown>
          )}
          <FindBox label="Filter requests" value={search} onChange={setSearch} />
          <span className="gp-spacer" />
          {rows.length > 0 && (
            <Button size="small" appearance="subtle" icon={<ArrowDownload16Regular />} onClick={() => {
              const csv = projectSpendingCsv(view, rows, data.expenseLines, today);
              downloadBytes(new TextEncoder().encode(csv), `${projectCode(view.project).toLowerCase()}-spending-${today}.csv`, "text/csv;charset=utf-8");
            }}>Export CSV</Button>
          )}
        </div>

        <div className="gp-sheet-wrap">
          <table className="gp-sheet gp-sheet-spend" aria-label="Spending requests ledger">
            <thead>
              <tr>
                <th style={{ width: 28 }} aria-label="Expand expenses" />
                <th style={{ width: 132 }}>Ref</th>
                <th>Request</th>
                <th style={{ width: 144 }}>Category</th>
                <th style={{ width: 140 }}>Vendor</th>
                <th style={{ width: 120 }}>Owner</th>
                <th style={{ width: 82 }}>FY</th>
                <th style={{ width: 100 }}>Status</th>
                <th className="is-num" style={{ width: 100 }}>Amount</th>
                <th className="is-num" style={{ width: 96 }}>Spent</th>
                <th className="is-num" style={{ width: 96 }}>Unspent</th>
                <th style={{ width: 112 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const st = stageOf(e);
                const approved = canLogExpenses(e);
                const { spent, over } = spentOf(e, data.expenseLines);
                const unspent = approved ? (e.amount ?? 0) - spent : undefined;
                const lines = requestLines(e, data.expenseLines).lines;
                const isExp = expanded.has(e.id);
                const isEditing = editingId === e.id && !!editDraft;
                const canInlineEdit = isMember && (st === "submitted" || st === "returned");
                const stale = st === "witheo" && isStale(e, today);
                const draftLine = newLineByReq[e.id] ?? { name: "", date: today, vendor: e.vendor ?? "", reference: "", amount: "" };

                if (isEditing) {
                  return (
                    <tr key={e.id} className="is-editing" onKeyDown={(ev) => { if (ev.key === "Escape") setEditingId(undefined); }}>
                      <td />
                      <td className="gp-sheet-code">{e.reference ?? "—"}</td>
                      <td>
                        <Input size="small" autoFocus value={editDraft.name} aria-label="Request name"
                          onChange={(_, d) => setEditDraft({ ...editDraft, name: d.value })} style={{ width: "100%" }} />
                      </td>
                      <td>
                        <Dropdown size="small" value={BUDGET_LINE_LABEL[editDraft.budgetLine] ?? ""} selectedOptions={[String(editDraft.budgetLine)]}
                          onOptionSelect={(_, d) => d.optionValue && setEditDraft({ ...editDraft, budgetLine: Number(d.optionValue) })} style={{ minWidth: 120, width: "100%" }}>
                          {BUDGET_LINE_ORDER.map((k) => <Option key={k} value={String(k)}>{BUDGET_LINE_LABEL[k]}</Option>)}
                        </Dropdown>
                      </td>
                      <td>
                        <Input size="small" value={editDraft.vendor} aria-label="Vendor"
                          onChange={(_, d) => setEditDraft({ ...editDraft, vendor: d.value })} style={{ width: "100%" }} />
                      </td>
                      <td>
                        <Input size="small" value={editDraft.assignee} aria-label="Owner"
                          onChange={(_, d) => setEditDraft({ ...editDraft, assignee: d.value })} style={{ width: "100%" }} />
                      </td>
                      <td className="gp-sheet-code">{fiscalLabel(requestYear(e, today))}</td>
                      <td><span className={"gp-spend-stat is-" + st}>{STAGE_LABEL[st]}</span></td>
                      <td className="is-num">
                        <Input size="small" value={editDraft.amount} aria-label="Amount"
                          onChange={(_, d) => setEditDraft({ ...editDraft, amount: d.value })} style={{ width: 88 }} />
                      </td>
                      <td className="is-num gp-muted">—</td>
                      <td className="is-num gp-muted">—</td>
                      <td>
                        <span className="gp-sheet-acts">
                          <Button size="small" appearance="primary" icon={<Checkmark16Regular />} aria-label="Save row" onClick={() => commitEdit(e)} />
                          <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel edit" onClick={() => setEditingId(undefined)} />
                        </span>
                      </td>
                    </tr>
                  );
                }

                return (
                  <Fragment key={e.id}>
                    <tr className={isExp ? "is-expanded" : undefined}>
                      <td>
                        {approved && (
                          <Button size="small" appearance="subtle" className="gp-sheet-expbtn"
                            aria-expanded={isExp} aria-label={isExp ? `Hide expenses for ${e.name}` : `Show expenses for ${e.name}`}
                            icon={isExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                            onClick={() => toggleExpand(e.id)} />
                        )}
                      </td>
                      <td className="gp-sheet-code">{e.reference ?? "—"}</td>
                      <td>
                        <button type="button" className="gp-sheet-link" onClick={() => ctx.open({ type: "request", id: e.id })}>
                          {e.name}
                        </button>
                      </td>
                      <td>{catOf(e)}</td>
                      <td>{e.vendor || <span className="gp-muted">—</span>}</td>
                      <td>{e.assignee || <span className="gp-muted">—</span>}</td>
                      <td className="gp-sheet-code">{fiscalLabel(requestYear(e, today))}</td>
                      <td>
                        <span className={"gp-spend-stat is-" + st}>{STAGE_LABEL[st]}</span>
                        {stale && (
                          <Tooltip content={`Waiting ${waitingDays(e, today)} days`} relationship="description">
                            <Warning16Filled className="gp-record-flag" />
                          </Tooltip>
                        )}
                      </td>
                      <td className="is-num gp-sheet-strong">{money(e.amount ?? 0, true)}</td>
                      <td className={"is-num" + (over ? " is-bad" : "")}>
                        {approved ? (
                          <button type="button" className="gp-link-btn gp-num" onClick={() => toggleExpand(e.id)}>
                            {money(spent, true)}{lines.length > 0 ? ` (${lines.length})` : ""}
                          </button>
                        ) : <span className="gp-muted">—</span>}
                      </td>
                      <td className={"is-num" + (unspent !== undefined && unspent < 0 ? " is-bad" : "")}>
                        {unspent !== undefined ? money(unspent, true) : <span className="gp-muted">—</span>}
                      </td>
                      <td>
                        <span className="gp-sheet-acts">
                          {canInlineEdit && (
                            <Tooltip content="Edit inline" relationship="label">
                              <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${e.name} inline`} onClick={() => startEdit(e)} />
                            </Tooltip>
                          )}
                          <Button size="small" appearance={st === "submitted" || st === "witheo" ? "primary" : "subtle"}
                            onClick={() => ctx.open({ type: "request", id: e.id })}>
                            {st === "submitted" ? "EO email" : st === "witheo" ? "Approve" : "Open"}
                          </Button>
                        </span>
                      </td>
                    </tr>

                    {approved && isExp && (
                      <tr className="gp-sheet-subrow">
                        <td colSpan={12}>
                          <div className="gp-sheet-subwrap">
                            <div className="gp-sheet-subhead">
                              <strong>Logged expenses against {e.name}</strong>
                              <span className="gp-muted gp-small gp-num">
                                {money(spent, true)} of {money(e.amount ?? 0, true)} spent ({lines.length} {lines.length === 1 ? "line" : "lines"})
                              </span>
                            </div>
                            <table className="gp-sheet gp-sheet-inner">
                              <thead>
                                <tr>
                                  <th style={{ width: 112 }}>Date</th>
                                  <th>Description</th>
                                  <th style={{ width: 150 }}>Vendor</th>
                                  <th style={{ width: 120 }}>Invoice / Ref</th>
                                  <th style={{ width: 120 }}>Recorded by</th>
                                  <th className="is-num" style={{ width: 100 }}>Amount</th>
                                  <th style={{ width: 44 }} />
                                </tr>
                              </thead>
                              <tbody>
                                {lines.map((l) => (
                                  <tr key={l.id}>
                                    <td className="gp-sheet-code">{l.date ? fmtDay(l.date, true) : "—"}</td>
                                    <td>{l.name}</td>
                                    <td>{l.vendor || "—"}</td>
                                    <td className="gp-sheet-code">{l.reference || "—"}</td>
                                    <td>{l.assignee || "—"}</td>
                                    <td className="is-num gp-sheet-strong">{money(l.amount ?? 0, true)}</td>
                                    <td>
                                      {isAdmin && (
                                        <Button size="small" appearance="subtle" icon={<Delete16Regular />}
                                          aria-label={`Delete ${l.name}`} onClick={() => setRemovingLine(l)} />
                                      )}
                                    </td>
                                  </tr>
                                ))}
                                {isMember && (
                                  <tr className="gp-sheet-addrow">
                                    <td>
                                      <Input size="small" type="date" aria-label="Expense date" value={draftLine.date}
                                        onChange={(_, d) => setNewLineByReq((p) => ({ ...p, [e.id]: { ...draftLine, date: d.value } }))} />
                                    </td>
                                    <td>
                                      <Input size="small" placeholder="+ Log expense description…" aria-label="Expense description" value={draftLine.name}
                                        onChange={(_, d) => setNewLineByReq((p) => ({ ...p, [e.id]: { ...draftLine, name: d.value } }))}
                                        onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); addQuickLine(e); } }} style={{ width: "100%" }} />
                                    </td>
                                    <td>
                                      <Input size="small" placeholder="Vendor" aria-label="Expense vendor" value={draftLine.vendor}
                                        onChange={(_, d) => setNewLineByReq((p) => ({ ...p, [e.id]: { ...draftLine, vendor: d.value } }))} style={{ width: "100%" }} />
                                    </td>
                                    <td>
                                      <Input size="small" placeholder="Invoice #" aria-label="Invoice reference" value={draftLine.reference}
                                        onChange={(_, d) => setNewLineByReq((p) => ({ ...p, [e.id]: { ...draftLine, reference: d.value } }))} style={{ width: "100%" }} />
                                    </td>
                                    <td className="gp-muted gp-small">{myName(ctx) || "Me"}</td>
                                    <td className="is-num">
                                      <Input size="small" placeholder="0.00" aria-label="Expense amount" value={draftLine.amount}
                                        onChange={(_, d) => setNewLineByReq((p) => ({ ...p, [e.id]: { ...draftLine, amount: d.value } }))}
                                        onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); addQuickLine(e); } }} style={{ width: 88 }} />
                                    </td>
                                    <td>
                                      <Button size="small" appearance="primary" icon={<Add16Regular />} aria-label="Log expense"
                                        disabled={!draftLine.name.trim() || !draftLine.amount.trim()}
                                        onClick={() => addQuickLine(e)} />
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}

              {isMember && (
                <tr className="gp-sheet-addrow">
                  <td />
                  <td className="gp-muted gp-small">New</td>
                  <td>
                    <Input size="small" placeholder="+ Add spending request title…" aria-label="New request title" value={newReq.name}
                      onChange={(_, d) => setNewReq({ ...newReq, name: d.value })}
                      onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); addQuickRequest(); } }} style={{ width: "100%" }} />
                  </td>
                  <td>
                    <Dropdown size="small" aria-label="New request category"
                      value={BUDGET_LINE_LABEL[newReq.budgetLine] ?? ""} selectedOptions={[String(newReq.budgetLine)]}
                      onOptionSelect={(_, d) => d.optionValue && setNewReq({ ...newReq, budgetLine: Number(d.optionValue) })} style={{ minWidth: 120, width: "100%" }}>
                      {BUDGET_LINE_ORDER.map((k) => <Option key={k} value={String(k)}>{BUDGET_LINE_LABEL[k]}</Option>)}
                    </Dropdown>
                  </td>
                  <td>
                    <Input size="small" placeholder="Vendor" aria-label="New request vendor" value={newReq.vendor}
                      onChange={(_, d) => setNewReq({ ...newReq, vendor: d.value })} style={{ width: "100%" }} />
                  </td>
                  <td>
                    <Input size="small" placeholder="Owner" aria-label="New request owner" value={newReq.assignee}
                      onChange={(_, d) => setNewReq({ ...newReq, assignee: d.value })} style={{ width: "100%" }} />
                  </td>
                  <td className="gp-sheet-code">{fiscalLabel(year ?? fiscalYearOf(today))}</td>
                  <td>
                    <Dropdown size="small" aria-label="Payment method"
                      value={PAYMENT_METHOD_LABEL[newReq.paymentMethod] ?? ""} selectedOptions={[String(newReq.paymentMethod)]}
                      onOptionSelect={(_, d) => d.optionValue && setNewReq({ ...newReq, paymentMethod: Number(d.optionValue) })} style={{ minWidth: 92, width: "100%" }}>
                      {Object.entries(PAYMENT_METHOD_LABEL).map(([k, l]) => <Option key={k} value={k}>{l}</Option>)}
                    </Dropdown>
                  </td>
                  <td className="is-num">
                    <Input size="small" placeholder="$ whole" aria-label="New request amount" value={newReq.amount}
                      onChange={(_, d) => setNewReq({ ...newReq, amount: d.value })}
                      onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); addQuickRequest(); } }} style={{ width: 88 }} />
                  </td>
                  <td className="is-num gp-muted">—</td>
                  <td className="is-num gp-muted">—</td>
                  <td>
                    <Button size="small" appearance="primary" icon={<Add16Regular />}
                      disabled={!newReq.name.trim() || !newReq.amount.trim()} onClick={addQuickRequest}>
                      Add
                    </Button>
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={8}>Shown total ({rows.length} {rows.length === 1 ? "request" : "requests"})</td>
                  <td className="is-num">{money(rowTotals.amount, true)}</td>
                  <td className="is-num">{money(rowTotals.spent, true)}</td>
                  <td className={"is-num" + (rowTotals.unspent < 0 ? " is-bad" : "")}>{money(rowTotals.unspent, true)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {removingLine && (
        <ConfirmDialog title={`Delete ${removingLine.name}?`} action="Delete expense" body="Can't be undone."
          onCancel={() => setRemovingLine(undefined)}
          onConfirm={() => {
            const l = removingLine; setRemovingLine(undefined);
            const out = removeExpenseLine(l);
            if (out.ok) ctx.apply(`${l.name} deleted`, out, "admin");
          }} />
      )}
    </div>
  );
}

/* ============================================================================
   TAB 2: SCHEDULE & UNIFIED PHASE CHECKLIST SPREADSHEET
   ============================================================================ */

function ScheduleSheet({ ctx, project, programme }: { ctx: Ctx; project: Project; programme: Programme }) {
  const { data, today } = ctx;
  const admin = ctx.can("admin");
  const isMember = ctx.can("member", project.id);
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const projectPhases = useMemo(() => programme.phases.map((p) => p.phase), [programme.phases]);
  const team = useMemo(() => assignableNames(data, project.id), [data, project.id]);
  const run = runner(ctx);
  const who: Actor = { by: myName(ctx) ?? "", today };

  const [editPhaseId, setEditPhaseId] = useState<string>();
  const [phaseDraft, setPhaseDraft] = useState<{ name: string; status: number; start: string; end: string; gateDue: string }>();
  const [phaseFilter, setPhaseFilter] = useState<string>("all");
  const [editItemId, setEditItemId] = useState<string>();
  const [itemDraft, setItemDraft] = useState<{ name: string; category: string; due: string }>();
  const [removingItem, setRemovingItem] = useState<{ gate: Gate; item: GateRequirement }>();

  const gatedPhases = programme.phases.filter((p) => !!p.gate);
  const [newItem, setNewItem] = useState({
    gateId: programme.currentGate?.gate?.id ?? gatedPhases[0]?.gate?.id ?? "",
    name: "", category: "", due: ""
  });

  const savePhaseInline = (pl: PhasePlan) => {
    if (!phaseDraft) return;
    const ph = pl.phase;
    const outs: Outcome[] = [];
    if (phaseDraft.name.trim() !== ph.name) outs.push(renamePhase(ph, phaseDraft.name));
    const datesChanged = phaseDraft.start !== (ph.start ?? "") || phaseDraft.end !== (ph.end ?? "");
    const gateChanged = !!pl.gate && phaseDraft.gateDue !== (pl.gate.due ?? "");
    if (datesChanged) {
      if (!phaseDraft.start || !phaseDraft.end) { ctx.toast("Enter both start and end dates.", "warning"); return; }
      outs.push(reschedulePhase(projectPhases, ix.gateByPhase, ph.id, phaseDraft.start as ISODay, phaseDraft.end as ISODay, ix.milestones, gateChanged ? phaseDraft.gateDue as ISODay : undefined));
    } else if (gateChanged && pl.gate) {
      if (!phaseDraft.gateDue) { ctx.toast("Pick a gate date.", "warning"); return; }
      outs.push(setGateDate(projectPhases, ix.gateByPhase, pl.gate.id, phaseDraft.gateDue === ph.end ? undefined : phaseDraft.gateDue as ISODay, ix.milestones));
    }
    if (phaseDraft.status !== (ph.status ?? RecordStatus.NotStarted)) outs.push(setPhaseStatus(pl, phaseDraft.status));
    const res = combine(...outs);
    if (!res.ok) { ctx.toast(res.reason, "warning"); return; }
    ctx.apply(`${phaseDraft.name.trim() || ph.name} updated`, res, "admin");
    setEditPhaseId(undefined);
    setPhaseDraft(undefined);
  };

  const checklistRows = useMemo(() => {
    const out: { plan: PhasePlan; gate: Gate; item: GateRequirement; allOnGate: GateRequirement[] }[] = [];
    for (const pl of programme.phases) {
      if (!pl.gate) continue;
      if (phaseFilter !== "all" && pl.phase.id !== phaseFilter) continue;
      const list = sortCriteria(data.gateCriteria.filter((c) => c.gateId === pl.gate!.id));
      for (const item of list) out.push({ plan: pl, gate: pl.gate, item, allOnGate: list });
    }
    return out;
  }, [programme.phases, data.gateCriteria, phaseFilter]);

  const addChecklistRow = () => {
    const targetGateId = phaseFilter !== "all"
      ? programme.phases.find((p) => p.phase.id === phaseFilter)?.gate?.id ?? newItem.gateId
      : newItem.gateId;
    const gate = data.gates.find((g) => g.id === targetGateId);
    if (!gate || !newItem.name.trim()) return;
    const existing = data.gateCriteria.filter((c) => c.gateId === gate.id);
    const out = addCriterion(gate, existing, newItem.name, tempId, {
      category: newItem.category || undefined,
      due: (newItem.due || undefined) as ISODay | undefined
    });
    run(`Checklist item added to ${gateName(gate)}`, out);
    if (out.ok) setNewItem({ ...newItem, name: "", category: "", due: "" });
  };

  return (
    <div className="gp-wb-sec-stack">
      <section className="gp-wb-card">
        <div className="gp-wb-card-head">
          <h2>Phase &amp; Gate Schedule</h2>
          <span className="gp-count">{programme.phases.length} phases</span>
        </div>
        <div className="gp-sheet-wrap">
          <table className="gp-sheet" aria-label="Phase schedule table">
            <thead>
              <tr>
                <th>Phase</th>
                <th style={{ width: 120 }}>Status</th>
                <th style={{ width: 118 }}>Start</th>
                <th style={{ width: 118 }}>End</th>
                <th className="is-num" style={{ width: 64 }}>Days</th>
                <th style={{ width: 100 }}>Baseline</th>
                <th style={{ width: 118 }}>Gate due</th>
                <th style={{ width: 120 }}>Gate</th>
                <th style={{ width: 140 }}>Approver</th>
                <th style={{ width: 84 }} />
              </tr>
            </thead>
            <tbody>
              {programme.phases.map((pl) => {
                const ph = pl.phase;
                const of = subPhaseOf(ph, projectPhases);
                const g = pl.gate;
                const a = pl.assessment;
                const isEditing = editPhaseId === ph.id && !!phaseDraft;
                const days = ph.start && ph.end && isISODay(ph.start) && isISODay(ph.end) && ph.end >= ph.start
                  ? inclusiveWorkdays(ph.start, ph.end) : undefined;

                if (isEditing) {
                  return (
                    <tr key={ph.id} className="is-editing" onKeyDown={(ev) => { if (ev.key === "Escape") setEditPhaseId(undefined); }}>
                      <td>
                        <Input size="small" autoFocus value={phaseDraft.name} aria-label="Phase name"
                          onChange={(_, d) => setPhaseDraft({ ...phaseDraft, name: d.value })} style={{ width: "100%" }} />
                      </td>
                      <td>
                        <Dropdown size="small" value={RECORD_STATUS_LABEL[phaseDraft.status] ?? ""} selectedOptions={[String(phaseDraft.status)]}
                          onOptionSelect={(_, d) => d.optionValue && setPhaseDraft({ ...phaseDraft, status: Number(d.optionValue) })} style={{ minWidth: 106, width: "100%" }}>
                          {Object.entries(RECORD_STATUS_LABEL).map(([k, l]) => <Option key={k} value={k}>{l}</Option>)}
                        </Dropdown>
                      </td>
                      <td>
                        <Input size="small" type="date" disabled={!!g && isGateOpen(g)} value={phaseDraft.start}
                          onChange={(_, d) => setPhaseDraft({ ...phaseDraft, start: d.value })} />
                      </td>
                      <td>
                        <Input size="small" type="date" disabled={!!g && isGateOpen(g)} value={phaseDraft.end}
                          onChange={(_, d) => setPhaseDraft({ ...phaseDraft, end: d.value })} />
                      </td>
                      <td className="is-num gp-muted">{days ? `${days}d` : "—"}</td>
                      <td className="gp-muted">—</td>
                      <td>
                        {g ? (
                          <Input size="small" type="date" disabled={isGateOpen(g)} value={phaseDraft.gateDue}
                            onChange={(_, d) => setPhaseDraft({ ...phaseDraft, gateDue: d.value })} />
                        ) : "—"}
                      </td>
                      <td className="gp-muted">{a ? GATE_STATE_LABEL[a.state] : "No gate"}</td>
                      <td className="gp-muted">{g?.forum || "—"}</td>
                      <td>
                        <span className="gp-sheet-acts">
                          <Button size="small" appearance="primary" icon={<Checkmark16Regular />} aria-label="Save phase" onClick={() => savePhaseInline(pl)} />
                          <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel" onClick={() => setEditPhaseId(undefined)} />
                        </span>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={ph.id}>
                    <td>
                      <span className="gp-wb-phasecell">
                        <span className={"gp-plan-dot " + phaseHue(pl)} aria-hidden="true" />
                        <span className="gp-sheet-strong">{ph.name}</span>
                        {of && <span className="gp-req-cat">{of}</span>}
                      </span>
                    </td>
                    <td>{RECORD_STATUS_LABEL[ph.status ?? RecordStatus.NotStarted]}</td>
                    <td className="gp-sheet-code">{ph.start ? fmtDay(ph.start, true) : "—"}</td>
                    <td className="gp-sheet-code">{ph.end ? fmtDay(ph.end, true) : "—"}</td>
                    <td className="is-num">{days ? `${days}d` : "—"}</td>
                    <td>
                      {pl.baselineSlip === undefined ? <span className="gp-muted">—</span>
                        : pl.baselineSlip > 0 ? <span className="gp-cell-bad">+{pl.baselineSlip}d</span>
                          : pl.baselineSlip < 0 ? <span>{pl.baselineSlip}d</span>
                            : <span className="gp-muted">On track</span>}
                    </td>
                    <td className="gp-sheet-code">{g?.due ? fmtDay(g.due, true) : "—"}</td>
                    <td>
                      {g && a ? (
                        <button type="button" className={"gp-plan-gatebtn is-" + a.state} onClick={() => ctx.open({ type: "gate", id: g.id })}>
                          <GateMark state={a.state} readiness={a.readiness} size={12} locked={pl.locked} />
                          <span>{a.open ? GATE_STATE_LABEL[a.state] : a.total ? `${a.met + a.waived}/${a.total}` : GATE_STATE_LABEL[a.state]}</span>
                        </button>
                      ) : <span className="gp-muted">No gate</span>}
                    </td>
                    <td>{g?.forum || <span className="gp-muted">—</span>}</td>
                    <td>
                      {admin && (
                        <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${ph.name}`}
                          onClick={() => {
                            setEditPhaseId(ph.id);
                            setPhaseDraft({
                              name: ph.name,
                              status: ph.status ?? RecordStatus.NotStarted,
                              start: ph.start ?? "",
                              end: ph.end ?? "",
                              gateDue: g?.due ?? ph.end ?? ""
                            });
                          }}>Edit</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="gp-wb-card">
        <div className="gp-wb-toolbar">
          <h2 className="gp-wb-subh">Phase Checklist</h2>
          <div className="gp-seg" role="group" aria-label="Filter checklist by phase">
            <button type="button" className="gp-seg-btn" aria-pressed={phaseFilter === "all"} onClick={() => setPhaseFilter("all")}>
              All phases
            </button>
            {gatedPhases.map((pl) => (
              <button key={pl.phase.id} type="button" className="gp-seg-btn" aria-pressed={phaseFilter === pl.phase.id}
                onClick={() => setPhaseFilter(pl.phase.id)}>
                {pl.phase.name}
              </button>
            ))}
          </div>
          <span className="gp-spacer" />
          <span className="gp-muted gp-small gp-num">{checklistRows.length} items</span>
        </div>

        <div className="gp-sheet-wrap">
          <table className="gp-sheet" aria-label="Phase checklist table">
            <thead>
              <tr>
                <th style={{ width: 38 }}>Done</th>
                <th style={{ width: 150 }}>Phase</th>
                <th>Checklist item</th>
                <th style={{ width: 120 }}>Label</th>
                <th style={{ width: 140 }}>Owner</th>
                <th style={{ width: 112 }}>Due date</th>
                <th style={{ width: 148 }}>Link</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {checklistRows.map(({ plan, gate, item, allOnGate }) => {
                const status = statusOf(item);
                const settled = isSettled(item);
                const decided = !!plan.assessment && (plan.assessment.open || plan.assessment.state === "failed");
                const editable = admin && !decided;
                const act = requirementActions(gate, item, [], { admin, member: isMember });
                const late = !settled && !!item.due && item.due < today;
                const isEditing = editItemId === item.id && !!itemDraft;

                if (isEditing) {
                  return (
                    <tr key={item.id} className="is-editing" onKeyDown={(ev) => { if (ev.key === "Escape") setEditItemId(undefined); }}>
                      <td />
                      <td className="gp-muted">{plan.phase.name}</td>
                      <td>
                        <Input size="small" autoFocus value={itemDraft.name} aria-label="Checklist item name"
                          onChange={(_, d) => setItemDraft({ ...itemDraft, name: d.value })} style={{ width: "100%" }} />
                      </td>
                      <td>
                        <Input size="small" placeholder="Label" value={itemDraft.category} aria-label="Label"
                          onChange={(_, d) => setItemDraft({ ...itemDraft, category: d.value })} style={{ width: "100%" }} />
                      </td>
                      <td className="gp-muted">{item.assignee || "Unassigned"}</td>
                      <td>
                        <Input size="small" type="date" value={itemDraft.due} aria-label="Due date"
                          onChange={(_, d) => setItemDraft({ ...itemDraft, due: d.value })} />
                      </td>
                      <td />
                      <td>
                        <span className="gp-sheet-acts">
                          <Button size="small" appearance="primary" icon={<Checkmark16Regular />} aria-label="Save item"
                            onClick={() => {
                              const out = updateCriterionDetails(gate, item, allOnGate, {
                                name: itemDraft.name, category: itemDraft.category || undefined, due: (itemDraft.due || undefined) as ISODay | undefined, description: item.description
                              });
                              run("Checklist item saved", out);
                              if (out.ok) setEditItemId(undefined);
                            }} />
                          <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel" onClick={() => setEditItemId(undefined)} />
                        </span>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={item.id} className={settled ? "is-done" : undefined}>
                    <td>
                      {act.mark ? (
                        <Checkbox checked={status === CriterionStatus.Met} aria-label={`Toggle ${item.name}`}
                          onChange={(_, d) => run(d.checked ? `${item.name} complete` : `${item.name} reopened`, markRequirement(gate, item, [], !!d.checked, who))} />
                      ) : (
                        <span className="gp-muted gp-small">{settled ? "✓" : "—"}</span>
                      )}
                    </td>
                    <td>{plan.phase.name}</td>
                    <td className={settled ? "gp-muted" : "gp-sheet-strong"}>
                      {status === CriterionStatus.NotMet && <span className="gp-ov-req-flag">Incomplete · </span>}
                      {status === CriterionStatus.Waived && <span className="gp-muted">Waived · </span>}
                      {item.name}
                    </td>
                    <td>{item.category ? <span className="gp-req-cat">{item.category}</span> : <span className="gp-muted">—</span>}</td>
                    <td>
                      <AssignMenu value={item.assignee} team={team} canAssign={editable} what={item.name}
                        onAssign={(w) => run(w ? `${item.name} assigned to ${w}` : `${item.name} unassigned`, assignCriterion(gate, item, team, w))} />
                    </td>
                    <td className={"gp-sheet-code" + (late ? " is-bad" : "")}>
                      {item.due ? fmtDay(item.due, true) : <span className="gp-muted">—</span>}
                    </td>
                    <td>
                      <RefLink url={item.documentUrl} what={item.name} canEdit={act.link} label
                        onSave={(url) => run(url ? `Link saved on ${item.name}` : `Link removed from ${item.name}`, setRequirementLink(gate, item, url), "member")} />
                    </td>
                    <td>
                      {editable && (
                        <span className="gp-sheet-acts">
                          <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${item.name}`}
                            onClick={() => { setEditItemId(item.id); setItemDraft({ name: item.name, category: item.category ?? "", due: item.due ?? "" }); }} />
                          <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Remove ${item.name}`}
                            onClick={() => setRemovingItem({ gate, item })} />
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {admin && gatedPhases.length > 0 && (
                <tr className="gp-sheet-addrow">
                  <td />
                  <td>
                    {phaseFilter === "all" ? (
                      <Dropdown size="small" aria-label="Phase for new item"
                        value={gatedPhases.find((p) => p.gate!.id === newItem.gateId)?.phase.name ?? ""}
                        selectedOptions={[newItem.gateId]}
                        onOptionSelect={(_, d) => d.optionValue && setNewItem({ ...newItem, gateId: d.optionValue })} style={{ minWidth: 120, width: "100%" }}>
                        {gatedPhases.map((p) => <Option key={p.gate!.id} value={p.gate!.id}>{p.phase.name}</Option>)}
                      </Dropdown>
                    ) : (
                      <span className="gp-muted gp-small">{programme.phases.find((p) => p.phase.id === phaseFilter)?.phase.name}</span>
                    )}
                  </td>
                  <td>
                    <Input size="small" placeholder="+ Add checklist item…" aria-label="New checklist item name" value={newItem.name}
                      onChange={(_, d) => setNewItem({ ...newItem, name: d.value })}
                      onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); addChecklistRow(); } }} style={{ width: "100%" }} />
                  </td>
                  <td>
                    <Input size="small" placeholder="Label (optional)" aria-label="New item label" value={newItem.category}
                      onChange={(_, d) => setNewItem({ ...newItem, category: d.value })} style={{ width: "100%" }} />
                  </td>
                  <td className="gp-muted gp-small">Assign after</td>
                  <td>
                    <Input size="small" type="date" aria-label="New item due date" value={newItem.due}
                      onChange={(_, d) => setNewItem({ ...newItem, due: d.value })} />
                  </td>
                  <td />
                  <td>
                    <Button size="small" appearance="primary" icon={<Add16Regular />} disabled={!newItem.name.trim()} onClick={addChecklistRow}>
                      Add
                    </Button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {removingItem && (
        <ConfirmDialog title={`Remove “${removingItem.item.name}”?`} action="Remove" body="Can't be undone."
          onCancel={() => setRemovingItem(undefined)}
          onConfirm={() => {
            const x = removingItem; setRemovingItem(undefined);
            run(`${x.item.name} removed`, removeCriterion(x.gate, x.item, data.acceptanceCriteria));
          }} />
      )}
    </div>
  );
}

/* ============================================================================
   TAB 3: PROJECT LOG (RAID) SPREADSHEET
   ============================================================================ */

function LogSheet({ ctx, view }: { ctx: Ctx; view: ProjectView }) {
  const { today } = ctx;
  const canEdit = ctx.can("member", view.project.id);
  const [filter, setFilter] = useState<"open" | "alerts" | "closed" | "all">("open");
  const [search, setSearch] = useState("");
  const defaultOwner = myName(ctx) ?? assignableNames(ctx.data, view.project.id)[0] ?? "";
  const [draft, setDraft] = useState({
    type: RaidType.Risk as number, name: "", priority: Priority.Medium as number, assignee: defaultOwner, due: ""
  });

  const rows = useMemo(() => view.raid
    .filter((r) => filter === "all" ? true : filter === "closed" ? !isOpenRaid(r) : filter === "alerts" ? isRaidAlert(r, today) : isOpenRaid(r))
    .filter((r) => matchesSearch(search, [r.name, r.details, r.assignee, RAID_TYPE_LABEL[r.type ?? 100000000]])),
  [view.raid, filter, search, today]);

  const patchRaid = (r: RaidItem, next: Partial<{ type: number; priority: number; status: number; assignee: string; due: string }>) => {
    const out = saveRaid(r, view.project.id, {
      name: r.name,
      type: next.type ?? r.type ?? RaidType.Risk,
      priority: next.priority ?? r.priority ?? Priority.Medium,
      status: next.status ?? r.status ?? RaidStatus.Open,
      assignee: next.assignee ?? r.assignee ?? defaultOwner,
      due: (next.due !== undefined ? (next.due || undefined) : r.due) as ISODay | undefined,
      details: r.details
    }, () => tempId("raid"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`Updated “${r.name}”`, out, "member");
  };

  const addQuick = () => {
    const out = saveRaid(undefined, view.project.id, {
      name: draft.name,
      type: draft.type,
      priority: draft.priority,
      status: RaidStatus.Open,
      assignee: draft.assignee || defaultOwner,
      due: (draft.due || undefined) as ISODay | undefined
    }, () => tempId("raid"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply("Log item added", out, "member");
    setDraft({ ...draft, name: "", due: "" });
  };

  return (
    <section className="gp-wb-card">
      <div className="gp-wb-toolbar">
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
        <FindBox label="Filter log" value={search} onChange={setSearch} />
        <span className="gp-spacer" />
        <span className="gp-muted gp-small gp-num">{rows.length} items</span>
      </div>

      <div className="gp-sheet-wrap">
        <table className="gp-sheet" aria-label="Project log table">
          <thead>
            <tr>
              <th style={{ width: 96 }}>Type</th>
              <th>Title &amp; Notes</th>
              <th style={{ width: 108 }}>Priority</th>
              <th style={{ width: 122 }}>Status</th>
              <th style={{ width: 132 }}>Owner</th>
              <th style={{ width: 126 }}>Due date</th>
              <th style={{ width: 68 }} />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const overdue = isOverdueRaid(r, today);
              const t = r.type ?? RaidType.Risk;
              const tone = t === RaidType.Risk || t === RaidType.Issue ? "is-bad" : t === RaidType.Action ? "is-warn" : "";
              return (
                <tr key={r.id} className={!isOpenRaid(r) ? "is-done" : undefined}>
                  <td><span className={"gp-attn-kind " + tone}>{RAID_TYPE_LABEL[t]}</span></td>
                  <td>
                    <button type="button" className="gp-sheet-link" onClick={() => ctx.open({ type: "raid", id: r.id })}>
                      {r.name}
                    </button>
                    {r.details && <div className="gp-sheet-sub">{r.details}</div>}
                  </td>
                  <td>
                    {canEdit ? (
                      <Dropdown size="small" aria-label={`Priority for ${r.name}`}
                        value={PRIORITY_LABEL[r.priority ?? Priority.Medium]} selectedOptions={[String(r.priority ?? Priority.Medium)]}
                        onOptionSelect={(_, d) => d.optionValue && patchRaid(r, { priority: Number(d.optionValue) })} style={{ minWidth: 92, width: "100%" }}>
                        {[Priority.High, Priority.Medium, Priority.Low].map((p) => <Option key={p} value={String(p)}>{PRIORITY_LABEL[p]}</Option>)}
                      </Dropdown>
                    ) : PRIORITY_LABEL[r.priority ?? Priority.Medium]}
                  </td>
                  <td>
                    {canEdit ? (
                      <Dropdown size="small" aria-label={`Status for ${r.name}`}
                        value={RAID_STATUS_LABEL[r.status ?? RaidStatus.Open]} selectedOptions={[String(r.status ?? RaidStatus.Open)]}
                        onOptionSelect={(_, d) => d.optionValue && patchRaid(r, { status: Number(d.optionValue) })} style={{ minWidth: 108, width: "100%" }}>
                        {[RaidStatus.Open, RaidStatus.InProgress, RaidStatus.Closed].map((s) => (
                          <Option key={s} value={String(s)}>{RAID_STATUS_LABEL[s]}</Option>
                        ))}
                      </Dropdown>
                    ) : RAID_STATUS_LABEL[r.status ?? RaidStatus.Open]}
                  </td>
                  <td>{r.assignee || <span className="gp-muted">Unassigned</span>}</td>
                  <td className={"gp-sheet-code" + (overdue ? " is-bad" : "")}>
                    {r.due ? (overdue ? `${fmtDay(r.due, true)} (${relDays(daysBetween(today, r.due))})` : fmtDay(r.due, true)) : <span className="gp-muted">—</span>}
                  </td>
                  <td>
                    <Button size="small" appearance="subtle" icon={<Open16Regular />} aria-label={`Open ${r.name}`}
                      onClick={() => ctx.open({ type: "raid", id: r.id })} />
                  </td>
                </tr>
              );
            })}

            {canEdit && (
              <tr className="gp-sheet-addrow">
                <td>
                  <Dropdown size="small" aria-label="New log item type"
                    value={RAID_TYPE_LABEL[draft.type]} selectedOptions={[String(draft.type)]}
                    onOptionSelect={(_, d) => d.optionValue && setDraft({ ...draft, type: Number(d.optionValue) })} style={{ minWidth: 88, width: "100%" }}>
                    {[RaidType.Risk, RaidType.Issue, RaidType.Decision, RaidType.Action].map((t) => <Option key={t} value={String(t)}>{RAID_TYPE_LABEL[t]}</Option>)}
                  </Dropdown>
                </td>
                <td>
                  <Input size="small" placeholder="+ Add risk, issue, action, or decision…" aria-label="New log item title" value={draft.name}
                    onChange={(_, d) => setDraft({ ...draft, name: d.value })}
                    onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); addQuick(); } }} style={{ width: "100%" }} />
                </td>
                <td>
                  <Dropdown size="small" aria-label="New item priority"
                    value={PRIORITY_LABEL[draft.priority]} selectedOptions={[String(draft.priority)]}
                    onOptionSelect={(_, d) => d.optionValue && setDraft({ ...draft, priority: Number(d.optionValue) })} style={{ minWidth: 92, width: "100%" }}>
                    {[Priority.High, Priority.Medium, Priority.Low].map((p) => <Option key={p} value={String(p)}>{PRIORITY_LABEL[p]}</Option>)}
                  </Dropdown>
                </td>
                <td className="gp-muted gp-small">Open</td>
                <td>
                  <Input size="small" placeholder="Owner" aria-label="New item owner" value={draft.assignee}
                    onChange={(_, d) => setDraft({ ...draft, assignee: d.value })} style={{ width: "100%" }} />
                </td>
                <td>
                  <Input size="small" type="date" aria-label="New item due date" value={draft.due}
                    onChange={(_, d) => setDraft({ ...draft, due: d.value })} />
                </td>
                <td>
                  <Button size="small" appearance="primary" icon={<Add16Regular />} disabled={!draft.name.trim()} onClick={addQuick}>
                    Add
                  </Button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
