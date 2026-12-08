/** Record a gate decision. The rules (stageGate.recordDecision) explain a refusal before anything is saved. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, MessageBar,
  MessageBarBody, Radio, RadioGroup, Textarea
} from "@fluentui/react-components";
import { useEffect, useMemo, useId, useRef, useState, type FormEvent } from "react";
import { DECISION_LABEL, GateDecisionValue } from "../domain/choices.ts";
import { isISODay } from "../domain/dates.ts";
import { recordDecision, type GateState, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";
import { gateTitle, useReturnFocus } from "./bits.tsx";
import { CriteriaBar, GATE_STATE_LABEL, GateMark } from "./GateMark.tsx";

/** The four decisions, each with the state its gate takes once recorded. */
const DECISIONS: [number, GateState][] = [
  [GateDecisionValue.Approved, "passed"], [GateDecisionValue.Conditional, "conditional"],
  [GateDecisionValue.Hold, "hold"], [GateDecisionValue.Recycle, "failed"]
];

export function DecisionDialog({ plan, programme, today, defaultBy, suggestions, inline, onCancel, onSubmit }: {
  plan: PhasePlan; programme: Programme; today: ISODay; defaultBy: string;
  /** Known deciders for the datalist — the directory's names and the forums gates name. Typing stays free:
   *  deciders are committees too, and a suggestion is only ever a suggestion. */
  suggestions?: string[];
  inline?: boolean;
  onCancel(): void; onSubmit(outcome: Outcome & { ok: true }): void;
}) {
  const a = plan.assessment!;
  const changing = a.open || a.state === "hold" || a.state === "failed";
  // With criteria still open or when changing an existing decision, there is no safe default: the committee chooses.
  const [decision, setDecision] = useState<number | undefined>(a.blockers.length || changing ? undefined : GateDecisionValue.Approved);
  const [date, setDate] = useState<ISODay>(today);
  const [by, setBy] = useState(defaultBy);
  const [rationale, setRationale] = useState("");
  const [tried, setTried] = useState(false);
  useReturnFocus(); // closing the dialog returns focus to the gate that opened it
  const newId = () => `new-${Date.now().toString(36)}`;
  const outcome = useMemo(() => decision === undefined ? undefined : recordDecision(plan, programme, { decision, date, by, rationale, today }, newId),
    [plan, programme, decision, date, by, rationale, today]);
  // The consequence preview never waits for the paperwork: it is worked out for the chosen decision as if the
  // decider and rationale were filled in. Only what the rules refuse (open criteria, a locked gate) replaces it.
  const preview = useMemo(() => decision === undefined ? undefined
    : recordDecision(plan, programme, { decision, date, by: by.trim() || "—", rationale: rationale.trim() || "—", today }, newId),
  [plan, programme, decision, date, by, rationale, today]);
  const g = plan.gate!;
  const needsWhy = decision !== undefined && decision !== GateDecisionValue.Approved;
  // Missing fields are said on the field itself; what the rules refuse is said under the form.
  const missingDecision = decision === undefined;
  const dateError = !isISODay(date) ? "Required" : date > today ? "Can't be in the future" : undefined;
  const missingWhy = needsWhy && !rationale.trim();
  const missingBy = !by.trim();
  const blocked = !!preview && !preview.ok && !dateError;
  const formRef = useRef<HTMLFormElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const whyRef = useRef<HTMLTextAreaElement>(null);
  const byRef = useRef<HTMLInputElement>(null);
  const byList = useId();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (outcome?.ok) return onSubmit(outcome);
    if (missingDecision) formRef.current?.querySelector<HTMLInputElement>('input[type="radio"]')?.focus();
    else if (dateError) dateRef.current?.focus();
    else if (missingBy) byRef.current?.focus();
    else if (missingWhy) whyRef.current?.focus();
  };
  useEffect(() => {
    if (!inline) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("[role=listbox], [role=menu], [role=alertdialog]")) return;
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [inline, onCancel]);

  const body = (
    <>
      <div className="gp-dialog-sub gp-dialog-crit">
        {a.total > 0 && <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} />}
        <span>
          {a.total ? `${a.met + a.waived} of ${a.total} complete` : "No requirements"}
          {a.blockers.length > 0 && <> · <b className="gp-dialog-open">{a.blockers.length} open</b></>}
          {changing && <> · Currently {GATE_STATE_LABEL[a.state].toLowerCase()}</>}
        </span>
      </div>
      <Field label="Decision" required validationMessage={tried && missingDecision ? "Required" : undefined}>
        <RadioGroup className="gp-dtiles" value={decision === undefined ? "" : String(decision)} onChange={(_, d) => setDecision(Number(d.value))}>
          {DECISIONS.map(([v, state]) => (
            <Radio key={v} value={String(v)} className={"gp-dtile is-" + state}
              label={<span className="gp-dtile-label"><GateMark state={state} size={18} />{DECISION_LABEL[v]}</span>} />
          ))}
        </RadioGroup>
      </Field>
      <div className="gp-two">
        <Field label="Date" required validationMessage={tried && dateError ? dateError : undefined}>
          <Input ref={dateRef} type="date" value={date} max={today} onChange={(_, d) => setDate(d.value)} />
        </Field>
        <Field label="Decided by" required validationMessage={tried && missingBy ? "Required" : undefined}>
          <Input ref={byRef} value={by} list={byList} onChange={(_, d) => setBy(d.value)} />
          <datalist id={byList}>
            {suggestions?.map((s) => <option key={s} value={s} />)}
          </datalist>
        </Field>
      </div>
      {decision !== undefined && (
        <Field label={needsWhy ? "Reason" : "Notes"} required={needsWhy}
          validationMessage={tried && missingWhy ? "Required" : undefined}>
          {needsWhy
            ? <Textarea ref={whyRef} value={rationale} onChange={(_, d) => setRationale(d.value)} resize="vertical" rows={3} />
            : <Input value={rationale} onChange={(_, d) => setRationale(d.value)} />}
        </Field>
      )}
      {preview && (preview.ok ? (
        <MessageBar intent="info" layout="multiline"><MessageBarBody>{preview.summary.join(" ")}</MessageBarBody></MessageBar>
      ) : (
        <MessageBar intent="warning" layout="multiline"><MessageBarBody>{preview.reason}</MessageBarBody></MessageBar>
      ))}
    </>
  );

  if (inline) {
    return (
      <form className="gp-inline-form" noValidate onSubmit={submit} ref={formRef}>
        <div className="gp-inline-form-head">
          <h3 className="gp-inline-form-title">{changing ? "Update gate decision" : "Record gate decision"}</h3>
          <span className="gp-inline-form-kicker">{gateTitle(g)} · {programme.project.name}</span>
        </div>
        <div className="gp-inline-form-body gp-dialog-body">{body}</div>
        <div className="gp-panel-foot gp-inline-form-foot">
          <Button appearance="primary" type="submit" disabled={blocked}>{changing ? "Update decision" : "Close gate"}</Button>
          <Button onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    );
  }

  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form noValidate onSubmit={submit} ref={formRef}>
          <DialogBody>
            <DialogTitle>{gateTitle(g)} · {programme.project.name}</DialogTitle>
            <DialogContent className="gp-dialog-body">{body}</DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={blocked}>{changing ? "Update decision" : "Close gate"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
