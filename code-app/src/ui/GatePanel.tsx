/** The gate modal's body. Left: where it stands (state, when, why) and its requirements. Right: the facts (date,
 *  approver, the phase it closes, what it unlocks), the phase's milestones, and decisions. Close Gate stays at the foot.
 *  Rules: domain/stageGate.ts (state, timing), domain/requirements.ts (requirements). */
import { Button, Tooltip } from "@fluentui/react-components";
import { Edit16Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useState } from "react";
import { DECIDED_LABEL, GateDecisionValue } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { gateMarkDay, gateTiming, gateUnlocks, sortCriteria, sortDecisions, type GateAssessment } from "../domain/stageGate.ts";
import { Fact, GateStateBadge, gateTitle } from "./bits.tsx";
import type { DetailsProps } from "./Details.tsx";
import { findPlan } from "./Details.tsx";
import { Milestones, runner } from "./PlanTab.tsx";
import { Requirements } from "./Requirements.tsx";
import { GateForm } from "./setupForms.tsx";

export function GatePanel({ ctx, ix, programmes, selection, today, canEdit, onSelect, onDecide }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const found = findPlan(programmes, (pl) => pl.gate?.id === selection.id);
  if (!found) return <p className="gp-muted">No phase.</p>;
  const { plan, programme } = found;
  const g = plan.gate!;
  const a = plan.assessment!;
  const criteria = sortCriteria(ix.criteriaByGate.get(g.id) ?? []);
  const trail = sortDecisions(ix.decisionsByGate.get(g.id) ?? []);
  const t = gateTiming(plan, today, programme)!;
  const unlock = gateUnlocks(plan, programme);
  const decided = a.open || a.state === "failed";
  const run = runner(ctx);
  const milestones = plan.milestones;
  const msDone = milestones.filter((m) => m.done).length;
  const showMilestones = milestones.length > 0 || canEdit;
  // Why it's held, sent back or conditional: said once, in the summary (the trail's latest entry then omits it).
  const reason = a.state === "hold" || a.state === "failed" || a.state === "conditional" ? trail[0]?.rationale?.trim() || undefined : undefined;

  return (
    <div className={"gp-details gp-gate" + (canEdit ? " has-foot" : "")}>
      <div className="gp-gate-grid">
      <div className="gp-gate-col gp-gate-main">
      <div className="gp-gate-top">
      <GateSummary a={a} when={a.state === "hold" ? t.short : t.phrase} locked={plan.locked ? gateTitle(plan.waitsOn) : undefined}
        reason={reason} />
      </div>

      <section className="gp-sec gp-sec-rule gp-gate-req" aria-labelledby="gp-sec-req">
        <h3 id="gp-sec-req">Requirements {a.total > 0 && <span className="gp-count">{a.met + a.waived} of {a.total} complete</span>}</h3>
        {g.criteriaNote && !criteria.length && <p className="gp-muted gp-small">{g.criteriaNote}</p>}
        <Requirements ctx={ctx} gate={g} criteria={criteria} admin={canEdit} decided={decided} run={run} reorder={false} />
      </section>

      </div>

      <div className="gp-gate-col gp-gate-aside">
      <dl className="gp-facts gp-gate-facts">
        <Fact label={t.dateLabel}>
          {t.date ? fmtDay(t.date) : "Undated"}
          {t.note && <span className="gp-muted"> ({t.note})</span>}
        </Fact>
        {g.forum && <Fact label="Approver">{g.forum}</Fact>}
        <Fact label="Closes">
          <button className="gp-link-btn" onClick={() => onSelect({ type: "phase", id: plan.phase.id })}>{plan.phase.name}</button>
          <span className="gp-muted"> · {fmtRange(plan.forecastStart, gateMarkDay(plan) !== plan.gateForecast ? plan.workEnd ?? plan.forecastEnd : plan.forecastEnd)}</span>
        </Fact>
        <Fact label="Unlocks">
          {unlock?.kind === "phase" ? <button className="gp-link-btn" onClick={() => onSelect({ type: "phase", id: unlock.plan.phase.id })}>{unlock.plan.phase.name}</button>
            : unlock ? <>Opening {fmtDay(unlock.date)}</> : "—"}
        </Fact>
      </dl>

      <div className="gp-gate-side">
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
      </div>
      </div>
      </div>

      {canEdit && (
        <div className="gp-panel-foot">
          <Tooltip content={plan.locked ? `Waits on ${gateTitle(plan.waitsOn)}` : a.open ? "Record a different decision" : "Record the committee's decision"} relationship="description">
            <Button appearance="primary" disabled={plan.locked} onClick={() => onDecide(plan, programme)}>
              {a.open ? "Change decision" : "Close Gate"}
            </Button>
          </Tooltip>
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit Gate</Button>
        </div>
      )}
      {editing && <GateForm ctx={ctx} gate={g} onCancel={() => setEditing(false)} />}
    </div>
  );
}

/** Pill colour for a recorded decision: passed, passed with conditions, on hold / sent back. */
const decisionPill = (d?: number) => d === GateDecisionValue.Approved ? "is-ok" : d === GateDecisionValue.Conditional ? "is-warn"
  : d === GateDecisionValue.Hold || d === GateDecisionValue.Recycle ? "is-bad" : "is-neutral";

/** Where the gate stands: its state and when, then the one sentence that matters — why it is held, sent back or
 *  conditional (the latest decision's reason), or the verdict when it adds something the counts below don't. */
function GateSummary({ a, when, locked, reason }: { a: GateAssessment; when: string; locked?: string; reason?: string }) {
  const say = a.open || a.state === "failed" || (a.total > 0 && !a.blockers.length);
  const line = reason?.trim() || (say ? a.detail : undefined);
  return (
    <div className="gp-summary">
      <div className="gp-summary-top">
        <GateStateBadge a={a} />
        <span className={"gp-summary-when is-" + a.state}>{when}</span>
      </div>
      {line && <p className="gp-summary-verdict">{line}</p>}
      {locked && <p className="gp-summary-lock"><LockClosed16Regular aria-hidden="true" /> Waits on {locked}</p>}
    </div>
  );
}
