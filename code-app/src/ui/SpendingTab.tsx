/** A project's Spending tab: the budget strip, spending requests with inline-expandable ExpenseGrid ledgers
 *  for approved commitments, and RequestDetails rendered inside the shared right-side InspectorDrawer. */
import {
  Button,
  Menu, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowDownload16Regular, ArrowUndo16Regular, Attach16Regular, ChevronDown16Regular, ChevronRight16Regular, Delete16Regular,
  Dismiss12Regular, DocumentPdf20Regular, Edit16Regular, MoreHorizontal16Regular, Warning16Filled, Warning16Regular
} from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { BUDGET_LINE_LABEL, CommentTarget, PAYMENT_METHOD_LABEL } from "../domain/choices.ts";
import { fourLayerSummary, projectComponents, spendingFiscalYears } from "../domain/components.ts";
import { fmtDay } from "../domain/dates.ts";
import { projectFiscalXlsx, XLSX_MIME } from "../domain/exportXlsx.ts";
import {
  applyApproval, approvalActions, canLogExpenses, fiscalLabel, fiscalPlanOf, fundsLabel, lineYear, parseBudgetAllocations, projectCode,
  removeExpense, removeExpenseLine, requestLines, requestYear, saveBudgetAllocations, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL,
  type BudgetAllocations, type ProjectView, type SpendFilter, type YearAllocations
} from "../domain/project.ts";
import { recordMoment } from "../domain/approvalRecord.ts";
import { isStale, recallDraft, waitingDays } from "../domain/emailApproval.ts";
import type { Expense, ExpenseLine, ISODay } from "../domain/types.ts";
import {
  approveEo, attachEoApproval, eoEmailOf, eoNameOf,
  forApprovalDraft, isPm, requesterOf, returnOf, sendEoEmail, viewApproval, type EoApprovalExtras
} from "./approval.ts";
import type { ForApprovalEmail } from "../domain/emailApproval.ts";
import { BudgetMeter, FindBox, ItemLink, ShowAll, approveImpact, money, useShowAll } from "./bits.tsx";
import { UpdatesSection } from "./UpdatesSection.tsx";
import { TABLE_PAGE, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ApproveEoDialog, DraftEoDialog, ReturnDialog } from "./forms.tsx";
import { downloadBytes } from "./files.ts";
import { inspectorOfRoute } from "./route.ts";
import { ConfirmDialog } from "./setupForms.tsx";
import { useInPlaceDraft } from "./InlineEdit.tsx";

/** A logged expense being recorded (line undefined) or corrected (line set). */
export type LineEdit = { expense: Expense; line?: ExpenseLine };

export const category = (e: Expense) => BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "";

/** A request's status, the same in its project and in the Portfolio queue: the stage, any warning, and its date.
 *  Warnings are never hover-only: the flag is focusable and labelled, and the sub line says what it says. */
export function StageCell({ e, today }: { e: Expense; today: ISODay }) {
  const st = stageOf(e);
  const stale = st === "witheo" && isStale(e, today);
  const base = st === "submitted" ? (e.submittedOn ? `Since ${fmtDay(e.submittedOn, true)}` : " ")
    : st === "witheo" ? (e.sentToEoAt ? `Sent ${fmtDay(e.sentToEoAt.slice(0, 10), true)}` : e.submittedOn ? `Since ${fmtDay(e.submittedOn, true)}` : "Waiting for reply")
    : e.decisionDate ? fmtDay(e.decisionDate, true) : " ";
  const note = [base.trim() ? base : undefined,
    stale ? `waiting ${waitingDays(e, today)} days` : undefined].filter(Boolean).join(" \u00b7 ");
  return (
    <>
      <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
      {stale && (
        <Tooltip relationship="description" content={`Waiting ${waitingDays(e, today)} days`}>
          <Warning16Filled className="gp-record-flag" tabIndex={0} role="img" aria-label={`Waiting ${waitingDays(e, today)} days`} />
        </Tooltip>
      )}
      <span className="gp-cell-sub">{note || " "}</span>
    </>
  );
}

const roundCents = (n: number) => Math.round(n * 100) / 100;
const fmtSigned = (n: number | undefined) => n === undefined ? "—" : n < 0 ? `-${money(-n)}` : money(n);

