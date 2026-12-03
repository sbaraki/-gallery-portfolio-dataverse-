/** Unified Stage inspector body (Phase + closing Gate in one calm, distilled view).
 *  Compact status strip, crisp 2–3 cell metadata bar, requirements, phase milestones, and decisions trail.
 *  Routine edits swap in-place inside the docked rail; Close gate stays a single-layer centered decision dialog. */
import { Button, Tooltip } from "@fluentui/react-components";
import { Edit16Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useEffect, useRef, useState } from "react";
import { CommentTarget, DECIDED_LABEL, GateDecisionValue, RecordStatus } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { gateMarkDay, gateTiming, gateUnlocks, sortCriteria, sortDecisions, type GateAssessment } from "../domain/stageGate.ts";
import { gateTitle } from "./bits.tsx";
import { CommentThread } from "./CommentThread.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { DetailsProps } from "./Details.tsx";
import { findPlan } from "./Details.tsx";
import { Milestones, runner } from "./PlanTab.tsx";
import { Requirements } from "./Requirements.tsx";
import { StageEditForm } from "./setupForms.tsx";

/** Gentle two-note chime when the final requirement on a gate is completed. */
function playToneSequence(freqs: number[], step = 0.09, gainPeak = 0.055) {
  try {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const now = ctx.currentTime;
    freqs.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * step);
      gain.gain.setValueAtTime(0.0001, now + i * step);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + i * step + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * step + 0.38);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * step);
      osc.stop(now + i * step + 0.4);
    });
    setTimeout(() => { ctx.close().catch(() => {}); }, Math.round((freqs.length * step + 0.5) * 1000));
  } catch { /* audio blocked or unsupported */ }
}

const playGateReadyChime = () => playToneSequence([523.25, 783.99], 0.09, 0.055);
const playGatePassedFanfare = () => playToneSequence([523.25, 659.25, 783.99, 1046.5], 0.085, 0.06);

