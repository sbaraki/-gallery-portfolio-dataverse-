/** A project's Plan: its phases, the gate closing each phase and the gate's requirements — where admins
 *  build and maintain the programme. Rules: domain/setup.ts (structure) and domain/stageGate.ts (dates, status). */
import {
  Button, Checkbox, Field, Input, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, Checkmark16Regular, ChevronDown16Regular, ChevronRight16Regular, Delete16Regular, Dismiss16Regular, Edit16Regular, LockClosed16Regular, MoreHorizontal16Regular, Person16Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { PhaseType, ProjectType, RecordStatus } from "../domain/choices.ts";
import { buildNonWorkingSet, fmtDay, fmtRange, inclusiveWorkdays, isISODay } from "../domain/dates.ts";
import {
  addGate, isGated,
  removePhase, renamePhase, setBaseline, clearBaseline, hasBaseline, subPhaseOf
} from "../domain/setup.ts";
import { indexPortfolio, isGateOpen, previewScheduleChange, reschedulePhase, setGateDate, setPhaseStatus, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, ISODay, Project, User } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { ItemLink, Person } from "./bits.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { AddPhaseForm, combine, ConfirmDialog, GateForm, SaveTemplateDialog } from "./setupForms.tsx";
import { Requirements } from "./Requirements.tsx";
import { ComponentsSection } from "./ComponentsTab.tsx";
import { useLiveGrid } from "./LiveGrid.tsx";

type Confirm = { title: string; body?: string; action: string; run(): void };
export type Run = (label: string, o: Outcome, need?: "customizer" | "admin" | "member") => void;

/** Apply a rules outcome through the shell, or explain the refusal. Shared by the Plan tab and the record modals. */
export const runner = (ctx: Ctx): Run => (label, out, need = "admin") => {
  if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
  if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, need);
};

/** Who is responsible: a quiet button showing the person (or "Assign"); the menu lists the project's team.
 *  Someone who has left the team still shows on what they held, and can be replaced or cleared. */
