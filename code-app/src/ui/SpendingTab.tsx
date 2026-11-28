/** A project's Spending tab: the budget strip, live-grid request intake, inline-expandable ExpenseGrid ledgers
 *  for approved commitments, and a right-side InspectorDrawer for full EO approval paper trails. */
import { InspectorDrawer } from "./Modal.tsx";
import {
  Button, Dropdown, Input, Option, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add20Regular, ChevronDown16Regular, ChevronRight16Regular, Delete16Regular, DocumentPdf20Regular, Info16Regular, Warning16Filled } from "@fluentui/react-icons";
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, PAYMENT_METHOD_LABEL, PaymentMethod } from "../domain/choices.ts";
import { fiscalYearOf, fmtDay } from "../domain/dates.ts";
import {
  applyApproval, approvalActions, canLogExpenses, fiscalLabel, fundsLabel, nextReference, removeExpense, removeExpenseLine, requestLines, requestYear, requestYears, saveExpense, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL,
  type ProjectView, type SpendFilter
} from "../domain/project.ts";
import { tempId } from "../data/store.ts";
import { recordMoment } from "../domain/approvalRecord.ts";
import { isStale, requestRef, waitingDays } from "../domain/emailApproval.ts";
import type { Expense, ExpenseLine, ISODay } from "../domain/types.ts";
import { eoEmailOf, eoNameOf, forApprovalDraft, draftEoEmail, approveEo, returnOf, viewApproval, type EoApprovalExtras } from "./approval.ts";
import type { ForApprovalEmail } from "../domain/emailApproval.ts";
import { RequestMenu } from "./RequestMenu.tsx";
import { ExpenseGrid } from "./ExpenseGrid.tsx";
import { BudgetMeter, FindBox, MeterKey, ShowAll, approveImpact, money, rowActivate, useShowAll } from "./bits.tsx";
import { LiveAddRow, LiveEditActions, LiveNoteRow, useLiveGrid } from "./LiveGrid.tsx";
import { SEARCH_FROM, TABLE_PAGE, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ApproveEoDialog, DraftEoDialog, FundsDialog, ReturnDialog } from "./forms.tsx";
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
    : st === "witheo" ? (e.sentToEoAt ? `Sent ${fmtDay(e.sentToEoAt.slice(0, 10), true)}` : " ")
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

