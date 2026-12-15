/** Unified Stage inspector body (Phase + closing Gate in one calm, distilled view).
 *  Compact status strip, crisp 2–3 cell metadata bar, requirements, phase milestones, and decisions trail.
 *  Routine edits swap in-place inside the docked rail; Record decision stays a single-layer centered decision dialog. */
import { Button, Checkbox, Tooltip } from "@fluentui/react-components";
import { CheckmarkCircle16Filled, Circle16Regular, Edit16Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useState } from "react";
import { DECIDED_LABEL, GateDecisionValue } from "../domain/choices.ts";
import { isSubtaskDone, isSubtaskFrozen, toggleSubtask } from "../domain/components.ts";
import { fmtDay } from "../domain/dates.ts";
import { gateTiming, sortCriteria, sortDecisions, type GateAssessment } from "../domain/stageGate.ts";
import { gateTitle, ShowAll, useShowAll } from "./bits.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { DetailsProps } from "./Details.tsx";
import { findPlan } from "./Details.tsx";
import { runner } from "./PlanTab.tsx";
import { Requirements } from "./Requirements.tsx";
import { StageEditForm } from "./setupForms.tsx";

export function GatePanel({ ctx, ix, programmes, selection, today, canEdit, onSelect, onDecide }: DetailsProps) {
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
  const canWork = canEdit || ctx.can("member", g.projectId);
  const phaseSubtasks = [...(ix.subtasksByPhase.get(plan.phase.id) ?? [])].sort((x, y) =>
    (x.sequence ?? 99) - (y.sequence ?? 99)
    || (x.due ?? "9999-99-99").localeCompare(y.due ?? "9999-99-99")
    || x.name.localeCompare(y.name)
  );
  const legacyCriteria = sortCriteria((ix.criteriaByGate.get(g.id) ?? []).filter((c) => c.deliverableStatus === undefined));
  const deliverableById = new Map(ctx.data.gateCriteria.map((c) => [c.id, c]));
  const trail = sortDecisions(ix.decisionsByGate.get(g.id) ?? []);
  const t = gateTiming(plan, today, programme)!;
  const run = runner(ctx);
  const conditionsMet = a.state === "conditional" && a.total > 0 && !a.blockers.length;
  const reason = (a.state === "hold" || a.state === "failed" || a.state === "conditional") && !conditionsMet
    ? trail[0]?.rationale?.trim() || undefined
    : undefined;

  return (
    <div className={"gp-details gp-gate" + (canEdit ? " has-foot" : "")}>
      <StageStrip a={a} when={a.state === "hold" ? t.short : t.phrase} locked={plan.locked ? gateTitle(plan.waitsOn) : undefined} reason={reason} conditionsMet={conditionsMet} />

      <section className="gp-sec gp-gate-req" aria-labelledby="gp-sec-req">
        <h3 id="gp-sec-req">
          {phaseSubtasks.length > 0 ? "Phase subtasks" : "Gate checklist"}
          {a.notMet > 0 && <span className="gp-count is-bad">{a.notMet} incomplete</span>}
        </h3>
        {g.criteriaNote && !phaseSubtasks.length && !legacyCriteria.length && <p className="gp-muted gp-small">{g.criteriaNote}</p>}
        {phaseSubtasks.length > 0 ? (
          <ul className="gp-req-list">
            {phaseSubtasks.map((sub) => {
              const done = isSubtaskDone(sub);
              const frozen = isSubtaskFrozen(sub, ix.gateByPhase);
              const parent = deliverableById.get(sub.requirementId);
              const late = !done && !!sub.due && sub.due < today;
              return (
                <li key={sub.id} className={"gp-req " + (done ? "is-met" : "is-open")}>
                  <div className="gp-req-row">
                    <div className="gp-req-lead">
                      {canWork && !frozen ? (
                        <Checkbox
                          className="gp-req-check"
                          checked={done}
                          aria-label={done ? `Mark ${sub.name} open` : `Mark ${sub.name} complete`}
                          onChange={() => run(
                            done ? `${sub.name} reopened` : `${sub.name} complete`,
                            toggleSubtask(sub, ix.gateByPhase),
                            canEdit ? "admin" : "member"
                          )}
                        />
                      ) : (
                        <Tooltip content={frozen ? "Locked — gate decided" : (done ? "Complete" : "Open")} relationship="label">
                          <span className={"gp-req-glyph " + (done ? "is-met" : "is-open")} aria-hidden="true">
                            {done ? <CheckmarkCircle16Filled /> : <Circle16Regular />}
                          </span>
                        </Tooltip>
                      )}
                    </div>
                    <div className="gp-req-body">
                      <div className="gp-wp-title-line">
                        <button
                          type="button"
                          className="gp-sb-rowbtn gp-ledger-title-btn"
                          onClick={() => parent && onSelect({ type: "workplan", id: parent.id })}
                        >
                          <span className="gp-req-name">{sub.name}</span>
                        </button>
                      </div>
                      <div className="gp-td-sub gp-wp-indicators">
                        {parent && <span className="gp-wp-ind">{parent.name}</span>}
                        {sub.assignee && <span className="gp-wp-ind">{sub.assignee}</span>}
                        {sub.due && (
                          <span className={"gp-wp-ind" + (late ? " gp-cell-bad" : "")}>
                            {fmtDay(sub.due, true)}{late ? " · late" : ""}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : legacyCriteria.length > 0 ? (
          <Requirements ctx={ctx} gate={g} criteria={legacyCriteria} admin={canEdit} run={run} onSelect={onSelect} highlightId={selection.item} />
        ) : (
          <p className="gp-reqs-empty">No subtasks tagged to this phase yet. Tag subtasks in Scope to track readiness here.</p>
        )}
      </section>

      {trail.length > 0 && (
        <section className="gp-sec gp-sec-rule" aria-labelledby="gp-sec-dec">
          <h3 id="gp-sec-dec">Decisions</h3>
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
        </section>
      )}

      {canEdit && (
        <div className="gp-panel-foot">
          {!plan.locked && (
            <Button appearance="primary" onClick={() => onDecide(plan, programme)}>
              {a.open ? "Change decision" : "Close gate"}
            </Button>
          )}
          {canSchedule && <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit</Button>}
        </div>
      )}
    </div>
  );
}

/** Pill colour for a recorded decision: passed, passed with conditions, on hold / sent back. */
const decisionPill = (d?: number) => d === GateDecisionValue.Approved ? "is-ok" : d === GateDecisionValue.Conditional ? "is-warn"
  : d === GateDecisionValue.Hold || d === GateDecisionValue.Recycle ? "is-bad" : "is-neutral";

/** Compact status strip for the docked 440px inspector: 20px mark, concise state + timing, inline count, sleek progress bar. */
function StageStrip({ a, when, locked, reason, conditionsMet }: { a: GateAssessment; when: string; locked?: string; reason?: string; conditionsMet?: boolean }) {
  const done = a.met + a.waived;
  const joy = a.total > 0 && done === a.total && !a.open;
  const visualState = conditionsMet ? "passed" : a.state;
  const passedJoy = visualState === "passed";
  return (
    <div className={"gp-stage-strip is-" + visualState + (joy ? " is-joy" : "") + (passedJoy ? " is-passed-joy" : "")}>
      <div className="gp-stage-strip-row">
        <GateMark state={visualState} readiness={a.readiness} size={20} />
        <span className="gp-stage-strip-state">{conditionsMet ? "Conditions met" : GATE_STATE_LABEL[a.state]}</span>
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
