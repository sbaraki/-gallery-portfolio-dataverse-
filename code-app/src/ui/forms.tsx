/** Create/edit dialogs for RAID items and spending requests. The rules (domain/project.ts) explain refusals. */
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarBody,
  Option, Spinner, Textarea, Tooltip
} from "@fluentui/react-components";
import { ArrowDownload16Regular, Copy16Regular, Send16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, PAYMENT_METHOD_LABEL, PRIORITY_LABEL, Priority, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType } from "../domain/choices.ts";
import { fiscalLabel, fiscalYearChoices, saveExpense, saveLine, saveRaid, setSourceOfFunds, stageOf } from "../domain/project.ts";
import { fiscalYearOf, isFiscalYear } from "../domain/dates.ts";
import type { Changes } from "../domain/stageGate.ts";
import type { Expense, ExpenseLine, ISODay, Project, RaidItem, User } from "../domain/types.ts";
import { tempId } from "../data/store.ts";
import { money, useReturnFocus } from "./bits.tsx";
import type { EoApprovalExtras } from "./approval.ts";
import { DiscardDialog, FormModal, useFormDraft } from "./Modal.tsx";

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

export function RaidForm({ item, projectId, projectName, projects, checklist, initialCriterionId, users, me, onCancel, onSave, onOpenProject, inline }: {
  item?: RaidItem; projectId: string; projectName?: string; projects?: Project[];
  checklist?: { id: string; label: string }[]; initialCriterionId?: string;
  today?: ISODay; users: User[]; me?: string;
  onCancel(): void; onSave(label: string, c: Changes, done: (ok: boolean) => void): void; onOpenProject?(): void; inline?: boolean;
}) {
  const [pickedProjectId, setPickedProjectId] = useState(() => projectId || projects?.[0]?.id || "");
  const targetProjectId = !item && projects?.length ? pickedProjectId : projectId;
  const [name, setName] = useState(item?.name ?? "");
  const [type, setType] = useState<number>(item?.type ?? RaidType.Risk);
  const [priority, setPriority] = useState<number>(item?.priority ?? Priority.Medium);
  const [status, setStatus] = useState<number>(item?.status ?? RaidStatus.Open);
  const [due, setDue] = useState(item?.due ?? "");
  const [details, setDetails] = useState(item?.details ?? "");
  const [assignee, setAssignee] = useState(item?.assignee ?? me ?? "");
  const [waitingOnExternal, setWaitingOnExternal] = useState(!!item?.waitingOnExternal);
  const initCrit = item?.criterionId ?? initialCriterionId ?? "";
  const [criterionId, setCriterionId] = useState(initCrit);
  const [tried, setTried] = useState(false);
  // The write is the parent's; this form stays until it lands, so a refused save never eats what was typed.
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const dirty = name !== (item?.name ?? "") || type !== (item?.type ?? RaidType.Risk) || priority !== (item?.priority ?? Priority.Medium)
    || status !== (item?.status ?? RaidStatus.Open) || due !== (item?.due ?? "") || details !== (item?.details ?? "") || assignee !== (item?.assignee ?? me ?? "")
    || waitingOnExternal !== !!item?.waitingOnExternal || criterionId !== initCrit
    || (!item && !!projects?.length && pickedProjectId !== (projectId || projects[0]?.id || ""));
  const out = useMemo(() => saveRaid(item, targetProjectId, { name, type, priority, status, due: due || undefined, details, assignee, waitingOnExternal, criterionId: criterionId || undefined }, () => tempId("raid")),
    [item, targetProjectId, name, type, priority, status, due, details, assignee, waitingOnExternal, criterionId]);
  const pickedCritLabel = checklist?.find((c) => c.id === criterionId)?.label ?? "None";
  const closing = status === RaidStatus.Closed;
  const pickedProjectName = projects?.find((p) => p.id === pickedProjectId)?.name ?? "";
  return (
    <FormModal title={item ? "Edit log item" : "New log item"} inline={inline}
      kicker={projectName ? <>{projectName}{onOpenProject && <> · <button type="button" className="gp-link-btn" onClick={onOpenProject}>Open project</button></>}</> : undefined}
      onCancel={onCancel} dirty={dirty} busy={saving}
      actions={<Button appearance="primary" type="submit" disabled={saving || !targetProjectId}>{item ? "Save" : "Add"}</Button>}
      onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok || !targetProjectId) return; setSaving(true); setFailed(false);
        onSave(item ? "Log item saved" : "Log item added", out, (ok) => { setSaving(false); if (!ok) setFailed(true); }); }}>
      {!item && projects && projects.length > 0 && (
        <Field label="Project" required>
          <Dropdown value={pickedProjectName} selectedOptions={pickedProjectId ? [pickedProjectId] : []}
            onOptionSelect={(_, d) => d.optionValue && setPickedProjectId(d.optionValue)}>
            {projects.map((p) => <Option key={p.id} value={p.id} text={p.name}>{p.name}</Option>)}
          </Dropdown>
        </Field>
      )}
      {!item && <p className="gp-field-hint gp-raid-hint">Log risks, issues, and decisions — put planned deliverables on a gate.</p>}
      <Field label="Title" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <div className="gp-three">
        <Choice label="Type" value={type} options={RAID_TYPE_LABEL}
          order={[RaidType.Risk, RaidType.Issue, RaidType.Decision, RaidType.Action]}
          onChange={(v) => setType(v ?? RaidType.Risk)} required />
        <Choice label="Priority" value={priority} options={PRIORITY_LABEL} onChange={(v) => setPriority(v ?? Priority.Medium)} required />
        <Choice label="Status" value={status} options={RAID_STATUS_LABEL} onChange={(v) => setStatus(v ?? RaidStatus.Open)} required />
      </div>
      {/* Same three columns as the row above: Owner spans two, so every column edge lines up. */}
      <div className="gp-three">
        <div className="gp-span-2"><AssigneeField users={users} me={me} value={assignee} onChange={setAssignee} label="Owner" /></div>
        <Field label="Due date">
          <Input type="date" value={due} onChange={(_, d) => setDue(d.value)} />
        </Field>
      </div>
      <Field label={closing ? "Resolution" : "Details"} required={closing}>
        <Textarea value={details} onChange={(_, d) => setDetails(d.value)} rows={4} resize="vertical" />
      </Field>
      {checklist && checklist.length > 0 && (
        <Field label="Checklist item">
          <Dropdown value={pickedCritLabel} selectedOptions={[criterionId]}
            onOptionSelect={(_, d) => setCriterionId(d.optionValue ?? "")}>
            <Option value="">None</Option>
            {checklist.map((c) => <Option key={c.id} value={c.id} text={c.label}>{c.label}</Option>)}
          </Dropdown>
        </Field>
      )}
      <Checkbox checked={waitingOnExternal} onChange={(_, d) => setWaitingOnExternal(!!d.checked)} label="Waiting on external" />
      {!out.ok && tried && !saving && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      {failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>}
    </FormModal>
  );
}

