/** Record a gate decision. The rules (stageGate.recordDecision) explain a refusal before anything is saved. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, MessageBar,
  MessageBarBody, Radio, RadioGroup, Textarea
} from "@fluentui/react-components";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { DECISION_LABEL, GateDecisionValue } from "../domain/choices.ts";
import { recordDecision, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";
import { useReturnFocus } from "./bits.tsx";

const HELP: Record<number, string> = {
  [GateDecisionValue.Approved]: "Every criterion is met or waived. The next phase starts.",
  [GateDecisionValue.Conditional]: "Proceed while named conditions are met. The next phase starts.",
  [GateDecisionValue.Hold]: "Not yet. The gate stays open and the next phase stays locked.",
  [GateDecisionValue.Recycle]: "The phase repeats its work and returns to this gate."
};

export function DecisionDialog({ plan, programme, today, defaultBy, onCancel, onSubmit }: {
  plan: PhasePlan; programme: Programme; today: ISODay; defaultBy: string;
  onCancel(): void; onSubmit(outcome: Outcome & { ok: true }): void;
}) {
  const a = plan.assessment!;
  const [decision, setDecision] = useState<number>(a.blockers.length ? GateDecisionValue.Conditional : GateDecisionValue.Approved);
  const [date, setDate] = useState<ISODay>(today);
  const [by, setBy] = useState(defaultBy);
  const [rationale, setRationale] = useState("");
  const [tried, setTried] = useState(false);
  useReturnFocus(); // closing the dialog returns focus to the gate that opened it
  const outcome = useMemo(() => recordDecision(plan, programme, { decision, date, by, rationale }, () => `new-${Date.now().toString(36)}`),
    [plan, programme, decision, date, by, rationale]);
  const g = plan.gate!;
  const needsWhy = decision !== GateDecisionValue.Approved;
  // Missing fields are said on the field itself; everything else the rules refuse is said under the form.
  const missingWhy = needsWhy && !rationale.trim();
  const missingBy = !by.trim();
  const whyRef = useRef<HTMLTextAreaElement>(null);
  const byRef = useRef<HTMLInputElement>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (outcome.ok) return onSubmit(outcome);
    // The button stays enabled so a refusal can explain itself: take the user to what needs fixing.
    if (missingBy) byRef.current?.focus();
    else if (missingWhy) whyRef.current?.focus();
  };
  const ruleRefusal = !outcome.ok && !missingWhy && !missingBy;
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form noValidate onSubmit={submit}>
          <DialogBody>
            <DialogTitle>Record decision · {g.label} {g.name}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-muted">{a.total ? `${a.met + a.waived} of ${a.total} criteria met or waived.` : "No exit criteria recorded."} {a.blockers.length ? `Open: ${a.blockers.map((b) => b.name).join("; ")}.` : ""}</p>
              <Field label="Decision" required>
                <RadioGroup value={String(decision)} onChange={(_, d) => setDecision(Number(d.value))}>
                  {[GateDecisionValue.Approved, GateDecisionValue.Conditional, GateDecisionValue.Hold, GateDecisionValue.Recycle].map((v) => (
                    <Radio key={v} value={String(v)} label={<span><b>{DECISION_LABEL[v]}</b><span className="gp-radio-help">{HELP[v]}</span></span>} />
                  ))}
                </RadioGroup>
              </Field>
              <div className="gp-two">
                <Field label="Decision date" required><Input type="date" value={date} onChange={(_, d) => setDate(d.value)} /></Field>
                <Field label="Decided by" required validationMessage={tried && missingBy ? "Record who made the decision." : undefined}>
                  <Input ref={byRef} value={by} onChange={(_, d) => setBy(d.value)} placeholder="Exhibitions committee" />
                </Field>
              </div>
              <Field label={needsWhy ? "Rationale and conditions" : "Notes"} required={needsWhy}
                validationMessage={tried && missingWhy ? `A ${DECISION_LABEL[decision].toLowerCase()} needs a rationale on the record.` : undefined}
                hint={needsWhy ? "Kept on the decision trail. Name the conditions, owner and date." : undefined}>
                <Textarea ref={whyRef} value={rationale} onChange={(_, d) => setRationale(d.value)} resize="vertical" rows={3} />
              </Field>
              {outcome.ok ? (
                <MessageBar intent="info" layout="multiline"><MessageBarBody>{outcome.summary.join(" ")}</MessageBarBody></MessageBar>
              ) : ruleRefusal && (tried || (decision === GateDecisionValue.Approved && a.blockers.length > 0)) && (
                <MessageBar intent="warning" layout="multiline"><MessageBarBody>{outcome.reason}</MessageBarBody></MessageBar>
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Record decision</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
