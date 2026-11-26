/** A project's Spending tab: the budget strip, then one quiet line per request, sorted for work (awaiting approval
 *  first). Everything else about a request — its details, the approval and record, its expenses — opens in a side
 *  panel, so dozens of requests and expenses stay readable. List rules: domain/project.ts spendRows. */
import { RecordModal } from "./Modal.tsx";
import {
  Button, Dropdown, Option, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add20Regular, Delete16Regular, DocumentPdf20Regular, Mail20Regular, Warning16Filled } from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import { BUDGET_LINE_LABEL, PAYMENT_METHOD_LABEL } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  applyApproval, approvalActions, canLogExpenses, fiscalLabel, fundsLabel, lineYear, removeExpense, removeExpenseLine, requestLines, requestYear, requestYears, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL,
  type ApprovalAction, type ProjectView, type SpendFilter
} from "../domain/project.ts";
import { APPROVALS_INBOX, hasRecord, nextRecordStep, recordMoment } from "../domain/approvalRecord.ts";
import { isStale, loggedReply, requestRef, waitingDays } from "../domain/emailApproval.ts";
import type { Expense, ExpenseLine, ISODay } from "../domain/types.ts";
import { approvalLog, approve, downloadEml, downloadRecord, emailedApproval, eoNameOf, keepsRecords, routeFor, runRecord } from "./approval.ts";
import { useEmailRoute } from "./EmailRoute.tsx";
import { RequestMenu } from "./RequestMenu.tsx";
import { BudgetMeter, FindBox, MeterKey, ShowAll, approveImpact, money, rowActivate, useShowAll } from "./bits.tsx";
import { SEARCH_FROM, TABLE_PAGE, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ApproveDialog, FundsDialog, type ApprovalExtras } from "./forms.tsx";
import { ConfirmDialog } from "./setupForms.tsx";

/** A logged expense being recorded (line undefined) or corrected (line set). */
export type LineEdit = { expense: Expense; line?: ExpenseLine };

export const category = (e: Expense) => BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "";
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
/** An admin should act: a direct approval's record didn't finish. (An emailed approval's record is the EO's email.) */
const recordTrouble = (e: Expense) => stageOf(e) === "approved" && e.recordStatus !== undefined && !emailedApproval(e) ? nextRecordStep(e.recordStatus) : undefined;

/** A request's status, the same in its project and in the Portfolio queue: the stage, any warning, and its date.
 *  Warnings are never hover-only: the flag is focusable and labelled, and the sub line says what it says. */