/** A spending request grouped as the core ask first (Title, Total cost, Rationale), followed by Finance details
 *  (Payment method, Source of funds, Owner, Category, Vendor, Fiscal year). */
export function ExpenseForm({ expense, projectId, projects, today, remaining, remainingFor, users, me, meId, admin, refFor, onCancel, onSave, inline }: {
  expense?: Expense; projectId: string; projects?: Project[]; today: ISODay; remaining: number;
  remainingFor?(projectId: string): number;
  users: User[]; me?: string; meId?: string; admin?: boolean;
  /** The reference a new request in this fiscal year gets (domain/project.ts nextReference). */
  refFor?(fiscalYear: number, projectId?: string): string;
  onCancel(): void; onSave(label: string, c: Changes, done: (ok: boolean) => void): void; inline?: boolean;
}) {
  const [pickedProjectId, setPickedProjectId] = useState(() => projectId || projects?.[0]?.id || "");
  const targetProjectId = !expense && projects?.length ? pickedProjectId : projectId;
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
  // The write is the parent's; this form stays until it lands, so a refused save never eats what was typed.
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const dirty = name !== (expense?.name ?? "") || amount !== (expense?.amount ? String(expense.amount) : "") || method !== expense?.paymentMethod
    || io !== (expense?.sourceOfFunds ?? "") || why !== (expense?.justification ?? "") || owner !== (expense?.assignee ?? me ?? "")
    || line !== expense?.budgetLine || vendor !== (expense?.vendor ?? "") || fy !== (expense?.fiscalYear ?? fiscalYearOf(date ?? today))
    || (!expense && !!projects?.length && pickedProjectId !== (projectId || projects[0]?.id || ""));
  const n = Number(amount.replace(/[$,\s]/g, ""));
  const ownerId = users.find((u) => u.name === owner)?.id ?? (owner === expense?.assignee ? expense?.ownerId : undefined);
  const out = useMemo(() => saveExpense(expense, targetProjectId, {
    name, amount: n, paymentMethod: method, sourceOfFunds: io, justification: why, assignee: owner, ownerId, budgetLine: line, vendor, date,
    fiscalYear: fy, requestedById: meId, reference: expense ? undefined : refFor?.(fy, targetProjectId)
  }, () => tempId("exp"), admin), [expense, targetProjectId, name, n, method, io, why, owner, ownerId, line, vendor, date, fy, meId, refFor, admin]);
  const projRemaining = remainingFor && targetProjectId ? remainingFor(targetProjectId) : remaining;
  const over = n > 0 && n > projRemaining;
  // A retired category stays visible on the request that already has it; new picks come from the current list.
  const categories = line !== undefined && !BUDGET_LINE_ORDER.includes(line) ? [...BUDGET_LINE_ORDER, line] : BUDGET_LINE_ORDER;
  const pickedProjectName = projects?.find((p) => p.id === pickedProjectId)?.name ?? "";
  return (
    <FormModal title={expense ? "Edit request" : "New request"} inline={inline} onCancel={onCancel} dirty={dirty} busy={saving}
      actions={<Button appearance="primary" type="submit" disabled={saving || !targetProjectId}>{expense ? "Save" : "Add request"}</Button>}
      onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok || !targetProjectId) return; setSaving(true); setFailed(false);
        onSave(expense ? "Request saved" : "Request added", out, (ok) => { setSaving(false); if (!ok) setFailed(true); }); }}>
      {!expense && projects && projects.length > 0 && (
        <Field label="Project" required>
          <Dropdown value={pickedProjectName} selectedOptions={pickedProjectId ? [pickedProjectId] : []}
            onOptionSelect={(_, d) => d.optionValue && setPickedProjectId(d.optionValue)}>
            {projects.map((p) => <Option key={p.id} value={p.id} text={p.name}>{p.name}</Option>)}
          </Dropdown>
        </Field>
      )}
      <Field label="Title" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <Field label="Total cost" required
        validationState={over && !saving ? "warning" : undefined} validationMessage={over && !saving ? `Only ${money(projRemaining)} remaining` : undefined}>
        <Input value={amount} onChange={(_, d) => setAmount(d.value)} inputMode="numeric" contentBefore="$" />
      </Field>
      <Field label="Rationale"><Textarea value={why} onChange={(_, d) => setWhy(d.value)} rows={3} resize="vertical" /></Field>
      <div className="gp-form-sec">
        <div className="gp-form-sec-title" role="heading" aria-level={inline ? 4 : 3}>Details</div>
        <div className="gp-two">
          <Choice label="Payment method" value={method} options={PAYMENT_METHOD_LABEL} onChange={setMethod} required />
          <Field label="Source of funds">
            <Input value={io} onChange={(_, d) => setIo(d.value)} />
          </Field>
        </div>
        <div className="gp-two">
          <AssigneeField users={users} me={me} value={owner} onChange={setOwner} label="Owner" />
          <Choice label="Category" value={line} options={BUDGET_LINE_LABEL} order={categories} onChange={setLine} required />
        </div>
        <div className="gp-two">
          <Field label="Vendor"><Input value={vendor} onChange={(_, d) => setVendor(d.value)} /></Field>
          <FiscalYearField value={fy} today={today} onChange={setFy} />
        </div>
      </div>
      {!out.ok && (tried || !!expense) && !saving && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      {failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>}
    </FormModal>
  );
}

