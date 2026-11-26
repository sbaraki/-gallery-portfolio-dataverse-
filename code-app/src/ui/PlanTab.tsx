/** A project's Plan: its phases, each phase's milestones, the gate closing it and the gate's criteria — where admins
 *  build and maintain the programme. Rules: domain/setup.ts (structure) and domain/stageGate.ts (dates, status). */
import {
  Button, Checkbox, Field, Input, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, Add20Regular, CheckmarkCircle16Filled, Circle16Regular, Delete16Regular, Edit16Regular, LockClosed16Regular, Person16Regular
} from "@fluentui/react-icons";
import { useState } from "react";
import { RECORD_STATUS_LABEL, RecordStatus } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import {
  addGate, subPhaseOf, assignableNames, assignMilestone, isGated, isMilestoneDone, removeMilestone,
  removePhase, saveMilestone, setBaseline, setMilestoneDone, clearBaseline, hasBaseline
} from "../domain/setup.ts";
import { gateName, isGateOverride, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, Milestone, Phase, Project } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { AddPhaseForm, ConfirmDialog, EditPhaseForm, GateForm, SaveTemplateDialog } from "./setupForms.tsx";
import { Requirements } from "./Requirements.tsx";
import { escapeCloses } from "./InlineEdit.tsx";

type Confirm = { title: string; body?: string; action: string; run(): void };
export type Run = (label: string, o: Outcome, need?: "admin" | "member") => void;

/** Apply a rules outcome through the shell, or explain the refusal. Shared by the Plan tab and the record modals. */
export const runner = (ctx: Ctx): Run => (label, out, need = "admin") => {
  if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
  if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, need);
};

/** Who is responsible: a quiet button showing the person (or "Assign"); the menu lists the project's team.
 *  Someone who has left the team still shows on what they held, and can be replaced or cleared. */
