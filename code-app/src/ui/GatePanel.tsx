/** Unified Stage inspector body (Phase + closing Gate in one calm, distilled view).
 *  Compact status strip, the decisions trail, and the record-decision action. Gates are independent
 *  management decisions: Scope items and subtasks live in the project workspace, not on the gate. */
import { Button } from "@fluentui/react-components";
import { Edit16Regular } from "@fluentui/react-icons";
import { useState } from "react";
import { DECIDED_LABEL, GateDecisionValue } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { gateTiming, sortDecisions, type GateAssessment } from "../domain/stageGate.ts";
import { ShowAll, useShowAll } from "./bits.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { DetailsProps } from "./Details.tsx";
import { findPlan } from "./Details.tsx";
import { StageEditForm } from "./setupForms.tsx";

export function GatePanel({ ctx, ix, programmes, selection, today, canEdit, onDecide }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  // Progressive disclosure: the trail shows the latest decision; the rest expand on demand.
  const [showAllDecisions, showAllDecisionsFn] = useShowAll(selection.id);
  const found = selection.type === "gate"
    ? findPlan(programmes, (pl) => pl.gate?.id === selection.id)
    : findPlan(programmes, (pl) => pl.phase.id === selection.id);
  const g = found?.plan.gate;
  const a = found?.plan.assessment;

  if (!found || !g || !a) return <p className="gp-muted">Phase not found.</p>;
  const { plan, programme } = found;

  if (editing) {
    return <StageEditForm ctx={ctx} plan={plan} onCancel={() => setEditing(false)} />;
  }

  const canSchedule = ctx.can("customizer");
  const trail = sortDecisions(ix.decisionsByGate.get(g.id) ?? []);
  const t = gateTiming(plan, today, programme)!;
  const reason = (a.state === "hold" || a.state === "failed" || a.state === "conditional")
    ? trail[0]?.rationale?.trim() || undefined
    : undefined;

  return (
    <div className={"gp-details gp-gate" + (canEdit ? " has-foot" : "")}>
      <StageStrip a={a} when={a.state === "hold" ? t.short : t.phrase} reason={reason} />

      <section className="gp-sec" aria-labelledby="gp-sec-dec">
        <h3 id="gp-sec-dec">Decisions</h3>
        {trail.length > 0 ? (
          <>
            <ol className="gp-trail gp-trail-pills">
              {(showAllDecisions ? trail : trail.slice(0, 1)).map((d, i) => (
                <li key={d.id}>
                  <span className="gp-trail-head">
                    <span className={"gp-pill " + decisionPill(d.decision)}>{DECIDED_LABEL[d.decision ?? 0] ?? "Decision"}</span>
                    <span className="gp-muted">{fmtDay(d.date, true)}{d.by ? ` · ${d.by}` : ""}</span>
                  </span>
                  {d.rationale && !(i === 0 && reason) && <span className="gp-trail-why">{d.rationale}</span>}
                </li>
              ))}
            </ol>
            <ShowAll more={trail.length - 1} total={trail.length} onShow={showAllDecisionsFn} />
          </>
        ) : (
          <p className="gp-muted">No decision recorded yet.</p>
        )}
      </section>

      {canEdit && (
        <div className="gp-panel-foot">
          <Button appearance="primary" onClick={() => onDecide(plan, programme)}>
            {a.open ? "Change decision" : "Record decision"}
          </Button>
          {canSchedule && <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit</Button>}
        </div>
      )}
    </div>
  );
}

/** Pill colour for a recorded decision: passed, passed with conditions, on hold / sent back. */
const decisionPill = (d?: number) => d === GateDecisionValue.Approved ? "is-ok" : d === GateDecisionValue.Conditional ? "is-warn"
  : d === GateDecisionValue.Hold || d === GateDecisionValue.Recycle ? "is-bad" : "is-neutral";

/** Compact status strip for the docked inspector: 20px mark, concise state + timing, rationale when relevant. */
function StageStrip({ a, when, reason }: { a: GateAssessment; when: string; reason?: string }) {
  const passedJoy = a.state === "passed";
  return (
    <div className={"gp-stage-strip is-" + a.state + (passedJoy ? " is-passed-joy" : "")}>
      <div className="gp-stage-strip-row">
        <GateMark state={a.state} size={20} />
        <span className="gp-stage-strip-state">{GATE_STATE_LABEL[a.state]}</span>
        {when && <span className="gp-stage-strip-when">{when}</span>}
      </div>
      {reason && <p className="gp-stage-strip-note">{reason}</p>}
    </div>
  );
}
