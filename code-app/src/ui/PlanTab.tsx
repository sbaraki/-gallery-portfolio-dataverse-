/** A project's Plan: its phases, the gate closing each, and every gate's exit criteria — where admins build and
 *  maintain the programme. Rules: domain/setup.ts (structure) and domain/stageGate.ts (dates, status, criteria). */
import { Button, Dropdown, Input, MessageBar, MessageBarBody, Option, Tooltip } from "@fluentui/react-components";
import {
  Add20Regular, ArrowDown16Regular, ArrowUp16Regular, Delete16Regular, Edit16Regular, LockClosed16Regular
} from "@fluentui/react-icons";
import { useState } from "react";
import { CRITERION_LABEL, CriterionStatus, PHASE_ORDER, PHASE_TYPE_LABEL, RECORD_STATUS_LABEL } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import {
  addCriterion, addGate, isGated, moveCriterion, removeCriterion, removePhase, renameCriterion, setBaseline
} from "../domain/setup.ts";
import { setCriterion, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, GateCriterion, Project } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { AddPhaseDialog, ConfirmDialog, EditPhaseDialog, GateDialog } from "./setupForms.tsx";

type Confirm = { title: string; body: string; action: string; run(): void };

export function PlanTab({ ctx, project, programme }: { ctx: Ctx; project: Project; programme: Programme }) {
  const { data } = ctx;
  const admin = ctx.can("admin");
  const [adding, setAdding] = useState(false);
  const [editPhase, setEditPhase] = useState<PhasePlan>();
  const [editGate, setEditGate] = useState<Gate>();
  const [confirm, setConfirm] = useState<Confirm>();
  const phases = programme.phases;
  const missing = PHASE_ORDER.filter((t) => !phases.some((p) => p.phase.type === t));
  /** Apply, or explain the refusal: every button goes through the rules. */
  const run = (label: string, out: Outcome) => {
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, "admin");
  };
  const baseline = () => {
    const out = setBaseline(project, phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Set the baseline?", action: "Set baseline",
      body: `The current dates of every phase become ${project.name}'s baseline: later slips are measured from them. You can undo this.`,
      run: () => run("Baseline set", out) });
  };

  return (
    <div className="gp-plan">
      <section className="gp-panel gp-panel-flush">
        <div className="gp-tabletools">
          <h2>Phases and gates</h2>
          <span className="gp-muted gp-small">{phases.length} phase{phases.length === 1 ? "" : "s"} · {phases.filter((p) => p.gate).length} gates · each gate sits on its phase's last day</span>
          <span className="gp-spacer" />
          {admin && <Button onClick={baseline} disabled={!phases.length}>Set baseline</Button>}
          {admin && (
            <Tooltip content={missing.length ? `Add ${missing.map((t) => PHASE_TYPE_LABEL[t]).join(", ")}` : "Every canonical phase is in the plan"} relationship="description">
              <Button appearance="primary" icon={<Add20Regular />} disabled={!missing.length} onClick={() => setAdding(true)}>Add phase</Button>
            </Tooltip>
          )}
        </div>
        {programme.warnings.length > 0 && (
          <MessageBar intent="warning" layout="multiline" className="gp-plan-warn">
            <MessageBarBody>{programme.warnings.map((w) => <div key={w}>{w}</div>)}</MessageBarBody>
          </MessageBar>
        )}
        {!phases.length && (
          <div className="gp-empty">
            <p>No phases yet. A project runs Idea development → Content development → Design development → Implementation{" "}
              → Deinstall, with a gate closing each.</p>
            {admin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => setAdding(true)}>Add the first phase</Button>}
          </div>
        )}
        <ol className="gp-plan-list">
          {phases.map((pl) => (
            <PhaseBlock key={pl.phase.id} ctx={ctx} plan={pl} admin={admin} run={run}
              onEdit={() => setEditPhase(pl)} onEditGate={(g) => setEditGate(g)}
              onRemove={() => {
                const out = removePhase(pl.phase, data);
                if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
                setConfirm({ title: `Remove ${pl.phase.name}?`, action: "Remove phase",
                  body: `${pl.phase.name}${pl.gate ? `, ${pl.gate.label ?? pl.gate.name} and its criteria` : ""} will be deleted from Dataverse. This can't be undone.`,
                  run: () => run(`Removed ${pl.phase.name}`, out) });
              }}
              onAddGate={() => run(`Gate added to ${pl.phase.name}`, addGate(pl.phase, data, tempId, PHASE_FORUM(programme)))} />
          ))}
        </ol>
        {project.opening && (
          <p className="gp-plan-run">
            <b>{project.closing ? "Public run" : "Opening"}</b> {project.closing ? fmtRange(project.opening, project.closing) : fmtDay(project.opening)}
            {programme.opening?.floatDays !== undefined && !programme.opening.atRisk && <span className="gp-muted"> · {programme.opening.floatDays} working days of float after the last gate</span>}
            {programme.opening?.atRisk && <span className="gp-rel is-overdue"> · at risk: the last gate is forecast {fmtDay(programme.opening.lastGateForecast)}</span>}
          </p>
        )}
      </section>

      {adding && <AddPhaseDialog ctx={ctx} project={project} onCancel={() => setAdding(false)} />}
      {editPhase && <EditPhaseDialog ctx={ctx} plan={editPhase} onCancel={() => setEditPhase(undefined)} />}
      {editGate && <GateDialog ctx={ctx} gate={editGate} onCancel={() => setEditGate(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}

/** New gates join the forum the project's other gates use. */
const PHASE_FORUM = (p: Programme) => p.phases.find((x) => x.gate?.forum)?.gate?.forum;

function PhaseBlock({ ctx, plan, admin, run, onEdit, onEditGate, onRemove, onAddGate }: {
  ctx: Ctx; plan: PhasePlan; admin: boolean; run(label: string, o: Outcome): void;
  onEdit(): void; onEditGate(g: Gate): void; onRemove(): void; onAddGate(): void;
}) {
  const { data } = ctx;
  const ph = plan.phase;
  const gate = plan.gate;
  const a = plan.assessment;
  const criteria = gate ? sortCriteria(data.gateCriteria.filter((c) => c.gateId === gate.id)) : [];
  const slipped = plan.slip > 0;
  return (
    <li className={"gp-plan-phase" + (plan.locked ? " is-locked" : "")}>
      <div className="gp-plan-phase-head">
        <span className="gp-plan-step" aria-hidden="true">{ph.sequence ?? plan.index + 1}</span>
        <div className="gp-plan-phase-main">
          <h3>{ph.name}{plan.locked && <LockClosed16Regular aria-label="Locked" className="gp-plan-lock" />}</h3>
          <span className="gp-muted gp-small">
            {ph.name !== PHASE_TYPE_LABEL[ph.type ?? 0] && `${PHASE_TYPE_LABEL[ph.type ?? 0] ?? "Phase"} · `}{ph.start ? fmtRange(ph.start, ph.end) : "no dates yet"}
            {slipped && <span className="gp-rel is-overdue"> · forecast to {fmtDay(plan.forecastEnd)} ({plan.slip} working days late)</span>}
            {plan.baselineSlip ? <span> · {plan.baselineSlip > 0 ? `${plan.baselineSlip} days past baseline` : `${-plan.baselineSlip} days ahead of baseline`}</span> : null}
            {plan.locked && plan.waitsOn && <span> · waits on {plan.waitsOn.label ?? plan.waitsOn.name}</span>}
          </span>
        </div>
        <span className="gp-pill is-neutral">{RECORD_STATUS_LABEL[ph.status ?? 0] ?? "No status"}</span>
        {admin && (
          <div className="gp-plan-actions">
            <Button size="small" icon={<Edit16Regular />} onClick={onEdit}>Edit</Button>
            <Tooltip content={`Remove ${ph.name}`} relationship="label">
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={onRemove} />
            </Tooltip>
          </div>
        )}
      </div>

      {gate && a ? (
        <div className="gp-plan-gate">
          <div className="gp-plan-gate-head">
            <GateMark state={a.state} readiness={a.readiness} size={16} />
            <button type="button" className="gp-link-btn" onClick={() => ctx.go({ view: "roadmap", select: { type: "gate", id: gate.id } })}>
              <b>{gate.label}</b> {gate.name}
            </button>
            <span className="gp-muted gp-small">
              {GATE_STATE_LABEL[a.state]} · {gate.due ? fmtDay(gate.due) : "undated"}{gate.forum ? ` · ${gate.forum}` : ""}
              {a.total ? ` · ${a.met + a.waived}/${a.total} criteria met or waived` : ""}
            </span>
            <span className="gp-spacer" />
            {admin && <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => onEditGate(gate)}>Gate details</Button>}
          </div>
          <Criteria gate={gate} criteria={criteria} admin={admin} decided={a.open || a.state === "failed"} run={run} />
        </div>
      ) : isGated(ph.type) ? (
        <div className="gp-plan-gate gp-muted gp-small">
          No gate closes this phase. {admin && <Button size="small" appearance="subtle" icon={<Add20Regular />} onClick={onAddGate}>Add its gate</Button>}
        </div>
      ) : (
        <div className="gp-plan-gate gp-muted gp-small">No gate: the public run comes before this phase.</div>
      )}
    </li>
  );
}

function Criteria({ gate, criteria, admin, decided, run }: {
  gate: Gate; criteria: GateCriterion[]; admin: boolean; decided: boolean; run(label: string, o: Outcome): void;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string }>();
  const editable = admin && !decided;
  const add = () => {
    const out = addCriterion(gate, criteria, draft, tempId);
    run(`Criterion added to ${gate.label}`, out);
    if (out.ok) setDraft("");
  };
  const saveName = () => {
    if (!editing) return;
    const c = criteria.find((x) => x.id === editing.id);
    if (c) run("Criterion renamed", renameCriterion(gate, c, criteria, editing.name));
    setEditing(undefined);
  };
  return (
    <div className="gp-plan-crit">
      {!criteria.length && <p className="gp-muted gp-small">No exit criteria yet: say what has to be true to pass {gate.label}.</p>}
      <ul>
        {criteria.map((c, i) => (
          <li key={c.id}>
            {admin ? (
              <Dropdown size="small" className={"gp-crit-status is-" + critClass(c.status)} aria-label={`Status of ${c.name}`} disabled={decided}
                value={CRITERION_LABEL[c.status ?? CriterionStatus.Pending]} selectedOptions={[String(c.status ?? CriterionStatus.Pending)]}
                onOptionSelect={(_, d) => d.optionValue && run(`${c.name}: ${CRITERION_LABEL[Number(d.optionValue)]}`, setCriterion(c, Number(d.optionValue)))}>
                {Object.entries(CRITERION_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
              </Dropdown>
            ) : <span className={"gp-pill " + pillClass(c.status)}>{CRITERION_LABEL[c.status ?? CriterionStatus.Pending]}</span>}
            {editing?.id === c.id ? (
              <Input size="small" className="gp-crit-name" value={editing.name} autoFocus aria-label="Criterion wording"
                onChange={(_, d) => setEditing({ id: c.id, name: d.value })} onBlur={saveName}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveName(); } if (e.key === "Escape") setEditing(undefined); }} />
            ) : (
              <span className="gp-crit-name">{c.name}{c.evidence && <span className="gp-cell-sub">{c.evidence}</span>}</span>
            )}
            {editable && (
              <span className="gp-crit-tools">
                <Tooltip content="Reword" relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditing({ id: c.id, name: c.name })} /></Tooltip>
                <Tooltip content="Move up" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => run("Criteria reordered", moveCriterion(gate, criteria, c.id, -1))} /></Tooltip>
                <Tooltip content="Move down" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowDown16Regular />} disabled={i === criteria.length - 1} onClick={() => run("Criteria reordered", moveCriterion(gate, criteria, c.id, 1))} /></Tooltip>
                <Tooltip content="Remove" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => run(`Criterion removed from ${gate.label}`, removeCriterion(gate, c))} /></Tooltip>
              </span>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Input size="small" value={draft} onChange={(_, d) => setDraft(d.value)} placeholder={`Add an exit criterion for ${gate.label}…`} aria-label={`New criterion for ${gate.label}`} />
          <Button size="small" type="submit" disabled={!draft.trim()}>Add</Button>
        </form>
      )}
      {admin && decided && <p className="gp-muted gp-small">{gate.label} has been decided: its criteria are the record of that decision.</p>}
    </div>
  );
}

const critClass = (s?: number) => s === CriterionStatus.Met ? "met" : s === CriterionStatus.Waived ? "waived" : s === CriterionStatus.NotMet ? "notmet" : "pending";
const pillClass = (s?: number) => s === CriterionStatus.Met ? "is-ok" : s === CriterionStatus.NotMet ? "is-bad" : s === CriterionStatus.Waived ? "is-warn" : "is-neutral";