export function GatePanel({ ctx, ix, programmes, selection, today, canEdit, onSelect, onDecide }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const found = selection.type === "gate"
    ? findPlan(programmes, (pl) => pl.gate?.id === selection.id)
    : findPlan(programmes, (pl) => pl.phase.id === selection.id);
  const g = found?.plan.gate;
  const a = found?.plan.assessment;
  const allComplete = !!a && a.total > 0 && a.met + a.waived === a.total && !a.open;
  const isPassed = !!a?.open;
  const prevRef = useRef<{ id?: string; complete: boolean; passed: boolean }>({ id: g?.id, complete: allComplete, passed: isPassed });
  useEffect(() => {
    if (prevRef.current.id !== g?.id) {
      prevRef.current = { id: g?.id, complete: allComplete, passed: isPassed };
      return;
    }
    if (!prevRef.current.passed && isPassed) playGatePassedFanfare();
    else if (!prevRef.current.complete && allComplete) playGateReadyChime();
    prevRef.current = { id: g?.id, complete: allComplete, passed: isPassed };
  }, [g?.id, allComplete, isPassed]);

  if (!found || !g || !a) return <p className="gp-muted">Stage not found.</p>;
  const { plan, programme } = found;

  if (editing) {
    return <StageEditForm ctx={ctx} plan={plan} inline onCancel={() => setEditing(false)} />;
  }

  const criteria = sortCriteria(ix.criteriaByGate.get(g.id) ?? []);
  const trail = sortDecisions(ix.decisionsByGate.get(g.id) ?? []);
  const t = gateTiming(plan, today, programme)!;
  const unlock = gateUnlocks(plan, programme);
  const decided = a.open || a.state === "failed";
  const run = runner(ctx);
  const milestones = plan.milestones;
  const msDone = milestones.filter((m) => m.done).length;
  const showMilestones = milestones.length > 0 || (canEdit && plan.phase.status !== RecordStatus.Complete);
  const conditionsMet = a.state === "conditional" && a.total > 0 && !a.blockers.length;
  const reason = (a.state === "hold" || a.state === "failed" || a.state === "conditional") && !conditionsMet
    ? trail[0]?.rationale?.trim() || undefined
    : undefined;
  const phaseEnd = gateMarkDay(plan) !== plan.gateForecast ? plan.workEnd ?? plan.forecastEnd : plan.forecastEnd;

  return (
    <div className={"gp-details gp-gate" + (canEdit ? " has-foot" : "")}>
      <StageStrip a={a} when={a.state === "hold" ? t.short : t.phrase} locked={plan.locked ? gateTitle(plan.waitsOn) : undefined} reason={reason} />

      <dl className="gp-meta-grid">
        <div>
          <dt>Dates</dt>
          <dd>
            {fmtRange(plan.forecastStart, phaseEnd)}
            {plan.slip > 0 && <span className="gp-rel is-overdue"> +{plan.slip}d</span>}
            {plan.fastTracked && <span className="gp-pill is-warn" style={{ marginLeft: 6 }}>Fast-tracked</span>}
          </dd>
        </div>
        {g.forum && (
          <div>
            <dt>Approver</dt>
            <dd>{g.forum}</dd>
          </div>
        )}
        {unlock && (
          <div>
            <dt>Next</dt>
            <dd>
              {unlock.kind === "phase"
                ? <button type="button" className="gp-link-btn" onClick={() => onSelect(unlock.plan.gate ? { type: "gate", id: unlock.plan.gate.id } : { type: "phase", id: unlock.plan.phase.id })}>{unlock.plan.phase.name}</button>
                : <>Opens {fmtDay(unlock.date, true)}</>}
            </dd>
          </div>
        )}
      </dl>

      <section className="gp-sec gp-gate-req" aria-labelledby="gp-sec-req">
        <h3 id="gp-sec-req">
          Requirements
          {a.notMet > 0 && <span className="gp-count is-bad">{a.notMet} not met</span>}
        </h3>
        {g.criteriaNote && !criteria.length && <p className="gp-muted gp-small">{g.criteriaNote}</p>}
        <Requirements ctx={ctx} gate={g} criteria={criteria} admin={canEdit} decided={decided} run={run} reorder={false} />
      </section>

      {showMilestones && (
        <section className="gp-sec gp-sec-rule" aria-labelledby="gp-sec-ms">
          <h3 id="gp-sec-ms">
            Milestones
            {milestones.length > 0 && <span className="gp-count">{msDone}/{milestones.length}</span>}
          </h3>
          <Milestones ctx={ctx} phase={plan.phase} gate={g} list={milestones.map((x) => x.milestone)} admin={canEdit} run={run} />
        </section>
      )}

      {trail.length > 0 && (
        <section className="gp-sec gp-sec-rule" aria-labelledby="gp-sec-dec">
          <h3 id="gp-sec-dec">Decisions</h3>
          <ol className="gp-trail gp-trail-pills">
            {trail.map((d, i) => (
              <li key={d.id}>
                <span className="gp-trail-head">
                  <span className={"gp-pill " + decisionPill(d.decision)}>{DECIDED_LABEL[d.decision ?? 0] ?? "Decision"}</span>
                  <span className="gp-muted">{fmtDay(d.date, true)}{d.by ? ` · ${d.by}` : ""}</span>
                </span>
                {d.rationale && !(i === 0 && reason) && <span className="gp-trail-why">{d.rationale}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="gp-sec gp-sec-rule" aria-label="Comments">
        <CommentThread ctx={ctx} targetType={CommentTarget.Gate} targetId={g.id} projectId={g.projectId} heading="Comments" />
      </section>

      {canEdit && (
        <div className="gp-panel-foot">
          {plan.locked ? (
            <Tooltip content={`Locked — waits on ${gateTitle(plan.waitsOn)}`} relationship="description">
              <Button appearance="primary" disabledFocusable onClick={(e) => e.preventDefault()}>
                {a.open ? "Change decision" : "Close gate"}
              </Button>
            </Tooltip>
          ) : (
            <Button appearance="primary" onClick={() => onDecide(plan, programme)}>
              {a.open ? "Change decision" : "Close gate"}
            </Button>
          )}
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit</Button>
        </div>
      )}
    </div>
  );
}

/** Pill colour for a recorded decision: passed, passed with conditions, on hold / sent back. */
const decisionPill = (d?: number) => d === GateDecisionValue.Approved ? "is-ok" : d === GateDecisionValue.Conditional ? "is-warn"
  : d === GateDecisionValue.Hold || d === GateDecisionValue.Recycle ? "is-bad" : "is-neutral";

/** Compact status strip for the docked 440px inspector: 20px mark, concise state + timing, inline count, sleek progress bar. */
function StageStrip({ a, when, locked, reason }: { a: GateAssessment; when: string; locked?: string; reason?: string }) {
  const done = a.met + a.waived;
  const joy = a.total > 0 && done === a.total && !a.open;
  const passedJoy = a.state === "passed";
  return (
    <div className={"gp-stage-strip is-" + a.state + (joy ? " is-joy" : "") + (passedJoy ? " is-passed-joy" : "")}>
      <div className="gp-stage-strip-row">
        <GateMark state={a.state} readiness={a.readiness} size={20} />
        <span className="gp-stage-strip-state">{GATE_STATE_LABEL[a.state]}</span>
        {when && <span className="gp-stage-strip-when">{when}</span>}
        {a.total > 0 && (
          <span className="gp-stage-strip-count" aria-label={`${done} of ${a.total} complete`}>
            {done}/{a.total}
          </span>
        )}
      </div>
      {a.total > 0 && <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} className="gp-stage-strip-bar" />}
      {reason && <p className="gp-stage-strip-note">{reason}</p>}
      {locked && <p className="gp-summary-lock"><LockClosed16Regular aria-hidden="true" /> Waits on {locked}</p>}
    </div>
  );
}
