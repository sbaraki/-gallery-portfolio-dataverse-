/** A project's Spending tab: the budget strip, then one quiet line per request, sorted for work (awaiting approval
 *  first). Everything else about a request — its details, the approval and record, its expenses — opens in a side
 *  panel, so dozens of requests and expenses stay readable. List rules: domain/project.ts spendRows. */
import {
  Button, Drawer, DrawerBody, DrawerHeader, DrawerHeaderTitle, Dropdown, Option, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add20Regular, ArrowSync20Regular, Dismiss20Regular, DocumentPdf20Regular, Mail20Regular, Warning16Filled } from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import { BUDGET_LINE_LABEL, PAYMENT_METHOD_LABEL } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  applyApproval, approvalActions, canLogExpenses, fiscalLabel, fundsLabel, lineYear, requestLines, requestYear, requestYears, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL,
  type ApprovalAction, type ProjectView, type SpendFilter
} from "../domain/project.ts";
import { APPROVALS_INBOX, hasRecord, nextRecordStep, recordMoment } from "../domain/approvalRecord.ts";
import { isStale, replyGist, requestRef, waitingDays } from "../domain/emailApproval.ts";
import type { Expense, ExpenseLine } from "../domain/types.ts";
import { approvalLog, approve, downloadEml, downloadRecord, eoNameOf, keepsRecords, routeFor, runRecord } from "./approval.ts";
import { useEmailRoute } from "./EmailRoute.tsx";
import { useReplies, type ReplyState } from "./useReplies.ts";
import { BudgetMeter, FindBox, HealthPill, ShowAll, approveImpact, money, rowActivate, useShowAll } from "./bits.tsx";
import { SEARCH_FROM, TABLE_PAGE, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ApproveDialog, FundsDialog, type ApprovalExtras } from "./forms.tsx";

/** A logged expense being recorded (line undefined) or corrected (line set). */
export type LineEdit = { expense: Expense; line?: ExpenseLine };

const category = (e: Expense) => BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "";
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
/** An admin should act: the approval record didn't finish. */
const recordTrouble = (e: Expense) => stageOf(e) === "approved" && e.recordStatus !== undefined ? nextRecordStep(e.recordStatus) : undefined;