export function AssignMenu({ value, team, canAssign, what, onAssign }: {
  value?: string; team: string[]; canAssign: boolean; what: string; onAssign(name: string | undefined): void;
}) {
  if (!canAssign) return value ? <span className="gp-assign is-ro"><Person16Regular aria-hidden="true" />{value}</span> : null;
  const names = value && !team.includes(value) ? [...team, value] : team;
  return (
    <Menu checkedValues={{ who: [value ?? ""] }} onCheckedValueChange={(_, d) => onAssign(d.checkedItems[0] || undefined)}>
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className={"gp-assign" + (value ? "" : " is-empty")} icon={<Person16Regular />}
          aria-label={value ? `${what}: assigned to ${value}. Change` : `Assign ${what}`}>{value ?? "Assign"}</Button>
      </MenuTrigger>
      <MenuPopover><MenuList>
        {!team.length && <MenuItem disabled>No one on this project's team yet</MenuItem>}
        {names.map((n) => (
          <MenuItemRadio key={n} name="who" value={n} disabled={!team.includes(n)}>{team.includes(n) ? n : `${n} (not on the team)`}</MenuItemRadio>
        ))}
        {value && <MenuDivider />}
        {value && <MenuItemRadio name="who" value="">Unassigned</MenuItemRadio>}
      </MenuList></MenuPopover>
    </Menu>
  );
}

export function PlanTab({ ctx, project, programme }: { ctx: Ctx; project: Project; programme: Programme }) {
  const { data } = ctx;
  const admin = ctx.can("admin");
  const [adding, setAdding] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [editPhase, setEditPhase] = useState<PhasePlan>();
  const [editGate, setEditGate] = useState<Gate>();
  const [confirm, setConfirm] = useState<Confirm>();
  const phases = programme.phases;
  /** Apply, or explain the refusal: every button goes through the rules. */
  const run = runner(ctx);
  const baseline = () => {
    const out = setBaseline(project, phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Set baseline?", action: "Set baseline", run: () => run("Baseline set", out) });
  };
  const based = hasBaseline(project, phases.map((p) => p.phase));
  const unbaseline = () => {
    const out = clearBaseline(project, phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Remove baseline?", action: "Remove baseline", run: () => run("Baseline removed", out) });
  };

  return (
    <div className="gp-plan">
      <section className="gp-panel gp-panel-flush">
        {/* The tab already says "Plan": the heading is for screen readers; the toolbar is the admin's. */}
        <h3 className="gp-sr-only">Plan</h3>
        {admin && (
          <div className="gp-tabletools">
            <span className="gp-spacer" />
            <Button onClick={() => setSavingTemplate(true)} disabled={!phases.length}>Save as template</Button>
            <Button onClick={baseline} disabled={!phases.length}>Set baseline</Button>
            {based && <Button onClick={unbaseline}>Remove baseline</Button>}
            <Button appearance="primary" icon={<Add20Regular />} onClick={() => setAdding(true)}>Add phase</Button>
          </div>
        )}
        {programme.warnings.length > 0 && (
          <MessageBar intent="warning" layout="multiline" className="gp-plan-warn">
            <MessageBarBody>{programme.warnings.map((w) => <div key={w}>{w}</div>)}</MessageBarBody>
          </MessageBar>
        )}
        {!phases.length && (
          <div className="gp-empty">
            <p>No phases yet.</p>
            {admin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => setAdding(true)}>Add phase</Button>}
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
                  body: "Removes its gate too. Can't be undone.",
                  run: () => run(`Removed ${pl.phase.name}`, out) });
              }}
              onAddGate={() => run(`Gate added to ${pl.phase.name}`, addGate(pl.phase, data, tempId, PHASE_FORUM(programme)))} />
          ))}
        </ol>
        {project.opening && (
          <p className="gp-plan-run">
            <b>{project.closing ? "Run" : "Opens"}</b> {project.closing ? fmtRange(project.opening, project.closing) : fmtDay(project.opening)}
          </p>
        )}
      </section>

      {adding && <AddPhaseForm ctx={ctx} project={project} onCancel={() => setAdding(false)} />}
      {savingTemplate && <SaveTemplateDialog ctx={ctx} project={project} onCancel={() => setSavingTemplate(false)} />}
      {editPhase && <EditPhaseForm ctx={ctx} plan={editPhase} onCancel={() => setEditPhase(undefined)} />}
      {editGate && <GateForm ctx={ctx} gate={editGate} onCancel={() => setEditGate(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}

/** New gates use the approver the project's other gates use. */
const PHASE_FORUM = (p: Programme) => p.phases.find((x) => x.gate?.forum)?.gate?.forum;

function PhaseBlock({ ctx, plan, admin, run, onEdit, onEditGate, onRemove, onAddGate }: {
  ctx: Ctx; plan: PhasePlan; admin: boolean; run: Run;
  onEdit(): void; onEditGate(g: Gate): void; onRemove(): void; onAddGate(): void;
}) {
  const { data } = ctx;
  const ph = plan.phase;
  const of = subPhaseOf(ph, ctx.data.phases.filter((p) => p.projectId === ph.projectId));
  const gate = plan.gate;
  const a = plan.assessment;
  const criteria = gate ? sortCriteria(data.gateCriteria.filter((c) => c.gateId === gate.id)) : [];
  const milestones = data.milestones.filter((m) => m.phaseId === ph.id)
    .sort((x, y) => (x.date ?? "").localeCompare(y.date ?? "") || x.name.localeCompare(y.name));
  return (
    <li className={"gp-plan-phase" + (plan.locked ? " is-locked" : "") + (a?.open || ph.status === RecordStatus.Complete ? " is-done" : "")}>
      <div className="gp-plan-phase-head">
        <span className="gp-plan-step" aria-hidden="true" />
        <div className="gp-plan-phase-main">
          <h3>{ph.name}{plan.locked && <LockClosed16Regular aria-label="Locked" className="gp-plan-lock" />}</h3>
          <span className="gp-muted gp-small">
            {of && `Sub-phase of ${of} · `}
            {/* The forecast, as the Overview and the roadmap show it; the plan it slipped from beside it. */}
            {plan.slip > 0 ? <><span className="gp-rel is-overdue">{fmtRange(plan.forecastStart, plan.forecastEnd)}</span> · planned {fmtDay(ph.end, true)}</>
              : ph.start ? fmtRange(ph.start, ph.end) : "No dates"}
            {plan.baselineSlip ? <span> · {plan.baselineSlip > 0 ? `${plan.baselineSlip} days past baseline` : `${-plan.baselineSlip} days ahead`}</span> : null}
          </span>
        </div>
        <span className={"gp-pill " + (ph.status === RecordStatus.AtRisk ? "is-warn" : "is-neutral")}>{RECORD_STATUS_LABEL[ph.status ?? 0] ?? "No status"}</span>
        {admin && (
          <div className="gp-plan-actions">
            <Tooltip content={`Edit ${ph.name}`} relationship="label">
              <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={onEdit} />
            </Tooltip>
            <Tooltip content={`Remove ${ph.name}`} relationship="label">
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={onRemove} />
            </Tooltip>
          </div>
        )}
      </div>

      <Milestones ctx={ctx} phase={ph} gate={gate} list={milestones} admin={admin} run={run} />

      {gate && a ? (
        <div className="gp-plan-gate">
          <div className="gp-plan-gate-head">
            <GateMark state={a.state} readiness={a.readiness} size={16} />
            <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "gate", id: gate.id })}>
              <b>{gateName(gate)}</b>
            </button>
            <span className="gp-muted gp-small">
              {GATE_STATE_LABEL[a.state]} · {gate.due ? fmtDay(gate.due) : "No date"}{isGateOverride(gate, ph) ? " (set)" : ""}
              {gate.forum ? ` · ${gate.forum}` : ""}{a.total ? ` · ${a.met + a.waived}/${a.total} complete` : ""}
            </span>
            <span className="gp-spacer" />
            {admin && <Tooltip content={`Edit ${gateName(gate)}`} relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => onEditGate(gate)} /></Tooltip>}
          </div>
          <Requirements ctx={ctx} gate={gate} criteria={criteria} admin={admin} decided={a.open || a.state === "failed"} run={run} />
        </div>
      ) : (
        <div className="gp-plan-gate gp-muted gp-small">
          No gate. {admin && isGated(ph.type) && <Button size="small" appearance="subtle" icon={<Add20Regular />} onClick={onAddGate}>Add gate</Button>}
        </div>
      )}
    </li>
  );
}