/** Add or change a request's source of funds, at any stage: it often arrives after the approval. */
export function FundsDialog({ expense, onCancel, onSave }: { expense: Expense; onCancel(): void; onSave(label: string, c: Changes, done: (ok: boolean) => void): void }) {
  const [value, setValue] = useState(expense.sourceOfFunds ?? "");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  useReturnFocus();
  const dirty = value !== (expense.sourceOfFunds ?? "");
  useFormDraft(dirty);
  const out = setSourceOfFunds(expense, value);
  // One field, the same rule as any typing: leaving with a change asks before it discards; a save in flight can't be escaped.
  const close = () => { if (saving) return; dirty ? setLeaving(true) : onCancel(); };
  return (
    <>
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); if (!out.ok) { onCancel(); return; } setSaving(true); setFailed(false);
          onSave("Source of funds saved", out, (ok) => { setSaving(false); if (!ok) setFailed(true); }); }}>
          <DialogBody>
            <DialogTitle>Source of funds</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label={expense.name}>
                <Input value={value} onChange={(_, d) => setValue(d.value)} autoFocus />
              </Field>
              {failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entry is still here. Try again.</MessageBarBody></MessageBar>}
            </DialogContent>
            <DialogActions>
              <Button onClick={close} disabled={saving}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={saving}>Save</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
    {leaving && <DiscardDialog onDiscard={onCancel} onKeep={() => setLeaving(false)} />}
    </>
  );
}

