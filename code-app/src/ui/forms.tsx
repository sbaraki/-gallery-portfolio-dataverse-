/** Create/edit dialogs for RAID items and spending requests. The rules (domain/project.ts) explain refusals. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarBody,
  Option, Radio, RadioGroup, Spinner, Textarea
} from "@fluentui/react-components";
import { useMemo, useState } from "react";
import { BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, PAYMENT_METHOD_LABEL, PRIORITY_LABEL, Priority, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType } from "../domain/choices.ts";
import { fiscalLabel, fiscalYearChoices, saveExpense, saveLine, saveRaid, setSourceOfFunds } from "../domain/project.ts";
import { fiscalYearOf, isFiscalYear } from "../domain/dates.ts";
import { recordMoment, resolveCc } from "../domain/approvalRecord.ts";
import { replyGist, replyHint, type MailSummary } from "../domain/emailApproval.ts";
import type { Changes } from "../domain/stageGate.ts";
import type { Expense, ExpenseLine, ISODay, RaidItem, User } from "../domain/types.ts";
import { tempId } from "../data/store.ts";
import { money, useReturnFocus } from "./bits.tsx";

/** Who is on the hook. Options come from the environment's user directory (M365); the
 * signed-in user is pre-selected; without a directory it degrades to free text. */
export function AssigneeField({ users, me, value, onChange, label = "Assignee", required = true }: {
  users: User[]; me?: string; value: string | undefined; onChange(v: string): void; label?: string; required?: boolean;
}) {
  const text = (u: User) => u.title ? `${u.name} · ${u.title}` : u.name;
  const known = value && users.some((u) => u.name === value);
  if (!users.length) {
    return (
      <Field label={label} required={required}>
        <Input value={value ?? ""} onChange={(_, d) => onChange(d.value)} />
      </Field>
    );
  }
  return (
    <Field label={label} required={required}>
      <Dropdown value={known || !value ? users.find((u) => u.name === value)?.name ?? me ?? "" : value ?? ""}
        selectedOptions={known ? [value!] : []}
        onOptionSelect={(_, d) => onChange(users.find((u) => u.id === d.optionValue)?.name ?? d.optionValue ?? "")}>
        {users.map((u) => <Option key={u.id} value={u.id} text={u.name}>{text(u)}</Option>)}
      </Dropdown>
    </Field>
  );
}

