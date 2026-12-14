/** A project's Spending tab: the budget strip, spending requests with inline-expandable ExpenseGrid ledgers
 *  for approved commitments, and RequestDetails rendered inside the shared right-side InspectorDrawer. */
import {
  Button,
  Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowDownload16Regular, ArrowUndo16Regular, Attach16Regular, ChevronDown16Regular, ChevronRight16Regular, Delete16Regular,
  Dismiss12Regular, DocumentPdf20Regular, Edit16Regular, MoreHorizontal16Regular, Warning16Filled, Warning16Regular
} from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { BUDGET_LINE_LABEL, CommentTarget, PAYMENT_METHOD_LABEL } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { projectFiscalXlsx, XLSX_MIME } from "../domain/exportXlsx.ts";
import {
  applyApproval, approvalActions, canLogExpenses, fiscalLabel, fiscalPlanOf, fundsLabel, parseBudgetAllocations, projectCode,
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
import { BudgetMeter, FindBox, ItemLink, MeterKey, Person, ShowAll, approveImpact, money, useShowAll } from "./bits.tsx";
import { UpdatesSection } from "./UpdatesSection.tsx";
import { SEARCH_FROM, TABLE_PAGE, pageOf } from "../domain/list.ts";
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

export function SpendingTab({
  ctx, view, item, filter: propFilter, onFilter, search: propSearch, onSearch, year: propYear, onYear, expanded: propExpanded, onExpanded, onEdit, onLog: _onLog, canLogExpense, onLogNew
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
  const rows = useMemo(() => {
    const base = spendRows(expenses, filter, search, category);
    return activeCatFilter === undefined ? base : base.filter((e) => (e.budgetLine ?? 100000006) === activeCatFilter);
  }, [expenses, filter, search, activeCatFilter]);
  const [showAll, onShowAll] = useShowAll(filter, search, year, activeCatFilter);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const activeInspect = inspectorOfRoute(ctx.route);
  const openReqId = activeInspect?.type === "request" ? activeInspect.id : undefined;

  // Which FY is currently being viewed/edited in the Fiscal Plan table?
  const activeFyPlan = year !== undefined ? plan.byYear.find((y) => y.fy === year) : undefined;
  const editingFy = activeFyPlan ? activeFyPlan.fy : (!plan.multiYear ? plan.years[0] : undefined);
  const tableRows = activeFyPlan ? activeFyPlan.rows : plan.totals.rows;
  const tableCont = activeFyPlan ? activeFyPlan.contingency : plan.totals.contingency;
  const tableForecast = activeFyPlan ? (activeFyPlan.hasForecast ? activeFyPlan.forecast : undefined) : (plan.totals.hasAllocations ? plan.totals.totalAllocated : undefined);
  const tableCommitted = activeFyPlan ? activeFyPlan.committed : plan.totals.committed;
  const tableSpent = activeFyPlan ? activeFyPlan.spent : plan.totals.spent;
  const tableLeft = activeFyPlan ? activeFyPlan.left : plan.totals.left;
  const tableOverspent = activeFyPlan ? activeFyPlan.overspent : plan.totals.overspent;
  const canEditForecast = isAdmin && editingFy !== undefined;
  const showForecastInputs = canEditForecast && editingForecast;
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
        <h3 className="gp-tab-head-title">
          Requests{counts.all > 0 && <span className="gp-tab-head-count">{counts.all}</span>}
        </h3>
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

      <section className="gp-sb-budget" aria-label="Budget summary">
        <div className="gp-sb-budget-top">
          {b.budget > 0 ? (
            <>
              <span className="gp-sb-budget-main">
                <strong>{money(b.committed)}</strong>
                <span className="gp-muted"> of {money(b.budget)}</span>
              </span>
              <span className={"gp-sb-budget-rem" + (b.remaining < 0 ? " is-bad" : "")}>
                {b.remaining < 0 ? `${money(-b.remaining)} over` : `${money(b.remaining)} left`}
              </span>
            </>
          ) : (
            <span className="gp-muted gp-small">No budget recorded</span>
          )}
        </div>
        {b.budget > 0 && (
          <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
        )}
        <div className="gp-sb-budget-key">
          <span><MeterKey kind="committed" health={b.health} />Committed {money(b.committed)}</span>
          <span>
            <MeterKey kind="spent" health={b.health} />Spent {money(b.spent)}
            {b.unspentCommitted < 0 && <em className="gp-figs-note is-bad"> (+{money(-b.unspentCommitted)})</em>}
          </span>
          {b.inApproval > 0 && <span><MeterKey kind="pending" />Pending {money(b.inApproval)}</span>}
        </div>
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
                  <Button appearance="subtle" size="small" icon={<Add16Regular />} className="gp-fy-add-btn">FY</Button>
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
          <div className="gp-cat-budget-wrap">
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

            {plan.multiYear && year === undefined && (
              <table className="gp-cat-budget-table gp-fy-summary-table" aria-label="Spending by fiscal year">
                <thead>
                  <tr>
                    <th>Fiscal year</th>
                    <th className="gp-cat-col-plan">Forecast</th>
                    <th>Committed</th>
                    <th>Spent</th>
                    <th>Left</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.byYear.map((y) => (
                    <tr key={y.fy} className={y.overspent ? "is-over" : undefined} onClick={() => setYear(y.fy)}>
                      <td>
                        <button type="button" className="gp-cat-row-btn gp-fy-row-btn" onClick={(e) => { e.stopPropagation(); setYear(y.fy); }}>
                          {y.label}
                        </button>
                      </td>
                      <td className="gp-cat-col-plan">{y.hasForecast ? money(y.forecast) : "—"}</td>
                      <td>{money(y.committed)}</td>
                      <td>{money(y.spent)}</td>
                      <td className={y.overspent ? "gp-cell-bad" : undefined}>
                        {y.overspent && <Warning16Regular aria-label="Spent exceeds committed" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                        {y.left !== undefined ? (y.left < 0 ? `-${money(-y.left)}` : money(y.left)) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td className="gp-cat-col-plan">{plan.totals.hasAllocations ? money(plan.totals.totalAllocated) : "—"}</td>
                    <td>{money(plan.totals.committed)}</td>
                    <td>{money(plan.totals.spent)}</td>
                    <td className={plan.totals.overspent ? "gp-cell-bad" : undefined}>
                      {plan.totals.overspent && <Warning16Regular aria-label="Spent exceeds committed" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                      {plan.totals.left !== undefined ? (plan.totals.left < 0 ? `-${money(-plan.totals.left)}` : money(plan.totals.left)) : "—"}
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

            {plan.multiYear && year === undefined && isAdmin && !plan.hasLegacyUnassigned && (
              <div className="gp-fy-hint">Select a fiscal year above to edit category forecasts by year.</div>
            )}

            <table className="gp-cat-budget-table" aria-label={activeFyPlan ? `By category (${activeFyPlan.label})` : "By category"}>
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="gp-cat-col-plan" title={canEditForecast ? `Editable forecast (${fiscalLabel(editingFy!)})` : "Sum of fiscal year forecasts"}>
                    Forecast <span className="gp-cat-col-tag">{activeFyPlan ? activeFyPlan.shortLabel : plan.multiYear ? "All FYs" : fiscalLabel(plan.years[0], true)}</span>
                  </th>
                  <th>Committed</th>
                  <th>Spent</th>
                  <th>Left</th>
                </tr>
              </thead>
              <tbody>
                {tableRows.map((r) => {
                  const active = catFilter === r.category;
                  const draftVal = editingFy !== undefined ? (draftByYear[editingFy]?.lines[r.category] ?? "") : "";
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
                        {showForecastInputs ? (
                          <span className="gp-cat-plan-edit">
                            <span className="gp-cat-plan-cur" aria-hidden="true">$</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="gp-cat-plan-input"
                              aria-label={`Forecast ${r.label} (${fiscalLabel(editingFy!)})`}
                              placeholder="—"
                              value={draftVal}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => setDraftLine(editingFy!, r.category, e.target.value)}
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
                      <td>{money(r.committed)}</td>
                      <td>{money(r.spent)}</td>
                      <td className={r.overspent ? "gp-cell-bad" : undefined}>
                        {r.overspent && <Warning16Regular aria-label="Spent exceeds committed" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                        {r.remaining !== undefined ? (r.remaining < 0 ? `-${money(-r.remaining)}` : money(r.remaining)) : "—"}
                      </td>
                    </tr>
                  );
                })}
                {(showForecastInputs || tableCont !== undefined) && (
                  <tr className="gp-cat-budget-sub">
                    <td>Contingency</td>
                    <td className="gp-cat-col-plan">
                      {showForecastInputs ? (
                        <span className="gp-cat-plan-edit">
                          <span className="gp-cat-plan-cur" aria-hidden="true">$</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            className="gp-cat-plan-input"
                            aria-label={`Forecast Contingency (${fiscalLabel(editingFy!)})`}
                            placeholder="—"
                            value={draftByYear[editingFy!]?.contingency ?? ""}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => setDraftContingency(editingFy!, e.target.value)}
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
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td>{activeFyPlan ? `Total (${activeFyPlan.shortLabel})` : "Total"}</td>
                  <td className="gp-cat-col-plan">{tableForecast !== undefined ? money(tableForecast) : "—"}</td>
                  <td>{money(tableCommitted)}</td>
                  <td>{money(tableSpent)}</td>
                  <td className={tableOverspent ? "gp-cell-bad" : undefined}>
                    {tableOverspent && <Warning16Regular aria-label="Spent exceeds committed" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                    {tableLeft !== undefined ? (tableLeft < 0 ? `-${money(-tableLeft)}` : money(tableLeft)) : "—"}
                  </td>
                </tr>
                {!activeFyPlan && (plan.totals.hasAllocations || isAdmin) && b.budget > 0 && plan.totals.totalAllocated !== b.budget && (
                  <tr className="gp-cat-budget-foot-sub">
                    <td>{plan.totals.unallocated < 0 ? "Over-allocated vs budget" : "Unallocated vs budget"}</td>
                    <td className="gp-cat-col-plan">
                      {plan.totals.unallocated < 0 ? `-${money(-plan.totals.unallocated)}` : money(plan.totals.unallocated)}
                    </td>
                    <td colSpan={3} />
                  </tr>
                )}
              </tfoot>
            </table>
            {allocErr && <div className="gp-cat-alloc-err" role="alert">{allocErr}</div>}
          </div>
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
          {view.expenses.length > SEARCH_FROM && (
            <FindBox label="Find a request" value={search} onChange={setSearch} />
          )}
        </div>

        {shown.length > 0 ? (
          <ul className="gp-sb-list gp-sb-spend-list" aria-label="Spending requests">
            {shown.map((e) => {
              const st = stageOf(e);
              const { spent, over } = spentOf(e, ctx.data.expenseLines);
              const stale = st === "witheo" && isStale(e, ctx.today);
              const n = requestLines(e, ctx.data.expenseLines).lines.length;
              const onRowClick = () => ctx.open({ type: "request", id: e.id });
              const cat = category(e);
              const stageTone = st === "witheo" ? "is-warn" : st === "submitted" ? "is-info" : st === "returned" ? "is-bad" : "is-ok";
              const rowLabel = [`${e.name}`, money(e.amount ?? 0, true), STAGE_LABEL[st],
                st === "approved" ? `${money(spent, true)} of ${money(e.amount ?? 0, true)} spent` : undefined,
                stale ? `waiting ${waitingDays(e, ctx.today)} days` : undefined].filter(Boolean).join(", ");
              return (
                <li key={e.id} className="gp-sb-spend-item">
                  <div className={"gp-sb-row gp-sb-spend-row is-" + st + (e.id === openReqId ? " is-selected" : "")}>
                    <div className="gp-sb-main">
                      <div className="gp-sb-top">
                        <button type="button" className="gp-sb-rowbtn" onClick={onRowClick} aria-label={rowLabel}>
                          <span className="gp-sb-title">{e.name}</span>
                        </button>
                        <span className="gp-sb-amount gp-num">{money(e.amount ?? 0, true)}</span>
                      </div>
                      <div className="gp-req-meta">
                        {st === "approved" ? (
                          <span className={"gp-spend-stat" + (over ? " is-bad" : "")}>
                            {money(spent, true)} spent{n > 0 ? ` (${n})` : ""}
                          </span>
                        ) : (
                          <span className={"gp-req-cat " + stageTone}>{STAGE_LABEL[st]}</span>
                        )}
                        {stale && <span className="gp-req-due is-late">Waiting {waitingDays(e, ctx.today)}d</span>}
                        {cat && <span className="gp-req-cat">{cat}</span>}
                        {e.vendor && <span className="gp-muted">{e.vendor}</span>}
                        {e.assignee && <Person name={e.assignee} users={ctx.users} size={16} className="gp-muted" />}
                      </div>
                    </div>
                    <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "request", id: e.id }} label={e.name} />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="gp-empty">{!view.expenses.length ? "No requests yet." : search ? "No request matches." : "Nothing here."}</p>
        )}
        <ShowAll more={more} total={rows.length} onShow={onShowAll} />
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
                        if (out.ok) ctx.apply(`${e.name} pulled back to triage`, out, "admin");
                      }}>Pull back to triage</MenuItem>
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
          body="It goes back to Submitted for triage."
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