/* --------------------------------- the emailed route: draft the email, record the decision */

/** Send the standard "FOR APPROVAL" email to the EO from your Outlook mailbox, or copy/download an .eml draft.
 *  Always marks the request With EO (or updates the sent time on a follow-up). */
function DecisionShell({ inline, title, busy, dirty, onCancel, onSubmit, actions, children }: {
  inline?: boolean; title: ReactNode; busy?: boolean; dirty?: boolean;
  onCancel(): void; onSubmit(e: FormEvent<HTMLFormElement>): void; actions: ReactNode; children: ReactNode;
}) {
  useFormDraft(!!dirty);
  const [leaving, setLeaving] = useState(false);
  const close = () => { if (busy) return; dirty ? setLeaving(true) : onCancel(); };

  useEffect(() => {
    if (!inline) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy || leaving) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("[role=listbox], [role=menu], [role=alertdialog]")) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [inline, busy, leaving, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  if (inline) {
    return (
      <>
        <form className="gp-inline-form" onSubmit={onSubmit}>
          <div className="gp-inline-form-head">
            <h3 className="gp-inline-form-title">{title}</h3>
          </div>
          <div className="gp-inline-form-body gp-dialog-body">{children}</div>
          <div className="gp-panel-foot gp-inline-form-foot">{actions}</div>
        </form>
        {leaving && <DiscardDialog onDiscard={onCancel} onKeep={() => setLeaving(false)} />}
      </>
    );
  }
  return (
    <>
      <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !busy) close(); }}>
        <DialogSurface className="gp-dialog">
          <form onSubmit={onSubmit}>
            <DialogBody>
              <DialogTitle>{title}</DialogTitle>
              <DialogContent className="gp-dialog-body">{children}</DialogContent>
              <DialogActions>{actions}</DialogActions>
            </DialogBody>
          </form>
        </DialogSurface>
      </Dialog>
      {leaving && <DiscardDialog onDiscard={onCancel} onKeep={() => setLeaving(false)} />}
    </>
  );
}

