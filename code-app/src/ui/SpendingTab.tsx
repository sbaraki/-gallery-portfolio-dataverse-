/** A project's Spending tab: the budget strip, spending requests with inline-expandable ExpenseGrid ledgers
 *  for approved commitments, and RequestDetails rendered inside the shared right-side InspectorDrawer. */
import {
  Button,
  Menu, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowDownload16Regular, ArrowUndo16Regular, Attach16Regular, ChevronDown16Regular, Delete16Regular,
  Dismiss12Regular, DocumentPdf20Regular, Edit16Regular, MoreHorizontal16Regular, Warning16Filled, Warning16Regular
} from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { FEATURES } from "../config/features.ts";
import { BUDGET_LINE_LABEL, CommentTarget, PAYMENT_METHOD_LABEL } from "../domain/choices.ts";
import { estimatesByCategory, estimatesByYear, fourLayerSummary, spendingFiscalYears } from "../domain/components.ts";
import { fmtDay } from "../domain/dates.ts";
import { projectFiscalXlsx, XLSX_MIME } from "../domain/exportXlsx.ts";
import {
  applyApproval, approvalActions, canLogExpenses, fiscalLabel, fiscalPlanOf, fundsLabel, projectCode,
  removeExpense, removeExpenseLine, requestLines, requestYear, spendCounts, spendRows, stageOf, STAGE_LABEL,
  type ProjectView, type SpendFilter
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
  ctx, view, item, filter: propFilter, onFilter, search: propSearch, onSearch, year: propYear, onYear, onEdit
}: {
  ctx: Ctx; view: ProjectView; /** A request to open (from a link). */ item?: string;
  filter?: SpendFilter; onFilter?(f: SpendFilter): void;
  search?: string; onSearch?(s: string): void;
  year?: number; onYear?(y: number | undefined): void;
  expanded?: Set<string>; onExpanded?(next: Set<string>): void;
  onEdit(e: Expense | "new"): void; onLog?(x: LineEdit): void;
  canLogExpense?: boolean; onLogNew?(): void;
}) {
  const b = view.budget;
  const [localYear, setLocalYear] = useState<number>();
  const year = onYear ? propYear : localYear;
  const setYear = onYear ?? setLocalYear;
  const expenses = year === undefined ? view.expenses : view.expenses.filter((e) => requestYear(e, ctx.today) === year);
  const counts = spendCounts(expenses);
  const [localFilter, setLocalFilter] = useState<SpendFilter>("all");
  const filter = onFilter ? (propFilter ?? "all") : localFilter;
  const setFilter = onFilter ?? setLocalFilter;
  const [localSearch, setLocalSearch] = useState("");
  const search = onSearch ? (propSearch ?? "") : localSearch;
  const setSearch = onSearch ?? setLocalSearch;
  const [catFilter, setCatFilter] = useState<number>();

  const estByYear = useMemo(
    () => estimatesByYear(view.project.id, ctx.data.gates, ctx.data.gateCriteria),
    [view.project.id, ctx.data.gates, ctx.data.gateCriteria]
  );
  const workplanYears = useMemo(
    () => Object.keys(estByYear.byYear).map(Number).sort((a, b) => a - b),
    [estByYear]
  );
  const plan = useMemo(
    () => fiscalPlanOf(view.project, ctx.data.phases, ctx.data.gates, view.expenses, ctx.data.expenseLines, ctx.today, workplanYears),
    [view.project, ctx.data.phases, ctx.data.gates, view.expenses, ctx.data.expenseLines, ctx.today, workplanYears]
  );
  const critById = useMemo(() => new Map(ctx.data.gateCriteria.map((c) => [c.id, c])), [ctx.data.gateCriteria]);
  const fyToggleYears = useMemo(
    () => spendingFiscalYears(plan, ctx.data.gates, ctx.data.gateCriteria, view.project.id),
    [plan, ctx.data.gates, ctx.data.gateCriteria, view.project.id]
  );
  const layers = useMemo(
    () => fourLayerSummary(view.project, ctx.data.gates, ctx.data.gateCriteria, view.expenses, ctx.data.expenseLines, plan, ctx.today, year),
    [view.project, ctx.data.gates, ctx.data.gateCriteria, view.expenses, ctx.data.expenseLines, plan, ctx.today, year]
  );
  const estByCat = useMemo(
    () => estimatesByCategory(view.project.id, ctx.data.gates, ctx.data.gateCriteria, year),
    [view.project.id, ctx.data.gates, ctx.data.gateCriteria, year]
  );

  const handledItem = useRef<string | undefined>(undefined);
  useEffect(() => {
    setCatFilter(undefined);
  }, [view.project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!item || handledItem.current === item) return;
    const found = view.expenses.find((e) => e.id === item);
    if (!found) return;
    handledItem.current = item;
    ctx.open({ type: "request", id: item });
  }, [item, view.expenses, ctx]);
  const isMember = ctx.can("member", view.project.id);
  const [reqSort, setReqSort] = useState<"recent" | "amount" | "category">("recent");

  const rows = useMemo(() => {
    const base = spendRows(expenses, filter, search, category);
    const filtered = catFilter === undefined ? base : base.filter((e) => (e.budgetLine ?? 100000006) === catFilter);
    if (reqSort === "recent") return filtered;
    return [...filtered].sort((a, b) => {
      if (reqSort === "amount") return (b.amount ?? 0) - (a.amount ?? 0);
      return category(a).localeCompare(category(b)) || a.name.localeCompare(b.name);
    });
  }, [expenses, filter, search, catFilter, reqSort]);

  const reqTotals = useMemo(() => {
    let committed = 0;
    let pending = 0;
    for (const e of rows) {
      const st = stageOf(e);
      if (st === "approved") committed = roundCents(committed + (e.amount ?? 0));
      else if (st === "submitted" || st === "witheo") pending = roundCents(pending + (e.amount ?? 0));
    }
    return { committed, pending };
  }, [rows]);

  const [showAll, onShowAll] = useShowAll(filter, search, year, catFilter, reqSort);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const activeInspect = inspectorOfRoute(ctx.route);
  const openReqId = activeInspect?.type === "request" ? activeInspect.id : undefined;

  const activeFyPlan = year !== undefined ? plan.byYear.find((y) => y.fy === year) : undefined;
  const tableRows = activeFyPlan ? activeFyPlan.rows : plan.totals.rows;
  const tableCommitted = activeFyPlan ? activeFyPlan.committed : plan.totals.committed;
  const tablePending = activeFyPlan ? activeFyPlan.pending : plan.totals.pending;
  const uncommitted = layers.budget !== undefined ? roundCents(layers.budget - layers.committed) : undefined;

  return (
    <div className="gp-sb-spend">
      <div className="gp-tab-head">
        <div className="gp-fy-bar" role="group" aria-label="Fiscal year filter">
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
        <div className="gp-tab-head-acts">
          <Button
            appearance="subtle"
            size="small"
            icon={<ArrowDownload16Regular />}
            aria-label="Export budget to Excel"
            onClick={() => {
              const bytes = projectFiscalXlsx(view, plan, ctx.data.expenseLines, ctx.today);
              downloadBytes(bytes, `${projectCode(view.project).toLowerCase()}-fiscal-plan-${ctx.today}.xlsx`, XLSX_MIME);
            }}
          >
            Export Excel
          </Button>
          {isMember && <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={() => onEdit("new")}>New commitment</Button>}
        </div>
      </div>

      <section className="gp-sb-budget gp-kpi-strip" aria-label="Budget summary">
        <dl className="gp-kpi-grid">
          {layers.budget !== undefined && layers.budget > 0 && (
            <div className="gp-kpi">
              <dt>Budget</dt>
              <dd>{money(layers.budget)}</dd>
            </div>
          )}
          <div className="gp-kpi">
            <dt>Forecast</dt>
            <dd>
              {layers.estimate > 0 ? money(layers.estimate) : "—"}
              {layers.budget !== undefined && layers.budget > 0 && layers.estimate > layers.budget && (
                <span className="gp-kpi-sub is-bad">+{money(roundCents(layers.estimate - layers.budget))} over budget</span>
              )}
            </dd>
          </div>
          <div className="gp-kpi">
            <dt>Committed</dt>
            <dd>
              {money(layers.committed)}
              {layers.pending > 0 && <span className="gp-kpi-sub">+{money(layers.pending)} pending</span>}
            </dd>
          </div>
          {uncommitted !== undefined && (
            <div className="gp-kpi">
              <dt>Uncommitted</dt>
              <dd className={uncommitted < 0 ? "gp-cell-bad" : undefined}>
                {fmtSigned(uncommitted)}
                {uncommitted < 0 && <span className="gp-kpi-sub is-bad">over budget</span>}
              </dd>
            </div>
          )}
        </dl>
        {b.budget > 0 && year === undefined && (
          <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
        )}
      </section>

      <section className="gp-cat-budget" aria-label="Budget plan">
        <div className="gp-cat-budget-wrap">
          {plan.multiYear && year === undefined && (
            <table className="gp-cat-budget-table gp-fy-summary-table" aria-label="Budget by fiscal year">
              <thead>
                <tr>
                  <th>Fiscal year</th>
                  <th>Forecast</th>
                  <th>Committed</th>
                  <th>Pending</th>
                  <th>Forecast vs. committed</th>
                </tr>
              </thead>
              <tbody>
                {plan.byYear.map((y) => {
                  const fyEst = estByYear.byYear[y.fy] ?? 0;
                  const variance = fyEst > 0 ? roundCents(fyEst - y.committed) : undefined;
                  const over = variance !== undefined && variance < 0;
                  return (
                    <tr key={y.fy} className={over ? "is-over" : undefined} onClick={() => setYear(y.fy)}>
                      <td>
                        <button type="button" className="gp-cat-row-btn gp-fy-row-btn" onClick={(e) => { e.stopPropagation(); setYear(y.fy); }}>
                          {y.label}
                        </button>
                      </td>
                      <td>{fyEst > 0 ? money(fyEst) : "—"}</td>
                      <td>{money(y.committed)}</td>
                      <td className="gp-muted">{y.pending > 0 ? money(y.pending) : "—"}</td>
                      <td className={over ? "gp-cell-bad" : "gp-muted"}>
                        {over && <Warning16Regular aria-label="Committed exceeds forecast" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                        {variance !== undefined ? fmtSigned(variance) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total</td>
                  <td>{estByYear.total > 0 ? money(estByYear.total) : "—"}</td>
                  <td>{money(plan.totals.committed)}</td>
                  <td className="gp-muted">{plan.totals.pending > 0 ? money(plan.totals.pending) : "—"}</td>
                  <td className={estByYear.total > 0 && estByYear.total < plan.totals.committed ? "gp-cell-bad" : "gp-muted"}>
                    {estByYear.total > 0 ? fmtSigned(roundCents(estByYear.total - plan.totals.committed)) : "—"}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}

          <table className="gp-cat-budget-table" aria-label={activeFyPlan ? `By category (${activeFyPlan.label})` : "By category"}>
            <thead>
              <tr>
                <th>Category</th>
                <th>Forecast</th>
                <th>Committed</th>
                <th>Pending</th>
                <th>Forecast vs. committed</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((r) => {
                const active = catFilter === r.category;
                const catEst = estByCat.byCategory[r.category] ?? 0;
                const variance = catEst > 0 ? roundCents(catEst - r.committed) : undefined;
                const over = variance !== undefined && variance < 0;
                return (
                  <tr key={r.category} className={(active ? "is-active" : "") + (over ? " is-over" : "")}
                    onClick={() => setCatFilter(active ? undefined : r.category)}>
                    <td>
                      <button type="button" className="gp-cat-row-btn" aria-pressed={active}
                        onClick={(e) => { e.stopPropagation(); setCatFilter(active ? undefined : r.category); }}>
                        {r.label}
                      </button>
                    </td>
                    <td>{catEst > 0 ? money(catEst) : "—"}</td>
                    <td>{money(r.committed)}</td>
                    <td className="gp-muted">{r.pending > 0 ? money(r.pending) : "—"}</td>
                    <td className={over ? "gp-cell-bad" : "gp-muted"}>
                      {over && <Warning16Regular aria-label="Committed exceeds forecast" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                      {variance !== undefined ? fmtSigned(variance) : "—"}
                    </td>
                  </tr>
                );
              })}
              {estByCat.uncategorized > 0 && (
                <tr className="gp-cat-budget-sub">
                  <td>Uncategorized</td>
                  <td>{money(estByCat.uncategorized)}</td>
                  <td>—</td>
                  <td>—</td>
                  <td>—</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td>{activeFyPlan ? `Total (${activeFyPlan.shortLabel})` : "Total"}</td>
                <td>{estByCat.total > 0 ? money(estByCat.total) : "—"}</td>
                <td>{money(tableCommitted)}</td>
                <td className="gp-muted">{tablePending > 0 ? money(tablePending) : "—"}</td>
                <td className={estByCat.total > 0 && estByCat.total < tableCommitted ? "gp-cell-bad" : "gp-muted"}>
                  {estByCat.total > 0 ? fmtSigned(roundCents(estByCat.total - tableCommitted)) : "—"}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="gp-sb-section">
        <div className="gp-tab-filters">
          {year !== undefined && (
            <button type="button" className="gp-filter-chip" onClick={() => setYear(undefined)}>
              {fiscalLabel(year)} <Dismiss12Regular aria-hidden="true" />
            </button>
          )}
          {catFilter !== undefined && (
            <button type="button" className="gp-filter-chip" onClick={() => setCatFilter(undefined)}>
              {BUDGET_LINE_LABEL[catFilter] ?? "Category"} <Dismiss12Regular aria-hidden="true" />
            </button>
          )}
          <div className="gp-seg" role="group" aria-label="Filter commitments">
            <button type="button" className="gp-seg-btn" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
              All <span className="gp-count">{counts.all}</span>
            </button>
            <button type="button" className="gp-seg-btn" aria-pressed={filter === "awaiting"} onClick={() => setFilter("awaiting")}>
              Pending <span className="gp-count">{counts.awaiting}</span>
            </button>
            <button type="button" className="gp-seg-btn" aria-pressed={filter === "approved"} onClick={() => setFilter("approved")}>
              Committed <span className="gp-count">{counts.approved}</span>
            </button>
            {counts.returned > 0 && (
              <button type="button" className="gp-seg-btn" aria-pressed={filter === "returned"} onClick={() => setFilter("returned")}>
                Returned <span className="gp-count">{counts.returned}</span>
              </button>
            )}
          </div>
          {view.expenses.length > 2 && (
            <FindBox label="Find a commitment" value={search} onChange={setSearch} />
          )}
          {rows.length > 1 && (
            <Menu positioning="below-end">
              <MenuTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<ChevronDown16Regular />} iconPosition="after" className="gp-spend-sort-btn">
                  Sort: {reqSort === "recent" ? "Newest" : reqSort === "amount" ? "Amount" : "Category"}
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList checkedValues={{ sort: [reqSort] }} onCheckedValueChange={(_, d) => setReqSort(d.checkedItems[0] as typeof reqSort)}>
                  <MenuItemRadio name="sort" value="recent">Newest</MenuItemRadio>
                  <MenuItemRadio name="sort" value="amount">Largest amount</MenuItemRadio>
                  <MenuItemRadio name="sort" value="category">Category</MenuItemRadio>
                </MenuList>
              </MenuPopover>
            </Menu>
          )}
        </div>

        {shown.length > 0 ? (
          <table className="gp-ledger-table gp-req-table gp-sb-spend-list" aria-label="Commitments">
            <thead>
              <tr>
                <th>Commitment</th>
                <th className="gp-col-md">Category</th>
                <th className="gp-col-md">FY</th>
                <th className="gp-col-md">Stage</th>
                <th className="gp-col-num">Amount</th>
                <th className="gp-col-act" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const st = stageOf(e);
                const stale = st === "witheo" && isStale(e, ctx.today);
                const onRowClick = () => ctx.open({ type: "request", id: e.id });
                const cat = category(e);
                const fy = requestYear(e, ctx.today);
                const stageTone = st === "witheo" ? "is-warn" : st === "submitted" ? "is-info" : st === "returned" ? "is-bad" : "is-ok";
                const stageLabel = st === "approved" ? "Committed" : STAGE_LABEL[st];
                const rowLabel = [`${e.name}`, money(e.amount ?? 0, true), stageLabel,
                  stale ? `waiting ${waitingDays(e, ctx.today)} days` : undefined].filter(Boolean).join(", ");
                return (
                  <Fragment key={e.id}>
                    <tr className={"gp-ledger-row is-" + st + (e.id === openReqId ? " is-selected" : "")}>
                      <td className="gp-td-main">
                        <button type="button" className="gp-sb-rowbtn gp-ledger-title-btn" onClick={onRowClick} aria-label={rowLabel}>
                          <span className="gp-sb-title">{e.name}</span>
                        </button>
                        <div className="gp-td-sub">
                          {e.criterionId && critById.get(e.criterionId) && (
                            <span className="gp-comp-pill" title={critById.get(e.criterionId)!.name}>
                              {critById.get(e.criterionId)!.code ?? critById.get(e.criterionId)!.name}
                            </span>
                          )}
                          {st !== "approved" && <span className={"gp-req-cat gp-only-sm " + stageTone}>{stageLabel}</span>}
                          {stale && <span className="gp-req-due is-late">Waiting {waitingDays(e, ctx.today)}d</span>}
                          {cat && <span className="gp-only-sm gp-muted">{cat}</span>}
                        </div>
                      </td>
                      <td className="gp-col-md gp-muted">{cat || "—"}</td>
                      <td className="gp-col-md gp-muted gp-num">{fiscalLabel(fy, true)}</td>
                      <td className="gp-col-md">
                        {st === "approved" ? (
                          <span className="gp-muted">Committed</span>
                        ) : (
                          <span className={"gp-req-cat " + stageTone}>{stageLabel}</span>
                        )}
                      </td>
                      <td className="gp-col-num gp-num">{money(e.amount ?? 0, true)}</td>
                      <td className="gp-col-act">
                        <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "request", id: e.id }} label={e.name} />
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>
                  {rows.length} {rows.length === 1 ? "commitment" : "commitments"}
                  {reqTotals.pending > 0 && <span className="gp-muted"> · {money(reqTotals.pending, true)} pending</span>}
                </td>
                <td className="gp-col-md" />
                <td className="gp-col-md" />
                <td className="gp-col-md" />
                <td className="gp-col-num gp-num">{money(reqTotals.committed, true)}</td>
                <td className="gp-col-act" />
              </tr>
            </tfoot>
          </table>
        ) : (
          <p className="gp-empty">{!view.expenses.length ? "No commitments yet." : search ? "No commitment matches." : "Nothing here."}</p>
        )}
        <ShowAll more={more} total={rows.length} onShow={onShowAll} />
      </section>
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
export function RequestDetails({ ctx, view, e, onDecide, onEdit, onLog, onSelect }: {
  ctx: Ctx; view: ProjectView; e: Expense;
  onDecide(kind: "draft" | "approve" | "return"): void; onEdit(): void; onLog(line?: ExpenseLine): void;
  onSelect?(next: import("./route.ts").InspectorOpen): void;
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
          {e.criterionId && (() => {
            const del = ctx.data.gateCriteria.find((c) => c.id === e.criterionId);
            return del ? (
              <div>
                <dt>Scope</dt>
                <dd>
                  <button
                    type="button"
                    className="gp-link-btn"
                    onClick={() => (onSelect ? onSelect({ type: "workplan", id: del.id }) : ctx.open({ type: "workplan", id: del.id }))}
                  >
                    {del.code ? `${del.code} · ${del.name}` : del.name}
                  </button>
                </dd>
              </div>
            ) : null;
          })()}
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

        {lines.lines.length > 0 && (
          <section className="gp-expzone gp-rail-expzone" aria-label={`Expenses for ${e.name}`}>
            <div className="gp-expzone-head">
              <h3 className="gp-expzone-title">Logged expenses ({lines.lines.length})</h3>
              <span className={lines.over ? "gp-expzone-total is-over" : "gp-expzone-total"}>
                {money(lines.spent, true)} / {money(e.amount ?? 0, true)}
              </span>
            </div>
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
            {actions
              .filter((a) => FEATURES.emailAutomation || a.key !== "draft")
              .map((a) => {
                if (a.key === "resubmit")
                  return <Button key={a.key} appearance="secondary" onClick={() => setReopening(e)}>{a.label}</Button>;
                const kind: "draft" | "approve" | "return" = a.key;
                const appearance = st === "submitted"
                  ? ((FEATURES.emailAutomation ? kind === "draft" : kind === "approve") ? "primary" : kind === "return" ? "secondary" : "subtle")
                  : (kind === "approve" ? "primary" : "subtle");
                return <Button key={a.key} appearance={appearance} onClick={() => onDecide(kind)}>{a.label}</Button>;
              })}
            {FEATURES.emailAutomation && pm && st === "witheo" && (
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
