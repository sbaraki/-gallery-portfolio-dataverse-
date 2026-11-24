/** A project's Plan: its phases, each phase's milestones, the gate closing it and the gate's criteria — where admins
 *  build and maintain the programme. Rules: domain/setup.ts (structure) and domain/stageGate.ts (dates, status). */
import {
  Button, Checkbox, Dropdown, Input, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Option, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, Add20Regular, ArrowDown16Regular, ArrowUp16Regular, Delete16Regular, Edit16Regular, LockClosed16Regular, Person16Regular
} from "@fluentui/react-icons";
import { useState } from "react";
import { CRITERION_LABEL, CriterionStatus, RECORD_STATUS_LABEL } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import {
  addCriterion, addGate, subPhaseOf, assignableNames, assignCriterion, assignMilestone, isGated, isMilestoneDone, moveCriterion, removeCriterion, removeMilestone,
  removePhase, renameCriterion, saveMilestone, setBaseline, setMilestoneDone, clearBaseline, hasBaseline
} from "../domain/setup.ts";
import { gateName, isGateOverride, setCriterion, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, GateCriterion, Milestone, Phase, Project } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { AddPhaseForm, ConfirmDialog, EditPhaseForm, GateForm, SaveTemplateDialog } from "./setupForms.tsx";

type Confirm = { title: string; body: string; action: string; run(): void };
export type Run = (label: string, o: Outcome, need?: "admin" | "member") => void;

/** Apply a rules outcome through the shell, or explain the refusal. Shared by the Plan tab and the roadmap's side panel. */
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
    setConfirm({ title: "Set baseline?", action: "Set baseline", body: "Today's dates become the baseline.", run: () => run("Baseline set", out) });
  };
  const based = hasBaseline(project, phases.map((p) => p.phase));
  const unbaseline = () => {
    const out = clearBaseline(project, phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Remove baseline?", action: "Remove baseline",
      body: "The chart and plan stop showing where this project's dates started. Set baseline adds one back from today's dates.",
      run: () => run("Baseline removed", out) });
  };

  return (
    <div className="gp-plan">
      <section className="gp-panel gp-panel-flush">
        <div className="gp-tabletools">
          <h2>Plan</h2>
          <span className="gp-spacer" />
          {admin && <Button onClick={() => setSavingTemplate(true)} disabled={!phases.length}>Save as template</Button>}
          {admin && <Button onClick={baseline} disabled={!phases.length}>Set baseline</Button>}
          {admin && based && <Button onClick={unbaseline}>Remove baseline</Button>}
          {admin && (
            <Button appearance="primary" icon={<Add20Regular />} onClick={() => setAdding(true)}>Add phase</Button>
          )}
        </div>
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
                setConfirm({ title: `Remove ${pl.phase.name}?`, action: "Remove",
                  body: "This deletes the phase with its gate, requirements and milestones. It can't be undone.",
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
    <li className={"gp-plan-phase" + (plan.locked ? " is-locked" : "")}>
      <div className="gp-plan-phase-head">
        <span className="gp-plan-step" aria-hidden="true" />
        <div className="gp-plan-phase-main">
          <h3>{ph.name}{plan.locked && <LockClosed16Regular aria-label="Locked" className="gp-plan-lock" />}</h3>
          <span className="gp-muted gp-small">
            {of && `Sub-phase of ${of} · `}
            {ph.start ? fmtRange(ph.start, ph.end) : "No dates"}
            {plan.slip > 0 && <span className="gp-rel is-overdue"> · running late</span>}
            {plan.baselineSlip ? <span> · {plan.baselineSlip > 0 ? `${plan.baselineSlip} days past baseline` : `${-plan.baselineSlip} days ahead`}</span> : null}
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

      <Milestones ctx={ctx} phase={ph} gate={gate} list={milestones} admin={admin} run={run} />

      {gate && a ? (
        <div className="gp-plan-gate">
          <div className="gp-plan-gate-head">
            <GateMark state={a.state} readiness={a.readiness} size={16} />
            <button type="button" className="gp-link-btn" onClick={() => ctx.go({ view: "roadmap", select: { type: "gate", id: gate.id } })}>
              <b>{gateName(gate)}</b>
            </button>
            <span className="gp-muted gp-small">
              {GATE_STATE_LABEL[a.state]} · {gate.due ? fmtDay(gate.due) : "No date"}{isGateOverride(gate, ph) ? " (set)" : ""}
              {gate.forum ? ` · ${gate.forum}` : ""}{a.total ? ` · ${a.met + a.waived}/${a.total} met` : ""}
            </span>
            <span className="gp-spacer" />
            {admin && <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => onEditGate(gate)}>Edit gate</Button>}
          </div>
          <Criteria ctx={ctx} gate={gate} criteria={criteria} admin={admin} decided={a.open || a.state === "failed"} run={run} />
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
  const canTick = ctx.can("member", phase.projectId);
  const team = assignableNames(ctx.data, phase.projectId);
  if (!list.length && !admin) return null;
  const add = () => {
    const out = saveMilestone(undefined, phase, gate, { name: draft.name, date: draft.date || undefined }, tempId);
    run("Milestone added", out);
    if (out.ok) { setDraft({ name: "", date: "" }); setAdding(false); }
  };
  const save = () => {
    const m = list.find((x) => x.id === editing?.id);
    if (m && editing) run("Milestone saved", saveMilestone(m, phase, gate, { name: editing.name, date: editing.date || undefined }, tempId));
    setEditing(undefined);
  };
  return (
    <div className="gp-plan-ms">
      <ul>
        {list.map((m) => editing?.id === m.id ? (
          <li key={m.id}>
            <form className="gp-ms-edit" onSubmit={(e) => { e.preventDefault(); save(); }}
              onKeyDown={(e) => { if (e.key === "Escape") setEditing(undefined); }}>
              <Input size="small" value={editing.name} autoFocus aria-label="Milestone" onChange={(_, d) => setEditing({ ...editing, name: d.value })} />
              <Input size="small" type="date" value={editing.date} aria-label="Date" onChange={(_, d) => setEditing({ ...editing, date: d.value })} />
              <Button size="small" type="submit" appearance="primary">Save</Button>
              <Button size="small" appearance="subtle" onClick={() => setEditing(undefined)}>Cancel</Button>
            </form>
          </li>
        ) : (
          <li key={m.id} className={isMilestoneDone(m) ? "is-done" : undefined}>
            <Checkbox className="gp-ms-check" checked={isMilestoneDone(m)} disabled={!canTick} label={m.name}
              onChange={(_, d) => run(`${m.name}: ${d.checked ? "done" : "reopened"}`, setMilestoneDone(m, !!d.checked), "member")} />
            <AssignMenu value={m.assignee} team={team} canAssign={canTick} what={m.name}
              onAssign={(who) => run(who ? `${m.name} assigned to ${who}` : `${m.name} unassigned`, assignMilestone(m, team, who), "member")} />
            <span className="gp-muted gp-small gp-ms-date">{m.date ? fmtDay(m.date, true) : "No date"}</span>
            {admin && (
              <span className="gp-crit-tools">
                <Tooltip content="Edit" relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditing({ id: m.id, name: m.name, date: m.date ?? "" })} /></Tooltip>
                <Tooltip content="Remove" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => run("Milestone removed", removeMilestone(m))} /></Tooltip>
              </span>
            )}
          </li>
        ))}
      </ul>
      {admin && (adding ? (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}>
          <Input size="small" value={draft.name} autoFocus onChange={(_, d) => setDraft({ ...draft, name: d.value })} placeholder="Milestone" aria-label={`New milestone in ${phase.name}`} />
          <Input size="small" type="date" value={draft.date} onChange={(_, d) => setDraft({ ...draft, date: d.value })} aria-label="Milestone date" />
          <Button size="small" type="submit" appearance="primary" disabled={!draft.name.trim()}>Add</Button>
          <Button size="small" appearance="subtle" onClick={() => setAdding(false)}>Cancel</Button>
        </form>
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>Milestone</Button>
      ))}
    </div>
  );
}