/** A phase's milestones: admins add, rename, re-date and remove them; the project's team ticks them off and assigns them. */
export function Milestones({ ctx, phase, gate, list, admin, run }: {
  ctx: Ctx; phase: Phase; gate?: Gate; list: Milestone[]; admin: boolean; run: Run;
}) {
  const [draft, setDraft] = useState({ name: "", date: "" });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; date: string }>();
  const [removing, setRemoving] = useState<Milestone>();
  const canTick = ctx.can("member", phase.projectId);
  const team = assignableNames(ctx.data, phase.projectId);
  if (!list.length && !admin) return null;
  const add = () => {
    const out = saveMilestone(undefined, phase, gate, { name: draft.name, date: draft.date || undefined }, tempId);
    run("Milestone added", out);
    if (out.ok) setDraft({ name: "", date: "" }); // the fields stay open for the next one
  };
  const save = () => {
    const m = list.find((x) => x.id === editing?.id);
    if (!m || !editing) { setEditing(undefined); return; }
    const out = saveMilestone(m, phase, gate, { name: editing.name, date: editing.date || undefined }, tempId);
    run("Milestone saved", out);
    if (out.ok) setEditing(undefined); // a refused save keeps what was typed
  };
  return (
    <div className="gp-plan-ms">
      <ul>
        {list.map((m) => editing?.id === m.id ? (
          <li key={m.id}>
            <MilestoneFields title="Edit milestone" value={editing} saveLabel="Save" onChange={(v) => setEditing({ ...editing, ...v })} onSave={save} onCancel={() => setEditing(undefined)} />
          </li>
        ) : (
          <li key={m.id} className={isMilestoneDone(m) ? "is-done" : undefined}>
            {canTick ? (
              <Checkbox className="gp-ms-check" checked={isMilestoneDone(m)} label={m.name}
                onChange={(_, d) => run(`${m.name}: ${d.checked ? "done" : "reopened"}`, setMilestoneDone(m, !!d.checked), "member")} />
            ) : (
              // Read-only: plain text with a status glyph, not a greyed-out checkbox.
              <span className="gp-ms-check gp-ms-ro">
                {isMilestoneDone(m) ? <CheckmarkCircle16Filled className="gp-ms-ro-done" aria-label="Done" /> : <Circle16Regular aria-label="Not done" />}
                {m.name}
              </span>
            )}
            <AssignMenu value={m.assignee} team={team} canAssign={canTick} what={m.name}
              onAssign={(who) => run(who ? `${m.name} assigned to ${who}` : `${m.name} unassigned`, assignMilestone(m, team, who), "member")} />
            {(() => {
              const late = !isMilestoneDone(m) && !!m.date && m.date < ctx.today;
              return <span className={"gp-muted gp-small gp-ms-date" + (late ? " is-late" : "")}>{m.date ? fmtDay(m.date, true) : "No date"}{late && " · late"}</span>;
            })()}
            {admin && (
              <span className="gp-crit-tools">
                <Tooltip content="Edit" relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditing({ id: m.id, name: m.name, date: m.date ?? "" })} /></Tooltip>
                <Tooltip content="Remove" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => setRemoving(m)} /></Tooltip>
              </span>
            )}
          </li>
        ))}
      </ul>
      {/* A finished phase takes no new milestones. */}
      {admin && phase.status !== RecordStatus.Complete && (adding ? (
        <MilestoneFields title="New milestone" value={draft} saveLabel="Add" onChange={(v) => setDraft({ ...draft, ...v })} onSave={add} onCancel={() => setAdding(false)} />
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>Milestone</Button>
      ))}
      {/* A removal asks first too, like every other delete: it can't be undone. */}
      {removing && (
        <ConfirmDialog title={`Remove ${removing.name}?`} action="Remove milestone" body="Can't be undone."
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => { const m = removing; setRemoving(undefined); run("Milestone removed", removeMilestone(m)); }} />
      )}
    </div>
  );
}


/** A milestone's name and date, labelled, with Save (or Add) and Cancel. Enter saves; Escape closes just this. */
function MilestoneFields({ title, value, saveLabel, onChange, onSave, onCancel }: {
  title: string; value: { name: string; date: string }; saveLabel: string;
  onChange(v: Partial<{ name: string; date: string }>): void; onSave(): void; onCancel(): void;
}) {
  return (
    <form className="gp-ms-form" aria-label={title} onSubmit={(e) => { e.preventDefault(); if (value.name.trim()) onSave(); }} onKeyDown={escapeCloses(onCancel)}>
      <Field label="Milestone" className="gp-ms-name"><Input value={value.name} autoFocus onChange={(_, d) => onChange({ name: d.value })} /></Field>
      <Field label="Date" className="gp-ms-when"><Input type="date" value={value.date} onChange={(_, d) => onChange({ date: d.value })} /></Field>
      <span className="gp-inline-btns">
        <Button type="submit" appearance="primary" disabled={!value.name.trim()}>{saveLabel}</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </span>
    </form>
  );
}
