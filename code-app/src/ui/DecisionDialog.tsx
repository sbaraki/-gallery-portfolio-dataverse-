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
  // With criteria still open there is no safe default: the committee chooses, the dialog doesn't nudge.
  const [decision, setDecision] = useState<number | undefined>(a.blockers.length ? undefined : GateDecisionValue.Approved);
  const [date, setDate] = useState<ISODay>(today);
  const [by, setBy] = useState(defaultBy);
  const [rationale, setRationale] = useState("");
  const [tried, setTried] = useState(false);
  useReturnFocus(); // closing the dialog returns focus to the gate that opened it
  const newId = () => `new-${Date.now().toString(36)}`;
  const outcome = useMemo(() => decision === undefined ? undefined : recordDecision(plan, programme, { decision, date, by, rationale }, newId),
    [plan, programme, decision, date, by, rationale]);
  // The consequence preview never waits for the paperwork: it is worked out for the chosen decision as if the
  // decider and rationale were filled in. Only what the rules refuse (open criteria, a locked gate) replaces it.
  const preview = useMemo(() => decision === undefined ? undefined
    : recordDecision(plan, programme, { decision, date, by: by.trim() || "—", rationale: rationale.trim() || "—" }, newId),
  [plan, programme, decision, date, by, rationale]);
  const g = plan.gate!;
  const needsWhy = decision !== undefined && decision !== GateDecisionValue.Approved;
  // Missing fields are said on the field itself; what the rules refuse is said under the form.
  const missingDecision = decision === undefined;
  const missingWhy = needsWhy && !rationale.trim();
  const missingBy = !by.trim();
  const formRef = useRef<HTMLFormElement>(null);
  const whyRef = useRef<HTMLTextAreaElement>(null);
  const byRef = useRef<HTMLInputElement>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (outcome?.ok) return onSubmit(outcome);
    // The button stays enabled so a refusal can explain itself: take the user to what needs fixing.
    if (missingDecision) formRef.current?.querySelector<HTMLInputElement>('input[type="radio"]')?.focus();
    else if (missingBy) byRef.current?.focus();
    else if (missingWhy) whyRef.current?.focus();
  };
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      {/* Pinned to the top: as the preview and messages change height the dialog grows downward, so the choices
          never move under the pointer. */}
      <DialogSurface className="gp-dialog gp-dialog-pinned">
        <form noValidate onSubmit={submit} ref={formRef}>
          <DialogBody>
            <DialogTitle>Record decision · {programme.project.name} · {g.label}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">{g.label} {g.name}. {a.total ? `${a.met + a.waived} of ${a.total} criteria met or waived.` : "No exit criteria recorded."} {a.blockers.length ? `Open: ${a.blockers.map((b) => b.name).join("; ")}.` : ""}</p>
              <Field label="Decision" required validationMessage={tried && missingDecision ? "Choose a decision." : undefined}>
                <RadioGroup value={decision === undefined ? "" : String(decision)} onChange={(_, d) => setDecision(Number(d.value))}>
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
                validationMessage={tried && missingWhy ? `A ${DECISION_LABEL[decision!].toLowerCase()} needs a rationale on the record.` : undefined}
                hint={needsWhy ? "Kept on the decision trail. Name the conditions, owner and date." : undefined}>
                <Textarea ref={whyRef} value={rationale} onChange={(_, d) => setRationale(d.value)} resize="vertical" rows={3} />
              </Field>
              {preview && (preview.ok ? (
                <MessageBar intent="info" layout="multiline"><MessageBarBody><b>If recorded:</b> {preview.summary.join(" ")}</MessageBarBody></MessageBar>
              ) : (
                <MessageBar intent="warning" layout="multiline"><MessageBarBody>{preview.reason}</MessageBarBody></MessageBar>
              ))}
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Record decision</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