export function StageCell({ e, today, admin }: { e: Expense; today: ISODay; admin: boolean }) {
  const st = stageOf(e);
  const trouble = admin ? recordTrouble(e) : undefined;
  const stale = st === "witheo" && isStale(e, today);
  const troubleLabel = trouble === "save" ? "Record not saved" : trouble ? "Email not sent" : undefined;
  const base = st === "submitted" ? (e.submittedOn ? `Since ${fmtDay(e.submittedOn, true)}` : " ")
    : st === "witheo" ? (loggedReply(e) ? "EO replied" : e.sentToEoAt ? `Sent ${fmtDay(e.sentToEoAt.slice(0, 10), true)}` : " ")
    : e.decisionDate ? fmtDay(e.decisionDate, true) : " ";
  const note = [base.trim() ? base : undefined, trouble ? troubleLabel?.toLowerCase() : undefined,
    stale ? `waiting ${waitingDays(e, today)} days` : undefined].filter(Boolean).join(" · ");
  return (
    <>
      <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
      {trouble && (
        <Tooltip relationship="description" content={troubleLabel!}>
          <Warning16Filled className="gp-record-flag" tabIndex={0} role="img" aria-label={troubleLabel} />
        </Tooltip>
      )}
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
  useEffect(() => { if (item) setOpenId(item); }, [item]);
  const [approving, setApproving] = useState<{ expense: Expense; action: ApprovalAction }>();
  const isAdmin = ctx.can("admin");
  const route = routeFor(ctx);
  const emailRoute = useEmailRoute(ctx);
  const rows = useMemo(() => spendRows(expenses, filter, search, category), [expenses, filter, search]);
  const [showAll, onShowAll] = useShowAll(filter, search, year);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const opened = view.expenses.find((e) => e.id === openId);
  useEffect(() => { if (openId && !opened) setOpenId(undefined); }, [openId, opened]);

  const startApproval = (e: Expense, a: ApprovalAction) => {
    if (a.key === "approve") return setApproving({ expense: e, action: a });
    if (emailRoute.start(e, a, b)) return;
    ctx.apply(`${e.name}: ${a.label}`, applyApproval(e, a, b, approvalLog(ctx)), "admin");
  };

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
          <Button appearance="primary" icon={<Add20Regular />} onClick={() => onEdit("new")} disabled={!ctx.can("member", view.project.id)}>New request</Button>
        </div>
        <Table size="small" aria-label="Spending requests" className="gp-table gp-table-spend">
          <TableHeader><TableRow>
            <TableHeaderCell>Request</TableHeaderCell>
            <TableHeaderCell className="gp-col-cat">Category</TableHeaderCell>
            <TableHeaderCell className="gp-col-amt gp-num">Commitment</TableHeaderCell>
            <TableHeaderCell className="gp-col-dec">Status</TableHeaderCell>
            <TableHeaderCell className="gp-col-act"><span className="gp-sr-only">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((e) => {
              const st = stageOf(e);
              const { spent, over } = spentOf(e, ctx.data.expenseLines);
              const reply = loggedReply(e);
              // What the status cell flags: said in the row's own label too, so triage order reaches keyboard and screen readers.
              const trouble = isAdmin ? recordTrouble(e) : undefined;
              const stale = st === "witheo" && isStale(e, ctx.today);
              // The row's one button: Approve (direct), Send to EO, or Approve once the EO's reply is logged.
              const approveAction = isAdmin ? approvalActions(e, route).find((a) => a.key === "approve" || a.key === "send" || (a.key === "record" && !!reply)) : undefined;
              const n = ctx.data.expenseLines.filter((l) => l.expenseId === e.id).length;
              return (
                <TableRow key={e.id} className={"gp-row-link is-" + st + (e.id === openId ? " is-selected" : "")} tabIndex={0}
                  onClick={() => setOpenId(e.id)} onKeyDown={rowActivate(() => setOpenId(e.id))}
                  aria-label={[`${e.name}`, money(e.amount ?? 0), STAGE_LABEL[st],
                    trouble ? (trouble === "save" ? "record not saved" : "email not sent") : undefined,
                    stale ? `waiting ${waitingDays(e, ctx.today)} days` : undefined].filter(Boolean).join(", ")}>
                  <TableCell>
                    <span className="gp-cell-main">
                      <span className="gp-spend-name">{e.name}</span>
                      {e.assignee && <span className="gp-assignee">{e.assignee}</span>}
                    </span>
                    <span className="gp-cell-sub">{[e.vendor, n ? plural(n, "expense") : undefined].filter(Boolean).join(" · ") || " "}</span>
                  </TableCell>
                  <TableCell>{category(e) || "—"}</TableCell>
                  <TableCell className="gp-num">
                    {money(e.amount ?? 0)}
                    {st === "approved" && (
                      <Tooltip relationship="description" content={`${money(spent)} spent`}>
                        <span><BudgetMeter className="gp-meter-line" pctCommitted={Math.min(100, (spent / Math.max(1, e.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={over ? "off" : "ok"} /></span>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell>
                    <StageCell e={e} today={ctx.today} admin={isAdmin} />
                  </TableCell>
                  <TableCell className="gp-actions-cell-wrap">
                    <span className="gp-queue-acts">
                      {approveAction && (
                        <Button size="small" appearance="primary" onClick={(ev) => { ev.stopPropagation(); startApproval(e, approveAction); }}>{approveAction.key === "record" ? "Approve" : approveAction.label}</Button>
                      )}
                      <RequestMenu ctx={ctx} view={view} e={e} onOpen={() => setOpenId(e.id)} />
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {!view.expenses.length && <p className="gp-empty">No requests yet.</p>}
        {view.expenses.length > 0 && !rows.length && <p className="gp-empty">{search ? "No request matches." : "Nothing here."}</p>}
        <ShowAll more={more} total={rows.length} onShow={onShowAll} />
      </section>
      {opened && (
        <RequestPanel ctx={ctx} view={view} e={opened} onClose={() => setOpenId(undefined)} route={route}
          onDecide={(a) => startApproval(opened, a)} onEdit={() => onEdit(opened)} onLog={(line) => onLog({ expense: opened, line })} />
      )}
      {approving && (
        <ApproveDialog expense={approving.expense} project={view.project.name} users={ctx.users}
          impact={approveImpact(approving.expense.amount ?? 0, b.remaining, b.budget)} over={(approving.expense.amount ?? 0) > b.remaining}
          onCancel={() => setApproving(undefined)}
          emailsTo={keepsRecords(ctx) ? APPROVALS_INBOX : undefined}
          onApprove={(x: ApprovalExtras) => { approve(ctx, approving.expense, approving.action, b, x); setApproving(undefined); }} />
      )}
      {emailRoute.dialogs}
    </>
  );
}

/** One request in full: what was asked, the decision and its record, and the expenses logged against it. */
function RequestPanel({ ctx, view, e, route, onClose, onDecide, onEdit, onLog }: {
  ctx: Ctx; view: ProjectView; e: Expense; route: "email" | "direct";
  onClose(): void; onDecide(a: ApprovalAction): void; onEdit(): void; onLog(line?: ExpenseLine): void;
}) {
  const st = stageOf(e);
  const isAdmin = ctx.can("admin");
  const actions = isAdmin ? approvalActions(e, route) : [];
  const days = waitingDays(e, ctx.today);
  const reply = loggedReply(e);
  const member = ctx.can("member", view.project.id);
  const editable = (st === "submitted" || st === "returned") && member;
  const [funds, setFunds] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();
  const logging = canLogExpenses(e) && ctx.can("member", view.project.id);
  const lines = requestLines(e, ctx.data.expenseLines);
  const trouble = isAdmin ? recordTrouble(e) : undefined;
  const cc = (e.approvalCc ?? "").split(";").map((s) => s.trim()).filter(Boolean);
  const fact = (label: string, value?: string) => value ? <div><dt>{label}</dt><dd>{value}</dd></div> : null;
  return (
    <RecordModal size="medium" kicker={<>Spending request · {view.project.name}</>} title={e.name} onClose={onClose}>
      <div className="gp-details gp-request">
        <div className="gp-request-head">
          <span className="gp-request-amount">{money(e.amount ?? 0)}</span>
          <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
        </div>
        {(actions.length > 0 || editable || isAdmin) && (
          <div className="gp-request-actions">
            {actions.map((a) => (
              <Button key={a.key} appearance={a.key !== "return" ? "primary" : "secondary"} onClick={() => onDecide(a)}>{a.label}</Button>
            ))}
            {editable && <Button appearance="subtle" onClick={onEdit}>Edit request</Button>}
            {isAdmin && <Button appearance="subtle" icon={<Delete16Regular />} onClick={() => setConfirm(true)}>Delete request</Button>}
          </div>
        )}

        <h3 className="gp-request-h">Request</h3>
        <dl className="gp-request-facts">
          {fact("Reference", requestRef(e))}
          {fact("Owner", e.assignee)}
          {fact("Category", category(e))}
          {fact("Vendor", e.vendor)}
          {fact("Payment", PAYMENT_METHOD_LABEL[e.paymentMethod ?? -1])}
          {member && (
            <div><dt>Source of funds</dt><dd>
              {fundsLabel(e.sourceOfFunds) ?? <span className="gp-muted">Not known yet</span>}{" "}
              <Button appearance="transparent" size="small" onClick={() => setFunds(true)}>{e.sourceOfFunds ? "Change" : "Add"}</Button>
            </dd></div>
          )}
          {!member && fact("Source of funds", fundsLabel(e.sourceOfFunds))}
          {fact("Fiscal year", fiscalLabel(requestYear(e, ctx.today)))}
          {fact("Raised", e.submittedOn ? fmtDay(e.submittedOn, true) : undefined)}
        </dl>
        {e.justification && <p className="gp-request-why">{e.justification}</p>}

        {st === "witheo" && (
          <>
            <h3 className="gp-request-h">Sent to EO</h3>
            <dl className="gp-request-facts">
              {fact("Sent to", route === "email" ? eoNameOf(ctx) : undefined)}
              {fact("Sent", e.sentToEoAt ? recordMoment(e.sentToEoAt) : undefined)}
              {fact("Waiting", days !== undefined ? `${days} day${days === 1 ? "" : "s"}` : undefined)}
            </dl>
            {route === "email" && (
              <div className="gp-reply-status">
                {reply
                  ? <p className="gp-request-why"><b>The EO replied {recordMoment(reply.at)}:</b> {reply.gist || "(no text)"}</p>
                  : <span className="gp-muted gp-small">No reply yet.</span>}
                {reply && e.eoReplyId && (
                  <Button size="small" appearance="subtle" icon={<Mail20Regular />} onClick={() => downloadEml(ctx, e)}>EO's email (.eml)</Button>
                )}
              </div>
            )}
          </>
        )}

        {st !== "submitted" && st !== "witheo" && (
          <>
            <h3 className="gp-request-h">{st === "approved" ? "Approval" : "Decision"}</h3>
            <dl className="gp-request-facts">
              {fact(st === "approved" ? "Approved by" : "Returned by", e.decisionBy)}
              {fact("On", e.decisionDate ? fmtDay(e.decisionDate, true) : undefined)}
              {fact("Recorded by", e.recordedBy)}
              {fact("Budget reference", e.budgetReference)}
              {fact("Cc", cc.join(", "))}
              {fact("Record emailed", e.recordSentAt ? fmtDay(e.recordSentAt.slice(0, 10), true) : undefined)}
            </dl>
            {e.decisionNote && <p className="gp-request-why">{e.decisionNote}</p>}
            {trouble && (
              <p className="gp-record-warn gp-request-warn">
                <Warning16Filled /> {trouble === "save" ? "The approval record wasn't saved." : "The approval email wasn't sent."}{" "}
                <Button size="small" appearance="transparent" className="gp-inline-btn" onClick={() => void runRecord(ctx, e)}>Try again</Button>
              </p>
            )}
            {hasRecord(e) && (
              <div className="gp-request-actions">
                {/* A direct approval's record is a PDF; an emailed one's is the EO's email (older ones also kept a PDF). */}
                {(!emailedApproval(e) || (e.recordStatus !== undefined && nextRecordStep(e.recordStatus) !== "save")) && (
                  <Button icon={<DocumentPdf20Regular />} onClick={() => downloadRecord(ctx, e)}>Approval record (PDF)</Button>
                )}
                {e.eoReplyId && (
                  <Button icon={<Mail20Regular />} onClick={() => downloadEml(ctx, e)}>EO's email (.eml)</Button>
                )}
              </div>
            )}
          </>
        )}

        {(st === "approved" || lines.lines.length > 0) && (
          <>
            <h3 className="gp-request-h">Expenses</h3>
            <div className="gp-request-spent">
              <BudgetMeter pctCommitted={Math.min(100, (lines.spent / Math.max(1, e.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={lines.over ? "off" : "ok"} />
              <span className={lines.over ? "gp-cell-bad gp-small" : "gp-muted gp-small"}>
                {money(lines.spent)} spent of {money(e.amount ?? 0)} · {lines.over ? `${money(-lines.left)} over` : `${money(lines.left)} left`}
              </span>
            </div>
            {lines.lines.length > 0 ? (
              <ul className="gp-request-lines">
                {lines.lines.map((l) => (
                  <li key={l.id}>
                    <button type="button" className="gp-request-line" onClick={() => onLog(l)} disabled={!logging}
                      aria-label={`${l.name}, ${money(l.amount ?? 0)}${logging ? ", edit" : ""}`}>
                      <span className="gp-request-line-main">
                        <span>{l.name}</span>
                        <span className="gp-cell-sub">
                          {[l.date ? fmtDay(l.date, true) : undefined, l.vendor, l.reference, l.assignee,
                            lineYear(l, ctx.today) !== requestYear(e, ctx.today) ? `counts in ${fiscalLabel(lineYear(l, ctx.today))}` : undefined].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="gp-num">{money(l.amount ?? 0)}</span>
                    </button>
                    {isAdmin && (
                      <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`}
                        onClick={(ev) => { ev.stopPropagation(); setRemovingLine(l); }} />
                    )}
                  </li>
                ))}
              </ul>
            ) : <p className="gp-muted gp-small">No expenses yet.</p>}
            {logging && <Button icon={<Add20Regular />} onClick={() => onLog()}>Add expense</Button>}
          </>
        )}
      </div>
      {funds && <FundsDialog expense={e} onCancel={() => setFunds(false)}
        onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setFunds(false); } })} />}
      {confirm && (
        <ConfirmDialog title={`Delete ${e.name}?`} action="Delete request"
          body="The request, its approval record and its logged expenses go too. Can't be undone."
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false); onClose();
            const out = removeExpense(e, ctx.data.expenseLines);
            if (out.ok) ctx.apply(`${e.name} deleted`, out, "admin");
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
    </RecordModal>
  );
}
