/** Create/edit dialogs for RAID items and spending requests. The rules (domain/project.ts) explain refusals. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarBody,
  Option, Spinner, Textarea, Tooltip
} from "@fluentui/react-components";
import { Add16Regular, Dismiss16Regular, Send16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { teamUsers } from "../domain/access.ts";
import { BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, BUILD_ROUTE_LABEL, BUILD_ROUTE_ORDER, CheckStatus, DELIVERABLE_STATUS_LABEL, DELIVERABLE_STATUS_ORDER, DeliverableStatus, deliverableStatusOf, PAYMENT_METHOD_LABEL, PRIORITY_LABEL, Priority, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RAID_TYPE_ORDER, RaidStatus, RaidType } from "../domain/choices.ts";
import { addDeliverable, addSubtask, nextWorkplanCode, updateDeliverable } from "../domain/components.ts";
import { fiscalLabel, fiscalYearChoices, saveExpense, saveLine, saveRaid, stageOf } from "../domain/project.ts";
import { fiscalYearOf, isFiscalYear } from "../domain/dates.ts";
import { type Changes, type PhasePlan } from "../domain/stageGate.ts";
import type { AcceptanceCriterion, Expense, ExpenseLine, Gate, GateCriterion, ISODay, Phase, Project, ProjectMember, RaidItem, User } from "../domain/types.ts";
import { tempId } from "../data/store.ts";
import { money, useReturnFocus } from "./bits.tsx";
import type { EoApprovalExtras } from "./approval.ts";
import { DiscardDialog, FormModal, useFormDraft } from "./Modal.tsx";
import { RichTextEditor } from "./RichText.tsx";

/** Who is on the hook. Options come from the environment's user directory (M365); the
 * signed-in user is pre-selected; without a directory it degrades to free text. */