export function DraftEoDialog({ expense, eo, eoMissing = false, onOpenSettings, subject, impact, over, ready = true, inline, onCancel, onSend, onCopy, onDraft }: {
  expense: Expense; eo: string; eoMissing?: boolean; onOpenSettings?(): void; subject: string; impact: string; over: boolean;
  ready?: boolean;
  inline?: boolean;
  onCancel(): void;
  onSend?(note: string): Promise<boolean>;
  onCopy?(note: string): Promise<boolean>;
  onDraft(note: string): Promise<boolean>;
}) {
  const [note, setNote] = useState("");
  const alreadyWithEo = stageOf(expense) === "witheo";
  const [busy, setBusy] = useState<"send" | "copy" | "draft" | false>(false);
  useReturnFocus();
  const primary: "send" | "copy" | "draft" = onSend ? "send" : onCopy ? "copy" : "draft";
  const run = async (kind: "send" | "copy" | "draft") => {
    if (eoMissing || !ready || busy) return;
    setBusy(kind);
    const fn = kind === "send" && onSend ? onSend : kind === "copy" && onCopy ? onCopy : onDraft;
    if (!(await fn(note))) setBusy(false);
  };
  return (
    <DecisionShell
      inline={inline}
      title={alreadyWithEo ? `Follow up with EO — ${expense.name}` : `Send to EO — ${expense.name}`}
      busy={!!busy}
      dirty={note !== ""}
      onCancel={onCancel}
      onSubmit={(e) => { e.preventDefault(); void run(primary); }}
      actions={
        <>
          <Button onClick={onCancel} disabled={!!busy}>Cancel</Button>
          <Button appearance={primary === "draft" ? "primary" : "subtle"} type={primary === "draft" ? "submit" : "button"}
            disabled={!!busy || !ready || eoMissing}
            icon={busy === "draft" ? <Spinner size="tiny" /> : <ArrowDownload16Regular />}
            onClick={primary !== "draft" ? () => { void run("draft"); } : undefined}>
            {busy === "draft" ? "Downloading…" : ".eml"}
          </Button>
          {onCopy && (
            <Button appearance={primary === "copy" ? "primary" : "secondary"} type={primary === "copy" ? "submit" : "button"}
              disabled={!!busy || !ready || eoMissing}
              icon={busy === "copy" ? <Spinner size="tiny" /> : <Copy16Regular />}
              onClick={primary !== "copy" ? () => { void run("copy"); } : undefined}>
              {busy === "copy" ? "Copying…" : "Copy"}
            </Button>
          )}
          {onSend && (
            <Button appearance="primary" type="submit" disabled={!!busy || !ready || eoMissing}
              icon={busy === "send" ? <Spinner size="tiny" /> : <Send16Regular />}>
              {busy === "send" ? "Sending…" : "Send email"}
            </Button>
          )}
        </>
      }
    >
              <p className="gp-dialog-sub">
                {money(expense.amount ?? 0, true)}{expense.assignee ? ` \u00b7 owner ${expense.assignee}` : ""}
                <br /><span className={"gp-impact" + (over ? " is-over" : "")}>{impact}</span>
              </p>
              {eoMissing ? (
                <MessageBar intent="warning">
                  <MessageBarBody>
                    Set the expenditure officer's (EO) email address in Settings first.{" "}
                    {onOpenSettings && <button type="button" className="gp-link-btn" onClick={onOpenSettings}>Open Settings</button>}
                  </MessageBarBody>
                </MessageBar>
              ) : ready ? (
                <dl className="gp-mailhead">
                  <div><dt>To</dt><dd>{eo}</dd></div>
                  <div><dt>Subject</dt><dd>{subject}</dd></div>
                </dl>
              ) : (
                <div className="gp-draft-pending" role="status"><Spinner size="extra-small" /><span>Preparing email…</span></div>
              )}
              <Field label="Note to the EO (optional)">
                <Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={2} resize="vertical" />
              </Field>
    </DecisionShell>
  );
}

