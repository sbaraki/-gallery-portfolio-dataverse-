/** A project's Spending tab: the budget strip, spending requests with inline-expandable ExpenseGrid ledgers
 *  for approved commitments, and RequestDetails rendered inside the shared right-side InspectorDrawer. */
import {
  Button, Dropdown, Option, Tooltip
} from "@fluentui/react-components";
import { Add16Regular, ArrowDownload16Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, ChevronDown16Regular, ChevronRight16Regular, Delete16Regular, DocumentPdf20Regular, Edit16Regular, Warning16Filled } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { BUDGET_LINE_LABEL, CommentTarget, PAYMENT_METHOD_LABEL } from "../domain/choices.ts";
import { commentCounts } from "../domain/comments.ts";
import { CommentCountBadge, CommentThread } from "./CommentThread.tsx";
import { fmtDay } from "../domain/dates.ts";
import { projectSpendingCsv } from "../domain/exportCsv.ts";
import {
  applyApproval, approvalActions, canLogExpenses, fiscalLabel, fundsLabel, projectCode, removeExpense, removeExpenseLine, requestLines, requestYear, requestYears, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL,
  type ProjectView, type SpendFilter
} from "../domain/project.ts";
import { recordMoment } from "../domain/approvalRecord.ts";
import { isStale, recallDraft, requestRef, waitingDays } from "../domain/emailApproval.ts";
import type { Expense, ExpenseLine, ISODay } from "../domain/types.ts";
import { approvalFileExt, eoEmailOf, eoNameOf, forApprovalDraft, draftEoEmail, copyEoEmail, approveEo, returnOf, viewApproval, type EoApprovalExtras } from "./approval.ts";
import type { ForApprovalEmail } from "../domain/emailApproval.ts";
import { RequestMenu } from "./RequestMenu.tsx";
import { ExpenseGrid } from "./ExpenseGrid.tsx";
import { BudgetMeter, FindBox, MeterKey, ShowAll, approveImpact, money, useShowAll } from "./bits.tsx";
import { SEARCH_FROM, TABLE_PAGE, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ApproveEoDialog, DraftEoDialog, ReturnDialog } from "./forms.tsx";
import { downloadBytes } from "./files.ts";
import { inspectorOfRoute } from "./route.ts";
import { ConfirmDialog } from "./setupForms.tsx";

/** A logged expense being recorded (line undefined) or corrected (line set). */
export type LineEdit = { expense: Expense; line?: ExpenseLine };

