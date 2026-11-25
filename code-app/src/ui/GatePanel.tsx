/** The gate panel: the roadmap's side panel for one gate — the app's most-read surface. Read top to bottom it answers,
 *  in order: where does this gate stand and how close is it (the summary), what is it about (dates, approver, the
 *  phase it closes and what it unlocks), what has to be delivered (requirements and their criteria), the work leading
 *  up to it (the phase's milestones), and what was decided. The decision itself stays in reach at the foot.
 *  Rules: domain/stageGate.ts (state, timing), domain/requirements.ts (requirements). */
import { Button, MessageBar, MessageBarBody, Tooltip } from "@fluentui/react-components";
import { Edit16Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useState } from "react";
import { DECIDED_LABEL } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { gateMarkDay, gateTiming, gateUnlocks, sortCriteria, sortDecisions, type GateAssessment } from "../domain/stageGate.ts";
import { Fact, GateStateBadge, gateTitle } from "./bits.tsx";
import { CriteriaBar } from "./GateMark.tsx";
import type { DetailsProps } from "./Details.tsx";
import { findPlan } from "./Details.tsx";
import { Milestones, runner } from "./PlanTab.tsx";
import { isMineToDeliver, myName, Requirements } from "./Requirements.tsx";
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
  const me = myName(ctx);
  const mine = decided ? [] : criteria.filter((c) => isMineToDeliver(c, me));
  const milestones = plan.milestones;
  const msDone = milestones.filter((m) => m.done).length;
  const showMilestones = milestones.length > 0 || canEdit;

  return (
    <div className={"gp-details gp-gate" + (canEdit ? " has-foot" : "")}>
      <div className="gp-gate-grid">
      <div className="gp-gate-top">
      <GateSummary a={a} when={a.state === "hold" ? t.short : t.phrase} locked={plan.locked ? gateTitle(plan.waitsOn) : undefined} />

      {mine.length > 0 && (
        <MessageBar intent="info" layout="multiline" className="gp-mine-bar">
          <MessageBarBody>
            <b>{mine.length === 1 ? "You have a requirement to deliver" : `You have ${mine.length} requirements to deliver`}</b>: {mine.map((c) => c.name).join("; ")}.
          </MessageBarBody>
        </MessageBar>
      )}

      </div>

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

      <section className="gp-sec gp-sec-rule gp-gate-req" aria-labelledby="gp-sec-req">
        <h3 id="gp-sec-req">Requirements <span className="gp-count">{a.total ? `${a.met + a.waived} of ${a.total} met` : "none"}</span></h3>
        {g.criteriaNote && !criteria.length && <p className="gp-muted gp-small">{g.criteriaNote}</p>}
        <Requirements ctx={ctx} gate={g} criteria={criteria} admin={canEdit} decided={decided} run={run} />
      </section>

      <div className="gp-gate-side">
      {showMilestones && (
        <section className="gp-sec gp-sec-rule" aria-labelledby="gp-sec-ms">
          <h3 id="gp-sec-ms">Milestones <span className="gp-count">{milestones.length ? `${msDone} of ${milestones.length} done` : "none"}</span></h3>
          <Milestones ctx={ctx} phase={plan.phase} gate={g} list={milestones.map((x) => x.milestone)} admin={canEdit} run={run} />
        </section>
      )}

      <section className="gp-sec gp-sec-rule" aria-labelledby="gp-sec-dec">
        <h3 id="gp-sec-dec">Decisions <span className="gp-count">{trail.length || "none yet"}</span></h3>
        {!trail.length && <p className="gp-muted gp-small">The committee's decision is recorded here, with who decided and why.</p>}
        {trail.length > 0 && (
          <ol className="gp-trail">
            {trail.map((d) => (
              <li key={d.id} className={"is-" + (d.decision ?? 0)}>
                <span className="gp-trail-head">
                  <b>{DECIDED_LABEL[d.decision ?? 0] ?? "Decision"}</b>
                  <span className="gp-muted">{fmtDay(d.date)}{d.by ? ` · ${d.by}` : ""}</span>
                </span>
                {d.rationale && <span className="gp-trail-why">{d.rationale}</span>}
              </li>
            ))}
          </ol>
        )}
      </section>
      </div>
      </div>

      {canEdit && (
        <div className="gp-panel-foot">
          <Tooltip content={plan.locked ? `Waits on ${gateTitle(plan.waitsOn)}` : a.open ? "Record a different decision" : "Record the committee's decision"} relationship="description">
            <Button appearance="primary" disabled={plan.locked} onClick={() => onDecide(plan, programme)}>
              {a.open ? "Change decision" : "Close Gate"}
            </Button>
          </Tooltip>
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit gate</Button>
          {!a.open && a.total > 0 && <span className="gp-foot-note">{a.blockers.length ? `${a.blockers.length} of ${a.total} still open` : "All requirements settled"}</span>}
        </div>
      )}
      {editing && <GateForm ctx={ctx} gate={g} onCancel={() => setEditing(false)} />}
    </div>
  );
}

/** Where the gate stands, in one card: its state and when, the one sentence that matters, and how close it is. */
function GateSummary({ a, when, locked }: { a: GateAssessment; when: string; locked?: string }) {
  const open = a.pending - a.submitted;
  const parts: [number, string, string][] = [
    [a.met, "met", "is-met"], [a.waived, "waived", "is-waived"], [a.submitted, "awaiting review", "is-submitted"],
    [a.notMet, "not met", "is-notmet"], [open, "open", "is-pending"]
  ];
  return (
    <div className={"gp-summary is-" + a.tone}>
      <div className="gp-summary-top">
        <GateStateBadge a={a} />
        <span className={"gp-summary-when is-" + a.state}>{when}</span>
      </div>
      <p className="gp-summary-verdict">{a.detail}</p>
      {locked && <p className="gp-summary-lock"><LockClosed16Regular aria-hidden="true" /> Waits on {locked}</p>}
      {a.total > 0 && (
        <>
          <CriteriaBar className="gp-summary-bar" met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} submitted={a.submitted} />
          <ul className="gp-legend" aria-label="Requirements by status">
            {parts.filter(([n]) => n > 0).map(([n, label, cls]) => <li key={label}><span className={"gp-legend-dot " + cls} aria-hidden="true" />{n} {label}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}