/** Approve one request, recording the EO's emailed approval. The EO's approval email can be attached now or later. */
export function ApproveEoDialog({ expense, project, eoName, today, impact, over, inline, onCancel, onApprove }: {
  expense: Expense; project: string; eoName: string; today: ISODay; impact: string; over: boolean;
  inline?: boolean;
  onCancel(): void; onApprove(x: EoApprovalExtras): Promise<boolean> | void;
}) {
  const [file, setFile] = useState<File>();
  const [fileErr, setFileErr] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const [approvedDate, setApprovedDate] = useState<ISODay>(today);
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useReturnFocus();
  const pickFile = (f?: File) => {
    if (!f) { setFile(undefined); setFileErr(undefined); return; }
    const ok = /\.(pdf|eml|msg)$/i.test(f.name)
      || f.type === "application/pdf" || f.type === "message/rfc822" || f.type === "application/vnd.ms-outlook";
    if (!ok) { setFile(undefined); setFileErr("Attach a PDF, .eml, or Outlook .msg file."); return; }
    setFile(f); setFileErr(undefined);
  };
  return (
    <DecisionShell
      inline={inline}
      title={`Approve ${expense.name}?`}
      busy={busy}
      dirty={!!file || note !== "" || ref !== "" || approvedDate !== today}
      onCancel={onCancel}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const ok = await onApprove({ file, approvedDate: approvedDate || today, budgetReference: ref, note });
        if (ok !== true) setBusy(false);
      }}
      actions={
        <>
          <Button onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button appearance="primary" type="submit" disabled={busy} icon={busy ? <Spinner size="tiny" /> : undefined}>
            {busy ? "Approving…" : `Approve ${money(expense.amount ?? 0, true)}`}
          </Button>
        </>
      }
    >
              <p className="gp-dialog-sub">
                {money(expense.amount ?? 0, true)} for {project}
                {expense.assignee ? ` \u00b7 owner ${expense.assignee}` : ""}
                <br /><span className={"gp-impact" + (over ? " is-over" : "")}>{impact}</span>
              </p>
              <Field label={`${eoName}'s approval (optional \u2014 PDF, .eml, or .msg)`}
                validationState={fileErr ? "error" : undefined} validationMessage={fileErr}>
                {(fieldProps) => (
                  <div
                    className={"gp-file-drop" + (dragging ? " is-drag" : "") + (file ? " has-file" : "")}
                    onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files?.[0]); }}
                  >
                    <input {...fieldProps} ref={fileRef} type="file" name="approval-email" className="gp-file-native"
                      accept=".pdf,.eml,.msg,application/pdf,message/rfc822,application/vnd.ms-outlook"
                      onChange={(e) => pickFile(e.target.files?.[0])} />
                    {file ? (
                      <div className="gp-file-picked">
                        <span className="gp-file-name" title={file.name}>{file.name}</span>
                        <Button size="small" appearance="subtle" disabled={busy} onClick={() => { pickFile(undefined); if (fileRef.current) fileRef.current.value = ""; }}>Remove</Button>
                      </div>
                    ) : (
                      <div className="gp-file-prompt">
                        <Button size="small" appearance="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>Choose file</Button>
                        <span className="gp-muted gp-small">or drop PDF, .eml, or .msg here</span>
                      </div>
                    )}
                  </div>
                )}
              </Field>
              <div className="gp-two">
                <Field label="Approval date">
                  <Input type="date" value={approvedDate} onChange={(_, d) => setApprovedDate(d.value)} />
                </Field>
                <Field label="Budget reference">
                  <Input value={ref} onChange={(_, d) => setRef(d.value)} />
                </Field>
              </div>
              <Field label="Note"><Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={2} resize="vertical" /></Field>
              <p className="gp-dialog-note">
                Records the approval and emails the requester.{!file ? " You can attach the EO's email later." : ""}
              </p>
    </DecisionShell>
  );
}