export const category = (e: Expense) => BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "";
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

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
  ctx, view, item, filter: propFilter, onFilter, search: propSearch, onSearch, year: propYear, onYear, expanded: propExpanded, onExpanded, onEdit, onLog
}: {
  ctx: Ctx; view: ProjectView; /** A request to open (from a link). */ item?: string;
  filter?: SpendFilter; onFilter?(f: SpendFilter): void;
  search?: string; onSearch?(s: string): void;
  year?: number; onYear?(y: number | undefined): void;
  expanded?: Set<string>; onExpanded?(next: Set<string>): void;
  onEdit(e: Expense | "new"): void; onLog(x: LineEdit): void;
}) {
  const b = view.budget;
  // Costs carry a fiscal year: once a project spans more than one, the list can show one year at a time.
  const years = requestYears(view.expenses, ctx.today);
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
  const [localExpanded, setLocalExpanded] = useState<Set<string>>(() => new Set());
  const expanded = onExpanded ? (propExpanded ?? localExpanded) : localExpanded;
  const setExpanded = (updater: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    const next = typeof updater === "function" ? updater(expanded) : updater;
    (onExpanded ?? setLocalExpanded)(next);
  };
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();
  const handledItem = useRef<string | undefined>(undefined);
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
  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const isAdmin = ctx.can("admin");
  const isMember = ctx.can("member", view.project.id);
  const rows = useMemo(() => spendRows(expenses, filter, search, category), [expenses, filter, search]);
  const [showAll, onShowAll] = useShowAll(filter, search, year);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const activeInspect = inspectorOfRoute(ctx.route);
  const openReqId = activeInspect?.type === "request" ? activeInspect.id : undefined;

  const expandableIds = useMemo(
    () => shown.filter((e) => stageOf(e) === "approved" || requestLines(e, ctx.data.expenseLines).lines.length > 0).map((e) => e.id),
    [shown, ctx.data.expenseLines]
  );
  const allExpanded = expandableIds.length > 0 && expandableIds.every((id) => expanded.has(id));

  const toggleExpand = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const start = (e: Expense, kind: "draft" | "approve" | "return") => setDeciding({ expense: e, kind });

  return (
    <div className="gp-sb-spend">
      <section className="gp-sec gp-sb-budget">
        <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
        {b.budget <= 0 && <span className="gp-muted gp-small">No budget recorded</span>}
        <dl className="gp-meta-grid gp-meta-grid-5">
          <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
          <div><dt><MeterKey kind="committed" health={b.health} />Committed</dt><dd>{money(b.committed)}</dd></div>
          <div><dt><MeterKey kind="pending" />Pending</dt><dd>{money(b.inApproval)}</dd></div>
          <div><dt><MeterKey kind="spent" health={b.health} />Spent</dt><dd>{money(b.spent)}{b.unspentCommitted < 0 && (
            <em className="gp-figs-note is-bad"> +{money(-b.unspentCommitted)}</em>
          )}</dd></div>
          <div><dt>Remaining</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
        </dl>
      </section>

      <section className="gp-sb-section">
        <div className="gp-tabletools gp-sb-tools">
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
          <span className="gp-spacer" />
          {(years.length > 1 || year !== undefined) && (
            <Dropdown size="small" className="gp-filter" aria-label="Fiscal year" value={year === undefined ? "All years" : fiscalLabel(year)}
              selectedOptions={[year === undefined ? "" : String(year)]} onOptionSelect={(_, d) => setYear(d.optionValue ? Number(d.optionValue) : undefined)}>
              <Option value="" text="All years">All years</Option>
              {years.map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
            </Dropdown>
          )}
          {view.expenses.length > SEARCH_FROM && (
            <FindBox label="Find a request" value={search} onChange={setSearch} />
          )}
          {expandableIds.length > 1 && (
            <Tooltip content={allExpanded ? "Collapse all expenses" : "Expand all expenses"} relationship="label">
              <Button appearance="subtle" size="small" icon={allExpanded ? <ChevronDoubleUp20Regular /> : <ChevronDoubleDown20Regular />}
                aria-label={allExpanded ? "Collapse all expenses" : "Expand all expenses"}
                onClick={() => setExpanded(allExpanded ? new Set() : new Set(expandableIds))}>
                {allExpanded ? "Collapse" : "Expand all"}
              </Button>
            </Tooltip>
          )}
          {rows.length > 0 && (
            <Tooltip content="Export CSV" relationship="label">
              <Button appearance="subtle" size="small" icon={<ArrowDownload16Regular />} aria-label="Export CSV" onClick={() => {
                const csv = projectSpendingCsv(view, rows, ctx.data.expenseLines, ctx.today);
                downloadBytes(new TextEncoder().encode(csv), `${projectCode(view.project).toLowerCase()}-spending-${ctx.today}.csv`, "text/csv;charset=utf-8");
              }} />
            </Tooltip>
          )}
          <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={() => onEdit("new")} disabled={!isMember}>New request</Button>
        </div>

        {shown.length > 0 ? (
          <ul className="gp-sb-list gp-sb-spend-list" aria-label="Spending requests">
            {shown.map((e) => {
              const st = stageOf(e);
              const { spent, over } = spentOf(e, ctx.data.expenseLines);
              const act = isAdmin ? approvalActions(e).find((a) => a.key === "draft" || a.key === "approve") : undefined;
              const stale = st === "witheo" && isStale(e, ctx.today);
              const lines = requestLines(e, ctx.data.expenseLines);
              const n = lines.lines.length;
              const canExpand = st === "approved" || n > 0;
              const isExp = canExpand && expanded.has(e.id);
              const onRowClick = () => ctx.open({ type: "request", id: e.id });
              const cat = category(e);
              const dateNote = st === "submitted" ? (e.submittedOn ? `Since ${fmtDay(e.submittedOn, true)}` : undefined)
                : st === "witheo" ? (stale ? `Waiting ${waitingDays(e, ctx.today)}d` : e.sentToEoAt ? `Sent ${fmtDay(e.sentToEoAt.slice(0, 10), true)}` : e.submittedOn ? `Since ${fmtDay(e.submittedOn, true)}` : "Waiting for reply")
                : e.decisionDate ? fmtDay(e.decisionDate, true) : undefined;
              const metaParts = [cat, e.vendor, e.assignee, dateNote, n ? plural(n, "expense") : undefined].filter(Boolean);
              const rowLabel = [`${e.name}`, money(e.amount ?? 0, true), STAGE_LABEL[st],
                st === "approved" ? `${money(spent, true)} of ${money(e.amount ?? 0, true)} spent` : undefined,
                stale ? `waiting ${waitingDays(e, ctx.today)} days` : undefined].filter(Boolean).join(", ");
              return (
                <li key={e.id} className={"gp-sb-spend-item" + (isExp ? " is-expanded" : "")}>
                  <div className={"gp-sb-row gp-sb-spend-row is-" + st + (e.id === openReqId || isExp ? " is-selected" : "")}>
                    <div className="gp-sb-main">
                      <div className="gp-sb-top">
                        <span className="gp-expand-slot">
                          {canExpand ? (
                            <button type="button" className="gp-expand-btn" aria-expanded={isExp}
                              aria-label={`${isExp ? "Collapse" : "Expand"} expenses for ${e.name}`}
                              onClick={() => toggleExpand(e.id)}>
                              {isExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                            </button>
                          ) : null}
                        </span>
                        <button type="button" className="gp-sb-rowbtn" onClick={onRowClick} aria-label={rowLabel}>
                          <span className="gp-sb-title">
                            {e.name}
                            <CommentCountBadge count={commentCounts(ctx.data.comments, CommentTarget.SpendingRequest).get(e.id) ?? 0} />
                          </span>
                        </button>
                        <span className="gp-sb-end">
                          <span className="gp-sb-amount gp-num">{money(e.amount ?? 0, true)}</span>
                          <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                          {stale && (
                            <Tooltip relationship="description" content={`Waiting ${waitingDays(e, ctx.today)} days`}>
                              <Warning16Filled className="gp-record-flag" tabIndex={0} role="img" aria-label={`Waiting ${waitingDays(e, ctx.today)} days`} />
                            </Tooltip>
                          )}
                        </span>
                      </div>
                      <div className="gp-sb-bottom">
                        <div className="gp-sb-meta-col">
                          {metaParts.length > 0 && <div className="gp-sb-meta">{metaParts.join(" · ")}</div>}
                          {st === "approved" && (
                            <div className="gp-sb-spentline">
                              <BudgetMeter className="gp-meter-line" ariaLabel={`${money(spent, true)} of ${money(e.amount ?? 0, true)} spent`}
                                pctCommitted={Math.min(100, (spent / Math.max(1, e.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={over ? "off" : "ok"} />
                              <span className={"gp-spend-spent" + (over ? " is-over" : "")}>
                                {money(spent, true)} spent{over ? ` · ${money(spent - (e.amount ?? 0), true)} over` : ""}
                              </span>
                            </div>
                          )}
                        </div>
                        <span className="gp-queue-acts">
                          {act && (
                            <Button size="small" appearance="primary" onClick={() => start(e, act.key as "draft" | "approve")}>{act.label}</Button>
                          )}
                          <RequestMenu ctx={ctx} view={view} e={e} onOpen={() => ctx.open({ type: "request", id: e.id })}
                            onReturn={approvalActions(e).some((a) => a.key === "return") ? () => start(e, "return") : undefined} />
                        </span>
                      </div>
                    </div>
                  </div>
                  {isExp && (
                    <div className="gp-sb-expanded">
                      <ExpenseGrid ctx={ctx} expense={e} log={lines} canLog={canLogExpenses(e) && isMember} isAdmin={isAdmin}
                        onFormEdit={(l) => onLog({ expense: e, line: l })} onRemove={(l) => setRemovingLine(l)} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="gp-empty">{!view.expenses.length ? "No requests yet." : search ? "No request matches." : "Nothing here."}</p>
        )}
        <ShowAll more={more} total={rows.length} onShow={onShowAll} />
      </section>
      {deciding && <DecisionDialogs ctx={ctx} view={view} d={deciding} budget={b} onClose={() => setDeciding(undefined)} />}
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
export function DecisionDialogs({ ctx, view, d, budget, onClose }: {
  ctx: Ctx; view: ProjectView; d: { expense: Expense; kind: "draft" | "approve" | "return" }; budget: typeof view.budget; onClose(): void;
}) {
  const e = d.expense;
  const over = (e.amount ?? 0) > budget.remaining;
  const impact = approveImpact(e.amount ?? 0, budget.remaining, budget.budget);
  // The draft preview needs the environment's DEV flag (the subject says [DEV] there), so it arrives a beat later:
  // until then the preview stays covered and the download waits, so no half-empty subject ever flashes.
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
    const from = preview ? `${preview.from.name}${preview.from.email ? ` <${preview.from.email}>` : ""}` : ctx.user ?? "You";
    const eoAddr = eoEmailOf(ctx);
    return (
      <DraftEoDialog expense={e} eo={eoAddr ? `${eoNameOf(ctx)} <${eoAddr}>` : ""} eoMissing={!eoAddr}
        onOpenSettings={ctx.can("admin") ? () => { onClose(); ctx.go({ view: "settings" }); } : undefined}
        from={from} subject={preview?.subject ?? ""} impact={impact} over={over} ready={ready}
        onCancel={onClose}
        onCopy={(note, markWithEo) => copyEoEmail(ctx, e, note, markWithEo).then((ok) => { if (ok) onClose(); return ok; })}
        onDraft={(note, markWithEo) => draftEoEmail(ctx, e, note, markWithEo).then((ok) => { if (ok) onClose(); return ok; })} />
    );
  }
  if (d.kind === "approve") {
    return (
      <ApproveEoDialog expense={e} project={view.project.name} eoName={eoNameOf(ctx) ?? "the EO"} impact={impact} over={over}
        onCancel={onClose}
        onApprove={(x: EoApprovalExtras) => approveEo(ctx, e, budget, x).then((ok) => { if (ok) onClose(); return ok; })} />
    );
  }
  return (
    <ReturnDialog expense={e} project={view.project.name} requester={e.assignee} onCancel={onClose}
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
  const [reopening, setReopening] = useState<Expense>();
  const actions = isAdmin ? approvalActions(e) : [];
  const days = waitingDays(e, ctx.today);
  const member = ctx.can("member", view.project.id);
  const editable = (st === "submitted" || st === "returned") && member;
  const [confirm, setConfirm] = useState(false);
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();
  const logging = canLogExpenses(e) && member;
  const lines = requestLines(e, ctx.data.expenseLines);
  const cc = (e.approvalCc ?? "").split(";").map((s) => s.trim()).filter(Boolean);
  const decided = st === "approved" || st === "returned";
  const stripTone = st === "approved" ? "is-passed" : st === "returned" ? "is-hold" : st === "witheo" ? "is-due-soon" : "is-current";
  const timingText = st === "witheo"
    ? (days !== undefined ? `Waiting ${days}d` : "With EO")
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
          <div><dt>Ref · FY</dt><dd>{[requestRef(e), fiscalLabel(requestYear(e, ctx.today))].filter(Boolean).join(" · ")}</dd></div>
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
                    {(logging || isAdmin) && (
                      <span className="gp-rail-expacts">
                        {logging && (
                          <Tooltip relationship="label" content="Edit expense">
                            <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${l.name}`} onClick={() => onLog(l)} />
                          </Tooltip>
                        )}
                        {isAdmin && (
                          <Tooltip relationship="label" content={`Delete ${l.name}`}>
                            <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`} onClick={() => setRemovingLine(l)} />
                          </Tooltip>
                        )}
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
              {e.recordedBy && <div><dt>Recorded by</dt><dd>{e.recordedBy}</dd></div>}
              {e.budgetReference && <div><dt>Budget ref</dt><dd>{e.budgetReference}</dd></div>}
              {cc.length > 0 && <div><dt>Cc</dt><dd>{cc.join(", ")}</dd></div>}
            </dl>
            {e.decisionNote && <p className="gp-request-why">{e.decisionNote}</p>}
            {st === "approved" && e.approvalFileName && (
              <div>
                <Tooltip relationship="description" content="The expenditure officer's (EO) emailed approval — kept as the decision record">
                  <Button size="small" icon={<DocumentPdf20Regular />} onClick={() => void viewApproval(ctx, e)}>
                    EO's approval ({approvalFileExt(e.approvalFileName)})
                  </Button>
                </Tooltip>
              </div>
            )}
          </section>
        )}

        <section className="gp-sec gp-sec-rule" aria-label="Comments">
          <CommentThread ctx={ctx} targetType={CommentTarget.SpendingRequest} targetId={e.id} projectId={e.projectId} heading="Comments" />
        </section>

        {hasFoot && (
          <div className="gp-panel-foot">
            {actions.map((a) => {
              if (a.key === "resubmit")
                return <Button key={a.key} appearance="secondary" onClick={() => setReopening(e)}>{a.label}</Button>;
              const kind: "draft" | "approve" | "return" = a.key;
              return <Button key={a.key} appearance={kind !== "return" ? "primary" : "secondary"}
                onClick={() => onDecide(kind)}>{a.label}</Button>;
            })}
            {isAdmin && st === "witheo" && (
              <Tooltip content="Pull back to Submitted without emailing the requester (to edit or re-draft)" relationship="description">
                <Button appearance="subtle" onClick={() => {
                  const out = recallDraft(e);
                  if (out.ok) ctx.apply(`${e.name} pulled back to triage`, out, "admin");
                }}>Pull back</Button>
              </Tooltip>
            )}
            {editable && <Button icon={<Edit16Regular />} onClick={onEdit}>Edit</Button>}
            {isAdmin && (
              <Tooltip content="Delete request" relationship="label">
                <Button appearance="subtle" icon={<Delete16Regular />} aria-label="Delete request"
                  style={{ marginLeft: "auto" }} onClick={() => setConfirm(true)} />
              </Tooltip>
            )}
          </div>
        )}
      </div>
      {confirm && (
        <ConfirmDialog title={`Delete ${e.name}?`} action="Delete request"
          body="The request, its EO approval and its logged expenses go too. Can't be undone."
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false); ctx.closeInspector();
            const out = removeExpense(e, ctx.data.expenseLines);
            if (out.ok) ctx.apply(`${e.name} deleted`, out, "admin");
          }} />
      )}
      {reopening && (
        <ConfirmDialog title={`Reopen ${e.name}?`} action="Reopen request"
          body="It goes back to Submitted and waits on the EO again."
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