export function Choice({ label, value, options, onChange, required, order }: { label: string; value: number | undefined; options: Record<number, string>; onChange(v: number | undefined): void; required?: boolean; order?: number[] }) {
  const entries = order ? order.filter((v) => options[v] !== undefined).map((v) => [String(v), options[v]] as const) : Object.entries(options);
  return (
    <Field label={label} required={required}>
      <Dropdown value={value !== undefined ? options[value] ?? "" : ""} selectedOptions={value !== undefined ? [String(value)] : []}
        onOptionSelect={(_, d) => onChange(d.optionValue ? Number(d.optionValue) : undefined)}>
        {entries.map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
      </Dropdown>
    </Field>
  );
}

export function RaidDialog({ item, projectId, users, me, onCancel, onSave }: {
  item?: RaidItem; projectId: string; today?: ISODay; users: User[]; me?: string;
  onCancel(): void; onSave(label: string, c: Changes): void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [type, setType] = useState<number>(item?.type ?? RaidType.Risk);
  const [priority, setPriority] = useState<number>(item?.priority ?? Priority.Medium);
  const [status, setStatus] = useState<number>(item?.status ?? RaidStatus.Open);
  const [due, setDue] = useState(item?.due ?? "");
  const [details, setDetails] = useState(item?.details ?? "");
  const [assignee, setAssignee] = useState(item?.assignee ?? me ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const out = useMemo(() => saveRaid(item, projectId, { name, type, priority, status, due: due || undefined, details, assignee }, () => tempId("raid")),
    [item, projectId, name, type, priority, status, due, details, assignee]);
  const closing = status === RaidStatus.Closed;
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (out.ok) onSave(item ? "RAID item saved" : "RAID item added", out); }}>
          <DialogBody>
            <DialogTitle>{item ? "Edit item" : "New item"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Title" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-three">
                <Choice label="Type" value={type} options={RAID_TYPE_LABEL} onChange={(v) => setType(v ?? RaidType.Risk)} required />
                <Choice label="Priority" value={priority} options={PRIORITY_LABEL} onChange={(v) => setPriority(v ?? Priority.Medium)} required />
                <Choice label="Status" value={status} options={RAID_STATUS_LABEL} onChange={(v) => setStatus(v ?? RaidStatus.Open)} required />
              </div>
              <div className="gp-two">
                <AssigneeField users={users} me={me} value={assignee} onChange={setAssignee} label="Owner" />
                <Field label="Due">
                  <Input type="date" value={due} onChange={(_, d) => setDue(d.value)} />
                </Field>
              </div>
              <Field label={closing ? "How it was resolved" : "Details"} required={closing}>
                <Textarea value={details} onChange={(_, d) => setDetails(d.value)} rows={4} resize="vertical" />
              </Field>
              {!out.ok && tried && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">{item ? "Save" : "Add"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** A spending request in the approval template's words and order: Title, Total cost, Payment method, Source of funds
 *  (optional, often known only after approval), Rationale, Owner, Category. Vendor is an optional extra after them. */
export function ExpenseDialog({ expense, projectId, today, remaining, users, me, meId, refFor, onCancel, onSave }: {
  expense?: Expense; projectId: string; today: ISODay; remaining: number; users: User[]; me?: string; meId?: string;
  /** The reference a new request in this fiscal year gets (domain/project.ts nextReference). */
  refFor?(fiscalYear: number): string;
  onCancel(): void; onSave(label: string, c: Changes): void;
}) {
  const [name, setName] = useState(expense?.name ?? "");
  const [amount, setAmount] = useState(expense?.amount ? String(expense.amount) : "");
  const [method, setMethod] = useState<number | undefined>(expense?.paymentMethod);
  const [io, setIo] = useState(expense?.sourceOfFunds ?? "");
  const [why, setWhy] = useState(expense?.justification ?? "");
  const [owner, setOwner] = useState(expense?.assignee ?? me ?? "");
  const [line, setLine] = useState<number | undefined>(expense?.budgetLine);
  const [vendor, setVendor] = useState(expense?.vendor ?? "");
  // No "Needed by" any more: an older request keeps the date it has; the fiscal year starts from it, else today.
  const date = expense?.date;
  const [fy, setFy] = useFiscalYear(expense?.fiscalYear, date ?? "", today);
  const [tried, setTried] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const n = Number(amount.replace(/[$,\s]/g, ""));
  const ownerId = users.find((u) => u.name === owner)?.id ?? (owner === expense?.assignee ? expense?.ownerId : undefined);
  const out = useMemo(() => saveExpense(expense, projectId, {
    name, amount: n, paymentMethod: method, sourceOfFunds: io, justification: why, assignee: owner, ownerId, budgetLine: line, vendor, date,
    fiscalYear: fy, requestedById: meId, reference: expense ? undefined : refFor?.(fy)
  }, () => tempId("exp")), [expense, projectId, name, n, method, io, why, owner, ownerId, line, vendor, date, fy, meId, refFor]);
  const over = n > 0 && n > remaining;
  // A retired category stays visible on the request that already has it; new picks come from the current list.
  const categories = line !== undefined && !BUDGET_LINE_ORDER.includes(line) ? [...BUDGET_LINE_ORDER, line] : BUDGET_LINE_ORDER;
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (out.ok) onSave(expense ? "Request saved" : "Request submitted", out); }}>
          <DialogBody>
            <DialogTitle>{expense ? "Edit request" : "New request"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Title" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-two">
                <Field label="Total cost" required
                  validationState={over ? "warning" : undefined} validationMessage={over ? `Only ${money(remaining)} left` : undefined}>
                  <Input value={amount} onChange={(_, d) => setAmount(d.value)} inputMode="numeric" contentBefore="$" />
                </Field>
                <Choice label="Payment method" value={method} options={PAYMENT_METHOD_LABEL} onChange={setMethod} required />
              </div>
              <Field label="Source of funds" hint="An IO number or other funding. Leave blank if it isn't known yet.">
                <Input value={io} onChange={(_, d) => setIo(d.value)} />
              </Field>
              <Field label="Rationale"><Textarea value={why} onChange={(_, d) => setWhy(d.value)} rows={3} resize="vertical" /></Field>
              <div className="gp-two">
                <AssigneeField users={users} me={me} value={owner} onChange={setOwner} label="Owner" />
                <Choice label="Category" value={line} options={BUDGET_LINE_LABEL} order={categories} onChange={setLine} required />
              </div>
              <div className="gp-two">
                <Field label="Vendor"><Input value={vendor} onChange={(_, d) => setVendor(d.value)} /></Field>
                <FiscalYearField value={fy} today={today} onChange={setFy} />
              </div>
              {!out.ok && (tried || !!expense) && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">{expense ? "Save" : "Submit request"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** Add or change a request's source of funds, at any stage: it often arrives after the approval. */
export function FundsDialog({ expense, onCancel, onSave }: { expense: Expense; onCancel(): void; onSave(label: string, c: Changes): void }) {
  const [value, setValue] = useState(expense.sourceOfFunds ?? "");
  useReturnFocus();
  const out = setSourceOfFunds(expense, value);
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); if (out.ok) onSave("Source of funds saved", out); else onCancel(); }}>
          <DialogBody>
            <DialogTitle>Source of funds</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label={expense.name} hint="An IO number or other funding. Leave blank to clear it.">
                <Input value={value} onChange={(_, d) => setValue(d.value)} autoFocus />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Save</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** What the approver adds when approving: all optional. */
export interface ApprovalExtras { budgetReference?: string; note?: string; cc: string[] }

/** Approve one request. The amount and its effect on the budget are the decision; a budget reference, a note and
 *  extra people to tell are optional, and go on the approval record. */
export function ApproveDialog({ expense, project, impact, over, users, emailsTo, onCancel, onApprove }: {
  expense: Expense; project: string; impact: string; over: boolean; users: User[];
  /** Where the record is emailed, when this environment sends it. */
  emailsTo?: string;
  onCancel(): void; onApprove(x: ApprovalExtras): void;
}) {
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [cc, setCc] = useState("");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const list = cc.split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  // Every name must reach someone: an email can't go to a name the directory doesn't know.
  const unknown = emailsTo ? resolveCc(list, users).unknown : [];
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!unknown.length) onApprove({ budgetReference: ref, note, cc: list }); }}>
          <DialogBody>
            <DialogTitle>Approve {expense.name}?</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">
                {money(expense.amount ?? 0)} for {project}
                {expense.assignee ? ` · owner ${expense.assignee}` : ""}
                <br /><span className={"gp-impact" + (over ? " is-over" : "")}>{impact}</span>
              </p>
              <Field label="Budget reference" hint="For example VE27-03 (Feature – install)">
                <Input value={ref} onChange={(_, d) => setRef(d.value)} />
              </Field>
              <Field label="Note"><Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={2} resize="vertical" /></Field>
              <Field label="Also tell" hint={unknown.length && tried ? undefined : "Names or mailboxes, separated by semicolons"}
                validationState={unknown.length && tried ? "error" : undefined}
                validationMessage={unknown.length && tried ? `Not in the directory: ${unknown.join(", ")}. Use an email address.` : undefined}>
                <Input value={cc} onChange={(_, d) => setCc(d.value)} list="gp-approve-people" />
                <datalist id="gp-approve-people">{users.map((u) => <option key={u.id} value={u.name} />)}</datalist>
              </Field>
              {emailsTo && <p className="gp-dialog-note">The approval record (PDF) is saved on the request and emailed from you to {emailsTo}. Approving can't be undone.</p>}
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Approve {money(expense.amount ?? 0)}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/* ------------------------------------------------- the emailed route: send to the EO, record the reply */

/** Step 2: the PM has vetted the request and emails it to the EO, as themselves. */
export function SendToEoDialog({ expense, eo, cc, subject, impact, over, onCancel, onSend }: {
  expense: Expense; eo: string; cc: string[]; subject: string; impact: string; over: boolean;
  onCancel(): void; onSend(note: string): Promise<boolean>;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useReturnFocus();
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !busy) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); if (!(await onSend(note))) setBusy(false); }}>
          <DialogBody>
            <DialogTitle>Send {expense.name} to the EO?</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">
                {money(expense.amount ?? 0)}{expense.assignee ? ` · owner ${expense.assignee}` : ""}
                <br /><span className={"gp-impact" + (over ? " is-over" : "")}>{impact}</span>
              </p>
              <dl className="gp-mailhead">
                <div><dt>To</dt><dd>{eo}</dd></div>
                <div><dt>Cc</dt><dd>{cc.join("; ")}</dd></div>
                <div><dt>Subject</dt><dd>{subject}</dd></div>
              </dl>
              <Field label="Note to the EO" hint="Optional. Goes above the request.">
                <Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={2} resize="vertical" />
              </Field>
              <p className="gp-dialog-note">Sent from your mailbox with the request in the template's words. The EO replies by email, as now; the app finds the reply in your Inbox.</p>
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel} disabled={busy}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={busy} icon={busy ? <Spinner size="tiny" /> : undefined}>{busy ? "Sending…" : "Send to EO"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** Step 5: the PM reads the EO's reply and records the approval from it. "Pick the reply" covers an EO who wrote
 *  a new email instead of replying. */
export function RecordApprovalDialog({ expense, eoName, owner, found, loadInbox, onCancel, onRecord }: {
  expense: Expense; eoName: string; owner?: string; found: MailSummary[];
  loadInbox(): Promise<MailSummary[]>; onCancel(): void; onRecord(reply: MailSummary, x: { budgetReference?: string; note?: string }): void;
}) {
  const [list, setList] = useState(found);
  const [pick, setPick] = useState(found[0]?.id ?? "");
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [all, setAll] = useState(false);
  const [err, setErr] = useState<string>();
  useReturnFocus();
  const chosen = list.find((m) => m.id === pick);
  const showAll = async () => {
    setLoading(true); setErr(undefined);
    try {
      const more = await loadInbox();
      const seen = new Set(list.map((m) => m.id));
      const merged = [...list, ...more.filter((m) => !seen.has(m.id))];
      setList(merged); setAll(true);
      if (!pick && merged[0]) setPick(merged[0].id);
    } catch (e) { setErr((e as Error).message); } finally { setLoading(false); }
  };
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog gp-dialog-wide">
        <form onSubmit={(e) => { e.preventDefault(); if (chosen) onRecord(chosen, { budgetReference: ref, note }); }}>
          <DialogBody>
            <DialogTitle>Record {eoName}'s approval?</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">{expense.name} · {money(expense.amount ?? 0)}</p>
              {list.length > 0 ? (
                <Field label={list.length > 1 ? "Which email approves it?" : "The EO's reply"}>
                  <RadioGroup value={pick} onChange={(_, d) => setPick(d.value)} className="gp-replies">
                    {list.map((m) => {
                      const gist = replyGist(m.preview), hint = replyHint(gist);
                      return (
                        <Radio key={m.id} value={m.id} label={
                          <span className="gp-reply">
                            <span className="gp-reply-head">{recordMoment(m.receivedAt)}{hint && <span className={"gp-pill " + (hint === "approved" ? "is-ok" : "is-bad")}>{hint === "approved" ? "Reads as approved" : "Reads as declined"}</span>}</span>
                            <span className="gp-reply-subject">{m.subject}</span>
                            <span className="gp-reply-gist">{gist || "(no text)"}</span>
                          </span>
                        } />
                      );
                    })}
                  </RadioGroup>
                </Field>
              ) : <p className="gp-muted">No reply from {eoName} with this request's reference yet.</p>}
              {!all && (
                <Button appearance="transparent" size="small" className="gp-inline-btn" onClick={showAll} disabled={loading} icon={loading ? <Spinner size="tiny" /> : undefined}>
                  Not here? Show all recent email from {eoName}
                </Button>
              )}
              {err && <MessageBar intent="error"><MessageBarBody>{err}</MessageBarBody></MessageBar>}
              <Field label="Budget reference" hint="The EO's coding, if the reply gives one (for example VE27-03)">
                <Input value={ref} onChange={(_, d) => setRef(d.value)} />
              </Field>
              <Field label="Note"><Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={2} resize="vertical" /></Field>
              <p className="gp-dialog-note">
                The approval is {eoName}'s, at the time of this email. The email itself is saved on the request as the record
                (the original and a PDF) and the PDF is emailed to {owner ?? "the owner"} for their claim. Recording can't be undone.
              </p>
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={!chosen}>Record approval</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** The fiscal year a cost counts in. It follows the date until someone picks a year; a saved year stays put. */
function useFiscalYear(saved: number | undefined, date: string, today: ISODay): [number, (fy: number) => void] {
  const [picked, setPicked] = useState<number | undefined>(isFiscalYear(saved) ? saved : undefined);
  return [picked ?? fiscalYearOf(date || today), setPicked];
}

export function FiscalYearField({ value, today, onChange, hint }: { value: number; today: ISODay; onChange(fy: number): void; hint?: string }) {
  return (
    <Field label="Fiscal year" required hint={hint}>
      <Dropdown value={fiscalLabel(value)} selectedOptions={[String(value)]} onOptionSelect={(_, d) => d.optionValue && onChange(Number(d.optionValue))}>
        {fiscalYearChoices(today, value).map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
      </Dropdown>
    </Field>
  );
}

/* ------------------------------------------------- expense lines (team spending) */

/** Record or correct an expense against an approved request. The rules (domain/project.ts)
 * explain refusals; the commitment context is measured in the spending table. */
export function ExpenseLineDialog({ expense, line, today, committed, spent, users, me, onCancel, onSave }: {
  expense: Expense; line?: ExpenseLine; today: ISODay; committed: number; spent: number; users: User[]; me?: string;
  onCancel(): void; onSave(label: string, c: Changes): void;
}) {
  const [name, setName] = useState(line?.name ?? "");
  const [amount, setAmount] = useState(line?.amount ? String(line.amount) : "");
  const [date, setDate] = useState<ISODay>(line?.date ?? today);
  const [vendor, setVendor] = useState(line?.vendor ?? expense.vendor ?? "");
  const [reference, setReference] = useState(line?.reference ?? "");
  const [notes, setNotes] = useState(line?.notes ?? "");
  const [assignee, setAssignee] = useState(line?.assignee ?? me ?? "");
  const [fy, setFy] = useFiscalYear(line?.fiscalYear, date, today);
  const [tried, setTried] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const n = Number(amount.replace(/[$,\s]/g, ""));
  const out = useMemo(() => saveLine(expense, { name, amount: n, date, vendor, reference, notes, assignee, fiscalYear: fy }, () => tempId("line"), line),
    [expense, name, n, date, vendor, reference, notes, assignee, fy, line]);
  const otherSpent = spent - (line?.amount ?? 0);
  const remaining = committed - otherSpent;
  const over = n > 0 && remaining > 0 && n > remaining;
  const pastCommitment = committed > 0 && otherSpent + n > committed;
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (out.ok) onSave(line ? "Expense updated" : "Expense recorded", out); }}>
          <DialogBody>
            <DialogTitle>{line ? "Edit expense" : "Log expense"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">{expense.name} · {money(spent)} of {money(committed)} spent</p>
              <Field label="Item" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-three">
                <Field label="Amount" required
                  validationState={over || pastCommitment ? "warning" : undefined}
                  validationMessage={over && remaining > 0 ? `Only ${money(remaining)} left` : pastCommitment ? "Over the approved amount" : undefined}>
                  <Input value={amount} onChange={(_, d) => setAmount(d.value)} inputMode="numeric" contentBefore="$" />
                </Field>
                <Field label="Date" required><Input type="date" value={date} onChange={(_, d) => setDate(d.value)} /></Field>
                <FiscalYearField value={fy} today={today} onChange={setFy} />
              </div>
              <div className="gp-two">
                <Field label="Paid to"><Input value={vendor} onChange={(_, d) => setVendor(d.value)} /></Field>
                <Field label="Invoice / PO"><Input value={reference} onChange={(_, d) => setReference(d.value)} /></Field>
              </div>
              <AssigneeField users={users} me={me} value={assignee} onChange={setAssignee} label="Recorded by" />
              <Field label="Notes"><Textarea value={notes} onChange={(_, d) => setNotes(d.value)} rows={2} resize="vertical" /></Field>
              {!out.ok && tried && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">{line ? "Save" : "Record expense"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
