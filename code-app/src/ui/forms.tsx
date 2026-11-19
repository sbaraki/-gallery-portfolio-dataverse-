/** Create/edit dialogs for RAID items and spending requests. The rules (domain/project.ts) explain refusals. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarBody,
  Option, Textarea
} from "@fluentui/react-components";
import { useMemo, useState } from "react";
import { BUDGET_LINE_LABEL, PRIORITY_LABEL, Priority, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType } from "../domain/choices.ts";
import { saveExpense, saveLine, saveRaid, stageOf, STAGE_LABEL } from "../domain/project.ts";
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
        <Input value={value ?? ""} placeholder="Who owns this" onChange={(_, d) => onChange(d.value)} />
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

export function Choice({ label, value, options, onChange, required }: { label: string; value: number | undefined; options: Record<number, string>; onChange(v: number | undefined): void; required?: boolean }) {
  return (
    <Field label={label} required={required}>
      <Dropdown value={value !== undefined ? options[value] ?? "" : ""} selectedOptions={value !== undefined ? [String(value)] : []}
        onOptionSelect={(_, d) => onChange(d.optionValue ? Number(d.optionValue) : undefined)}>
        {Object.entries(options).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
      </Dropdown>
    </Field>
  );
}

export function RaidDialog({ item, projectId, today, users, me, onCancel, onSave }: {
  item?: RaidItem; projectId: string; today: ISODay; users: User[]; me?: string;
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
            <DialogTitle>{item ? "Edit RAID item" : "New RAID item"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Title" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-three">
                <Choice label="Type" value={type} options={RAID_TYPE_LABEL} onChange={(v) => setType(v ?? RaidType.Risk)} required />
                <Choice label="Priority" value={priority} options={PRIORITY_LABEL} onChange={(v) => setPriority(v ?? Priority.Medium)} required />
                <Choice label="Status" value={status} options={RAID_STATUS_LABEL} onChange={(v) => setStatus(v ?? RaidStatus.Open)} required />
              </div>
              <div className="gp-two">
                <AssigneeField users={users} me={me} value={assignee} onChange={setAssignee} label="Owner" />
                <Field label={type === RaidType.Action || type === RaidType.Decision ? "Due" : "Review by"}
                  hint={(type === RaidType.Action || type === RaidType.Decision) && due && due < today && !closing ? "Past due: this shows as an alert." : undefined}>
                  <Input type="date" value={due} onChange={(_, d) => setDue(d.value)} />
                </Field>
              </div>
              <Field label={closing ? "Details and resolution" : "Details"} required={closing}
                hint={closing ? "Say how it was resolved; it stays on the record." : undefined}>
                <Textarea value={details} onChange={(_, d) => setDetails(d.value)} rows={4} resize="vertical" />
              </Field>
              {!out.ok && tried && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">{item ? "Save" : "Add item"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

export function ExpenseDialog({ expense, projectId, today, remaining, users, me, onCancel, onSave }: {
  expense?: Expense; projectId: string; today: ISODay; remaining: number; users: User[]; me?: string;
  onCancel(): void; onSave(label: string, c: Changes): void;
}) {
  const [name, setName] = useState(expense?.name ?? "");
  const [vendor, setVendor] = useState(expense?.vendor ?? "");
  const [line, setLine] = useState<number | undefined>(expense?.budgetLine);
  const [amount, setAmount] = useState(expense?.amount ? String(expense.amount) : "");
  const [date, setDate] = useState(expense?.date ?? today);
  const [why, setWhy] = useState(expense?.justification ?? "");
  const [assignee, setAssignee] = useState(expense?.assignee ?? me ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const n = Number(amount.replace(/[$,\s]/g, ""));
  const out = useMemo(() => saveExpense(expense, projectId, { name, vendor, budgetLine: line, amount: n, date, justification: why, assignee }, () => tempId("exp")),
    [expense, projectId, name, vendor, line, n, date, why, assignee]);
  const over = n > 0 && n > remaining;
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (out.ok) onSave(expense ? "Request saved" : "Request submitted", out); }}>
          <DialogBody>
            <DialogTitle>{expense ? `Edit request · ${STAGE_LABEL[stageOf(expense)]}` : "New spending request"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="What it's for" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-two">
                <Field label="Vendor"><Input value={vendor} onChange={(_, d) => setVendor(d.value)} /></Field>
                <Choice label="Category" value={line} options={BUDGET_LINE_LABEL} onChange={setLine} />
              </div>
              <div className="gp-two">
                <Field label="Commitment (CAD)" required
                  validationState={over ? "warning" : undefined} validationMessage={over ? `More than the ${money(remaining)} left uncommitted.` : undefined}>
                  <Input value={amount} onChange={(_, d) => setAmount(d.value)} inputMode="numeric" contentBefore="$" />
                </Field>
                <Field label="Date needed"><Input type="date" value={date} onChange={(_, d) => setDate(d.value)} /></Field>
              </div>
              <AssigneeField users={users} me={me} value={assignee} onChange={setAssignee} label="Requester" />
              <Field label="Justification"><Textarea value={why} onChange={(_, d) => setWhy(d.value)} rows={3} resize="vertical" /></Field>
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
  const [tried, setTried] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const n = Number(amount.replace(/[$,\s]/g, ""));
  const out = useMemo(() => saveLine(expense, { name, amount: n, date, vendor, reference, notes, assignee }, () => tempId("line"), line),
    [expense, name, n, date, vendor, reference, notes, assignee, line]);
  const otherSpent = spent - (line?.amount ?? 0);
  const remaining = committed - otherSpent;
  const over = n > 0 && remaining > 0 && n > remaining;
  const pastCommitment = committed > 0 && otherSpent + n > committed;
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (out.ok) onSave(line ? "Expense updated" : "Expense recorded", out); }}>
          <DialogBody>
            <DialogTitle>{line ? "Edit expense" : "Record an expense"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">{expense.name} · {money(committed)} committed · {money(spent)} spent</p>
              <Field label="What it was for" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-two">
                <Field label="Amount (CAD)" required
                  validationState={over || pastCommitment ? "warning" : undefined}
                  validationMessage={over && remaining > 0 ? `More than the ${money(remaining)} left in this commitment.` : pastCommitment ? "Spending is past the committed amount." : undefined}>
                  <Input value={amount} onChange={(_, d) => setAmount(d.value)} inputMode="numeric" contentBefore="$" />
                </Field>
                <Field label="Date incurred" required><Input type="date" value={date} onChange={(_, d) => setDate(d.value)} /></Field>
              </div>
              <div className="gp-two">
                <Field label="Paid to"><Input value={vendor} onChange={(_, d) => setVendor(d.value)} /></Field>
                <Field label="Reference (invoice / PO)"><Input value={reference} onChange={(_, d) => setReference(d.value)} /></Field>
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
