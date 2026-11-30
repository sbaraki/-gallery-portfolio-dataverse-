/** The gate modal's body. Across the top, the verdict band: where it stands (state, when, why, readiness). Below it,
 *  left: the requirements. Right: the facts (date,
 *  approver, the phase it closes, what it unlocks), the phase's milestones, and decisions. Close Gate stays at the foot.
 *  Rules: domain/stageGate.ts (state, timing), domain/requirements.ts (requirements). */
import { Button, Tooltip } from "@fluentui/react-components";
import { ArrowLeft16Regular, ArrowRight16Regular, Edit16Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useEffect, useRef, useState } from "react";
import { DECIDED_LABEL, GateDecisionValue, RecordStatus } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { gateMarkDay, gateTiming, gateUnlocks, sortCriteria, sortDecisions, type GateAssessment } from "../domain/stageGate.ts";
import { EssenceLine, gateTitle } from "./bits.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { DetailsProps } from "./Details.tsx";
import { findPlan } from "./Details.tsx";
import { Milestones, runner } from "./PlanTab.tsx";
import { Requirements } from "./Requirements.tsx";
import { GateForm } from "./setupForms.tsx";

/** Gentle two-note chime when the final deliverable on a gate is completed. */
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
  const found = findPlan(programmes, (pl) => pl.gate?.id === selection.id);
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
  if (!found || !g || !a) return <p className="gp-muted">Gate not found.</p>;
  const { plan, programme } = found;
  const criteria = sortCriteria(ix.criteriaByGate.get(g.id) ?? []);
  const trail = sortDecisions(ix.decisionsByGate.get(g.id) ?? []);
  const t = gateTiming(plan, today, programme)!;
  const unlock = gateUnlocks(plan, programme);
  const prevGate = [...programme.phases.slice(0, plan.index)].reverse().find((pl) => pl.gate)?.gate;
  const nextGate = programme.phases.slice(plan.index + 1).find((pl) => pl.gate)?.gate;
  const hasFoot = canEdit || !!prevGate || !!nextGate;
  const decided = a.open || a.state === "failed";
  const run = runner(ctx);
  const milestones = plan.milestones;
  const msDone = milestones.filter((m) => m.done).length;
  const showMilestones = milestones.length > 0 || (canEdit && plan.phase.status !== RecordStatus.Complete);
  // Why it's held, sent back or conditional: said once, in the summary (the trail's latest entry then omits it).
  // Once a conditional pass has nothing open, "Conditions met" leads instead, and the conditions stay on the trail.
  const conditionsMet = a.state === "conditional" && a.total > 0 && !a.blockers.length;
  const reason = (a.state === "hold" || a.state === "failed" || a.state === "conditional") && !conditionsMet ? trail[0]?.rationale?.trim() || undefined : undefined;

  return (
    <div className={"gp-details gp-gate" + (hasFoot ? " has-foot" : "")}>
      <GateSummary a={a} when={a.state === "hold" ? t.short : t.phrase} locked={plan.locked ? gateTitle(plan.waitsOn) : undefined} reason={reason} />

      <EssenceLine className="gp-gate-essence" items={[
        {
          label: t.dateLabel,
          value: <>{t.date ? fmtDay(t.date) : "Undated"}{t.note && <span className="gp-muted"> ({t.note})</span>}</>
        },
        { label: "Approver", value: g.forum },
        {
          label: "Closes",
          value: (
            <>
              <button type="button" className="gp-link-btn" onClick={() => onSelect({ type: "phase", id: plan.phase.id })}>{plan.phase.name}</button>
              <span className="gp-muted"> ({fmtRange(plan.forecastStart, gateMarkDay(plan) !== plan.gateForecast ? plan.workEnd ?? plan.forecastEnd : plan.forecastEnd)})</span>
            </>
          )
        },
        {
          label: "Unlocks",
          value: unlock?.kind === "phase"
            ? <button type="button" className="gp-link-btn" onClick={() => onSelect({ type: "phase", id: unlock.plan.phase.id })}>{unlock.plan.phase.name}</button>
            : unlock ? <>Opening {fmtDay(unlock.date)}</> : undefined
        }
      ]} />

      <section className="gp-sec gp-gate-req" aria-labelledby="gp-sec-req">
        <h3 id="gp-sec-req">
          Deliverables
          {a.total > 0 && (
            <span className="gp-count">
              {a.met + a.waived} of {a.total} complete{a.notMet ? ` · ${a.notMet} not met` : ""}
            </span>
          )}
        </h3>
        {g.criteriaNote && !criteria.length && <p className="gp-muted gp-small">{g.criteriaNote}</p>}
        <Requirements ctx={ctx} gate={g} criteria={criteria} admin={canEdit} decided={decided} run={run} reorder={false} />
      </section>

      {showMilestones && (
        <section className="gp-sec gp-sec-rule" aria-labelledby="gp-sec-ms">
          <h3 id="gp-sec-ms">Milestones {milestones.length > 0 && <span className="gp-count">{msDone} of {milestones.length} done</span>}</h3>
          <Milestones ctx={ctx} phase={plan.phase} gate={g} list={milestones.map((x) => x.milestone)} admin={canEdit} run={run} />
        </section>
      )}

      {/* The trail appears once there is one: an empty "Decisions" heading says nothing the Close Gate button doesn't. */}
      {trail.length > 0 && (
        <section className="gp-sec gp-sec-rule" aria-labelledby="gp-sec-dec">
          <h3 id="gp-sec-dec">Decisions</h3>
          <ol className="gp-trail gp-trail-pills">
            {trail.map((d, i) => (
              <li key={d.id}>
                <span className="gp-trail-head">
                  <span className={"gp-pill " + decisionPill(d.decision)}>{DECIDED_LABEL[d.decision ?? 0] ?? "Decision"}</span>
                  <span className="gp-muted">{fmtDay(d.date)}{d.by ? ` · ${d.by}` : ""}</span>
                </span>
                {d.rationale && !(i === 0 && reason) && <span className="gp-trail-why">{d.rationale}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}

      {hasFoot && (
        <div className="gp-panel-foot">
          {canEdit && (
            <>
              <Button appearance="primary" disabled={plan.locked} onClick={() => onDecide(plan, programme)}>
                {a.open ? "Change decision" : "Close gate"}
              </Button>
              <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit gate</Button>
            </>
          )}
          {(prevGate || nextGate) && (
            <>
              <span className="gp-spacer" />
              <div className="gp-gate-nav" role="group" aria-label="Project gates">
                {prevGate && (
                  nextGate ? (
                    <Tooltip content={`Previous gate: ${gateTitle(prevGate)}`} relationship="label">
                      <Button appearance="secondary" icon={<ArrowLeft16Regular />}
                        aria-label={`Previous gate: ${gateTitle(prevGate)}`}
                        onClick={() => onSelect({ type: "gate", id: prevGate.id })} />
                    </Tooltip>
                  ) : (
                    <Button appearance="secondary" icon={<ArrowLeft16Regular />}
                      onClick={() => onSelect({ type: "gate", id: prevGate.id })}>
                      Previous gate: {gateTitle(prevGate)}
                    </Button>
                  )
                )}
                {nextGate && (
                  <Button appearance="secondary" icon={<ArrowRight16Regular />} iconPosition="after"
                    onClick={() => onSelect({ type: "gate", id: nextGate.id })}>
                    Next gate: {gateTitle(nextGate)}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {editing && <GateForm ctx={ctx} gate={g} onCancel={() => setEditing(false)} />}
    </div>
  );
}

/** Pill colour for a recorded decision: passed, passed with conditions, on hold / sent back. */
const decisionPill = (d?: number) => d === GateDecisionValue.Approved ? "is-ok" : d === GateDecisionValue.Conditional ? "is-warn"
  : d === GateDecisionValue.Hold || d === GateDecisionValue.Recycle ? "is-bad" : "is-neutral";

/** Where the gate stands, as the modal's headline: the mark and state at full size, when, and the one sentence that
 *  matters — why it is held, sent back or conditional (the latest decision's reason), or the verdict when it adds
 *  something the requirements below don't. Its readiness figure sits on the right, the requirements bar along the foot.
 *  A tone step in the state's colour (no shadow) makes it the peak of the modal. */
function GateSummary({ a, when, locked, reason }: { a: GateAssessment; when: string; locked?: string; reason?: string }) {
  const say = a.open || a.state === "failed" || (a.total > 0 && !a.blockers.length);
  const line = reason?.trim() || (say ? a.detail : undefined);
  const done = a.met + a.waived;
  const joy = a.total > 0 && done === a.total && !a.open;
  const passedJoy = a.state === "passed";
  return (
    <div className={"gp-verdictband is-" + a.state + (joy ? " is-joy" : "") + (passedJoy ? " is-passed-joy" : "")}>
      <div className="gp-verdictband-row">
        <GateMark state={a.state} readiness={a.readiness} size={40} />
        <div className="gp-verdictband-main">
          <p className="gp-verdictband-state">{GATE_STATE_LABEL[a.state]} <span className="gp-verdictband-when">{when}</span></p>
          {line && <p className="gp-verdictband-why">{line}</p>}
          {locked && <p className="gp-summary-lock"><LockClosed16Regular aria-hidden="true" /> Waits on {locked}</p>}
        </div>
        {a.total > 0 && (
          <p className="gp-verdictband-figure" aria-label={`${done} of ${a.total} deliverables complete`}>
            <span className="gp-verdictband-num">{done}<span className="gp-verdictband-of">/{a.total}</span></span>
            <span className="gp-verdictband-unit" aria-hidden="true">complete</span>
          </p>
        )}
      </div>
      {a.total > 0 && <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} className="gp-verdictband-bar" />}
    </div>
  );
}