/** Return a request to its requester, saying why. The requester is emailed the decision with the note. */
export function ReturnDialog({ expense, project, requester, inline, onCancel, onReturn }: {
  expense: Expense; project: string; requester?: string;
  inline?: boolean;
  onCancel(): void; onReturn(note: string): Promise<boolean>;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useReturnFocus();
  return (
    <DecisionShell
      inline={inline}
      title={`Return ${expense.name}?`}
      busy={busy}
      dirty={note !== ""}
      onCancel={onCancel}
      onSubmit={async (e) => { e.preventDefault(); setBusy(true); if (!(await onReturn(note))) setBusy(false); }}
      actions={
        <>
          <Button onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button appearance="primary" type="submit" disabled={busy || !note.trim()} icon={busy ? <Spinner size="tiny" /> : undefined}>{busy ? "Returning…" : "Return request"}</Button>
        </>
      }
    >
              <p className="gp-dialog-sub">
                {money(expense.amount ?? 0, true)} for {project}
                {expense.assignee ? ` \u00b7 owner ${expense.assignee}` : ""}
              </p>
              <Field label={requester ? `Note to ${requester}` : "Note"}
                validationState={note.trim() ? "success" : "warning"}
                validationMessage={note.trim() ? undefined : "Say what to change \u2014 the requester gets this note."}>
                <Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={3} resize="vertical" autoFocus />
              </Field>
              <p className="gp-dialog-note">{requester ?? "The requester"} is emailed and can edit and resubmit the request.</p>
    </DecisionShell>
  );
}

/** The fiscal year a cost counts in. It follows the date until someone picks a year; a saved year stays put. */
function useFiscalYear(saved: number | undefined, date: string, today: ISODay): [number, (fy: number) => void] {
  const [picked, setPicked] = useState<number | undefined>(isFiscalYear(saved) ? saved : undefined);
  return [picked ?? fiscalYearOf(date || today), setPicked];
}

export function FiscalYearField({ value, today, onChange }: { value: number; today: ISODay; onChange(fy: number): void }) {
  return (
    <Field label="Fiscal year" required>
      <Dropdown value={fiscalLabel(value)} selectedOptions={[String(value)]} onOptionSelect={(_, d) => d.optionValue && onChange(Number(d.optionValue))}>
        {fiscalYearChoices(today, value).map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
      </Dropdown>
    </Field>
  );
}

/* ------------------------------------------------- expense lines (team spending) */

/** Record or correct an expense against an approved request. The rules (domain/project.ts)
 * explain refusals; the commitment context is measured in the spending table. */
export function ExpenseLineForm({ expense, expenses, line, today, committed, spent, spentFor, users, me, onCancel, onSave, inline }: {
  expense: Expense; expenses?: Expense[]; line?: ExpenseLine; today: ISODay; committed: number; spent: number;
  spentFor?(e: Expense): number;
  users: User[]; me?: string;
  onCancel(): void; onSave(label: string, c: Changes, done: (ok: boolean) => void): void; inline?: boolean;
}) {
  const [pickedId, setPickedId] = useState(expense.id);
  const target = !line && expenses?.length ? (expenses.find((x) => x.id === pickedId) ?? expense) : expense;
  const activeCommitted = !line && expenses?.length ? (target.amount ?? 0) : committed;
  const activeSpent = !line && spentFor ? spentFor(target) : spent;
  const [name, setName] = useState(line?.name ?? "");
  const [amount, setAmount] = useState(line?.amount ? String(line.amount) : "");
  const [date, setDate] = useState<ISODay>(line?.date ?? today);
  const [vendor, setVendor] = useState(line?.vendor ?? target.vendor ?? "");
  const [reference, setReference] = useState(line?.reference ?? "");
  const [notes, setNotes] = useState(line?.notes ?? "");
  const [assignee, setAssignee] = useState(line?.assignee ?? me ?? "");
  const [fy, setFy] = useFiscalYear(line?.fiscalYear, date, today);
  const [tried, setTried] = useState(false);
  // The write is the parent's; this form stays until it lands, so a refused save never eats what was typed.
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const dirty = name !== (line?.name ?? "") || amount !== (line?.amount ? String(line.amount) : "") || date !== (line?.date ?? today)
    || vendor !== (line?.vendor ?? target.vendor ?? "") || reference !== (line?.reference ?? "") || notes !== (line?.notes ?? "")
    || assignee !== (line?.assignee ?? me ?? "") || fy !== (line?.fiscalYear ?? fiscalYearOf(today))
    || (!line && !!expenses?.length && pickedId !== expense.id);
  const n = Number(amount.replace(/[$,\s]/g, ""));
  const out = useMemo(() => saveLine(target, { name, amount: n, date, vendor, reference, notes, assignee, fiscalYear: fy }, () => tempId("line"), line),
    [target, name, n, date, vendor, reference, notes, assignee, fy, line]);
  const otherSpent = activeSpent - (line?.amount ?? 0);
  const remaining = activeCommitted - otherSpent;
  const over = n > 0 && remaining > 0 && n > remaining;
  const pastCommitment = activeCommitted > 0 && otherSpent + n > activeCommitted;
  return (
    <FormModal title={line ? "Edit expense" : "New expense"} inline={inline} onCancel={onCancel} dirty={dirty} busy={saving}
      actions={<Button appearance="primary" type="submit" disabled={saving}>{line ? "Save" : "Add expense"}</Button>}
      onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; setSaving(true); setFailed(false);
        onSave(line ? "Expense updated" : "Expense added", out, (ok) => { setSaving(false); if (!ok) setFailed(true); }); }}>
      {!line && expenses && expenses.length > 1 && (
        <Field label="Approved request" required>
          <Dropdown value={target.name} selectedOptions={[target.id]}
            onOptionSelect={(_, d) => {
              if (!d.optionValue) return;
              setPickedId(d.optionValue);
              const next = expenses.find((x) => x.id === d.optionValue);
              if (next && (!vendor || vendor === target.vendor)) setVendor(next.vendor ?? "");
            }}>
            {expenses.map((x) => <Option key={x.id} value={x.id} text={x.name}>{x.name}</Option>)}
          </Dropdown>
        </Field>
      )}
      <p className="gp-dialog-sub">{target.name} · {money(activeSpent, true)} of {money(activeCommitted, true)} spent</p>
      <Field label="Description" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <div className="gp-two">
        <Field label="Amount" required
          validationState={(over || pastCommitment) && !saving ? "warning" : undefined}
          validationMessage={saving ? undefined : over && remaining > 0 ? `Only ${money(remaining, true)} unspent` : pastCommitment ? "Over the approved amount" : undefined}>
          <Input value={amount} onChange={(_, d) => setAmount(d.value)} inputMode="decimal" contentBefore="$" />
        </Field>
        <Field label="Date" required><Input type="date" value={date} onChange={(_, d) => setDate(d.value)} /></Field>
      </div>
      <div className="gp-two">
        <FiscalYearField value={fy} today={today} onChange={setFy} />
        <Field label="Vendor"><Input value={vendor} onChange={(_, d) => setVendor(d.value)} /></Field>
      </div>
      <div className="gp-two">
        <Field label={<Tooltip relationship="description" content="The supplier's purchase order (PO) or invoice number"><span tabIndex={0}>Invoice / PO</span></Tooltip>}>
          <Input value={reference} onChange={(_, d) => setReference(d.value)} />
        </Field>
        <AssigneeField users={users} me={me} value={assignee} onChange={setAssignee} label="Recorded by" />
      </div>
      <Field label="Notes"><Textarea value={notes} onChange={(_, d) => setNotes(d.value)} rows={2} resize="vertical" /></Field>
      {!out.ok && tried && !saving && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      {failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>}
    </FormModal>
  );
}