export function SpendingTab({ ctx, view, item, onEdit, onLog }: {
  ctx: Ctx; view: ProjectView; /** A request to open (from a link). */ item?: string; onEdit(e: Expense | "new"): void; onLog(x: LineEdit): void;
}) {
  const b = view.budget;
  // Costs carry a fiscal year: once a project spans more than one, the list can show one year at a time.
  const years = requestYears(view.expenses, ctx.today);
  const [year, setYear] = useState<number>();
  const expenses = year === undefined ? view.expenses : view.expenses.filter((e) => requestYear(e, ctx.today) === year);
  const counts = spendCounts(expenses);
  const [filter, setFilter] = useState<SpendFilter>("all");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string>();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();
  useEffect(() => {
    if (!item) return;
    const found = view.expenses.find((e) => e.id === item);
    if (found && stageOf(found) === "approved") {
      setExpanded((prev) => (prev.has(item) ? prev : new Set([...prev, item])));
    } else {
      setOpenId(item);
    }
  }, [item, view.expenses]);
  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const isAdmin = ctx.can("admin");
  const isMember = ctx.can("member", view.project.id);
  const rows = useMemo(() => spendRows(expenses, filter, search, category), [expenses, filter, search]);
  const [showAll, onShowAll] = useShowAll(filter, search, year);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const opened = view.expenses.find((e) => e.id === openId);
  useEffect(() => { if (openId && !opened) setOpenId(undefined); }, [openId, opened]);

  const toggleExpand = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // Quick-add and inline-edit request row directly inside the Spending table (Submitted / Returned rows).
  type ReqDraft = { name: string; vendor: string; budgetLine: number; amount: string };
  const makeDraft = useCallback((e?: Expense): ReqDraft => ({
    name: e?.name ?? "",
    vendor: e?.vendor ?? "",
    budgetLine: e?.budgetLine ?? BUDGET_LINE_ORDER[0],
    amount: e?.amount !== undefined ? String(e.amount) : ""
  }), []);
  const validateReq = useCallback((d: ReqDraft, existing?: Expense) => {
    const fy = existing ? (existing.fiscalYear ?? requestYear(existing, ctx.today)) : (year ?? fiscalYearOf(ctx.today));
    return saveExpense(existing, view.project.id, {
      name: d.name,
      amount: Number(d.amount.replace(/[$,\s]/g, "")),
      paymentMethod: existing?.paymentMethod ?? PaymentMethod.PO,
      sourceOfFunds: existing?.sourceOfFunds,
      justification: existing?.justification,
      vendor: d.vendor,
      budgetLine: d.budgetLine,
      assignee: existing?.assignee ?? ctx.user ?? "",
      ownerId: existing?.ownerId ?? ctx.me.id,
      requestedById: existing ? undefined : ctx.me.id,
      date: existing?.date,
      fiscalYear: fy,
      reference: existing ? undefined : nextReference(view.project, fy, ctx.data.expenses)
    }, () => tempId("exp"));
  }, [view.project, ctx.today, ctx.user, ctx.me.id, ctx.data.expenses, year]);
  const reqGrid = useLiveGrid<Expense, ReqDraft>({
    ctx, rows: shown, canEdit: isMember, need: "member", makeDraft, validate: validateReq,
    label: (_, e) => (e ? "Request updated" : "Request added")
  });

  const renderReqEditCells = (d: ReqDraft, stLabel: string, stClass: string, cancelFocus: () => void) => (
    <>
      <TableCell>
        <div className="gp-lg-pair">
          <Input ref={reqGrid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Request title" placeholder="Request title…"
            value={d.name} onChange={(_, x) => reqGrid.patch({ name: x.value })} />
          <Input size="small" className="gp-lg-input" aria-label="Vendor" placeholder="Vendor (optional)"
            value={d.vendor} onChange={(_, x) => reqGrid.patch({ vendor: x.value })} />
        </div>
      </TableCell>
      <TableCell className="gp-col-cat">
        <Dropdown size="small" className="gp-lg-select" aria-label="Category" value={BUDGET_LINE_LABEL[d.budgetLine] ?? ""}
          selectedOptions={[String(d.budgetLine)]}
          onOptionSelect={(_, x) => x.optionValue && reqGrid.patch({ budgetLine: Number(x.optionValue) })}>
          {BUDGET_LINE_ORDER.map((v) => <Option key={v} value={String(v)}>{BUDGET_LINE_LABEL[v]}</Option>)}
        </Dropdown>
      </TableCell>
      <TableCell className="gp-col-amt gp-num">
        <Input size="small" className="gp-lg-input gp-num" contentBefore="$" inputMode="numeric" aria-label="Amount" placeholder="0"
          value={d.amount} onChange={(_, x) => reqGrid.patch({ amount: x.value })} />
      </TableCell>
      <TableCell className="gp-col-dec"><span className={"gp-stage " + stClass}>{stLabel}</span></TableCell>
      <LiveEditActions valid={!!reqGrid.out?.ok} onSave={reqGrid.save} onCancel={() => reqGrid.close(cancelFocus)} />
    </>
  );

  const start = (e: Expense, kind: "draft" | "approve" | "return") => setDeciding({ expense: e, kind });

  return (
    <>
      <section className="gp-panel gp-budgetstrip">
        {/* The figures' swatches are the meter's legend; health is the header's Budget pill. */}
        <div className="gp-budgetstrip-meter">
          <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
          {b.budget <= 0 && <span className="gp-muted gp-small">No budget recorded</span>}
        </div>
        <dl className="gp-figs gp-figs-5">
          <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
          <div><dt><MeterKey kind="committed" health={b.health} />Committed</dt><dd>{money(b.committed)}</dd></div>
          <div><dt><MeterKey kind="pending" />In approval</dt><dd>{money(b.inApproval)}</dd></div>
          <div><dt><MeterKey kind="spent" health={b.health} />Spent</dt><dd>{money(b.spent)}{b.unspentCommitted < 0 && (
            <em className="gp-figs-note is-bad"> · {money(-b.unspentCommitted)} over commitments</em>
          )}</dd></div>
          <div><dt>Remaining</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
        </dl>
      </section>
      <section className="gp-panel gp-panel-flush">
        <div className="gp-tabletools">
          <TabList size="small" selectedValue={filter} onTabSelect={(_, d) => setFilter(d.value as SpendFilter)} aria-label="Show">
            <Tab value="all">All ({counts.all})</Tab>
            <Tab value="awaiting">Awaiting approval ({counts.awaiting})</Tab>
            <Tab value="approved">Approved ({counts.approved})</Tab>
            {counts.returned > 0 && <Tab value="returned">Returned ({counts.returned})</Tab>}
          </TabList>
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
          <Button appearance="primary" size="small" icon={<Add20Regular />} onClick={() => onEdit("new")} disabled={!isMember}>New request</Button>
        </div>
        <div className="gp-lg-wrap">
        <Table size="small" aria-label="Spending requests" className="gp-table gp-table-spend">
          <TableHeader><TableRow>
            <TableHeaderCell>Request</TableHeaderCell>
            <TableHeaderCell className="gp-col-cat">Category</TableHeaderCell>
            <TableHeaderCell className="gp-col-amt gp-num">Commitment</TableHeaderCell>
            <TableHeaderCell className="gp-col-dec">Status</TableHeaderCell>
            <TableHeaderCell className="gp-col-act"><span className="gp-sr-only">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((e, i) => {
              const st = stageOf(e);
              const { spent, over } = spentOf(e, ctx.data.expenseLines);
              // The row's one button: Draft EO email (new intake), or Approve (the EO's approval is in hand).
              const act = isAdmin ? approvalActions(e).find((a) => a.key === "draft" || a.key === "approve") : undefined;
              const stale = st === "witheo" && isStale(e, ctx.today);
              const lines = requestLines(e, ctx.data.expenseLines);
              const n = lines.lines.length;
              const canExpand = st === "approved" || n > 0;
              const editable = (st === "submitted" || st === "returned") && isMember;
              const editing = reqGrid.edit?.row?.id === e.id;
              const isExp = canExpand && expanded.has(e.id);
              const onRowClick = () => {
                if (reqGrid.edit) return;
                if (canExpand) toggleExpand(e.id);
                else if (editable) reqGrid.open(e);
                else setOpenId(e.id);
              };
              if (editing) {
                return (
                  <TableRow key={e.id} className="gp-explog-row is-editing"
                    onKeyDown={(ev) => reqGrid.onEditKey(ev, () => reqGrid.focusRow(i))}>
                    {renderReqEditCells(reqGrid.edit!.draft, STAGE_LABEL[st], "is-" + st, () => reqGrid.focusRow(i))}
                  </TableRow>
                );
              }
              return (
                <Fragment key={e.id}>
                <TableRow ref={(el) => { reqGrid.rowRefs.current[i] = el; }}
                  className={"gp-row-link is-" + st + (e.id === openId || isExp ? " is-selected" : "")} tabIndex={0}
                  onClick={onRowClick} onKeyDown={rowActivate(onRowClick)}
                  aria-expanded={canExpand ? isExp : undefined}
                  aria-label={[`${e.name}`, money(e.amount ?? 0), STAGE_LABEL[st],
                    st === "approved" ? `${money(spent)} of ${money(e.amount ?? 0)} spent` : undefined,
                    stale ? `waiting ${waitingDays(e, ctx.today)} days` : undefined].filter(Boolean).join(", ")}>
                  <TableCell>
                    <span className="gp-cell-main">
                      <span className="gp-expand-slot" aria-hidden="true">
                        {canExpand ? (isExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />) : null}
                      </span>
                      <span className="gp-spend-name">{e.name}</span>
                      {e.assignee && <span className="gp-assignee">{e.assignee}</span>}
                    </span>
                    <span className="gp-cell-sub gp-spend-sub">{[e.vendor, n ? plural(n, "expense") : undefined].filter(Boolean).join(" \u00b7 ") || "\u00a0"}</span>
                  </TableCell>
                  <TableCell>{category(e) || "\u2014"}</TableCell>
                  <TableCell className="gp-num">
                    {money(e.amount ?? 0)}
                    {st === "approved" && (
                      <Tooltip relationship="description" content={`${money(spent)} spent`}>
                        <span><BudgetMeter className="gp-meter-line" ariaLabel={`${money(spent)} of ${money(e.amount ?? 0)} spent`} pctCommitted={Math.min(100, (spent / Math.max(1, e.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={over ? "off" : "ok"} /></span>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell>
                    <StageCell e={e} today={ctx.today} />
                  </TableCell>
                  <TableCell className="gp-actions-cell-wrap">
                    <span className="gp-queue-acts" onClick={(ev) => ev.stopPropagation()}>
                      {act && (
                        <Button size="small" appearance="primary" onClick={() => start(e, act.key as "draft" | "approve")}>{act.label}</Button>
                      )}
                      {canExpand && (
                        <Tooltip content="Request details & EO approval" relationship="label">
                          <Button size="small" appearance="subtle" icon={<Info16Regular />} aria-label={`Details for ${e.name}`} onClick={() => setOpenId(e.id)} />
                        </Tooltip>
                      )}
                      <RequestMenu ctx={ctx} view={view} e={e} onOpen={() => setOpenId(e.id)} />
                    </span>
                  </TableCell>
                </TableRow>
                {isExp && (
                  <TableRow className="gp-spend-expanded-row">
                    <TableCell colSpan={5} className="gp-spend-expanded-cell">
                      <ExpenseGrid ctx={ctx} expense={e} log={lines} canLog={canLogExpenses(e) && isMember} isAdmin={isAdmin}
                        onFormEdit={(l) => onLog({ expense: e, line: l })} onRemove={(l) => setRemovingLine(l)} />
                      <div className="gp-spend-expanded-foot">
                        <Button size="small" appearance="subtle" icon={<Info16Regular />} onClick={() => setOpenId(e.id)}>
                          Request details &amp; EO approval
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
                </Fragment>
              );
            })}
            {reqGrid.edit?.fresh && (
              <TableRow className="gp-explog-row is-editing" onKeyDown={(e) => reqGrid.onEditKey(e, () => reqGrid.addBtnRef.current?.focus())}>
                {renderReqEditCells(reqGrid.edit.draft, "Submitted", "is-submitted", () => reqGrid.addBtnRef.current?.focus())}
              </TableRow>
            )}
            <LiveNoteRow reason={reqGrid.reason} colSpan={5} noteRef={reqGrid.noteRef} />
            {isMember && !reqGrid.edit && (
              <LiveAddRow label="Quick-add spending request" colSpan={5} btnRef={reqGrid.addBtnRef} onAdd={() => reqGrid.open()} />
            )}
          </TableBody>
        </Table>
        </div>
        {!view.expenses.length && !reqGrid.edit && <p className="gp-empty">No requests yet.</p>}
        {view.expenses.length > 0 && !rows.length && !reqGrid.edit && <p className="gp-empty">{search ? "No request matches." : "Nothing here."}</p>}
        <ShowAll more={more} total={rows.length} onShow={onShowAll} />
      </section>
      {opened && (
        <RequestPanel ctx={ctx} view={view} e={opened} onClose={() => setOpenId(undefined)}
          onDecide={(kind) => start(opened, kind)} onEdit={() => onEdit(opened)} onLog={(line) => onLog({ expense: opened, line })} />
      )}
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
    </>
  );
}

/** The three decisions' dialogs, shared by the list's buttons, the request panel and the Portfolio queue. */
export function DecisionDialogs({ ctx, view, d, budget, onClose }: {
  ctx: Ctx; view: ProjectView; d: { expense: Expense; kind: "draft" | "approve" | "return" }; budget: typeof view.budget; onClose(): void;
}) {
  const e = d.expense;
  const over = (e.amount ?? 0) > budget.remaining;
  const impact = approveImpact(e.amount ?? 0, budget.remaining, budget.budget);
  // The draft preview needs the environment's DEV flag (the subject says [DEV] there), so it arrives a beat later.
  const [preview, setPreview] = useState<ForApprovalEmail>();
  useEffect(() => {
    if (d.kind !== "draft") return;
    let live = true;
    void forApprovalDraft(ctx, e).then((m) => { if (live) setPreview(m); }, () => { if (live) setPreview(undefined); });
    return () => { live = false; };
  }, [d.kind, e.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (d.kind === "draft") {
    const from = preview ? `${preview.from.name}${preview.from.email ? ` <${preview.from.email}>` : ""}` : ctx.user ?? "You";
    return (
      <DraftEoDialog expense={e} eo={eoEmailOf(ctx) ? `${eoNameOf(ctx)} <${eoEmailOf(ctx)}>` : "Set the EO's address in Settings first"}
        from={from} subject={preview?.subject ?? ""} impact={impact} over={over}
        onCancel={onClose} onDraft={(note) => draftEoEmail(ctx, e, note).then((ok) => { if (ok) onClose(); return ok; })} />
    );
  }
  if (d.kind === "approve") {
    return (
      <ApproveEoDialog expense={e} project={view.project.name} eoName={eoNameOf(ctx) ?? "the EO"} impact={impact} over={over}
        onCancel={onClose}
        onApprove={(x: EoApprovalExtras) => { void approveEo(ctx, e, budget, x).then((ok) => { if (ok) onClose(); }); }} />
    );
  }
  return (
    <ReturnDialog expense={e} project={view.project.name} requester={e.assignee} onCancel={onClose}
      onReturn={(note) => returnOf(ctx, e, budget, note).then((ok) => { if (ok) onClose(); return ok; })} />
  );
}

/** A request's facts distilled to one quiet line — label muted, value plain, mid-dots between — so the modal can
 *  lead with the work (the decision, or the expense log) instead of a wall of read-once fields. Absent facts
 *  are skipped, never shown as placeholders. */
function EssenceLine({ items }: { items: { label: string; value?: ReactNode }[] }) {
  const chips = items.filter((i) => i.value !== undefined && i.value !== null && i.value !== "");
  return (
    <p className="gp-essence">
      {chips.map((c, i) => (
        <span className="gp-essence-chip" key={c.label}>
          <span className="gp-essence-k">{c.label}</span>{" "}<span className="gp-essence-v">{c.value}</span>
          {i < chips.length - 1 && <span className="gp-essence-sep" aria-hidden="true">·</span>}
        </span>
      ))}
    </p>
  );
}

/** One request in full: what was asked, in one quiet line, and then its work. A waiting request is a proposal —
 *  its facts and why are what the PM reads, then drafts the EO email or returns it. An approved request is a
 *  commitment — the expense log it exists to feed comes first, and the paper trail (the why, the decision, the
 *  EO's approval) follows quietly below it. */
function RequestPanel({ ctx, view, e, onClose, onDecide, onEdit, onLog }: {
  ctx: Ctx; view: ProjectView; e: Expense;
  onClose(): void; onDecide(kind: "draft" | "approve" | "return"): void; onEdit(): void; onLog(line?: ExpenseLine): void;
}) {
  const st = stageOf(e);
  const isAdmin = ctx.can("admin");
  // A returned request's Reopen is the one action with no dialog; every decision has its own.
  const [reopening, setReopening] = useState<Expense>();
  const actions = isAdmin ? approvalActions(e) : [];
  const days = waitingDays(e, ctx.today);
  const member = ctx.can("member", view.project.id);
  const editable = (st === "submitted" || st === "returned") && member;
  const [funds, setFunds] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();
  const logging = canLogExpenses(e) && member;
  const lines = requestLines(e, ctx.data.expenseLines);
  const cc = (e.approvalCc ?? "").split(";").map((s) => s.trim()).filter(Boolean);
  const decided = st === "approved" || st === "returned";
  return (
    <InspectorDrawer size="large" kicker={<>Spending request · {view.project.name}</>} title={e.name} onClose={onClose} recordKey={`req:${e.id}`}>
      <div className="gp-request">
        <div className="gp-request-head">
          <span className="gp-request-amount">{money(e.amount ?? 0)}</span>
          <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
        </div>
        {(actions.length > 0 || editable || isAdmin) && (
          <div className="gp-request-actions">
            {actions.map((a) => {
              if (a.key === "resubmit")
                return <Button key={a.key} appearance="secondary" onClick={() => setReopening(e)}>{a.label}</Button>;
              const kind: "draft" | "approve" | "return" = a.key;
              return <Button key={a.key} appearance={kind !== "return" ? "primary" : "secondary"}
                onClick={() => onDecide(kind)}>{a.label}</Button>;
            })}
            {editable && <Button appearance="subtle" onClick={onEdit}>Edit request</Button>}
            {isAdmin && <Button appearance="subtle" icon={<Delete16Regular />} onClick={() => setConfirm(true)}>Delete request</Button>}
          </div>
        )}

        <EssenceLine items={[
          { label: "Reference", value: requestRef(e) },
          { label: "Owner", value: e.assignee },
          { label: "Category", value: category(e) },
          { label: "Vendor", value: e.vendor },
          { label: "Payment", value: PAYMENT_METHOD_LABEL[e.paymentMethod ?? -1] },
          ...(member ? [{ label: "Source of funds", value: <>{fundsLabel(e.sourceOfFunds) ?? <span className="gp-muted">Not known yet</span>}{" "}
            <Button appearance="transparent" size="small" onClick={() => setFunds(true)}>{e.sourceOfFunds ? "Change" : "Add"}</Button></> }] : [{ label: "Source of funds", value: fundsLabel(e.sourceOfFunds) }]),
          { label: "Fiscal year", value: fiscalLabel(requestYear(e, ctx.today)) },
          { label: "Raised", value: e.submittedOn ? fmtDay(e.submittedOn, true) : undefined }
        ]} />

        {st !== "approved" && e.justification && <p className="gp-request-why">{e.justification}</p>}

        {st === "witheo" && (
          <section className="gp-request-eo">
            <h3 className="gp-request-h">With the EO</h3>
            <EssenceLine items={[
              { label: "Sent to", value: eoNameOf(ctx) },
              { label: "Sent", value: e.sentToEoAt ? recordMoment(e.sentToEoAt) : undefined },
              { label: "Waiting", value: days !== undefined ? `${days} day${days === 1 ? "" : "s"}` : undefined }
            ]} />
            <p className="gp-muted gp-small">Approve when their emailed approval arrives; attach it — it is kept as the record.</p>
          </section>
        )}

        {(st === "approved" || lines.lines.length > 0) && (
          <ExpenseGrid ctx={ctx} expense={e} log={lines} canLog={logging} isAdmin={isAdmin}
            onFormEdit={(l) => onLog(l)} onRemove={(l) => setRemovingLine(l)} />
        )}

        {decided && (
          <div className="gp-request-trail">
            {st === "approved" && e.justification && <p className="gp-request-why">{e.justification}</p>}
            <h3 className="gp-request-h">{st === "approved" ? "Approval" : "Decision"}</h3>
            <EssenceLine items={[
              { label: st === "approved" ? "Approved by" : "Returned by", value: e.decisionBy },
              { label: "On", value: e.decisionDate ? fmtDay(e.decisionDate, true) : undefined },
              { label: "Recorded by", value: e.recordedBy },
              { label: "Budget reference", value: e.budgetReference },
              { label: "Cc", value: cc.length ? cc.join(", ") : undefined }
            ]} />
            {e.decisionNote && <p className="gp-request-why">{e.decisionNote}</p>}
            {st === "approved" && (
              <div className="gp-request-actions">
                {e.approvalFileName && (
                  <Button icon={<DocumentPdf20Regular />} onClick={() => void viewApproval(ctx, e)}>EO's approval ({e.approvalFileName.endsWith(".eml") ? ".eml" : "PDF"})</Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {funds && <FundsDialog expense={e} onCancel={() => setFunds(false)}
        onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setFunds(false); } })} />}
      {confirm && (
        <ConfirmDialog title={`Delete ${e.name}?`} action="Delete request"
          body="The request, its EO approval and its logged expenses go too. Can't be undone."
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false); onClose();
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
    </InspectorDrawer>
  );
}