export function AssigneeField({ users, me, value, onChange, label = "Assignee", required = true }: {
  users: User[]; me?: string; value: string | undefined; onChange(v: string): void; label?: string; required?: boolean;
}) {
  const text = (u: User) => u.title ? `${u.name} · ${u.title}` : u.name;
  const matched = value ? users.find((u) => u.name === value) : undefined;
  if (!users.length) {
    return (
      <Field label={label} required={required}>
        <Input value={value ?? ""} onChange={(_, d) => onChange(d.value)} />
      </Field>
    );
  }
  return (
    <Field label={label} required={required}>
      <Dropdown value={matched ? matched.name : value ?? ""}
        placeholder={me ? undefined : "Select person"}
        selectedOptions={matched ? [matched.id] : []}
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

export function RaidForm({ item, projectId, projectName, projects, projectMembers, checklist, initialCriterionId, users, me, onCancel, onSave, onOpenProject, inline }: {
  item?: RaidItem; projectId: string; projectName?: string; projects?: Project[];
  projectMembers?: ProjectMember[];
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
  // Only a real checklist item id seeds the link: a click event passed in by mistake must never become one.
  const initCrit = item?.criterionId ?? (typeof initialCriterionId === "string" ? initialCriterionId : "");
  const [criterionId, setCriterionId] = useState(initCrit);
  const [tried, setTried] = useState(false);
  // The write is the parent's; this form stays until it lands, so a refused save never eats what was typed.
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useReturnFocus(); // closing returns focus to the row that opened this
  const dirty = name !== (item?.name ?? "") || type !== (item?.type ?? RaidType.Risk) || priority !== (item?.priority ?? Priority.Medium)
    || status !== (item?.status ?? RaidStatus.Open) || due !== (item?.due ?? "") || details !== (item?.details ?? "") || assignee !== (item?.assignee ?? me ?? "")
    || criterionId !== initCrit
    || (!item && !!projects?.length && pickedProjectId !== (projectId || projects[0]?.id || ""));
  const out = useMemo(() => saveRaid(item, targetProjectId, { name, type, priority, status, due: due || undefined, details, assignee, waitingOnExternal: item?.waitingOnExternal, criterionId: criterionId || undefined }, () => tempId("raid")),
    [item, targetProjectId, name, type, priority, status, due, details, assignee, criterionId]);
  const ownerOptions = useMemo(
    () => (projectMembers ? teamUsers({ projectMembers }, users, targetProjectId) : users),
    [projectMembers, users, targetProjectId]
  );
  const pickedCritLabel = checklist?.find((c) => c.id === criterionId)?.label ?? "None";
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
      <Field label="Title" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <div className="gp-three">
        <Choice label="Type" value={type} options={RAID_TYPE_LABEL}
          order={type !== undefined && !RAID_TYPE_ORDER.includes(type) ? [...RAID_TYPE_ORDER, type] : RAID_TYPE_ORDER}
          onChange={(v) => setType(v ?? RaidType.Risk)} required />
        <Choice label="Priority" value={priority} options={PRIORITY_LABEL} onChange={(v) => setPriority(v ?? Priority.Medium)} required />
        <Choice label="Status" value={status} options={RAID_STATUS_LABEL} onChange={(v) => setStatus(v ?? RaidStatus.Open)} required />
      </div>
      {/* Same three columns as the row above: Owner spans two, so every column edge lines up. */}
      <div className="gp-three">
        <div className="gp-span-2"><AssigneeField users={ownerOptions} me={me} value={assignee} onChange={setAssignee} label="Owner" /></div>
        <Field label="Due date">
          <Input type="date" value={due} onChange={(_, d) => setDue(d.value)} />
        </Field>
      </div>
      <Field label="Details">
        <RichTextEditor
          value={details}
          onChange={setDetails}
          minRows={4}
          placeholder="Context, impact, mitigation, or next steps…"
          ariaLabel="Details"
        />
      </Field>
      {checklist && checklist.length > 0 && (
        <Field label="Scope (optional)">
          <Dropdown value={pickedCritLabel} selectedOptions={[criterionId]}
            onOptionSelect={(_, d) => setCriterionId(d.optionValue ?? "")}>
            <Option value="">None</Option>
            {checklist.map((c) => <Option key={c.id} value={c.id} text={c.label}>{c.label}</Option>)}
          </Dropdown>
        </Field>
      )}
      {!out.ok && tried && !saving && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      {failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>}
    </FormModal>
  );
}

/** A spending request grouped as the core ask first (Title, Total cost, Rationale), followed by Finance details
 *  (Payment method, Source of funds, Owner, Category, Vendor, Fiscal year). */
export function ExpenseForm({ expense, projectId, projects, projectMembers, workplanItems, today, remaining, remainingFor, users, me, meId, admin, refFor, onCancel, onSave, inline }: {
  expense?: Expense; projectId: string; projects?: Project[]; projectMembers?: ProjectMember[]; workplanItems?: { id: string; label: string }[]; today: ISODay; remaining: number;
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
  const [criterionId, setCriterionId] = useState(expense?.criterionId ?? "");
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
    || line !== expense?.budgetLine || vendor !== (expense?.vendor ?? "") || criterionId !== (expense?.criterionId ?? "")
    || fy !== (expense?.fiscalYear ?? fiscalYearOf(date ?? today))
    || (!expense && !!projects?.length && pickedProjectId !== (projectId || projects[0]?.id || ""));
  const n = Number(amount.replace(/[$,\s]/g, ""));
  const ownerId = users.find((u) => u.name === owner)?.id ?? (owner === expense?.assignee ? expense?.ownerId : undefined);
  const ownerOptions = useMemo(
    () => (projectMembers ? teamUsers({ projectMembers }, users, targetProjectId) : users),
    [projectMembers, users, targetProjectId]
  );
  const out = useMemo(() => saveExpense(expense, targetProjectId, {
    name, amount: n, paymentMethod: method, sourceOfFunds: io, justification: why, assignee: owner, ownerId, budgetLine: line, vendor, date,
    fiscalYear: fy, requestedById: meId, reference: expense ? undefined : refFor?.(fy, targetProjectId),
    criterionId: criterionId || undefined
  }, () => tempId("exp"), admin), [expense, targetProjectId, name, n, method, io, why, owner, ownerId, line, vendor, date, fy, meId, refFor, admin, criterionId]);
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
        <Input value={amount} onChange={(_, d) => setAmount(d.value)} inputMode="decimal" contentBefore="$" />
      </Field>
      <Field label="Rationale">
        <RichTextEditor
          value={why}
          onChange={setWhy}
          minRows={3}
          placeholder="Why this spend is needed, vendor quotes, or context…"
          ariaLabel="Rationale"
        />
      </Field>
      <div className="gp-form-sec">
        <div className="gp-form-sec-title" role="heading" aria-level={inline ? 4 : 3}>Details</div>
        <div className="gp-two">
          <Choice label="Payment method" value={method} options={PAYMENT_METHOD_LABEL} onChange={setMethod} required />
          <Field label="Source of funds">
            <Input value={io} onChange={(_, d) => setIo(d.value)} />
          </Field>
        </div>
        <div className="gp-two">
          <AssigneeField users={ownerOptions} me={me} value={owner} onChange={setOwner} label="Owner" />
          <Choice label="Category" value={line} options={BUDGET_LINE_LABEL} order={categories} onChange={setLine} required />
        </div>
        <div className="gp-two">
          <Field label="Vendor"><Input value={vendor} onChange={(_, d) => setVendor(d.value)} /></Field>
          <FiscalYearField value={fy} today={today} onChange={setFy} />
        </div>
        {workplanItems && workplanItems.length > 0 && (
          <Field label="Scope (optional)">
            <Dropdown
              value={workplanItems.find((x) => x.id === criterionId)?.label ?? "None"}
              selectedOptions={[criterionId]}
              onOptionSelect={(_, d) => setCriterionId(d.optionValue ?? "")}
            >
              <Option value="">None</Option>
              {workplanItems.map((c) => (
                <Option key={c.id} value={c.id} text={c.label}>{c.label}</Option>
              ))}
            </Dropdown>
          </Field>
        )}
      </div>
      {!out.ok && (tried || !!expense) && !saving && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      {failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>}
    </FormModal>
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

export function DraftEoDialog({ expense, eo, eoMissing = false, onOpenSettings, subject, impact, over, ready = true, inline, onCancel, onSend }: {
  expense: Expense; eo: string; eoMissing?: boolean; onOpenSettings?(): void; subject: string; impact: string; over: boolean;
  ready?: boolean;
  inline?: boolean;
  onCancel(): void;
  onSend(note: string): Promise<boolean>;
}) {
  const [note, setNote] = useState("");
  const alreadyWithEo = stageOf(expense) === "witheo";
  const [busy, setBusy] = useState(false);
  useReturnFocus();
  const submit = async () => {
    if (eoMissing || !ready || busy) return;
    setBusy(true);
    try {
      if (!(await onSend(note))) setBusy(false);
    } catch {
      setBusy(false);
    }
  };
  return (
    <DecisionShell
      inline={inline}
      title={alreadyWithEo ? `Follow up with EO — ${expense.name}` : `Send to EO — ${expense.name}`}
      busy={busy}
      dirty={note !== ""}
      onCancel={onCancel}
      onSubmit={(e) => { e.preventDefault(); void submit(); }}
      actions={
        <>
          <Button onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button appearance="primary" type="submit" disabled={busy || !ready || eoMissing}
            icon={busy ? <Spinner size="tiny" /> : <Send16Regular />}>
            {busy ? "Sending…" : "Send email"}
          </Button>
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
export function ApproveEoDialog({ expense, project, eoName: _eoName, today, impact, over, inline, onCancel, onApprove }: {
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
    const ok = /\.pdf$/i.test(f.name) || f.type === "application/pdf";
    if (!ok) { setFile(undefined); setFileErr("Attach a PDF file."); return; }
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
        try {
          const ok = await onApprove({ file, approvedDate: approvedDate || today, budgetReference: ref, note });
          if (ok !== true) setBusy(false);
        } catch {
          setBusy(false);
        }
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
              <Field label="Approval PDF"
                validationState={fileErr ? "error" : undefined} validationMessage={fileErr}>
                {(fieldProps) => (
                  <div
                    className={"gp-file-drop" + (dragging ? " is-drag" : "") + (file ? " has-file" : "")}
                    onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files?.[0]); }}
                  >
                    <input {...fieldProps} ref={fileRef} type="file" name="approval-email" className="gp-file-native"
                      accept=".pdf,application/pdf"
                      onChange={(e) => pickFile(e.target.files?.[0])} />
                    {file ? (
                      <div className="gp-file-picked">
                        <span className="gp-file-name" title={file.name}>{file.name}</span>
                        <Button size="small" appearance="subtle" disabled={busy} onClick={() => { pickFile(undefined); if (fileRef.current) fileRef.current.value = ""; }}>Remove</Button>
                      </div>
                    ) : (
                      <div className="gp-file-prompt">
                        <Button size="small" appearance="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>Choose file</Button>
                        <span className="gp-muted gp-small">Drop here</span>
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
                Records the approval and emails the requester.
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
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !note.trim()) return;
        setBusy(true);
        try {
          if (!(await onReturn(note))) setBusy(false);
        } catch {
          setBusy(false);
        }
      }}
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
    || assignee !== (line?.assignee ?? me ?? "") || fy !== (line?.fiscalYear ?? fiscalYearOf(line?.date ?? today))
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
      <Field label="Notes">
        <RichTextEditor
          value={notes}
          onChange={setNotes}
          minRows={3}
          placeholder="Vendor context, receipt details, or allocation notes…"
          ariaLabel="Notes"
        />
      </Field>
      {!out.ok && tried && !saving && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      {failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>}
    </FormModal>
  );
}

/* --------------------------------------------------------- workplan item */

/** Create or edit a Workplan item inside DetailsSheet using the exact same FormModal pattern as RaidForm & ExpenseForm. */
export function WorkplanItemForm({
  item, gate, openPhases, defaultPhaseId, allCriteria, existingSubtasks, gates, phases, project, projectId, projectMembers, today, users, me, onCancel, onSave, inline
}: {
  item?: GateCriterion;
  gate?: Gate;
  openPhases?: (PhasePlan & { gate: Gate })[];
  defaultPhaseId?: string;
  allCriteria: GateCriterion[];
  existingSubtasks?: readonly AcceptanceCriterion[];
  gates?: readonly Gate[];
  phases?: readonly Phase[];
  project?: Project;
  projectId: string;
  projectMembers?: ProjectMember[];
  today: ISODay;
  users: User[];
  me?: string;
  onCancel(): void;
  onSave(label: string, c: Changes, done: (ok: boolean) => void): void;
  inline?: boolean;
}) {
  const projectGates = useMemo(
    () => (gates ?? []).filter((g) => g.projectId === projectId),
    [gates, projectId]
  );
  const phaseOptions = useMemo(() => {
    const gateByPhaseId = new Map(projectGates.filter((g) => g.phaseId).map((g) => [g.phaseId!, g]));
    return (phases ?? [])
      .filter((p) => p.projectId === projectId && gateByPhaseId.has(p.id))
      .sort((a, b) => (a.sequence ?? 99) - (b.sequence ?? 99) || a.name.localeCompare(b.name))
      .map((p) => ({ phase: p, gate: gateByPhaseId.get(p.id)! }));
  }, [phases, projectGates, projectId]);
  const initialGateId = item
    ? (item.gateId || gate?.id || "")
    : (phaseOptions.find((o) => o.phase.id === defaultPhaseId)?.gate.id
      ?? openPhases?.find((p) => p.phase.id === defaultPhaseId)?.gate.id
      ?? openPhases?.[0]?.gate.id
      ?? phaseOptions[0]?.gate.id
      ?? projectGates[0]?.id
      ?? "");
  const [selectedGateId, setSelectedGateId] = useState(initialGateId);
  const targetGate = projectGates.find((g) => g.id === selectedGateId)
    ?? (item ? gate : undefined)
    ?? openPhases?.[0]?.gate
    ?? projectGates[0];
  const projectGateIds = useMemo(() => new Set(projectGates.map((g) => g.id)), [projectGates]);
  const existingInProject = useMemo(
    () => (projectGateIds.size > 0
      ? allCriteria.filter((c) => projectGateIds.has(c.gateId))
      : targetGate ? allCriteria.filter((c) => c.gateId === targetGate.id) : []),
    [allCriteria, projectGateIds, targetGate]
  );
  const autoCode = useMemo(() => {
    if (item) return item.code;
    return nextWorkplanCode(project, existingInProject);
  }, [item, existingInProject, project]);

  const [name, setName] = useState(item?.name ?? "");
  const [deliverableStatus, setDeliverableStatus] = useState<number>(() =>
    item ? deliverableStatusOf(item) : DeliverableStatus.Open
  );
  const [assignee, setAssignee] = useState(item?.assignee ?? "");
  const [due, setDue] = useState(item?.due ?? "");
  const [budgetLine, setBudgetLine] = useState<number | undefined>(item?.budgetLine);
  const [buildRoute, setBuildRoute] = useState<number | undefined>(item?.buildRoute);
  const [targetFy, setTargetFy] = useState<number | undefined>(item?.targetFy);
  const [estimateRaw, setEstimateRaw] = useState(item?.estimate !== undefined ? String(item.estimate) : "");
  const [notes, setNotes] = useState(item?.description ?? "");
  const [draftSubtasks, setDraftSubtasks] = useState<string[]>([]);
  const [subtaskDraft, setSubtaskDraft] = useState("");
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useReturnFocus();

  const addDraftSubtask = () => {
    const trimmed = subtaskDraft.trim();
    if (!trimmed) return;
    setDraftSubtasks((prev) => [...prev, trimmed]);
    setSubtaskDraft("");
  };

  const ownerOptions = useMemo(
    () => (projectMembers ? teamUsers({ projectMembers }, users, projectId) : users),
    [projectMembers, users, projectId]
  );
  const fyChoices = fiscalYearChoices(today, targetFy ?? 2026);

  const trimmedEst = estimateRaw.trim();
  const parsedEst = trimmedEst ? Number(trimmedEst.replace(/[$,\s]/g, "")) : undefined;
  const badEstimate = trimmedEst !== "" && (!Number.isFinite(parsedEst) || (parsedEst as number) < 0);
  const description = notes.trim() || undefined;

  const trimmedSubDraft = subtaskDraft.trim();
  const pendingSubtasks = useMemo(
    () => (trimmedSubDraft ? [...draftSubtasks, trimmedSubDraft] : draftSubtasks),
    [draftSubtasks, trimmedSubDraft]
  );

  const dirty = name !== (item?.name ?? "")
    || (!!item && !!selectedGateId && selectedGateId !== item.gateId)
    || deliverableStatus !== (item ? deliverableStatusOf(item) : DeliverableStatus.Open)
    || assignee !== (item?.assignee ?? "")
    || due !== (item?.due ?? "")
    || budgetLine !== item?.budgetLine
    || buildRoute !== item?.buildRoute
    || targetFy !== item?.targetFy
    || estimateRaw !== (item?.estimate !== undefined ? String(item.estimate) : "")
    || (description ?? "") !== (item?.description ?? "")
    || pendingSubtasks.length > 0;

  const out = useMemo(() => {
    if (!targetGate) return { ok: false as const, reason: "Add a phase to this project first." };
    if (badEstimate) return { ok: false as const, reason: "Estimate must be zero or positive." };
    const fields = {
      name,
      gateId: targetGate.id,
      deliverableStatus,
      due: (due || undefined) as ISODay | undefined,
      description,
      assignee: assignee.trim() || undefined,
      code: autoCode,
      budgetLine,
      buildRoute,
      estimate: parsedEst,
      targetFy
    };
    const base = !item
      ? addDeliverable(targetGate, existingInProject, fields, tempId)
      : updateDeliverable(item, existingInProject, fields);
    if (!base.ok || pendingSubtasks.length === 0) return base;
    const parentDeliverable = !item
      ? (base.creates[0]?.record as unknown as GateCriterion | undefined)
      : item;
    if (!parentDeliverable) return base;
    const runningSubs: AcceptanceCriterion[] = [...(existingSubtasks ?? [])];
    const subCreates: typeof base.creates = [];
    for (const subName of pendingSubtasks) {
      const subOut = addSubtask(parentDeliverable, runningSubs, { name: subName }, tempId);
      if (!subOut.ok) return subOut;
      for (const c of subOut.creates) {
        subCreates.push(c);
        runningSubs.push(c.record as unknown as AcceptanceCriterion);
      }
    }
    return { ...base, creates: [...base.creates, ...subCreates] };
  }, [targetGate, badEstimate, deliverableStatus, due, description, assignee, autoCode, budgetLine, buildRoute, parsedEst, targetFy, item, existingInProject, name, pendingSubtasks, existingSubtasks]);

  return (
    <FormModal
      title={item ? "Edit scope" : "New scope"}
      inline={inline}
      onCancel={onCancel}
      dirty={dirty}
      busy={saving}
      actions={<Button appearance="primary" type="submit" disabled={saving || !targetGate}>{item ? "Save" : "Add"}</Button>}
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!out.ok || !targetGate) return;
        if (!out.patches.length && !out.creates.length) { onCancel(); return; }
        setSaving(true);
        setFailed(false);
        onSave(item ? "Scope saved" : "Scope added", out, (ok) => { setSaving(false); if (!ok) setFailed(true); });
      }}
    >
      <Field label="Scope" required>
        <Input value={name} onChange={(_, d) => setName(d.value)} autoFocus />
      </Field>
      {phaseOptions.length > 0 && (
        <Field label="Phase">
          <Dropdown
            value={phaseOptions.find((o) => o.gate.id === selectedGateId)?.phase.name ?? ""}
            selectedOptions={selectedGateId ? [selectedGateId] : []}
            onOptionSelect={(_, d) => d.optionValue && setSelectedGateId(d.optionValue)}
          >
            {phaseOptions.map((o) => (
              <Option key={o.gate.id} value={o.gate.id} text={o.phase.name}>{o.phase.name}</Option>
            ))}
          </Dropdown>
        </Field>
      )}
      <div className="gp-two">
        <Field label="Status">
          <Dropdown
            value={DELIVERABLE_STATUS_LABEL[deliverableStatus] ?? "Open"}
            selectedOptions={[String(deliverableStatus)]}
            onOptionSelect={(_, d) => d.optionValue && setDeliverableStatus(Number(d.optionValue))}
          >
            {DELIVERABLE_STATUS_ORDER.map((v) => (
              <Option key={v} value={String(v)} text={DELIVERABLE_STATUS_LABEL[v]}>{DELIVERABLE_STATUS_LABEL[v]}</Option>
            ))}
          </Dropdown>
        </Field>
        <Field label="Build plan (if applicable)">
          <Dropdown
            value={buildRoute !== undefined ? (BUILD_ROUTE_LABEL[buildRoute] ?? "") : ""}
            placeholder="None"
            selectedOptions={buildRoute !== undefined ? [String(buildRoute)] : [""]}
            onOptionSelect={(_, d) => setBuildRoute(d.optionValue ? Number(d.optionValue) : undefined)}
          >
            <Option value="">None</Option>
            {BUILD_ROUTE_ORDER.map((v) => <Option key={v} value={String(v)} text={BUILD_ROUTE_LABEL[v]}>{BUILD_ROUTE_LABEL[v]}</Option>)}
          </Dropdown>
        </Field>
      </div>
      <div className="gp-two">
        <AssigneeField users={ownerOptions} me={me} value={assignee} onChange={setAssignee} label="Owner" required={false} />
        <Field label="Target delivery date">
          <Input type="date" value={due} onChange={(_, d) => setDue(d.value)} />
        </Field>
      </div>
      <div className="gp-form-sec">
        <div className="gp-form-sec-title" role="heading" aria-level={inline ? 4 : 3}>Details</div>
        <div className="gp-two">
          <Field label="Category">
            <Dropdown
              value={budgetLine !== undefined ? (BUDGET_LINE_LABEL[budgetLine] ?? "") : ""}
              placeholder="None"
              selectedOptions={budgetLine !== undefined ? [String(budgetLine)] : [""]}
              onOptionSelect={(_, d) => setBudgetLine(d.optionValue ? Number(d.optionValue) : undefined)}
            >
              <Option value="">None</Option>
              {BUDGET_LINE_ORDER.map((v) => <Option key={v} value={String(v)} text={BUDGET_LINE_LABEL[v]}>{BUDGET_LINE_LABEL[v]}</Option>)}
            </Dropdown>
          </Field>
          <Field label="FY">
            <Dropdown
              value={targetFy !== undefined ? fiscalLabel(targetFy) : ""}
              placeholder="None"
              selectedOptions={targetFy !== undefined ? [String(targetFy)] : [""]}
              onOptionSelect={(_, d) => setTargetFy(d.optionValue ? Number(d.optionValue) : undefined)}
            >
              <Option value="">None</Option>
              {fyChoices.map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
            </Dropdown>
          </Field>
        </div>
        <Field
          label="Estimate"
          validationState={badEstimate ? "warning" : undefined}
          validationMessage={badEstimate ? "Enter a valid amount" : undefined}
        >
          <Input inputMode="decimal" contentBefore="$" value={estimateRaw} onChange={(_, d) => setEstimateRaw(d.value)} />
        </Field>
      </div>
      <Field label="Notes">
        <RichTextEditor
          value={notes}
          onChange={setNotes}
          minRows={6}
          placeholder="Notes, deliverables, constraints, or vendor context…"
          ariaLabel="Notes"
        />
      </Field>
      <div className="gp-form-sec">
        <div className="gp-form-sec-title" role="heading" aria-level={inline ? 4 : 3}>Subtasks</div>
        {(existingSubtasks?.length ?? 0) > 0 && (
          <ul className="gp-form-subtask-list" aria-label="Existing subtasks">
            {existingSubtasks!.map((s) => (
              <li key={s.id} className={"gp-form-subtask-item is-existing" + (s.status === CheckStatus.Met ? " is-done" : "")}>
                <span className="gp-form-subtask-title">{s.name}</span>
              </li>
            ))}
          </ul>
        )}
        {draftSubtasks.length > 0 && (
          <ul className="gp-form-subtask-list" aria-label="New subtasks">
            {draftSubtasks.map((s, idx) => (
              <li key={`${idx}-${s}`} className="gp-form-subtask-item">
                <span className="gp-form-subtask-title">{s}</span>
                <Button
                  type="button"
                  size="small"
                  appearance="subtle"
                  icon={<Dismiss16Regular />}
                  aria-label={`Remove ${s}`}
                  onClick={() => setDraftSubtasks((prev) => prev.filter((_, i) => i !== idx))}
                />
              </li>
            ))}
          </ul>
        )}
        <div className="gp-form-subtask-add">
          <Input
            value={subtaskDraft}
            placeholder="Add subtask…"
            aria-label="New subtask"
            onChange={(_, d) => setSubtaskDraft(d.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addDraftSubtask();
              }
            }}
          />
          <Button
            type="button"
            size="small"
            appearance="secondary"
            icon={<Add16Regular />}
            disabled={!subtaskDraft.trim()}
            onClick={addDraftSubtask}
          >
            Add
          </Button>
        </div>
      </div>
      {!out.ok && tried && !saving && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      {failed && <MessageBar intent="error"><MessageBarBody>Not saved — your entries are still here. Try again.</MessageBarBody></MessageBar>}
    </FormModal>
  );
}