export function SpendingTab({ ctx, view, onEdit, onLog }: {
  ctx: Ctx; view: ProjectView; onEdit(e: Expense | "new"): void; onLog(x: LineEdit): void;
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
  const [approving, setApproving] = useState<{ expense: Expense; action: ApprovalAction }>();
  const isAdmin = ctx.can("admin");
  const route = routeFor(ctx);
  const emailed = route === "email" && isAdmin;
  const replies = useReplies(ctx, view.expenses.filter((e) => stageOf(e) === "witheo"), emailed);
  const emailRoute = useEmailRoute(ctx, replies.get);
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
          <div><dt>Spent</dt><dd>{money(b.spent)}{b.unspentCommitted < 0 && (
            <em className="gp-figs-note is-bad"> · {money(-b.unspentCommitted)} over commitments</em>
          )}</dd></div>
          <div><dt>Health</dt><dd><HealthPill health={b.health} /></dd></div>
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
            <TableHeaderCell className="gp-col-act"><span className="gp-sr">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((e) => {
              const st = stageOf(e);
              const { spent, over } = spentOf(e, ctx.data.expenseLines);
              const reply = replies.get(e.id);
              // The row's one button: Approve (direct), Send to EO, or Record once the EO has replied.
              const approveAction = isAdmin ? approvalActions(e, route).find((a) => a.key === "approve" || a.key === "send" || (a.key === "record" && reply?.kind === "found")) : undefined;
              const stale = st === "witheo" && isStale(e, ctx.today);
              const trouble = isAdmin ? recordTrouble(e) : undefined;
              const n = ctx.data.expenseLines.filter((l) => l.expenseId === e.id).length;
              return (
                <TableRow key={e.id} className={"gp-row-link is-" + st + (e.id === openId ? " is-selected" : "")} tabIndex={0}
                  onClick={() => setOpenId(e.id)} onKeyDown={rowActivate(() => setOpenId(e.id))}
                  aria-label={`${e.name}, ${money(e.amount ?? 0)}, ${STAGE_LABEL[st]}`}>
                  <TableCell>
                    <span className="gp-cell-main">
                      <span className="gp-spend-name">{e.name}</span>
                      {e.assignee && <span className="gp-assignee" title={`Owner: ${e.assignee}`}>{e.assignee}</span>}
                    </span>
                    <span className="gp-cell-sub">{[e.vendor, n ? plural(n, "expense") : undefined].filter(Boolean).join(" · ") || " "}</span>
                  </TableCell>
                  <TableCell>{category(e) || "—"}</TableCell>
                  <TableCell className="gp-num">
                    {money(e.amount ?? 0)}
                    {st === "approved" && (
                      <Tooltip relationship="description" content={`${money(spent)} spent of ${money(e.amount ?? 0)}${over ? ` · ${money(spent - (e.amount ?? 0))} over` : ""}`}>
                        <span><BudgetMeter className="gp-meter-line" pctCommitted={Math.min(100, (spent / Math.max(1, e.amount ?? 1)) * 100)} pctInApproval={0} pctSpent={0} health={over ? "off" : "ok"} /></span>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell>
                    <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                    {trouble && (
                      <Tooltip relationship="label" content={trouble === "save" ? "The approval record wasn't saved. Open the request to try again." : "The approval email wasn't sent. Open the request to try again."}>
                        <Warning16Filled className="gp-record-flag" />
                      </Tooltip>
                    )}
                    {stale && (
                      <Tooltip relationship="label" content={`With the EO for ${waitingDays(e, ctx.today)} days`}>
                        <Warning16Filled className="gp-record-flag" />
                      </Tooltip>
                    )}
                    <span className="gp-cell-sub">{st === "submitted" ? (e.submittedOn ? `Since ${fmtDay(e.submittedOn, true)}` : " ")
                      : st === "witheo" ? (reply?.kind === "found" ? "EO replied" : e.sentToEoAt ? `Sent ${fmtDay(e.sentToEoAt.slice(0, 10), true)}` : " ")
                      : e.decisionDate ? fmtDay(e.decisionDate, true) : " "}</span>
                  </TableCell>
                  <TableCell className="gp-actions-cell-wrap">
                    {approveAction && (
                      <Button size="small" appearance="primary" onClick={(ev) => { ev.stopPropagation(); startApproval(e, approveAction); }}>{approveAction.key === "record" ? "Record" : approveAction.label}</Button>
                    )}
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
        <RequestPanel ctx={ctx} view={view} e={opened} onClose={() => setOpenId(undefined)} route={route} reply={replies.get(opened.id)} onRecheck={() => replies.recheck(opened)}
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
function RequestPanel({ ctx, view, e, route, reply, onRecheck, onClose, onDecide, onEdit, onLog }: {
  ctx: Ctx; view: ProjectView; e: Expense; route: "email" | "direct"; reply?: ReplyState; onRecheck(): void;
  onClose(): void; onDecide(a: ApprovalAction): void; onEdit(): void; onLog(line?: ExpenseLine): void;
}) {
  const st = stageOf(e);
  const isAdmin = ctx.can("admin");
  const actions = isAdmin ? approvalActions(e, route) : [];
  const days = waitingDays(e, ctx.today);
  const member = ctx.can("member", view.project.id);
  const editable = (st === "submitted" || st === "returned") && member;
  const [funds, setFunds] = useState(false);
  const logging = canLogExpenses(e) && ctx.can("member", view.project.id);
  const lines = requestLines(e, ctx.data.expenseLines);
  const trouble = isAdmin ? recordTrouble(e) : undefined;
  const cc = (e.approvalCc ?? "").split(";").map((s) => s.trim()).filter(Boolean);
  const fact = (label: string, value?: string) => value ? <div><dt>{label}</dt><dd>{value}</dd></div> : null;
  return (
    <Drawer type="overlay" position="end" open size="medium" separator className="gp-drawer"
      onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DrawerHeader>
        <DrawerHeaderTitle action={<Button appearance="subtle" aria-label="Close" icon={<Dismiss20Regular />} onClick={onClose} />}>
          <span className="gp-kicker">Request · {view.project.name}</span>
          <span className="gp-drawer-title">{e.name}</span>
        </DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody className="gp-request">
        <div className="gp-request-head">
          <span className="gp-request-amount">{money(e.amount ?? 0)}</span>
          <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
        </div>
        {(actions.length > 0 || editable) && (
          <div className="gp-request-actions">
            {actions.map((a) => (
              <Button key={a.key} appearance={a.key !== "return" ? "primary" : "secondary"} onClick={() => onDecide(a)}>{a.label}</Button>
            ))}
            {editable && <Button appearance="subtle" onClick={onEdit}>Edit request</Button>}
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
          {fact("Submitted", e.submittedOn ? fmtDay(e.submittedOn, true) : undefined)}
        </dl>
        {e.justification && <p className="gp-request-why">{e.justification}</p>}

        {st === "witheo" && (
          <>
            <h3 className="gp-request-h">With the EO</h3>
            <dl className="gp-request-facts">
              {fact("Sent to", route === "email" ? eoNameOf(ctx) : undefined)}
              {fact("Sent", e.sentToEoAt ? recordMoment(e.sentToEoAt) : undefined)}
              {fact("Waiting", days !== undefined ? `${days} day${days === 1 ? "" : "s"}` : undefined)}
            </dl>
            {isAdmin && route === "email" && (
              <div className="gp-reply-status">
                {reply?.kind === "checking" && <span className="gp-muted gp-small">Looking for the EO's reply in your Inbox…</span>}
                {reply?.kind === "found" && <p className="gp-request-why"><b>The EO replied {recordMoment(reply.replies[0].receivedAt)}:</b> {replyGist(reply.replies[0].preview) || "(no text)"}</p>}
                {reply?.kind === "none" && <span className="gp-muted gp-small">No reply in your Inbox yet.</span>}
                {reply?.kind === "error" && <span className="gp-cell-bad gp-small">{reply.message}</span>}
                {reply?.kind !== "checking" && <Button size="small" appearance="subtle" icon={<ArrowSync20Regular />} onClick={onRecheck}>Check for replies</Button>}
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
              {fact("Also told", cc.join(", "))}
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
                <Button icon={<DocumentPdf20Regular />} onClick={() => downloadRecord(ctx, e)}>Approval record (PDF)</Button>
                {e.eoReplyId && e.recordStatus !== undefined && nextRecordStep(e.recordStatus) !== "save" && (
                  <Button appearance="subtle" icon={<Mail20Regular />} onClick={() => downloadEml(ctx, e)}>Original email (.eml)</Button>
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
                  </li>
                ))}
              </ul>
            ) : <p className="gp-muted gp-small">No expenses recorded yet.</p>}
            {logging && <Button icon={<Add20Regular />} onClick={() => onLog()}>Record an expense</Button>}
          </>
        )}
      </DrawerBody>
      {funds && <FundsDialog expense={e} onCancel={() => setFunds(false)}
        onSave={(l, c) => { ctx.apply(l, c, "member"); setFunds(false); }} />}
    </Drawer>
  );
}