/** A gate's requirements: admins set status, word, order, add, remove and assign them until the gate is decided. */
export function Criteria({ ctx, gate, criteria, admin, decided, run }: {
  ctx: Ctx; gate: Gate; criteria: GateCriterion[]; admin: boolean; decided: boolean; run: Run;
}) {
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string }>();
  const editable = admin && !decided;
  const team = assignableNames(ctx.data, gate.projectId);
  const add = () => {
    const out = addCriterion(gate, criteria, draft, tempId);
    run(`Requirement added to ${gateName(gate)}`, out);
    if (out.ok) { setDraft(""); setAdding(false); }
  };
  const saveName = () => {
    if (!editing) return;
    const c = criteria.find((x) => x.id === editing.id);
    if (c) run("Requirement renamed", renameCriterion(gate, c, criteria, editing.name));
    setEditing(undefined);
  };
  return (
    <div className="gp-plan-crit">
      {!criteria.length && <p className="gp-muted gp-small">No requirements yet.</p>}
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
              <Input size="small" className="gp-crit-name" value={editing.name} autoFocus aria-label="Requirement"
                onChange={(_, d) => setEditing({ id: c.id, name: d.value })} onBlur={saveName}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveName(); } if (e.key === "Escape") setEditing(undefined); }} />
            ) : (
              <span className="gp-crit-name">
                {c.name}{c.evidence && <span className="gp-cell-sub">{c.evidence}</span>}
                <AssignMenu value={c.assignee} team={team} canAssign={editable} what={c.name}
                  onAssign={(who) => run(who ? `${c.name} assigned to ${who}` : `${c.name} unassigned`, assignCriterion(gate, c, team, who))} />
              </span>
            )}
            {editable && (
              <span className="gp-crit-tools">
                <Tooltip content="Edit" relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditing({ id: c.id, name: c.name })} /></Tooltip>
                <Tooltip content="Move up" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => run("Requirements reordered", moveCriterion(gate, criteria, c.id, -1))} /></Tooltip>
                <Tooltip content="Move down" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowDown16Regular />} disabled={i === criteria.length - 1} onClick={() => run("Requirements reordered", moveCriterion(gate, criteria, c.id, 1))} /></Tooltip>
                <Tooltip content="Remove" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => run(`Requirement removed from ${gateName(gate)}`, removeCriterion(gate, c))} /></Tooltip>
              </span>
            )}
          </li>
        ))}
      </ul>
      {editable && (adding ? (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}>
          <Input size="small" value={draft} autoFocus onChange={(_, d) => setDraft(d.value)} placeholder="Requirement" aria-label={`New requirement for ${gateName(gate)}`} />
          <Button size="small" type="submit" appearance="primary" disabled={!draft.trim()}>Add</Button>
          <Button size="small" appearance="subtle" onClick={() => setAdding(false)}>Cancel</Button>
        </form>
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>Requirement</Button>
      ))}
    </div>
  );
}

const critClass = (s?: number) => s === CriterionStatus.Met ? "met" : s === CriterionStatus.Waived ? "waived" : s === CriterionStatus.NotMet ? "notmet" : "pending";
const pillClass = (s?: number) => s === CriterionStatus.Met ? "is-ok" : s === CriterionStatus.NotMet ? "is-bad" : s === CriterionStatus.Waived ? "is-warn" : "is-neutral";