export function SpendingTab({
  ctx, view, item, filter: propFilter, onFilter, search: propSearch, onSearch, year: propYear, onYear, expanded: propExpanded, onExpanded, onEdit, onLog, canLogExpense, onLogNew
}: {
  ctx: Ctx; view: ProjectView; /** A request to open (from a link). */ item?: string;
  filter?: SpendFilter; onFilter?(f: SpendFilter): void;
  search?: string; onSearch?(s: string): void;
  year?: number; onYear?(y: number | undefined): void;
  expanded?: Set<string>; onExpanded?(next: Set<string>): void;
  onEdit(e: Expense | "new"): void; onLog(x: LineEdit): void;
  canLogExpense?: boolean; onLogNew?(): void;
}) {
  const b = view.budget;
  const [localYear, setLocalYear] = useState<number>();
  const year = onYear ? propYear : localYear;
  const setYear = onYear ?? setLocalYear;
  const [extraYears, setExtraYears] = useState<number[]>([]);
  const expenses = year === undefined ? view.expenses : view.expenses.filter((e) => requestYear(e, ctx.today) === year);
  const counts = spendCounts(expenses);
  const [localFilter, setLocalFilter] = useState<SpendFilter>("all");
  const filter = onFilter ? (propFilter ?? "all") : localFilter;
  const setFilter = onFilter ?? setLocalFilter;
  const [localSearch, setLocalSearch] = useState("");
  const search = onSearch ? (propSearch ?? "") : localSearch;
  const setSearch = onSearch ?? setLocalSearch;
  const [localExpanded, setLocalExpanded] = useState<Set<string>>(() => new Set());
  const expanded = onExpanded ? (propExpanded ?? localExpanded) : localExpanded;
  const setExpanded = (updater: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    const next = typeof updater === "function" ? updater(expanded) : updater;
    (onExpanded ?? setLocalExpanded)(next);
  };
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();
  const [catFilter, setCatFilter] = useState<number>();
  const initialAllocs = useMemo(() => parseBudgetAllocations(view.project.budgetAllocations), [view.project.budgetAllocations]);

  const basePlan = useMemo(
    () => fiscalPlanOf(view.project, ctx.data.phases, ctx.data.gates, view.expenses, ctx.data.expenseLines, ctx.today, extraYears),
    [view.project, ctx.data.phases, ctx.data.gates, view.expenses, ctx.data.expenseLines, ctx.today, extraYears]
  );
  const projComponents = useMemo(() => projectComponents(ctx.data, view.project.id), [ctx.data, view.project.id]);
  const compById = useMemo(() => new Map(projComponents.map((c) => [c.id, c])), [projComponents]);
  const fyToggleYears = useMemo(
    () => spendingFiscalYears(basePlan, projComponents, view.project.id),
    [basePlan, projComponents, view.project.id]
  );
  const layers = useMemo(
    () => fourLayerSummary(view.project, projComponents, view.expenses, ctx.data.expenseLines, basePlan, ctx.today, year),
    [view.project, projComponents, view.expenses, ctx.data.expenseLines, basePlan, ctx.today, year]
  );

  // Build editable draft map per FY: { [fy]: { lines: { [cat]: string }, contingency: string } }.
  const buildDrafts = (allocs: BudgetAllocations, singleFy?: number): Record<number, { lines: Record<number, string>; contingency: string }> => {
    const out: Record<number, { lines: Record<number, string>; contingency: string }> = {};
    if (allocs.byYear && Object.keys(allocs.byYear).length > 0) {
      for (const [yk, yb] of Object.entries(allocs.byYear)) {
        const fy = Number(yk);
        out[fy] = {
          lines: Object.fromEntries(Object.entries(yb.lines).map(([c, v]) => [Number(c), String(v)])),
          contingency: yb.contingency ? String(yb.contingency) : ""
        };
      }
    } else if (singleFy !== undefined && (allocs.contingency !== undefined || Object.keys(allocs.lines).length > 0)) {
      out[singleFy] = {
        lines: Object.fromEntries(Object.entries(allocs.lines).map(([c, v]) => [Number(c), String(v)])),
        contingency: allocs.contingency ? String(allocs.contingency) : ""
      };
    }
    return out;
  };

  const singleFy = basePlan.multiYear ? undefined : basePlan.years[0];
  const [draftByYear, setDraftByYear] = useState<Record<number, { lines: Record<number, string>; contingency: string }>>(
    () => buildDrafts(initialAllocs, singleFy)
  );
  const [allocErr, setAllocErr] = useState<string>();
  const [draftDirty, setDraftDirty] = useState(false);
  useInPlaceDraft(draftDirty);
  const parseMoneyInput = (raw: string) => raw.replace(/[$,\s]/g, "");

  const dirtyRef = useRef(false);
  dirtyRef.current = draftDirty;
  useEffect(() => {
    if (dirtyRef.current) return;
    setDraftByYear(buildDrafts(initialAllocs, singleFy));
    setAllocErr(undefined);
    setDraftDirty(false);
  }, [initialAllocs, singleFy]);

  // Live preview of the fiscal plan reflecting any in-progress typed numbers.
  const plan = useMemo(() => {
    if (!draftDirty) return basePlan;
    const byYear: Record<number, YearAllocations> = {};
    for (const [yk, yd] of Object.entries(draftByYear)) {
      const fy = Number(yk);
      const lines: Record<number, number> = {};
      for (const [ck, raw] of Object.entries(yd.lines)) {
        const t = parseMoneyInput(raw);
        if (t !== "" && Number.isFinite(Number(t))) lines[Number(ck)] = Number(t);
      }
      const cRaw = parseMoneyInput(yd.contingency);
      const contingency = cRaw !== "" && Number.isFinite(Number(cRaw)) ? Number(cRaw) : undefined;
      if (contingency !== undefined || Object.keys(lines).length > 0) {
        byYear[fy] = { ...(contingency !== undefined ? { contingency } : {}), lines };
      }
    }
    const previewProject = { ...view.project, budgetAllocations: JSON.stringify({ version: 2, byYear }) };
    return fiscalPlanOf(previewProject, ctx.data.phases, ctx.data.gates, view.expenses, ctx.data.expenseLines, ctx.today, extraYears);
  }, [basePlan, draftDirty, draftByYear, view.project, ctx.data.phases, ctx.data.gates, view.expenses, ctx.data.expenseLines, ctx.today, extraYears]);

  const commitAllocs = (nextDrafts: Record<number, { lines: Record<number, string>; contingency: string }> = draftByYear) => {
    const byYear: Record<number, YearAllocations> = {};
    for (const [yk, yd] of Object.entries(nextDrafts)) {
      const fy = Number(yk);
      const lines: Record<number, number> = {};
      for (const [ck, raw] of Object.entries(yd.lines)) {
        const t = parseMoneyInput(raw);
        if (!t) continue;
        lines[Number(ck)] = Number(t);
      }
      const cRaw = parseMoneyInput(yd.contingency);
      const contingency = cRaw ? Number(cRaw) : undefined;
      if (contingency !== undefined || Object.keys(lines).length > 0) {
        byYear[fy] = { ...(contingency !== undefined ? { contingency } : {}), lines };
      }
    }
    const payload: BudgetAllocations = { version: 2, lines: {}, byYear };
    const out = saveBudgetAllocations(view.project, payload);
    if (!out.ok) { setAllocErr(out.reason); return; }
    setAllocErr(undefined);
    setDraftDirty(false);
    setEditingForecast(false);
    if (out.patches.length) ctx.apply(`Budget allocations updated for ${view.project.name}`, out, "admin");
  };

  const assignLegacyToYear = (targetFy: number) => {
    const payload: BudgetAllocations = {
      version: 2,
      lines: {},
      byYear: {
        [targetFy]: {
          ...(initialAllocs.contingency !== undefined ? { contingency: initialAllocs.contingency } : {}),
          lines: { ...initialAllocs.lines }
        }
      }
    };
    const out = saveBudgetAllocations(view.project, payload);
    if (!out.ok) { setAllocErr(out.reason); return; }
    setAllocErr(undefined);
    setDraftDirty(false);
    if (out.patches.length) ctx.apply(`Assigned forecast to ${fiscalLabel(targetFy)}`, out, "admin");
    setYear(targetFy);
  };

  const revertAllocs = () => {
    setDraftByYear(buildDrafts(initialAllocs, singleFy));
    setAllocErr(undefined);
    setDraftDirty(false);
    setEditingForecast(false);
  };

  const [catOpen, setCatOpen] = useState(true);
  const [editingForecast, setEditingForecast] = useState(false);
  const handledItem = useRef<string | undefined>(undefined);
  useEffect(() => {
    setCatFilter(undefined);
    setExtraYears([]);
    setCatOpen(true);
    setEditingForecast(false);
  }, [view.project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!item || handledItem.current === item) return;
    const found = view.expenses.find((e) => e.id === item);
    if (!found) return;
    handledItem.current = item;
    if (stageOf(found) === "approved") {
      setExpanded((prev) => (prev.has(item) ? prev : new Set([...prev, item])));
    } else {
      ctx.open({ type: "request", id: item });
    }
  }, [item, view.expenses, ctx]);
  const isMember = ctx.can("member", view.project.id);
  const isAdmin = ctx.can("admin");
  const activeCatFilter = isAdmin ? catFilter : undefined;
  const [viewMode, setViewMode] = useState<"requests" | "expenses">("requests");
  const [reqSort, setReqSort] = useState<"recent" | "amount" | "spent" | "left">("recent");
  const [expSort, setExpSort] = useState<"recent" | "amount" | "name">("recent");

  const rows = useMemo(() => {
    const base = spendRows(expenses, filter, search, category);
    const filtered = activeCatFilter === undefined ? base : base.filter((e) => (e.budgetLine ?? 100000006) === activeCatFilter);
    if (reqSort === "recent") return filtered;
    return [...filtered].sort((a, b) => {
      if (reqSort === "amount") return (b.amount ?? 0) - (a.amount ?? 0);
      const sa = spentOf(a, ctx.data.expenseLines).spent;
      const sb = spentOf(b, ctx.data.expenseLines).spent;
      if (reqSort === "spent") return sb - sa;
      const la = stageOf(a) === "approved" ? (a.amount ?? 0) - sa : -Infinity;
      const lb = stageOf(b) === "approved" ? (b.amount ?? 0) - sb : -Infinity;
      return lb - la;
    });
  }, [expenses, filter, search, activeCatFilter, reqSort, ctx.data.expenseLines]);

  const reqTotals = useMemo(() => {
    let committed = 0;
    let pending = 0;
    let spent = 0;
    for (const e of rows) {
      const st = stageOf(e);
      if (st === "approved") {
        committed = roundCents(committed + (e.amount ?? 0));
        spent = roundCents(spent + spentOf(e, ctx.data.expenseLines).spent);
      } else if (st === "submitted" || st === "witheo") {
        pending = roundCents(pending + (e.amount ?? 0));
      }
    }
    return { committed, pending, spent, left: roundCents(committed - spent) };
  }, [rows, ctx.data.expenseLines]);

  const projectLines = useMemo(() => {
    const byId = new Map(view.expenses.map((e) => [e.id, e]));
    return ctx.data.expenseLines
      .map((line) => ({ line, parent: byId.get(line.expenseId) }))
      .filter((x): x is { line: ExpenseLine; parent: Expense } => !!x.parent);
  }, [view.expenses, ctx.data.expenseLines]);

  const yearLinesCount = useMemo(() => {
    if (year === undefined) return projectLines.length;
    return projectLines.filter(({ line }) => lineYear(line, ctx.today) === year).length;
  }, [projectLines, year, ctx.today]);

  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = projectLines.filter(({ line, parent }) => {
      if (year !== undefined && lineYear(line, ctx.today) !== year) return false;
      if (activeCatFilter !== undefined && (parent.budgetLine ?? 100000006) !== activeCatFilter) return false;
      if (!q) return true;
      const hay = [
        line.name,
        line.vendor,
        line.reference,
        parent.name,
        category(parent),
        PAYMENT_METHOD_LABEL[parent.paymentMethod ?? -1]
      ].filter(Boolean).join(" ").toLowerCase();
      return hay.includes(q);
    });
    return [...list].sort((a, b) => {
      if (expSort === "amount") return (b.line.amount ?? 0) - (a.line.amount ?? 0);
      if (expSort === "name") return a.line.name.localeCompare(b.line.name);
      return (b.line.date ?? "").localeCompare(a.line.date ?? "") || a.line.name.localeCompare(b.line.name);
    });
  }, [projectLines, year, ctx.today, activeCatFilter, search, expSort]);

  const expTotal = useMemo(
    () => roundCents(filteredLines.reduce((s, x) => s + (x.line.amount ?? 0), 0)),
    [filteredLines]
  );

  const [showAll, onShowAll] = useShowAll(filter, search, year, activeCatFilter, viewMode, reqSort, expSort);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const { shown: shownLines, more: moreLines } = pageOf(filteredLines, showAll, TABLE_PAGE);
  const activeInspect = inspectorOfRoute(ctx.route);
  const openReqId = activeInspect?.type === "request" ? activeInspect.id : undefined;

  // Which FY is currently being viewed/edited in the Fiscal Plan table?
  const activeFyPlan = year !== undefined ? plan.byYear.find((y) => y.fy === year) : undefined;
  const editingFy = activeFyPlan ? activeFyPlan.fy : (!plan.multiYear ? plan.years[0] : undefined);
  const tableRows = activeFyPlan ? activeFyPlan.rows : plan.totals.rows;
  const tableCont = activeFyPlan ? activeFyPlan.contingency : plan.totals.contingency;
  const tableForecast = activeFyPlan ? (activeFyPlan.hasForecast ? activeFyPlan.forecast : undefined) : (plan.totals.hasAllocations ? plan.totals.totalAllocated : undefined);
  const tableCommitted = activeFyPlan ? activeFyPlan.committed : plan.totals.committed;
  const tableAvailable = tableForecast !== undefined ? roundCents(tableForecast - tableCommitted) : undefined;
  const tableOver = activeFyPlan ? activeFyPlan.over : plan.totals.over;
  const tableSpent = activeFyPlan ? activeFyPlan.spent : plan.totals.spent;
  const tableLeft = activeFyPlan ? activeFyPlan.left : plan.totals.left;
  const tableOverspent = activeFyPlan ? activeFyPlan.overspent : plan.totals.overspent;
  const canEditForecast = isAdmin && (editingFy !== undefined || (plan.multiYear && !plan.hasLegacyUnassigned));
  const showForecastInputs = canEditForecast && editingForecast;
  const isMultiFyEdit = showForecastInputs && plan.multiYear && year === undefined;
  const addableYears = useMemo(() => {
    const minY = plan.years[0];
    const maxY = plan.years[plan.years.length - 1];
    const candidates = [minY - 1, maxY + 1, maxY + 2, maxY + 3];
    return [...new Set(candidates)].filter((y) => !plan.years.includes(y)).sort((a, b) => a - b);
  }, [plan.years]);
  const fySpanLabel = plan.years.length > 1
    ? `${fiscalLabel(plan.years[0], true)} – ${fiscalLabel(plan.years[plan.years.length - 1], true)}`
    : fiscalLabel(plan.years[0]);

  const setDraftLine = (fy: number, cat: number, value: string) => {
    setDraftDirty(true);
    setAllocErr(undefined);
    setDraftByYear((prev) => {
      const cur = prev[fy] ?? { lines: {}, contingency: "" };
      return { ...prev, [fy]: { ...cur, lines: { ...cur.lines, [cat]: value } } };
    });
  };
  const setDraftContingency = (fy: number, value: string) => {
    setDraftDirty(true);
    setAllocErr(undefined);
    setDraftByYear((prev) => {
      const cur = prev[fy] ?? { lines: {}, contingency: "" };
      return { ...prev, [fy]: { ...cur, contingency: value } };
    });
  };

  return (
    <div className="gp-sb-spend">
      <div className="gp-tab-head">
        <div className="gp-seg" role="group" aria-label="Spending view">
          <button type="button" className="gp-seg-btn" aria-pressed={viewMode === "requests"} onClick={() => setViewMode("requests")}>
            Requests <span className="gp-count">{counts.all}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={viewMode === "expenses"} onClick={() => setViewMode("expenses")}>
            Expenses <span className="gp-count">{yearLinesCount}</span>
          </button>
        </div>
        <div className="gp-tab-head-acts">
          <Button
            appearance="subtle"
            size="small"
            icon={<ArrowDownload16Regular />}
            aria-label="Export spending to Excel"
            onClick={() => {
              const bytes = projectFiscalXlsx(view, plan, ctx.data.expenseLines, ctx.today);
              downloadBytes(bytes, `${projectCode(view.project).toLowerCase()}-fiscal-plan-${ctx.today}.xlsx`, XLSX_MIME);
            }}
          >
            Export Excel
          </Button>
          {isMember && canLogExpense && onLogNew && (
            <Button appearance="secondary" size="small" icon={<Add16Regular />} onClick={onLogNew}>New expense</Button>
          )}
          {isMember && <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={() => onEdit("new")}>New request</Button>}
        </div>
      </div>

      <div className="gp-fy-bar gp-spend-fy-bar" role="group" aria-label="Fiscal year filter">
        <button
          type="button"
          className={"gp-fy-pill" + (year === undefined ? " is-active" : "")}
          aria-pressed={year === undefined}
          onClick={() => setYear(undefined)}
        >
          All FYs
        </button>
        {fyToggleYears.map((fy) => (
          <button
            key={fy}
            type="button"
            className={"gp-fy-pill" + (year === fy ? " is-active" : "")}
            aria-pressed={year === fy}
            onClick={() => setYear(fy)}
          >
            {fiscalLabel(fy)}
          </button>
        ))}
      </div>

      <section className="gp-sb-budget gp-kpi-strip" aria-label="Four-layer budget summary">
        <dl className="gp-kpi-grid gp-four-layer-grid">
          <div className="gp-kpi">
            <dt>Budget</dt>
            <dd>{layers.budget !== undefined && layers.budget > 0 ? money(layers.budget) : "—"}</dd>
          </div>
          <div className="gp-kpi">
            <dt>Component estimates</dt>
            <dd>
              {money(layers.estimate)}
              {layers.componentCount > 0 && (
                <span className="gp-kpi-sub">{layers.componentCount} {layers.componentCount === 1 ? "component" : "components"} · planning</span>
              )}
            </dd>
          </div>
          <div className="gp-kpi">
            <dt>Committed (EO approved)</dt>
            <dd>
              {money(layers.committed)}
              {layers.pending > 0 && <span className="gp-kpi-sub">+{money(layers.pending)} pending</span>}
            </dd>
          </div>
          <div className="gp-kpi">
            <dt>Spent</dt>
            <dd>
              {money(layers.spent)}
              {layers.committedVsSpent < 0 && <span className="gp-kpi-sub is-bad">+{money(-layers.committedVsSpent)} over</span>}
            </dd>
          </div>
        </dl>
        <div className="gp-variance-strip" aria-label="Key spending variances">
          <div className="gp-var-item">
            <span className="gp-var-label">Budget vs. Estimate</span>
            <span className="gp-var-hint">Scope affordability</span>
            <strong className={"gp-var-val" + (layers.budgetVsEstimate !== undefined && layers.budgetVsEstimate < 0 ? " is-bad" : "")}>
              {fmtSigned(layers.budgetVsEstimate)}
            </strong>
          </div>
          <div className="gp-var-item">
            <span className="gp-var-label">Estimate vs. Committed</span>
            <span className="gp-var-hint">Unapproved exposure</span>
            <strong className={"gp-var-val" + (layers.estimateVsCommitted > 0 ? " is-warn" : "")}>
              {fmtSigned(layers.estimateVsCommitted)}
            </strong>
          </div>
          <div className="gp-var-item">
            <span className="gp-var-label">Committed vs. Spent</span>
            <span className="gp-var-hint">FY-end burn risk</span>
            <strong className={"gp-var-val" + (layers.committedVsSpent < 0 ? " is-bad" : "")}>
              {fmtSigned(layers.committedVsSpent)}
            </strong>
          </div>
        </div>
        {b.budget > 0 && year === undefined && (
          <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
        )}
      </section>

      {isAdmin && (
      <section className="gp-cat-budget" aria-label="Budget plan">
        <div className="gp-cat-budget-head">
          <button type="button" className="gp-cat-budget-toggle" aria-expanded={catOpen} onClick={() => setCatOpen((v) => !v)}>
            {catOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
            <span>Budget plan</span>
            <span className="gp-cat-budget-meta">
              {fySpanLabel}
              {plan.totals.hasAllocations && ` · Forecast ${money(plan.totals.totalAllocated)}`}
              {b.budget > 0 && plan.totals.hasAllocations && plan.totals.totalAllocated > b.budget && (
                <span className="gp-cell-bad"> · Over budget</span>
              )}
            </span>
          </button>
          <div className="gp-cat-budget-acts">
            {canEditForecast && catOpen && !editingForecast && !draftDirty && (
              <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditingForecast(true)}>Edit forecast</Button>
            )}
            {isAdmin && (draftDirty || (canEditForecast && editingForecast)) && (draftDirty ? (
              <>
                <Button size="small" appearance="subtle" onClick={revertAllocs}>Discard</Button>
                <Button size="small" appearance="primary" onClick={() => commitAllocs()}>Save forecast</Button>
              </>
            ) : (
              <Button size="small" appearance="subtle" onClick={() => setEditingForecast(false)}>Done</Button>
            ))}
            {isAdmin && catOpen && addableYears.length > 0 && (
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Button appearance="subtle" size="small" icon={<Add16Regular />} className="gp-fy-add-btn" aria-label="Add fiscal year">FY</Button>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {addableYears.map((fy) => (
                      <MenuItem key={fy} onClick={() => {
                        setExtraYears((prev) => (prev.includes(fy) ? prev : [...prev, fy]));
                        setYear(fy);
                      }}>
                        Add {fiscalLabel(fy)}
                      </MenuItem>
                    ))}
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
          </div>
        </div>
        {catOpen && (
          <>
            {plan.multiYear && (
              <div className="gp-fy-bar" role="group" aria-label="Fiscal year scope">
                <button
                  type="button"
                  className={"gp-fy-pill" + (year === undefined ? " is-active" : "")}
                  aria-pressed={year === undefined}
                  onClick={() => setYear(undefined)}
                >
                  All FYs
                </button>
                {plan.byYear.map((y) => (
                  <button
                    key={y.fy}
                    type="button"
                    className={"gp-fy-pill" + (year === y.fy ? " is-active" : "")}
                    aria-pressed={year === y.fy}
                    onClick={() => setYear(y.fy)}
                  >
                    <span>{y.shortLabel}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="gp-cat-budget-wrap">

            {plan.multiYear && year === undefined && !isMultiFyEdit && (
              <table className="gp-cat-budget-table gp-fy-summary-table" aria-label="Spending by fiscal year">
                <thead>
                  <tr>
                    <th>Fiscal year</th>
                    <th className="gp-cat-col-plan">Forecast</th>
                    <th>Committed</th>
                    <th>Available</th>
                    <th>Spent</th>
                    <th>Left</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.byYear.map((y) => {
                    const avail = y.hasForecast ? roundCents(y.forecast - y.committed) : undefined;
                    return (
                    <tr key={y.fy} className={y.overspent ? "is-over" : undefined} onClick={() => setYear(y.fy)}>
                      <td>
                        <button type="button" className="gp-cat-row-btn gp-fy-row-btn" onClick={(e) => { e.stopPropagation(); setYear(y.fy); }}>
                          {y.label}
                        </button>
                      </td>
                      <td className="gp-cat-col-plan">{y.hasForecast ? money(y.forecast) : "—"}</td>
                      <td title={y.pending > 0 ? `+${money(y.pending)} pending` : undefined}>{money(y.committed)}</td>
                      <td className={y.over ? "gp-cell-bad" : undefined}>{fmtSigned(avail)}</td>
                      <td>{money(y.spent)}</td>
                      <td className={y.overspent ? "gp-cell-bad" : undefined}>
                        {y.overspent && <Warning16Regular aria-label="Spent exceeds committed" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                        {fmtSigned(y.left)}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td className="gp-cat-col-plan">{plan.totals.hasAllocations ? money(plan.totals.totalAllocated) : "—"}</td>
                    <td>{money(plan.totals.committed)}</td>
                    <td className={plan.totals.over ? "gp-cell-bad" : undefined}>
                      {fmtSigned(plan.totals.hasAllocations ? roundCents(plan.totals.totalAllocated - plan.totals.committed) : undefined)}
                    </td>
                    <td>{money(plan.totals.spent)}</td>
                    <td className={plan.totals.overspent ? "gp-cell-bad" : undefined}>
                      {plan.totals.overspent && <Warning16Regular aria-label="Spent exceeds committed" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                      {fmtSigned(plan.totals.left)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}

            {plan.hasLegacyUnassigned && year === undefined && isAdmin && (
              <div className="gp-fy-note">
                <span>Existing forecast isn&apos;t split by fiscal year yet. Select a year above to plan by FY, or</span>
                <button type="button" className="gp-link-btn" onClick={() => assignLegacyToYear(plan.years[0])}>
                  assign to {fiscalLabel(plan.years[0])}
                </button>
                <span>.</span>
              </div>
            )}

            {isMultiFyEdit ? (
              <table className="gp-cat-budget-table gp-fy-matrix-table" aria-label="Edit forecast by fiscal year">
                <thead>
                  <tr>
                    <th>Category</th>
                    {plan.byYear.map((y) => (
                      <th key={y.fy} className="gp-cat-col-plan">{y.shortLabel}</th>
                    ))}
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {tableRows.map((r) => (
                    <tr key={r.category}>
                      <td>{r.label}</td>
                      {plan.byYear.map((y) => {
                        const draftVal = draftByYear[y.fy]?.lines[r.category] ?? "";
                        return (
                          <td key={y.fy} className="gp-cat-col-plan">
                            <span className="gp-cat-plan-edit">
                              <span className="gp-cat-plan-cur" aria-hidden="true">$</span>
                              <input
                                type="text"
                                inputMode="decimal"
                                className="gp-cat-plan-input"
                                aria-label={`Forecast ${r.label} (${y.label})`}
                                placeholder="—"
                                value={draftVal}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => setDraftLine(y.fy, r.category, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") { e.preventDefault(); commitAllocs(); }
                                  else if (e.key === "Escape") { e.preventDefault(); revertAllocs(); (e.currentTarget as HTMLInputElement).blur(); }
                                }}
                              />
                            </span>
                          </td>
                        );
                      })}
                      <td>{r.allocated !== undefined ? money(r.allocated) : "—"}</td>
                    </tr>
                  ))}
                  <tr className="gp-cat-budget-sub">
                    <td>Contingency</td>
                    {plan.byYear.map((y) => (
                      <td key={y.fy} className="gp-cat-col-plan">
                        <span className="gp-cat-plan-edit">
                          <span className="gp-cat-plan-cur" aria-hidden="true">$</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            className="gp-cat-plan-input"
                            aria-label={`Forecast Contingency (${y.label})`}
                            placeholder="—"
                            value={draftByYear[y.fy]?.contingency ?? ""}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => setDraftContingency(y.fy, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); commitAllocs(); }
                              else if (e.key === "Escape") { e.preventDefault(); revertAllocs(); (e.currentTarget as HTMLInputElement).blur(); }
                            }}
                          />
                        </span>
                      </td>
                    ))}
                    <td>{tableCont !== undefined ? money(tableCont) : "—"}</td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    {plan.byYear.map((y) => (
                      <td key={y.fy} className="gp-cat-col-plan">{y.hasForecast ? money(y.forecast) : "—"}</td>
                    ))}
                    <td>{tableForecast !== undefined ? money(tableForecast) : "—"}</td>
                  </tr>
                </tfoot>
              </table>
            ) : (
            <table className="gp-cat-budget-table" aria-label={activeFyPlan ? `By category (${activeFyPlan.label})` : "By category"}>
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="gp-cat-col-plan" title={editingFy !== undefined ? `Editable forecast (${fiscalLabel(editingFy)})` : "Sum of fiscal year forecasts"}>
                    Forecast <span className="gp-cat-col-tag">{activeFyPlan ? activeFyPlan.shortLabel : plan.multiYear ? "All FYs" : fiscalLabel(plan.years[0], true)}</span>
                  </th>
                  <th>Committed</th>
                  <th>Available</th>
                  <th>Spent</th>
                  <th>Left</th>
                </tr>
              </thead>
              <tbody>
                {tableRows.map((r) => {
                  const active = catFilter === r.category;
                  const draftVal = editingFy !== undefined ? (draftByYear[editingFy]?.lines[r.category] ?? "") : "";
                  const avail = r.allocated !== undefined ? roundCents(r.allocated - r.committed) : undefined;
                  return (
                    <tr key={r.category} className={(active ? "is-active" : "") + (r.overspent ? " is-over" : "")}
                      onClick={() => setCatFilter(active ? undefined : r.category)}>
                      <td>
                        <button type="button" className="gp-cat-row-btn" aria-pressed={active}
                          onClick={(e) => { e.stopPropagation(); setCatFilter(active ? undefined : r.category); }}>
                          {r.label}
                        </button>
                      </td>
                      <td className="gp-cat-col-plan" onClick={showForecastInputs ? (e) => e.stopPropagation() : undefined}>
                        {showForecastInputs && editingFy !== undefined ? (
                          <span className="gp-cat-plan-edit">
                            <span className="gp-cat-plan-cur" aria-hidden="true">$</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="gp-cat-plan-input"
                              aria-label={`Forecast ${r.label} (${fiscalLabel(editingFy)})`}
                              placeholder="—"
                              value={draftVal}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => setDraftLine(editingFy, r.category, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") { e.preventDefault(); commitAllocs(); }
                                else if (e.key === "Escape") { e.preventDefault(); revertAllocs(); (e.currentTarget as HTMLInputElement).blur(); }
                              }}
                            />
                          </span>
                        ) : (
                          r.allocated !== undefined ? money(r.allocated) : "—"
                        )}
                      </td>
                      <td title={r.pending > 0 ? `+${money(r.pending)} pending` : undefined}>{money(r.committed)}</td>
                      <td className={r.over ? "gp-cell-bad" : undefined}>{fmtSigned(avail)}</td>
                      <td>{money(r.spent)}</td>
                      <td className={r.overspent ? "gp-cell-bad" : undefined}>
                        {r.overspent && <Warning16Regular aria-label="Spent exceeds committed" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                        {fmtSigned(r.remaining)}
                      </td>
                    </tr>
                  );
                })}
                {(showForecastInputs || tableCont !== undefined) && (
                  <tr className="gp-cat-budget-sub">
                    <td>Contingency</td>
                    <td className="gp-cat-col-plan">
                      {showForecastInputs && editingFy !== undefined ? (
                        <span className="gp-cat-plan-edit">
                          <span className="gp-cat-plan-cur" aria-hidden="true">$</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            className="gp-cat-plan-input"
                            aria-label={`Forecast Contingency (${fiscalLabel(editingFy)})`}
                            placeholder="—"
                            value={draftByYear[editingFy]?.contingency ?? ""}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => setDraftContingency(editingFy, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); commitAllocs(); }
                              else if (e.key === "Escape") { e.preventDefault(); revertAllocs(); (e.currentTarget as HTMLInputElement).blur(); }
                            }}
                          />
                        </span>
                      ) : (
                        money(tableCont ?? 0)
                      )}
                    </td>
                    <td>—</td>
                    <td>—</td>
                    <td>—</td>
                    <td>—</td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td>{activeFyPlan ? `Total (${activeFyPlan.shortLabel})` : "Total"}</td>
                  <td className="gp-cat-col-plan">{tableForecast !== undefined ? money(tableForecast) : "—"}</td>
                  <td>{money(tableCommitted)}</td>
                  <td className={tableOver ? "gp-cell-bad" : undefined}>{fmtSigned(tableAvailable)}</td>
                  <td>{money(tableSpent)}</td>
                  <td className={tableOverspent ? "gp-cell-bad" : undefined}>
                    {tableOverspent && <Warning16Regular aria-label="Spent exceeds committed" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                    {fmtSigned(tableLeft)}
                  </td>
                </tr>
                {!activeFyPlan && (plan.totals.hasAllocations || isAdmin) && b.budget > 0 && plan.totals.totalAllocated !== b.budget && (
                  <tr className="gp-cat-budget-foot-sub">
                    <td>{plan.totals.unallocated < 0 ? "Over-allocated vs budget" : "Unallocated vs budget"}</td>
                    <td className="gp-cat-col-plan">
                      {plan.totals.unallocated < 0 ? `-${money(-plan.totals.unallocated)}` : money(plan.totals.unallocated)}
                    </td>
                    <td colSpan={4} />
                  </tr>
                )}
              </tfoot>
            </table>
            )}
            {allocErr && <div className="gp-cat-alloc-err" role="alert">{allocErr}</div>}
          </div>
          </>
        )}
      </section>
      )}

      <section className="gp-sb-section">
        <div className="gp-tab-filters">
          {year !== undefined && (
            <button type="button" className="gp-filter-chip" onClick={() => setYear(undefined)}>
              {fiscalLabel(year)} <Dismiss12Regular aria-hidden="true" />
            </button>
          )}
          {activeCatFilter !== undefined && (
            <button type="button" className="gp-filter-chip" onClick={() => setCatFilter(undefined)}>
              {BUDGET_LINE_LABEL[activeCatFilter] ?? "Category"} <Dismiss12Regular aria-hidden="true" />
            </button>
          )}
          {viewMode === "requests" && (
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
          )}
          {(view.expenses.length > 2 || (viewMode === "expenses" && projectLines.length > 0)) && (
            <FindBox label={viewMode === "expenses" ? "Find vendor, ref, item" : "Find a request"} value={search} onChange={setSearch} />
          )}
          {viewMode === "requests" && rows.length > 1 && (
            <Menu positioning="below-end">
              <MenuTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<ChevronDown16Regular />} iconPosition="after" className="gp-spend-sort-btn">
                  Sort: {reqSort === "recent" ? "Newest" : reqSort === "amount" ? "Amount" : reqSort === "spent" ? "Spent" : "Left"}
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList checkedValues={{ sort: [reqSort] }} onCheckedValueChange={(_, d) => setReqSort(d.checkedItems[0] as typeof reqSort)}>
                  <MenuItemRadio name="sort" value="recent">Newest</MenuItemRadio>
                  <MenuItemRadio name="sort" value="amount">Largest amount</MenuItemRadio>
                  <MenuItemRadio name="sort" value="spent">Most spent</MenuItemRadio>
                  <MenuItemRadio name="sort" value="left">Most left</MenuItemRadio>
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
          {viewMode === "expenses" && filteredLines.length > 1 && (
            <Menu positioning="below-end">
              <MenuTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<ChevronDown16Regular />} iconPosition="after" className="gp-spend-sort-btn">
                  Sort: {expSort === "recent" ? "Newest" : expSort === "amount" ? "Amount" : "Name (A–Z)"}
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList checkedValues={{ sort: [expSort] }} onCheckedValueChange={(_, d) => setExpSort(d.checkedItems[0] as typeof expSort)}>
                  <MenuItemRadio name="sort" value="recent">Newest</MenuItemRadio>
                  <MenuItemRadio name="sort" value="amount">Largest amount</MenuItemRadio>
                  <MenuItemRadio name="sort" value="name">Name (A–Z)</MenuItemRadio>
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
        </div>

        {viewMode === "requests" ? (
          <>
            {shown.length > 0 ? (
              <table className="gp-ledger-table gp-req-table gp-sb-spend-list" aria-label="Spending requests">
                <thead>
                  <tr>
                    <th>Request</th>
                    <th className="gp-col-md">Stage</th>
                    <th className="gp-col-md">Category</th>
                    <th className="gp-col-lg">Vendor</th>
                    <th className="gp-col-num">Amount</th>
                    <th className="gp-col-num">Spent</th>
                    <th className="gp-col-num gp-col-md">Left</th>
                    <th className="gp-col-act" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((e) => {
                    const st = stageOf(e);
                    const { lines: expLines, spent, left, over } = requestLines(e, ctx.data.expenseLines);
                    const stale = st === "witheo" && isStale(e, ctx.today);
                    const n = expLines.length;
                    const isExp = st === "approved" && expanded.has(e.id);
                    const logging = canLogExpenses(e) && isMember;
                    const toggleExp = () => setExpanded((prev) => {
                      const next = new Set(prev);
                      if (next.has(e.id)) next.delete(e.id);
                      else next.add(e.id);
                      return next;
                    });
                    const onRowClick = () => ctx.open({ type: "request", id: e.id });
                    const cat = category(e);
                    const stageTone = st === "witheo" ? "is-warn" : st === "submitted" ? "is-info" : st === "returned" ? "is-bad" : "is-ok";
                    const rowLabel = [`${e.name}`, money(e.amount ?? 0, true), STAGE_LABEL[st],
                      st === "approved" ? `${money(spent, true)} of ${money(e.amount ?? 0, true)} spent` : undefined,
                      stale ? `waiting ${waitingDays(e, ctx.today)} days` : undefined].filter(Boolean).join(", ");
                    return (
                      <Fragment key={e.id}>
                        <tr className={"gp-ledger-row is-" + st + (e.id === openReqId ? " is-selected" : "")}>
                          <td className="gp-td-main">
                            <button type="button" className="gp-sb-rowbtn gp-ledger-title-btn" onClick={onRowClick} aria-label={rowLabel}>
                              <span className="gp-sb-title">{e.name}</span>
                            </button>
                            <div className="gp-td-sub">
                              {e.componentId && compById.get(e.componentId) && (
                                <span className="gp-comp-pill" title={compById.get(e.componentId)!.name}>
                                  {compById.get(e.componentId)!.code ?? compById.get(e.componentId)!.name}
                                </span>
                              )}
                              {st !== "approved" && <span className={"gp-req-cat gp-only-sm " + stageTone}>{STAGE_LABEL[st]}</span>}
                              {stale && <span className="gp-req-due is-late">Waiting {waitingDays(e, ctx.today)}d</span>}
                              {cat && <span className="gp-only-sm gp-muted">{cat}</span>}
                              {e.vendor && <span className="gp-only-md gp-muted">{e.vendor}</span>}
                            </div>
                          </td>
                          <td className="gp-col-md">
                            {st === "approved" ? (
                              <span className="gp-muted">Approved</span>
                            ) : (
                              <span className={"gp-req-cat " + stageTone}>{STAGE_LABEL[st]}</span>
                            )}
                          </td>
                          <td className="gp-col-md gp-muted">{cat || "—"}</td>
                          <td className="gp-col-lg gp-muted">{e.vendor || "—"}</td>
                          <td className="gp-col-num gp-num">{money(e.amount ?? 0, true)}</td>
                          <td className="gp-col-num gp-num">
                            {st === "approved" ? (
                              <button
                                type="button"
                                className={"gp-spend-stat gp-spend-stat-btn" + (over ? " is-bad" : "") + (isExp ? " is-open" : "")}
                                aria-expanded={isExp}
                                onClick={toggleExp}
                              >
                                {isExp ? <ChevronDown16Regular aria-hidden="true" /> : <ChevronRight16Regular aria-hidden="true" />}
                                <span>{money(spent, true)}{n > 0 ? ` (${n})` : ""}</span>
                              </button>
                            ) : "—"}
                          </td>
                          <td className={"gp-col-num gp-col-md gp-num" + (over ? " gp-cell-bad" : "")}>
                            {st === "approved" ? fmtSigned(left) : "—"}
                          </td>
                          <td className="gp-col-act">
                            <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "request", id: e.id }} label={e.name} />
                          </td>
                        </tr>
                        {isExp && (
                          <tr className="gp-ledger-subrow">
                            <td colSpan={8}>
                              <div className="gp-spend-inline">
                                {expLines.length > 0 ? (
                                  <ul className="gp-rail-explist">
                                    {expLines.map((l) => (
                                      <li key={l.id} className="gp-rail-exprow">
                                        <button
                                          type="button"
                                          className="gp-rail-expbtn"
                                          disabled={!logging}
                                          onClick={() => logging && onLog({ expense: e, line: l })}
                                        >
                                          <span className="gp-rail-expmain">
                                            <span className="gp-rail-expname">{l.name}</span>
                                            <span className="gp-rail-expmeta">
                                              {[l.date ? fmtDay(l.date, true) : undefined, l.vendor, l.reference].filter(Boolean).join(" · ") || "—"}
                                            </span>
                                          </span>
                                          <span className="gp-rail-expamt gp-num">{money(l.amount ?? 0, true)}</span>
                                        </button>
                                        {isAdmin && (
                                          <span className="gp-rail-expacts">
                                            <Tooltip relationship="label" content={`Delete ${l.name}`}>
                                              <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`} onClick={() => setRemovingLine(l)} />
                                            </Tooltip>
                                          </span>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="gp-expzone-empty">No expenses logged yet.</p>
                                )}
                                {logging && (
                                  <div className="gp-spend-inline-foot">
                                    <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => onLog({ expense: e })}>Add expense</Button>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td>
                      {rows.length} {rows.length === 1 ? "request" : "requests"}
                      {reqTotals.pending > 0 && <span className="gp-muted"> · {money(reqTotals.pending, true)} pending</span>}
                    </td>
                    <td className="gp-col-md" />
                    <td className="gp-col-md" />
                    <td className="gp-col-lg" />
                    <td className="gp-col-num gp-num">{money(reqTotals.committed, true)}</td>
                    <td className="gp-col-num gp-num">{money(reqTotals.spent, true)}</td>
                    <td className={"gp-col-num gp-col-md gp-num" + (reqTotals.left < 0 ? " gp-cell-bad" : "")}>{fmtSigned(reqTotals.left)}</td>
                    <td className="gp-col-act" />
                  </tr>
                </tfoot>
              </table>
            ) : (
              <p className="gp-empty">{!view.expenses.length ? "No requests yet." : search ? "No request matches." : "Nothing here."}</p>
            )}
            <ShowAll more={more} total={rows.length} onShow={onShowAll} />
          </>
        ) : (
          <>
            {shownLines.length > 0 ? (
              <table className="gp-ledger-table gp-exp-table" aria-label="Logged expenses">
                <thead>
                  <tr>
                    <th className="gp-col-date">Date</th>
                    <th>Expense</th>
                    <th className="gp-col-md">Vendor</th>
                    <th className="gp-col-lg">Ref</th>
                    <th className="gp-col-md">Request</th>
                    <th className="gp-col-num">Amount</th>
                    <th className="gp-col-act" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {shownLines.map(({ line: l, parent }) => {
                    const logging = canLogExpenses(parent) && isMember;
                    const cat = category(parent);
                    const pay = PAYMENT_METHOD_LABEL[parent.paymentMethod ?? -1];
                    return (
                      <tr key={l.id} className="gp-ledger-row">
                        <td className="gp-col-date gp-num gp-muted">{l.date ? fmtDay(l.date, true) : "—"}</td>
                        <td className="gp-td-main">
                          <button
                            type="button"
                            className="gp-ledger-title-btn"
                            onClick={() => logging ? onLog({ expense: parent, line: l }) : ctx.open({ type: "request", id: parent.id })}
                          >
                            <span className="gp-sb-title">{l.name}</span>
                          </button>
                          {(l.componentId ?? parent.componentId) && compById.get((l.componentId ?? parent.componentId)!) && (
                            <span className="gp-comp-pill" style={{ marginLeft: 6 }} title={compById.get((l.componentId ?? parent.componentId)!)!.name}>
                              {compById.get((l.componentId ?? parent.componentId)!)!.code ?? compById.get((l.componentId ?? parent.componentId)!)!.name}
                            </span>
                          )}
                          <div className="gp-td-sub gp-only-sm">
                            {[l.vendor, l.reference, parent.name].filter(Boolean).join(" · ")}
                          </div>
                        </td>
                        <td className="gp-col-md gp-muted">{l.vendor || "—"}</td>
                        <td className="gp-col-lg gp-muted gp-num">{[l.reference, pay].filter(Boolean).join(" · ") || "—"}</td>
                        <td className="gp-col-md">
                          <button type="button" className="gp-link-btn gp-ledger-req-link" onClick={() => ctx.open({ type: "request", id: parent.id })}>
                            {parent.name}
                          </button>
                          {cat && <span className="gp-ledger-cat-sub">{cat}</span>}
                        </td>
                        <td className="gp-col-num gp-num">{money(l.amount ?? 0, true)}</td>
                        <td className="gp-col-act">
                          {isAdmin && (
                            <Tooltip relationship="label" content={`Delete ${l.name}`}>
                              <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`} onClick={() => setRemovingLine(l)} />
                            </Tooltip>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="gp-col-date" />
                    <td>{filteredLines.length} {filteredLines.length === 1 ? "expense" : "expenses"}</td>
                    <td className="gp-col-md" />
                    <td className="gp-col-lg" />
                    <td className="gp-col-md" />
                    <td className="gp-col-num gp-num">{money(expTotal, true)}</td>
                    <td className="gp-col-act" />
                  </tr>
                </tfoot>
              </table>
            ) : (
              <p className="gp-empty">{!projectLines.length ? "No expenses logged yet." : search ? "No expense matches." : "Nothing here."}</p>
            )}
            <ShowAll more={moreLines} total={filteredLines.length} onShow={onShowAll} />
          </>
        )}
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

/** The three decisions' dialogs, shared by the list's buttons, the request panel and the Portfolio queue. */
export function DecisionDialogs({ ctx, view, d, budget, inline, onClose }: {
  ctx: Ctx; view: ProjectView; d: { expense: Expense; kind: "draft" | "approve" | "return" }; budget: typeof view.budget; inline?: boolean; onClose(): void;
}) {
  const e = d.expense;
  const over = (e.amount ?? 0) > budget.remaining;
  const impact = approveImpact(e.amount ?? 0, budget.remaining, budget.budget);
  // The draft preview needs the environment's DEV flag (the subject says [DEV] there), so it arrives a beat later:
  // until then the preview stays covered and sending waits, so no half-empty subject ever flashes.
  const [preview, setPreview] = useState<ForApprovalEmail>();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (d.kind !== "draft") return;
    let live = true;
    setReady(false);
    void forApprovalDraft(ctx, e).then(
      (m) => { if (live) { setPreview(m); setReady(true); } },
      () => { if (live) { setPreview(undefined); setReady(true); } }
    );
    return () => { live = false; };
  }, [d.kind, e.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (d.kind === "draft") {
    const eoAddr = eoEmailOf(ctx);
    return (
      <DraftEoDialog expense={e} eo={eoAddr ? `${eoNameOf(ctx)} <${eoAddr}>` : ""} eoMissing={!eoAddr} inline={inline}
        onOpenSettings={ctx.can("customizer") ? () => { onClose(); ctx.openSettings(); } : undefined}
        subject={preview?.subject ?? ""} impact={impact} over={over} ready={ready}
        onCancel={onClose}
        onSend={(note) => sendEoEmail(ctx, e, note).then((ok) => { if (ok) onClose(); return ok; })} />
    );
  }
  if (d.kind === "approve") {
    return (
      <ApproveEoDialog expense={e} project={view.project.name} eoName={eoNameOf(ctx) ?? "the EO"} today={ctx.today} impact={impact} over={over} inline={inline}
        onCancel={onClose}
        onApprove={(x: EoApprovalExtras) => approveEo(ctx, e, budget, x).then((ok) => { if (ok) onClose(); return ok; })} />
    );
  }
  return (
    <ReturnDialog expense={e} project={view.project.name} requester={requesterOf(ctx, e)?.name ?? e.assignee} inline={inline} onCancel={onClose}
      onReturn={(note) => returnOf(ctx, e, budget, note).then((ok) => { if (ok) onClose(); return ok; })} />
  );
}

/** One request in full inside the shared InspectorDrawer: what was asked, in one quiet line, and then its work.
 *  A waiting request is a proposal — its facts and why are what the PM reads, then drafts the EO email or returns it.
 *  An approved request is a commitment — the expense log it exists to feed comes first, and the paper trail follows below. */
export function RequestDetails({ ctx, view, e, onDecide, onEdit, onLog }: {
  ctx: Ctx; view: ProjectView; e: Expense;
  onDecide(kind: "draft" | "approve" | "return"): void; onEdit(): void; onLog(line?: ExpenseLine): void;
}) {
  const st = stageOf(e);
  const isAdmin = ctx.can("admin");
  const pm = isPm(ctx);
  const [reopening, setReopening] = useState<Expense>();
  const [attaching, setAttaching] = useState(false);
  const attachRef = useRef<HTMLInputElement>(null);
  const actions = pm ? approvalActions(e) : [];
  const days = waitingDays(e, ctx.today);
  const member = ctx.can("member", view.project.id);
  const editable = ((st === "submitted" || st === "returned") && member) || (st === "witheo" && pm);
  const [confirm, setConfirm] = useState(false);
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();
  const logging = canLogExpenses(e) && member;
  const lines = requestLines(e, ctx.data.expenseLines);
  const decided = st === "approved" || st === "returned";
  const stripTone = st === "approved" ? "is-passed" : st === "returned" ? "is-hold" : st === "witheo" ? "is-due-soon" : "is-current";
  const timingText = st === "witheo"
    ? (days !== undefined ? `Waiting ${days}d` : "Pending")
    : st === "approved" && e.decisionDate
      ? fmtDay(e.decisionDate, true)
      : st === "returned" && e.decisionDate
        ? fmtDay(e.decisionDate, true)
        : e.submittedOn ? fmtDay(e.submittedOn, true) : undefined;
  const hasFoot = actions.length > 0 || editable || isAdmin;

  return (
    <>
      <div className={"gp-details" + (hasFoot ? " has-foot" : "")}>
        <div className={"gp-stage-strip " + stripTone}>
          <div className="gp-stage-strip-row">
            <span className="gp-request-strip-amt">{money(e.amount ?? 0, true)}</span>
            <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
            {timingText && <span className="gp-stage-strip-when" style={{ marginLeft: "auto" }}>{timingText}</span>}
          </div>
          {st === "witheo" && (
            <p className="gp-stage-strip-note">
              Sent to {eoNameOf(ctx)}{e.sentToEoAt ? ` · ${recordMoment(e.sentToEoAt)}` : ""}. Record their approval when it arrives.
            </p>
          )}
        </div>

        <dl className="gp-meta-grid">
          {e.assignee && <div><dt>Owner</dt><dd>{e.assignee}</dd></div>}
          {category(e) && <div><dt>Category</dt><dd>{category(e)}</dd></div>}
          {e.vendor && <div><dt>Vendor</dt><dd>{e.vendor}</dd></div>}
          {PAYMENT_METHOD_LABEL[e.paymentMethod ?? -1] && <div><dt>Payment</dt><dd>{PAYMENT_METHOD_LABEL[e.paymentMethod ?? -1]}</dd></div>}
          {fundsLabel(e.sourceOfFunds) && <div><dt>Funds</dt><dd>{fundsLabel(e.sourceOfFunds)}</dd></div>}
          <div><dt>Fiscal year</dt><dd>{fiscalLabel(requestYear(e, ctx.today))}</dd></div>
        </dl>

        {st !== "approved" && e.justification && (
          <section className="gp-sec">
            <h3>Rationale</h3>
            <p className="gp-request-why">{e.justification}</p>
          </section>
        )}

        {(st === "approved" || lines.lines.length > 0) && (
          <section className="gp-expzone gp-rail-expzone" aria-label={`Expenses for ${e.name}`}>
            <div className="gp-expzone-head">
              <h3 className="gp-expzone-title">Expenses{lines.lines.length ? ` (${lines.lines.length})` : ""}</h3>
              <span className={lines.over ? "gp-expzone-total is-over" : "gp-expzone-total"}>
                {money(lines.spent, true)} / {money(e.amount ?? 0, true)} · {lines.over ? `${money(-lines.left, true)} over` : `${money(lines.left, true)} left`}
              </span>
            </div>
            <BudgetMeter ariaLabel={`${money(lines.spent, true)} of ${money(e.amount ?? 0, true)} spent`} pctCommitted={Math.min(100, (lines.spent / Math.max(1, e.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={lines.over ? "off" : "ok"} />
            {lines.lines.length > 0 ? (
              <ul className="gp-rail-explist">
                {lines.lines.map((l) => (
                  <li key={l.id} className="gp-rail-exprow">
                    <button
                      type="button"
                      className="gp-rail-expbtn"
                      disabled={!logging}
                      onClick={() => logging && onLog(l)}
                    >
                      <span className="gp-rail-expmain">
                        <span className="gp-rail-expname">{l.name}</span>
                        <span className="gp-rail-expmeta">
                          {[l.date ? fmtDay(l.date, true) : undefined, l.vendor, l.reference].filter(Boolean).join(" · ") || "—"}
                        </span>
                      </span>
                      <span className="gp-rail-expamt gp-num">{money(l.amount ?? 0, true)}</span>
                    </button>
                    {isAdmin && (
                      <span className="gp-rail-expacts">
                        <Tooltip relationship="label" content={`Delete ${l.name}`}>
                          <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`} onClick={() => setRemovingLine(l)} />
                        </Tooltip>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="gp-expzone-empty">No expenses logged yet.</p>
            )}
            {logging && (
              <div className="gp-rail-expadd">
                <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => onLog()}>Add expense</Button>
              </div>
            )}
          </section>
        )}

        {decided && (
          <section className="gp-sec gp-sec-rule">
            <h3>{st === "approved" ? "Approval" : "Decision"}</h3>
            {st === "approved" && e.justification && <p className="gp-request-why">{e.justification}</p>}
            <dl className="gp-meta-grid">
              {e.decisionBy && <div><dt>{st === "approved" ? "Approved by" : "Returned by"}</dt><dd>{e.decisionBy}</dd></div>}
              {e.decisionDate && <div><dt>Date</dt><dd>{fmtDay(e.decisionDate, true)}</dd></div>}
              {e.budgetReference && <div><dt>Budget ref</dt><dd>{e.budgetReference}</dd></div>}
            </dl>
            {e.decisionNote && <p className="gp-request-why">{e.decisionNote}</p>}
            {st === "approved" && (e.approvalFileName || pm) && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {e.approvalFileName ? (
                  <Tooltip relationship="description" content="Open EO approval email">
                    <Button size="small" icon={<DocumentPdf20Regular />} onClick={() => void viewApproval(ctx, e)}>
                      {e.approvalFileName}
                    </Button>
                  </Tooltip>
                ) : pm ? (
                  <>
                    <input ref={attachRef} type="file" className="gp-file-native"
                      accept=".pdf,application/pdf"
                      onChange={async (ev) => {
                        const file = ev.target.files?.[0];
                        ev.target.value = "";
                        if (!file) return;
                        setAttaching(true);
                        await attachEoApproval(ctx, e, file);
                        setAttaching(false);
                      }} />
                    <Button size="small" appearance="secondary" icon={<Attach16Regular />} disabled={attaching}
                      onClick={() => attachRef.current?.click()}>
                      {attaching ? "Attaching\u2026" : "Attach EO approval"}
                    </Button>
                  </>
                ) : null}
              </div>
            )}
          </section>
        )}

        <UpdatesSection ctx={ctx} target={{ targetType: CommentTarget.SpendingRequest, targetId: e.id, projectId: e.projectId, name: e.name }} />

        {hasFoot && (
          <div className="gp-panel-foot">
            {actions.map((a) => {
              if (a.key === "resubmit")
                return <Button key={a.key} appearance="secondary" onClick={() => setReopening(e)}>{a.label}</Button>;
              const kind: "draft" | "approve" | "return" = a.key;
              const appearance = st === "submitted"
                ? (kind === "draft" ? "primary" : kind === "return" ? "secondary" : "subtle")
                : (kind === "approve" ? "primary" : "subtle");
              return <Button key={a.key} appearance={appearance} onClick={() => onDecide(kind)}>{a.label}</Button>;
            })}
            {pm && st === "witheo" && (
              <Button appearance="secondary" onClick={() => onDecide("draft")}>Follow up</Button>
            )}
            {editable && !(pm && st === "witheo") && <Button appearance="subtle" icon={<Edit16Regular />} onClick={onEdit}>Edit</Button>}
            {((pm && st === "witheo") || isAdmin) && (
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Button appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label="More request actions" style={{ marginLeft: "auto" }} />
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {editable && pm && st === "witheo" && (
                      <MenuItem icon={<Edit16Regular />} onClick={onEdit}>Edit</MenuItem>
                    )}
                    {pm && st === "witheo" && (
                      <MenuItem icon={<ArrowUndo16Regular />} onClick={() => {
                        const out = recallDraft(e);
                        if (out.ok) ctx.apply(`${e.name} pulled back for review`, out, "admin");
                      }}>Pull back for review</MenuItem>
                    )}
                    {isAdmin && (
                      <MenuItem icon={<Delete16Regular />} onClick={() => setConfirm(true)}>Delete request</MenuItem>
                    )}
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
          </div>
        )}
      </div>
      {confirm && (
        <ConfirmDialog title={`Delete ${e.name}?`} action="Delete request"
          body="The request, its EO approval and its logged expenses go too. Can't be undone."
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            const out = removeExpense(e, ctx.data.expenseLines, ctx.data.comments);
            if (out.ok) ctx.apply(`${e.name} deleted`, out, "admin", { onDone: (ok) => { if (ok) ctx.closeInspector(); } });
          }} />
      )}
      {reopening && (
        <ConfirmDialog title={`Reopen ${e.name}?`} action="Reopen request"
          body="It goes back to Submitted for review."
          onCancel={() => setReopening(undefined)}
          onConfirm={() => {
            setReopening(undefined);
            const out = applyApproval(reopening, approvalActions(reopening)[0], view.budget);
            if (out.ok) ctx.apply(`${reopening.name}: Reopen`, out, "admin");
          }} />
      )}
      {removingLine && (
        <ConfirmDialog title={`Delete ${removingLine.name}?`} action="Delete expense" body="Can't be undone."
          onCancel={() => setRemovingLine(undefined)}
          onConfirm={() => {
            const l = removingLine; setRemovingLine(undefined);
            const out = removeExpenseLine(l);
            if (out.ok) ctx.apply(`${l.name} deleted`, out, "admin");
          }} />
      )}
    </>
  );
}
