/** Create/edit dialogs for RAID items and spending requests. The rules (domain/project.ts) explain refusals. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarBody,
  Option, Textarea
} from "@fluentui/react-components";
import { useMemo, useState } from "react";
import { BUDGET_LINE_LABEL, PRIORITY_LABEL, Priority, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType } from "../domain/choices.ts";
import { DIRECTOR_THRESHOLD, saveExpense, saveRaid, stageOf, STAGE_LABEL } from "../domain/project.ts";
import type { Changes } from "../domain/stageGate.ts";
import type { Expense, ISODay, RaidItem } from "../domain/types.ts";
import { tempId } from "../data/store.ts";
import { money } from "./bits.tsx";

function Choice({ label, value, options, onChange, required }: { label: string; value: number | undefined; options: Record<number, string>; onChange(v: number | undefined): void; required?: boolean }) {
  return (
    <Field label={label} required={required}>
      <Dropdown value={value !== undefined ? options[value] ?? "" : ""} selectedOptions={value !== undefined ? [String(value)] : []}
        onOptionSelect={(_, d) => onChange(d.optionValue ? Number(d.optionValue) : undefined)}>
        {Object.entries(options).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
      </Dropdown>
    </Field>
  );
}

export function RaidDialog({ item, projectId, today, onCancel, onSave }: {
  item?: RaidItem; projectId: string; today: ISODay; onCancel(): void; onSave(label: string, c: Changes): void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [type, setType] = useState<number>(item?.type ?? RaidType.Risk);
  const [priority, setPriority] = useState<number>(item?.priority ?? Priority.Medium);
  const [status, setStatus] = useState<number>(item?.status ?? RaidStatus.Open);
  const [due, setDue] = useState(item?.due ?? "");
  const [details, setDetails] = useState(item?.details ?? "");
  const [tried, setTried] = useState(false);
  const out = useMemo(() => saveRaid(item, projectId, { name, type, priority, status, due: due || undefined, details }, () => tempId("raid")),
    [item, projectId, name, type, priority, status, due, details]);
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
              <Field label={type === RaidType.Action || type === RaidType.Decision ? "Due" : "Review by"}
                hint={(type === RaidType.Action || type === RaidType.Decision) && due && due < today && !closing ? "Past due: this shows as an alert." : undefined}>
                <Input type="date" value={due} onChange={(_, d) => setDue(d.value)} />
              </Field>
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

export function ExpenseDialog({ expense, projectId, today, remaining, onCancel, onSave }: {
  expense?: Expense; projectId: string; today: ISODay; remaining: number; onCancel(): void; onSave(label: string, c: Changes): void;
}) {
  const [name, setName] = useState(expense?.name ?? "");
  const [vendor, setVendor] = useState(expense?.vendor ?? "");
  const [line, setLine] = useState<number | undefined>(expense?.budgetLine);
  const [amount, setAmount] = useState(expense?.amount ? String(expense.amount) : "");
  const [date, setDate] = useState(expense?.date ?? today);
  const [why, setWhy] = useState(expense?.justification ?? "");
  const [tried, setTried] = useState(false);
  const n = Number(amount.replace(/[$,\s]/g, ""));
  const out = useMemo(() => saveExpense(expense, projectId, { name, vendor, budgetLine: line, amount: n, date, justification: why }, () => tempId("exp")),
    [expense, projectId, name, vendor, line, n, date, why]);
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
                <Choice label="Budget line" value={line} options={BUDGET_LINE_LABEL} onChange={setLine} />
              </div>
              <div className="gp-two">
                <Field label="Amount (CAD)" required
                  hint={n >= DIRECTOR_THRESHOLD ? `${money(DIRECTOR_THRESHOLD)} or more: needs Director approval after curator review.` : "Curator review approves it."}
                  validationState={over ? "warning" : undefined} validationMessage={over ? `More than the ${money(remaining)} left uncommitted.` : undefined}>
                  <Input value={amount} onChange={(_, d) => setAmount(d.value)} inputMode="numeric" contentBefore="$" />
                </Field>
                <Field label="Date needed"><Input type="date" value={date} onChange={(_, d) => setDate(d.value)} /></Field>
              </div>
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
