/** A project's Plan: its phases, each phase's milestones, the gate closing it and the gate's criteria — where admins
 *  build and maintain the programme. Rules: domain/setup.ts (structure) and domain/stageGate.ts (dates, status). */
import {
  Button, Checkbox, Dropdown, Field, Input, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Option, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, Add20Regular, Checkmark16Regular, CheckmarkCircle16Filled, ChevronDown16Regular, ChevronRight16Regular, Circle16Regular, Delete16Regular, Dismiss16Regular, Edit16Regular, LockClosed16Regular, MoreHorizontal16Regular, Person16Regular
} from "@fluentui/react-icons";
import { useCallback, useMemo, useState } from "react";
import { PhaseType, ProjectType, RECORD_STATUS_LABEL, RecordStatus } from "../domain/choices.ts";
import { fmtDay, fmtRange, inclusiveWorkdays, isISODay } from "../domain/dates.ts";
import {
  addGate, assignableNames, assignMilestone, isGated, isMilestoneDone, removeMilestone,
  removePhase, renamePhase, saveMilestone, setBaseline, setMilestoneDone, clearBaseline, hasBaseline, subPhaseOf
} from "../domain/setup.ts";
import { indexPortfolio, isGateOpen, previewScheduleChange, reschedulePhase, setGateDate, setPhaseStatus, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, ISODay, Milestone, Phase, Project } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { AddPhaseForm, combine, ConfirmDialog, GateForm, SaveTemplateDialog } from "./setupForms.tsx";
import { Requirements } from "./Requirements.tsx";
import { escapeCloses } from "./InlineEdit.tsx";
import { useLiveGrid } from "./LiveGrid.tsx";
import { phaseHue } from "./Timeline.tsx";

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
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [adding, setAdding] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [editGate, setEditGate] = useState<Gate>();
  const [confirm, setConfirm] = useState<Confirm>();
  const phases = programme.phases;
  const toggleExpand = (id: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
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

  const askRemovePhase = (pl: PhasePlan) => {
    const out = removePhase(pl.phase, data);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    setConfirm({
      title: `Remove ${pl.phase.name}?`, action: "Remove phase",
      body: "Removes its gate too. Can't be undone.",
      run: () => run(`Removed ${pl.phase.name}`, out)
    });
  };

  return (
    <div className="gp-plan">
      <section className="gp-panel gp-panel-flush">
        {/* Stacked phase list with expandable checklists (gate requirements + milestones). */}
        <h3 className="gp-sr-only">Plan</h3>
        <div className="gp-tabletools">
          <span className="gp-spacer" />
          {admin && (
            <>
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Tooltip content="Plan actions" relationship="label">
                    <Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label="Plan actions" disabled={!phases.length} />
                  </Tooltip>
                </MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem onClick={() => setSavingTemplate(true)}>Save as template</MenuItem>
                  <MenuItem onClick={baseline}>Set baseline</MenuItem>
                  {based && <MenuItem onClick={unbaseline}>Remove baseline</MenuItem>}
                </MenuList></MenuPopover>
              </Menu>
              <Button size="small" appearance="primary" icon={<Add20Regular />} onClick={() => setAdding(true)}>Add phase</Button>
            </>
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
            {admin && (
              <Button appearance="primary" icon={<Add20Regular />} onClick={() => setAdding(true)}>Add phase</Button>
            )}
          </div>
        )}
        {phases.length > 0 && (
          <PhaseList ctx={ctx} programme={programme} admin={admin} run={run}
            collapsed={collapsed} onToggleExpand={toggleExpand}
            onEditGate={(g) => setEditGate(g)} onRemove={askRemovePhase}
            onAddGate={(pl) => run(`Gate added to ${pl.phase.name}`, addGate(pl.phase, data, tempId, PHASE_FORUM(programme)))} />
        )}
      </section>

      {adding && <AddPhaseForm ctx={ctx} project={project} onCancel={() => setAdding(false)} />}
      {savingTemplate && <SaveTemplateDialog ctx={ctx} project={project} onCancel={() => setSavingTemplate(false)} />}
      {editGate && <GateForm ctx={ctx} gate={editGate} onCancel={() => setEditGate(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}

type PhaseRow = PhasePlan & { id: string };
type PhaseDraft = { name: string; start: string; end: string; status: number; gateDue: string };

/** Stacked phase cards for the project workspace: read-only headers expand/collapse checklists, while explicit Edit opens an inline form. */
function PhaseList({ ctx, programme, admin, run, collapsed, onToggleExpand, onEditGate, onRemove, onAddGate }: {
  ctx: Ctx; programme: Programme; admin: boolean; run: Run;
  collapsed: Set<string>; onToggleExpand(id: string): void;
  onEditGate(g: Gate): void; onRemove(pl: PhasePlan): void; onAddGate(pl: PhasePlan): void;
}) {
  const { data } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const [milestoneShown, setMilestoneShown] = useState<Set<string>>(() => new Set());
  const rows: PhaseRow[] = useMemo(() => programme.phases.map((pl) => ({ ...pl, id: pl.phase.id })), [programme.phases]);
  const projectPhases = useMemo(() => programme.phases.map((p) => p.phase), [programme.phases]);

  const makeDraft = useCallback((r?: PhaseRow): PhaseDraft => ({
    name: r?.phase.name ?? "",
    start: r?.phase.start ?? "",
    end: r?.phase.end ?? "",
    status: r?.phase.status ?? RecordStatus.NotStarted,
    gateDue: r?.gate?.due ?? ""
  }), []);

  const validate = useCallback((d: PhaseDraft, r?: PhaseRow): Outcome => {
    if (!r) return { ok: false, reason: "Select a phase to edit." };
    const ph = r.phase;
    const outs: Outcome[] = [];
    if (d.name.trim() !== ph.name) outs.push(renamePhase(ph, d.name));
    const datesChanged = d.start !== (ph.start ?? "") || d.end !== (ph.end ?? "");
    const gateChanged = !!r.gate && d.gateDue !== (r.gate.due ?? "");
    if (datesChanged) {
      if (!d.start || !d.end) return { ok: false, reason: "Enter both start and end dates." };
      if (gateChanged && !d.gateDue) return { ok: false, reason: "Pick a gate date." };
      outs.push(reschedulePhase(projectPhases, ix.gateByPhase, ph.id, d.start as ISODay, d.end as ISODay, ix.milestones, gateChanged ? d.gateDue as ISODay : undefined));
    } else if (gateChanged) {
      if (!d.gateDue) return { ok: false, reason: "Pick a gate date." };
      outs.push(setGateDate(projectPhases, ix.gateByPhase, r.gate!.id, d.gateDue === ph.end ? undefined : d.gateDue as ISODay, ix.milestones));
    }
    if (d.status !== (ph.status ?? RecordStatus.NotStarted)) {
      outs.push(setPhaseStatus(r, d.status));
    }
    return combine(...outs);
  }, [projectPhases, ix.gateByPhase, ix.milestones]);

  const grid = useLiveGrid<PhaseRow, PhaseDraft>({
    ctx, rows, canEdit: admin, need: "admin", makeDraft, validate,
    label: (d) => `${d.name.trim() || "Phase"} updated`
  });

  // Live pre-save consequence summary when editing phase/gate dates inline (mirrors Roadmap drag preview).
  const editPreview = useMemo(() => {
    if (!grid.edit?.row || !grid.out?.ok || !grid.out.patches.length) return undefined;
    if (!grid.out.patches.some((pt) => pt.collection === "phases" || pt.collection === "gates")) return undefined;
    const pv = previewScheduleChange(programme, ix, grid.out, ctx.today, grid.edit.row.id);
    if (!pv.ok || (pv.pushedPhases === 0 && pv.openingSlipDays === 0)) return undefined;
    const parts: string[] = [];
    if (pv.pushedPhases > 0) parts.push(`Pushes ${pv.pushedPhases} later ${pv.pushedPhases === 1 ? "phase" : "phases"}`);
    if (pv.openingSlipDays > 0) parts.push(`Opening +${pv.openingSlipDays}d late`);
    else if (programme.project.opening) parts.push("Opening on track");
    return { text: parts.join(" · "), risk: pv.openingSlipDays > 0 };
  }, [grid.edit?.row, grid.out, programme, ix, ctx.today]);

  const pr = programme.project;
  const permanent = pr.type === ProjectType.Permanent;
  const after = (pl: PhaseRow) => pl.phase.type === PhaseType.Deinstall;
  const beforeRows = rows.filter((r) => !after(r));
  const afterRows = rows.filter(after);
  const daysText = (s?: string, e?: string) => (s && e && isISODay(s) && isISODay(e) && e >= s ? `${inclusiveWorkdays(s, e)}d` : undefined);

  const renderCard = (pl: PhaseRow) => {
    const ph = pl.phase;
    const of = subPhaseOf(ph, projectPhases);
    const g = pl.gate;
    const a = pl.assessment;
    const hue = phaseHue(pl);
    const editing = grid.edit?.row?.id === pl.id;
    const isExp = !collapsed.has(pl.id);
    const ms = pl.milestones;
    const msDone = ms.filter((m) => m.done).length;
    const criteria = g ? sortCriteria(data.gateCriteria.filter((c) => c.gateId === g.id)) : [];
    const rawMilestones = data.milestones.filter((m) => m.phaseId === ph.id)
      .sort((x, y) => (x.date ?? "").localeCompare(y.date ?? "") || x.name.localeCompare(y.name));
    const canDelete = admin && (!g || (!isGateOpen(g) && a?.state !== "failed" && !data.gateDecisions.some((d) => d.gateId === g.id)));

    return (
      <div
        key={pl.id}
        role="listitem"
        className={
          "gp-plan-card"
          + (of ? " is-sub" : "")
          + (pl.locked ? " is-locked" : "")
          + (editing ? " is-editing" : "")
          + (isExp ? " is-expanded" : "")
          + (grid.savedId === pl.id ? " is-saved" : "")
        }
      >
        {editing ? (
          <div className="gp-plan-card-edit" onKeyDown={(e) => grid.onEditKey(e)}>
            <div className="gp-plan-edit-grid">
              <Field label={of ? "Sub-phase name" : "Phase name"} className="gp-plan-edit-name">
                <Input
                  ref={grid.firstFieldRef}
                  size="small"
                  aria-label={of ? "Sub-phase name" : "Phase name"}
                  value={grid.edit!.draft.name}
                  onChange={(_, x) => grid.patch({ name: x.value })}
                />
              </Field>
              <Field label="Status" className="gp-plan-edit-status">
                <Dropdown
                  size="small"
                  aria-label="Status"
                  value={RECORD_STATUS_LABEL[grid.edit!.draft.status] ?? ""}
                  selectedOptions={[String(grid.edit!.draft.status)]}
                  onOptionSelect={(_, x) => x.optionValue && grid.patch({ status: Number(x.optionValue) })}
                >
                  {Object.entries(RECORD_STATUS_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
                </Dropdown>
              </Field>
              <Field label="Start">
                <Input
                  size="small"
                  type="date"
                  aria-label="Start date"
                  disabled={!!g && isGateOpen(g)}
                  value={grid.edit!.draft.start}
                  onChange={(_, x) => grid.patch({ start: x.value })}
                />
              </Field>
              <Field label="End">
                <Input
                  size="small"
                  type="date"
                  aria-label="End date"
                  disabled={!!g && isGateOpen(g)}
                  value={grid.edit!.draft.end}
                  onChange={(_, x) => grid.patch({ end: x.value })}
                />
              </Field>
              {g && (
                <Field label="Gate date">
                  <Input
                    size="small"
                    type="date"
                    aria-label="Gate date"
                    disabled={isGateOpen(g)}
                    value={grid.edit!.draft.gateDue}
                    onChange={(_, x) => grid.patch({ gateDue: x.value })}
                  />
                </Field>
              )}
            </div>
            {editPreview && !grid.reason && (
              <div className={"gp-plan-preview" + (editPreview.risk ? " is-risk" : "")} role="status" aria-live="polite">
                {editPreview.text} — press Enter to save or Esc to cancel.
              </div>
            )}
            {grid.reason && (
              <div className="gp-lg-note" role="alert">{grid.reason}</div>
            )}
            <div className="gp-plan-card-editacts">
              <Button size="small" appearance="primary" icon={<Checkmark16Regular />} disabled={!grid.out?.ok} onClick={grid.save}>Save</Button>
              <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} onClick={() => grid.close()}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="gp-plan-row">
            <button
              type="button"
              className="gp-plan-row-toggle"
              aria-expanded={isExp}
              aria-label={`${isExp ? "Collapse" : "Expand"} ${ph.name}`}
              onClick={() => onToggleExpand(pl.id)}
            >
              <span className="gp-expand-btn" aria-hidden="true">
                {isExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
              </span>
              <span className={`gp-plan-dot ${hue}`} aria-hidden="true" />
              <span className="gp-plan-row-main">
                <span className="gp-plan-row-name">
                  {ph.name}
                  {pl.locked && <LockClosed16Regular className="gp-plan-lock" aria-label="Locked" />}
                </span>
                <span className="gp-plan-row-dates">
                  {ph.start || ph.end ? fmtRange(ph.start, ph.end) : "No dates"}
                  {pl.slip > 0 && <span className="gp-cell-bad"> · +{pl.slip}d</span>}
                  {ms.length > 0 && !isExp && <span> · {msDone}/{ms.length} ms</span>}
                </span>
              </span>
            </button>
            <div className="gp-plan-row-end">
              {g && a ? (
                <button type="button" className={"gp-plan-gatebtn is-" + a.state} onClick={() => ctx.open({ type: "gate", id: g.id })}>
                  <GateMark state={a.state} readiness={a.readiness} size={13} locked={pl.locked} />
                  <span>{a.open ? GATE_STATE_LABEL[a.state] : a.total ? `${a.met + a.waived}/${a.total}` : GATE_STATE_LABEL[a.state]}</span>
                </button>
              ) : admin && isGated(ph.type) ? (
                <Button size="small" appearance="subtle" onClick={() => onAddGate(pl)}>+ Gate</Button>
              ) : null}
              {admin && (
                <span className="gp-plan-row-tools">
                  <Tooltip content={`Edit ${ph.name}`} relationship="label">
                    <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${ph.name}`} onClick={() => grid.open(pl)} />
                  </Tooltip>
                  {canDelete && (
                    <Tooltip content={`Remove ${ph.name}`} relationship="label">
                      <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Remove ${ph.name}`} onClick={() => onRemove(pl)} />
                    </Tooltip>
                  )}
                </span>
              )}
            </div>
          </div>
        )}

        {isExp && (
          <div className="gp-plan-card-body">
            {g && a ? (
              <div className="gp-plan-expanded-sec">
                <div className="gp-plan-expanded-head">
                  <span className="gp-plan-expanded-k">
                    Requirements{a.total > 0 && ` (${a.met + a.waived}/${a.total})`}
                  </span>
                  <span className="gp-spacer" />
                  {admin && (
                    <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => onEditGate(g)}>Edit gate</Button>
                  )}
                </div>
                <Requirements ctx={ctx} gate={g} criteria={criteria} admin={admin} decided={a.open || a.state === "failed"} run={run} />
              </div>
            ) : (
              admin && isGated(ph.type) && (
                <div className="gp-plan-expanded-sec">
                  <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => onAddGate(pl)}>Add gate</Button>
                </div>
              )
            )}
            {(rawMilestones.length > 0 || milestoneShown.has(pl.id)) ? (
              <div className="gp-plan-expanded-sec">
                <div className="gp-plan-expanded-k">Milestones {rawMilestones.length > 0 && <span>({msDone}/{rawMilestones.length})</span>}</div>
                <Milestones ctx={ctx} phase={ph} gate={g} list={rawMilestones} admin={admin} run={run} />
              </div>
            ) : admin && ph.status !== RecordStatus.Complete ? (
              <div className="gp-plan-expanded-sec">
                <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />}
                  onClick={() => setMilestoneShown((prev) => new Set([...prev, pl.id]))}>
                  Milestone
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    );
  };

  const renderGrouped = (list: PhaseRow[]) => {
    const out: ReturnType<typeof renderCard>[] = [];
    let i = 0;
    while (i < list.length) {
      const parent = subPhaseOf(list[i].phase, projectPhases);
      if (!parent) {
        out.push(renderCard(list[i]));
        i++;
        continue;
      }
      const group: PhaseRow[] = [];
      while (i < list.length && subPhaseOf(list[i].phase, projectPhases) === parent) {
        group.push(list[i]);
        i++;
      }
      const firstStart = group.map((r) => r.phase.start).filter(Boolean).sort()[0];
      const lastEnd = group.map((r) => r.phase.end).filter(Boolean).sort().at(-1);
      const groupHue = phaseHue(group[0]);
      out.push(
        <div key={`group-${parent}-${group[0].id}`} className="gp-plan-group">
          <div className="gp-plan-group-head">
            <span className={"gp-plan-dot " + groupHue} aria-hidden="true" />
            <span className="gp-plan-group-name">{parent}</span>
            {firstStart && lastEnd && (
              <span className="gp-plan-group-dates">{fmtRange(firstStart, lastEnd)}</span>
            )}
          </div>
          <div className="gp-plan-group-items">
            {group.map(renderCard)}
          </div>
        </div>
      );
    }
    return out;
  };

  return (
    <div className="gp-plan-list" role="list" aria-label="Project phases">
      {renderGrouped(beforeRows)}
      {pr.opening && (
        <div className="gp-plan-runcard" role="listitem">
          <span className="gp-plan-runlabel">
            {permanent ? "Opens to public" : "Open to public"}
          </span>
          <span className="gp-plan-rundates">
            {!permanent && pr.closing ? fmtRange(pr.opening, pr.closing) : fmtDay(pr.opening, true)}
            {!permanent && pr.closing && daysText(pr.opening, pr.closing) && (
              <span className="gp-muted"> · {daysText(pr.opening, pr.closing)}</span>
            )}
          </span>
          <span className="gp-pill is-run">{permanent ? "Permanent" : "Exhibition run"}</span>
        </div>
      )}
      {renderGrouped(afterRows)}
    </div>
  );
}

/** New gates use the approver the project's other gates use. */
const PHASE_FORUM = (p: Programme) => p.phases.find((x) => x.gate?.forum)?.gate?.forum;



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
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Button size="small" appearance="subtle" className="gp-more" icon={<MoreHorizontal16Regular />} aria-label={`More actions for ${m.name}`} />
                </MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem icon={<Edit16Regular />} onClick={() => setEditing({ id: m.id, name: m.name, date: m.date ?? "" })}>Edit</MenuItem>
                  <MenuItem icon={<Delete16Regular />} onClick={() => setRemoving(m)}>Remove</MenuItem>
                </MenuList></MenuPopover>
              </Menu>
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