export function AssignMenu({ value, team, users, canAssign, what, onAssign }: {
  value?: string; team: string[]; users?: readonly User[]; canAssign: boolean; what: string; onAssign(name: string | undefined): void;
}) {
  if (!canAssign) return value ? <span className="gp-assign is-ro"><Person name={value} users={users} size={16} /></span> : null;
  const names = value && !team.includes(value) ? [...team, value] : team;
  return (
    <Menu checkedValues={{ who: [value ?? ""] }} onCheckedValueChange={(_, d) => onAssign(d.checkedItems[0] || undefined)}>
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className={"gp-assign" + (value ? "" : " is-empty")}
          aria-label={value ? `${what}: assigned to ${value}. Change` : `Assign ${what}`}>
          {value ? <Person name={value} users={users} size={16} /> : (
            <span className="gp-assign-empty">
              <Person16Regular aria-hidden="true" />
              <span>Assign</span>
            </span>
          )}
        </Button>
      </MenuTrigger>
      <MenuPopover><MenuList>
        {!team.length && <MenuItem disabled>No one on this project's team yet</MenuItem>}
        {names.map((n) => (
          <MenuItemRadio key={n} name="who" value={n} disabled={!team.includes(n)}>
            {team.includes(n) ? <Person name={n} users={users} size={16} /> : `${n} (not on the team)`}
          </MenuItemRadio>
        ))}
        {value && <MenuDivider />}
        {value && <MenuItemRadio name="who" value="">Unassigned</MenuItemRadio>}
      </MenuList></MenuPopover>
    </Menu>
  );
}

export function PlanTab({ ctx, project, programme, alerts, onAddPhase, onEditGate, onLogItem, componentFilter, onComponentFilter }: {
  ctx: Ctx; project: Project; programme: Programme; alerts?: ReactNode;
  onAddPhase?(): void; onEditGate?(gate: Gate): void; onLogItem?(criterionId: string): void;
  componentFilter?: string; onComponentFilter?(componentId: string | undefined): void;
}) {
  const { data } = ctx;
  const admin = ctx.can("admin");
  const canSchedule = ctx.can("customizer");
  const [expandOverrides, setExpandOverrides] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [editGate, setEditGate] = useState<Gate>();
  const [confirm, setConfirm] = useState<Confirm>();
  const phases = programme.phases;
  // When jumping from Components -> Plan filtered to a component, expand phases that have items for that component.
  useEffect(() => {
    if (!componentFilter) return;
    const matchingPhaseIds: string[] = [];
    for (const pl of phases) {
      if (pl.gate && data.gateCriteria.some((c) => c.gateId === pl.gate!.id && c.componentId === componentFilter)) {
        matchingPhaseIds.push(pl.phase.id);
      }
    }
    if (matchingPhaseIds.length > 0) {
      setExpandOverrides((prev) => {
        const next = { ...prev };
        for (const id of matchingPhaseIds) next[id] = true;
        return next;
      });
    }
  }, [componentFilter, phases, data.gateCriteria]);
  // Default view: keep phases collapsed so the full programme + Open/Deinstall reads at a glance;
  // the right summary rail holds the active gate's 1-click checklist.
  const isPhaseExpanded = (pl: PhasePlan) => expandOverrides[pl.phase.id] ?? false;
  const toggleExpand = (pl: PhasePlan) =>
    setExpandOverrides((prev) => ({ ...prev, [pl.phase.id]: !isPhaseExpanded(pl) }));
  /** Apply, or explain the refusal: every button goes through the rules. */
  const run = runner(ctx);
  const baseline = () => {
    const out = setBaseline(project, phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Set baseline?", action: "Set baseline", run: () => run("Baseline set", out, "customizer") });
  };
  const based = hasBaseline(project, phases.map((p) => p.phase));
  const unbaseline = () => {
    const out = clearBaseline(project, phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Remove baseline?", action: "Remove baseline", run: () => run("Baseline removed", out, "customizer") });
  };

  const askRemovePhase = (pl: PhasePlan) => {
    const out = removePhase(pl.phase, data);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    setConfirm({
      title: `Remove ${pl.phase.name}?`, action: "Remove phase",
      body: "Removes its gate too. Can't be undone.",
      run: () => run(`Removed ${pl.phase.name}`, out, "customizer")
    });
  };

  return (
    <div className="gp-plan">
      <section className="gp-sb-section">
        {/* Stacked phase list with expandable checklists (gate requirements + milestones). */}
        <div className="gp-tab-head">
          <h3 className="gp-tab-head-title">
            Phases{phases.length > 0 && <span className="gp-tab-head-count">{phases.length}</span>}
          </h3>
          {canSchedule && (
            <div className="gp-tab-head-acts">
              {phases.length > 0 && (
                <Menu positioning="below-end">
                  <MenuTrigger disableButtonEnhancement>
                    <Tooltip content="Plan actions" relationship="label">
                      <Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label="Plan actions" />
                    </Tooltip>
                  </MenuTrigger>
                  <MenuPopover><MenuList>
                    <MenuItem onClick={() => setSavingTemplate(true)}>Save as template</MenuItem>
                    <MenuItem onClick={baseline}>Set baseline</MenuItem>
                    {based && <MenuItem onClick={unbaseline}>Remove baseline</MenuItem>}
                  </MenuList></MenuPopover>
                </Menu>
              )}
              <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => onAddPhase ? onAddPhase() : setAdding(true)}>Add phase</Button>
            </div>
          )}
        </div>
        {alerts}
        {programme.warnings.length > 0 && (
          <MessageBar intent="warning" layout="multiline" className="gp-plan-warn">
            <MessageBarBody>{programme.warnings.map((w) => <div key={w}>{w}</div>)}</MessageBarBody>
          </MessageBar>
        )}
        {!phases.length && (
          <div className="gp-empty">
            <p>No phases yet.</p>
          </div>
        )}
        {phases.length > 0 && (
          <PhaseList ctx={ctx} programme={programme} admin={admin} canSchedule={canSchedule} run={run}
            isExpanded={isPhaseExpanded} onToggleExpand={toggleExpand}
            onEditGate={(g) => onEditGate ? onEditGate(g) : setEditGate(g)} onRemove={askRemovePhase} onLogItem={onLogItem}
            componentFilter={componentFilter} onComponentFilter={onComponentFilter}
            onAddGate={(pl) => run(`Gate added to ${pl.phase.name}`, addGate(pl.phase, data, tempId, PHASE_FORUM(programme)), "customizer")} />
        )}
      </section>

      <ComponentsSection
        ctx={ctx}
        project={project}
        activeComponentId={componentFilter}
        onSelectComponent={(id) => onComponentFilter?.(id)}
      />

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
function PhaseList({ ctx, programme, admin, canSchedule, run, isExpanded, onToggleExpand, onEditGate, onRemove, onAddGate, onLogItem, componentFilter, onComponentFilter }: {
  ctx: Ctx; programme: Programme; admin: boolean; canSchedule: boolean; run: Run;
  isExpanded(pl: PhasePlan): boolean; onToggleExpand(pl: PhasePlan): void;
  onEditGate(g: Gate): void; onRemove(pl: PhasePlan): void; onAddGate(pl: PhasePlan): void; onLogItem?(criterionId: string): void;
  componentFilter?: string; onComponentFilter?(componentId: string | undefined): void;
}) {
  const { data } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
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
      outs.push(reschedulePhase(projectPhases, ix.gateByPhase, ph.id, d.start as ISODay, d.end as ISODay, ix.milestones, gateChanged ? d.gateDue as ISODay : undefined, { allowOverlap: r.fastTracked, nonWorking }));
    } else if (gateChanged) {
      if (!d.gateDue) return { ok: false, reason: "Pick a gate date." };
      outs.push(setGateDate(projectPhases, ix.gateByPhase, r.gate!.id, d.gateDue as ISODay, ix.milestones, nonWorking));
    }
    if (d.status !== (ph.status ?? RecordStatus.NotStarted)) {
      outs.push(setPhaseStatus(r, d.status));
    }
    return combine(...outs);
  }, [projectPhases, ix.gateByPhase, ix.milestones, nonWorking]);

  const grid = useLiveGrid<PhaseRow, PhaseDraft>({
    ctx, rows, canEdit: canSchedule, need: "customizer", makeDraft, validate,
    label: (d) => `${d.name.trim() || "Phase"} updated`
  });

  // Live pre-save consequence summary when editing phase/gate dates inline (mirrors Roadmap drag preview).
  const editPreview = useMemo(() => {
    if (!grid.edit?.row || !grid.out?.ok || !grid.out.patches.length) return undefined;
    if (!grid.out.patches.some((pt) => pt.collection === "phases" || pt.collection === "gates")) return undefined;
    const pv = previewScheduleChange(programme, ix, grid.out, ctx.today, grid.edit.row.id, nonWorking);
    if (!pv.ok || (pv.pushedPhases === 0 && pv.openingSlipDays === 0 && !pv.nonWorkingDaysSpanned)) return undefined;
    const parts: string[] = [];
    if (pv.nonWorkingDaysSpanned) parts.push(`Spans ${pv.nonWorkingDaysSpanned} non-working ${pv.nonWorkingDaysSpanned === 1 ? "day" : "days"}`);
    if (pv.pushedPhases > 0) parts.push(`Pushes ${pv.pushedPhases} later ${pv.pushedPhases === 1 ? "phase" : "phases"}`);
    if (pv.openingSlipDays > 0) parts.push(`Opening +${pv.openingSlipDays}d late`);
    else if (programme.project.opening) parts.push("Opening on track");
    return { text: parts.join(" · "), risk: pv.openingSlipDays > 0 };
  }, [grid.edit?.row, grid.out, programme, ix, ctx.today, nonWorking]);

  const pr = programme.project;
  const permanent = pr.type === ProjectType.Permanent;
  const after = (pl: PhaseRow) => pl.phase.type === PhaseType.Deinstall;
  const beforeRows = rows.filter((r) => !after(r));
  const afterRows = rows.filter(after);
  const daysText = (s?: string, e?: string) => (s && e && isISODay(s) && isISODay(e) && e >= s ? `${inclusiveWorkdays(s, e, nonWorking)}d` : undefined);

  const renderCard = (pl: PhaseRow) => {
    const ph = pl.phase;
    const of = subPhaseOf(ph, projectPhases);
    const g = pl.gate;
    const a = pl.assessment;
    const editing = grid.edit?.row?.id === pl.id;
    const isExp = isExpanded(pl);
    const criteria = g ? sortCriteria(data.gateCriteria.filter((c) => c.gateId === g.id)) : [];
    const canDelete = canSchedule && (!g || (!isGateOpen(g) && a?.state !== "failed" && !data.gateDecisions.some((d) => d.gateId === g.id)));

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
              {ph.type === PhaseType.Deinstall && !g && (
                <Field label="Status" className="gp-plan-edit-status">
                  <Checkbox
                    checked={grid.edit!.draft.status === RecordStatus.Complete}
                    label="Mark complete"
                    onChange={(_, x) => grid.patch({ status: x.checked ? RecordStatus.Complete : RecordStatus.NotStarted })}
                  />
                </Field>
              )}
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
                  min={grid.edit!.draft.start || undefined}
                  disabled={!!g && isGateOpen(g)}
                  value={grid.edit!.draft.end}
                  onChange={(_, x) => grid.patch({ end: x.value, ...(g ? { gateDue: x.value } : {}) })}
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
                    onChange={(_, x) => grid.patch({ gateDue: x.value, end: x.value })}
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
              onClick={() => onToggleExpand(pl)}
            >
              <span className="gp-expand-btn" aria-hidden="true">
                {isExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
              </span>
              <span className="gp-plan-row-main">
                <span className="gp-plan-row-name">
                  {ph.name}
                  {pl.locked && <LockClosed16Regular className="gp-plan-lock" aria-label="Locked" />}
                </span>
                <span className="gp-plan-row-dates">
                  {ph.start || ph.end ? fmtRange(ph.start, ph.end) : "No dates"}
                  {pl.slip > 0 && <span className="gp-cell-bad"> · +{pl.slip}d</span>}
                </span>
              </span>
            </button>
            <div className="gp-plan-row-end">
              <ItemLink className="gp-item-link-row" ctx={ctx} target={g ? { type: "gate", id: g.id } : { type: "phase", id: ph.id }} label={ph.name} />
              {canSchedule && (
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
              {g && a ? (
                <button type="button" className={"gp-plan-gatebtn is-" + a.state} onClick={() => ctx.open({ type: "gate", id: g.id })}>
                  <GateMark state={a.state} readiness={a.readiness} size={13} locked={pl.locked} />
                  <span>{a.open ? GATE_STATE_LABEL[a.state] : a.total ? `${a.met + a.waived}/${a.total}` : GATE_STATE_LABEL[a.state]}</span>
                </button>
              ) : canSchedule && isGated(ph.type) ? (
                <Button size="small" appearance="subtle" onClick={() => onAddGate(pl)}>+ Gate</Button>
              ) : null}
            </div>
          </div>
        )}

        {isExp && (
          <div className="gp-plan-card-body">
            {g && a ? (
              <div className="gp-plan-expanded-sec">
                <Requirements
                  ctx={ctx}
                  gate={g}
                  criteria={criteria}
                  admin={admin}
                  decided={a.open || a.state === "failed"}
                  run={run}
                  onLogItem={onLogItem}
                  componentFilter={componentFilter}
                  onComponentFilter={onComponentFilter}
                  footerEnd={canSchedule ? (
                    <Button size="small" appearance="subtle" className="gp-plan-editgate" icon={<Edit16Regular />} onClick={() => onEditGate(g)}>Edit gate</Button>
                  ) : undefined}
                />
              </div>
            ) : (
              canSchedule && isGated(ph.type) && (
                <div className="gp-plan-expanded-sec">
                  <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => onAddGate(pl)}>Add gate</Button>
                </div>
              )
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="gp-plan-list" role="list" aria-label="Project phases">
      {beforeRows.map(renderCard)}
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
      {afterRows.map(renderCard)}
    </div>
  );
}

/** New gates use the approver the project's other gates use. */
const PHASE_FORUM = (p: Programme) => p.phases.find((x) => x.gate?.forum)?.gate?.forum;
