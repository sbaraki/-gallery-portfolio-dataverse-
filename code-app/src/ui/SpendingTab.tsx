/** A project's Spending tab: the budget strip, spending requests with inline-expandable ExpenseGrid ledgers
 *  for approved commitments, and RequestDetails rendered inside the shared right-side InspectorDrawer. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input,
  Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Option, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowDownload16Regular, ArrowUndo16Regular, Attach16Regular, ChevronDown16Regular, ChevronRight16Regular, Delete16Regular,
  Dismiss12Regular, DocumentPdf20Regular, Edit16Regular, MoreHorizontal16Regular, Warning16Filled, Warning16Regular
} from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, PAYMENT_METHOD_LABEL } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { projectSpendingCsv } from "../domain/exportCsv.ts";
import {
  applyApproval, approvalActions, budgetByCategory, canLogExpenses, fiscalLabel, fundsLabel, parseBudgetAllocations, projectCode,
  removeExpense, removeExpenseLine, requestLines, requestYear, requestYears, saveBudgetAllocations, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL,
  type BudgetAllocations, type ProjectView, type SpendFilter
} from "../domain/project.ts";
import { recordMoment } from "../domain/approvalRecord.ts";
import { isStale, recallDraft, waitingDays } from "../domain/emailApproval.ts";
import type { Expense, ExpenseLine, ISODay } from "../domain/types.ts";
import {
  approvalFileExt, approveEo, attachEoApproval, copyEoEmail, draftEoEmail, eoEmailOf, eoNameOf,
  forApprovalDraft, isPm, requesterOf, returnOf, sendEoEmail, viewApproval, type EoApprovalExtras
} from "./approval.ts";
import type { ForApprovalEmail } from "../domain/emailApproval.ts";
import { BudgetMeter, FindBox, MeterKey, ShowAll, approveImpact, money, useShowAll } from "./bits.tsx";
import { SEARCH_FROM, TABLE_PAGE, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ApproveEoDialog, DraftEoDialog, FundsDialog, ReturnDialog } from "./forms.tsx";
import { downloadBytes } from "./files.ts";
import { inspectorOfRoute } from "./route.ts";
import { ConfirmDialog } from "./setupForms.tsx";
import { DiscardDialog, useFormDraft, useFormSave } from "./Modal.tsx";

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
  const [catFilter, setCatFilter] = useState<number>();
  const [editingAllocs, setEditingAllocs] = useState(false);
  const catSummary = useMemo(
    () => budgetByCategory(view.project, expenses, ctx.data.expenseLines),
    [view.project, expenses, ctx.data.expenseLines]
  );
  const [catOpen, setCatOpen] = useState(() => catSummary.hasAllocations);
  const handledItem = useRef<string | undefined>(undefined);
  useEffect(() => {
    setCatFilter(undefined);
    setCatOpen(budgetByCategory(view.project, view.expenses, ctx.data.expenseLines).hasAllocations);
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
  const rows = useMemo(() => {
    const base = spendRows(expenses, filter, search, category);
    return catFilter === undefined ? base : base.filter((e) => (e.budgetLine ?? 100000006) === catFilter);
  }, [expenses, filter, search, catFilter]);
  const [showAll, onShowAll] = useShowAll(filter, search, year, catFilter);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const activeInspect = inspectorOfRoute(ctx.route);
  const openReqId = activeInspect?.type === "request" ? activeInspect.id : undefined;

  return (
    <div className="gp-sb-spend">
      <div className="gp-tab-head">
        <h3 className="gp-tab-head-title">
          Spending{counts.all > 0 && <span className="gp-tab-head-count">{counts.all}</span>}
        </h3>
        <div className="gp-tab-head-acts">
          {rows.length > 0 && (
            <Tooltip content="Export CSV" relationship="label">
              <Button appearance="subtle" size="small" icon={<ArrowDownload16Regular />} aria-label="Export CSV" onClick={() => {
                const csv = projectSpendingCsv(view, rows, ctx.data.expenseLines, ctx.today);
                downloadBytes(new TextEncoder().encode(csv), `${projectCode(view.project).toLowerCase()}-spending-${ctx.today}.csv`, "text/csv;charset=utf-8");
              }} />
            </Tooltip>
          )}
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

      <section className="gp-cat-budget" aria-label="Budget by category">
        <div className="gp-cat-budget-head">
          <button type="button" className="gp-cat-budget-toggle" aria-expanded={catOpen} onClick={() => setCatOpen((v) => !v)}>
            {catOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
            <span>By category</span>
          </button>
          {isAdmin && (
            <Button size="small" appearance="subtle" onClick={() => setEditingAllocs(true)}>Edit allocations</Button>
          )}
        </div>
        {catOpen && (
          <div className="gp-cat-budget-wrap">
            <table className="gp-cat-budget-table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Planned</th>
                  <th>Committed</th>
                  <th>Spent</th>
                  <th>Left</th>
                </tr>
              </thead>
              <tbody>
                {catSummary.rows.map((r) => {
                  const active = catFilter === r.category;
                  return (
                    <tr key={r.category} className={(active ? "is-active" : "") + (r.over ? " is-over" : "")}
                      onClick={() => setCatFilter(active ? undefined : r.category)}>
                      <td>
                        <button type="button" className="gp-cat-row-btn" aria-pressed={active}
                          onClick={(e) => { e.stopPropagation(); setCatFilter(active ? undefined : r.category); }}>
                          {r.label}
                        </button>
                      </td>
                      <td>{r.allocated !== undefined ? money(r.allocated) : "—"}</td>
                      <td>{money(r.committed)}</td>
                      <td>{money(r.spent)}</td>
                      <td className={r.over ? "gp-cell-bad" : undefined}>
                        {r.over && <Warning16Regular aria-label="Over category allocation" style={{ verticalAlign: "text-bottom", marginRight: 3 }} />}
                        {r.remaining !== undefined ? (r.remaining < 0 ? `-${money(-r.remaining)}` : money(r.remaining)) : "—"}
                      </td>
                    </tr>
                  );
                })}
                {catSummary.contingency !== undefined && (
                  <tr className="gp-cat-budget-sub">
                    <td>Contingency</td>
                    <td>{money(catSummary.contingency)}</td>
                    <td>—</td>
                    <td>—</td>
                    <td>{money(catSummary.contingency)}</td>
                  </tr>
                )}
              </tbody>
              {catSummary.hasAllocations && b.budget > 0 && catSummary.totalAllocated !== b.budget && (
                <tfoot>
                  <tr>
                    <td>{catSummary.unallocated < 0 ? "Over-allocated" : "Unallocated"}</td>
                    <td className={catSummary.unallocated < 0 ? "gp-cell-bad" : undefined} colSpan={4}>
                      {catSummary.unallocated < 0 ? `-${money(-catSummary.unallocated)}` : money(catSummary.unallocated)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </section>

      <section className="gp-sb-section">
        <div className="gp-tab-filters">
          {catFilter !== undefined && (
            <button type="button" className="gp-filter-chip" onClick={() => setCatFilter(undefined)}>
              {BUDGET_LINE_LABEL[catFilter] ?? "Category"} <Dismiss12Regular aria-hidden="true" />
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
                        {e.assignee && <span className="gp-muted">{e.assignee}</span>}
                      </div>
                    </div>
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
      {editingAllocs && (
        <EditAllocationsDialog
          ctx={ctx}
          view={view}
          onClose={() => setEditingAllocs(false)}
        />
      )}
    </div>
  );
}

function EditAllocationsDialog({ ctx, view, onClose }: { ctx: Ctx; view: ProjectView; onClose(): void }) {
  const initial = useMemo(() => parseBudgetAllocations(view.project.budgetAllocations), [view.project.budgetAllocations]);
  const [lines, setLines] = useState<Record<number, string>>(() =>
    Object.fromEntries(BUDGET_LINE_ORDER.map((cat) => [cat, initial.lines[cat] ? String(initial.lines[cat]) : ""]))
  );
  const [contingency, setContingency] = useState(() => (initial.contingency ? String(initial.contingency) : ""));
  const [err, setErr] = useState<string>();

  const nextPayload: BudgetAllocations = useMemo(() => {
    const outLines: Record<number, number> = {};
    for (const cat of BUDGET_LINE_ORDER) {
      const raw = (lines[cat] ?? "").trim();
      if (!raw) continue;
      const n = Number(raw);
      outLines[cat] = n;
    }
    const cRaw = contingency.trim();
    return {
      version: 1,
      ...(cRaw ? { contingency: Number(cRaw) } : {}),
      lines: outLines
    };
  }, [lines, contingency]);

  const totalPlanned = useMemo(() => {
    let sum = Number.isFinite(nextPayload.contingency) ? (nextPayload.contingency ?? 0) : 0;
    for (const v of Object.values(nextPayload.lines)) if (Number.isFinite(v)) sum += v;
    return sum;
  }, [nextPayload]);

  const budget = view.project.budget ?? 0;
  const diff = budget - totalPlanned;
  const dirty = contingency !== (initial.contingency ? String(initial.contingency) : "")
    || BUDGET_LINE_ORDER.some((cat) => (lines[cat] ?? "") !== (initial.lines[cat] ? String(initial.lines[cat]) : ""));
  useFormDraft(dirty);
  const [leaving, setLeaving] = useState(false);
  const saveState = useFormSave(onClose);
  const close = () => { if (saveState.saving) return; dirty ? setLeaving(true) : onClose(); };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const out = saveBudgetAllocations(view.project, nextPayload);
    if (!out.ok) { setErr(out.reason); return; }
    if (!out.patches.length) { onClose(); return; }
    saveState.run((onDone) => ctx.apply(`Budget allocations updated for ${view.project.name}`, out, "admin", { onDone }));
  };

  return (
    <>
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={save}>
          <DialogBody>
            <DialogTitle>Edit category allocations</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <div className="gp-alloc-grid">
                {BUDGET_LINE_ORDER.map((cat) => (
                  <Field key={cat} label={BUDGET_LINE_LABEL[cat]}>
                    <Input
                      size="small"
                      inputMode="decimal"
                      contentBefore="$"
                      value={lines[cat] ?? ""}
                      onChange={(_, d) => { setLines((p) => ({ ...p, [cat]: d.value })); setErr(undefined); }}
                    />
                  </Field>
                ))}
                <Field label="Contingency">
                  <Input
                    size="small"
                    inputMode="decimal"
                    contentBefore="$"
                    value={contingency}
                    onChange={(_, d) => { setContingency(d.value); setErr(undefined); }}
                  />
                </Field>
              </div>
              <div className="gp-alloc-footer">
                <span>Planned: <strong>{money(totalPlanned)}</strong></span>
                {budget > 0 && (
                  <span className={diff < 0 ? "gp-cell-bad" : "gp-muted"}>
                    {diff < 0 ? `${money(-diff)} over budget` : `${money(diff)} unallocated`}
                  </span>
                )}
              </div>
              {err && <MessageBar intent="warning"><MessageBarBody>{err}</MessageBarBody></MessageBar>}
              {saveState.failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={close} disabled={saveState.saving}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={saveState.saving}>Save</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
    {leaving && <DiscardDialog onDiscard={onClose} onKeep={() => setLeaving(false)} />}
    </>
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
    const eoAddr = eoEmailOf(ctx);
    return (
      <DraftEoDialog expense={e} eo={eoAddr ? `${eoNameOf(ctx)} <${eoAddr}>` : ""} eoMissing={!eoAddr} inline={inline}
        onOpenSettings={ctx.can("admin") ? () => { onClose(); ctx.openSettings(); } : undefined}
        subject={preview?.subject ?? ""} impact={impact} over={over} ready={ready}
        onCancel={onClose}
        onSend={ctx.source.mail ? (note) => sendEoEmail(ctx, e, note).then((ok) => { if (ok) onClose(); return ok; }) : undefined}
        onCopy={(note) => copyEoEmail(ctx, e, note).then((ok) => { if (ok) onClose(); return ok; })}
        onDraft={(note) => draftEoEmail(ctx, e, note).then((ok) => { if (ok) onClose(); return ok; })} />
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
  const [editingFunds, setEditingFunds] = useState(false);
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
                      EO's approval ({approvalFileExt(e.approvalFileName)})
                    </Button>
                  </Tooltip>
                ) : pm ? (
                  <>
                    <input ref={attachRef} type="file" className="gp-file-native"
                      accept=".pdf,.eml,.msg,application/pdf,message/rfc822,application/vnd.ms-outlook"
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
                {pm && (
                  <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditingFunds(true)}>
                    {fundsLabel(e.sourceOfFunds) ? "Edit funds" : "Add source of funds"}
                  </Button>
                )}
              </div>
            )}
          </section>
        )}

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
      {editingFunds && (
        <FundsDialog expense={e} onCancel={() => setEditingFunds(false)}
          onSave={(l, c, done) => ctx.apply(l, c, "admin", { onDone: (ok) => { done(ok); if (ok) setEditingFunds(false); } })} />
      )}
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
