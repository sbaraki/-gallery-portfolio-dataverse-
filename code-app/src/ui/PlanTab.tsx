/** A project's Plan: its phases, each phase's milestones, the gate closing it and the gate's criteria — where admins
 *  build and maintain the programme. Rules: domain/setup.ts (structure) and domain/stageGate.ts (dates, status). */
import {
  Button, Checkbox, Dropdown, Field, Input, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Option,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, Add20Regular, CheckmarkCircle16Filled, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, ChevronDown16Regular, ChevronRight16Regular, Circle16Regular, Delete16Regular, Edit16Regular, LockClosed16Regular, Person16Regular
} from "@fluentui/react-icons";
import { Fragment, useCallback, useMemo, useState } from "react";
import { CommentTarget, PhaseType, ProjectType, RECORD_STATUS_LABEL, RecordStatus } from "../domain/choices.ts";
import { commentCounts } from "../domain/comments.ts";
import { CommentThread, CommentToggle } from "./CommentThread.tsx";
import { fmtDay, fmtRange, workdaysBetween, daysBetween } from "../domain/dates.ts";
import {
  addGate, assignableNames, assignMilestone, isGated, isMilestoneDone, removeMilestone,
  removePhase, renamePhase, saveMilestone, setBaseline, setMilestoneDone, clearBaseline, hasBaseline, subPhaseOf
} from "../domain/setup.ts";
import { gateName, indexPortfolio, isGateOverride, reschedulePhase, setGateDate, setPhaseStatus, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, ISODay, Milestone, Phase, Project } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { AddPhaseForm, combine, ConfirmDialog, GateForm, SaveTemplateDialog } from "./setupForms.tsx";
import { Requirements } from "./Requirements.tsx";
import { escapeCloses } from "./InlineEdit.tsx";
import { LiveEditActions, LiveNoteRow, LiveRowActions, useLiveGrid } from "./LiveGrid.tsx";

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
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const open = new Set<string>();
    if (programme.currentGate) open.add(programme.currentGate.phase.id);
    return open;
  });
  const [adding, setAdding] = useState<"phase" | "subphase">();
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [editGate, setEditGate] = useState<Gate>();
  const [confirm, setConfirm] = useState<Confirm>();
  const phases = programme.phases;
  const allExpanded = phases.length > 0 && phases.every((p) => expanded.has(p.phase.id));
  const toggleExpand = (id: string) => setExpanded((prev) => {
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
        {/* Unified Schedule Grid with expandable phase checklists (milestones + gate requirements). */}
        <h3 className="gp-sr-only">Plan</h3>
        <div className="gp-tabletools">
          {phases.length > 0 && (
            <Button size="small" appearance="subtle" icon={allExpanded ? <ChevronDoubleUp20Regular /> : <ChevronDoubleDown20Regular />}
              onClick={() => setExpanded(allExpanded ? new Set() : new Set(phases.map((p) => p.phase.id)))}>
              {allExpanded ? "Collapse checklists" : "Expand all checklists"}
            </Button>
          )}
          <span className="gp-spacer" />
          {admin && (
            <>
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Button size="small" icon={<ChevronDown16Regular />} iconPosition="after" disabled={!phases.length}>Plan actions</Button>
                </MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem onClick={() => setSavingTemplate(true)}>Save as template</MenuItem>
                  <MenuItem onClick={baseline}>Set baseline</MenuItem>
                  {based && <MenuItem onClick={unbaseline}>Remove baseline</MenuItem>}
                </MenuList></MenuPopover>
              </Menu>
              <Button size="small" icon={<Add20Regular />} onClick={() => setAdding("subphase")}>Add sub-phase</Button>
              <Button size="small" appearance="primary" icon={<Add20Regular />} onClick={() => setAdding("phase")}>Add phase</Button>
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
              <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                <Button appearance="primary" icon={<Add20Regular />} onClick={() => setAdding("phase")}>Add phase</Button>
                <Button icon={<Add20Regular />} onClick={() => setAdding("subphase")}>Add sub-phase</Button>
              </div>
            )}
          </div>
        )}
        {phases.length > 0 && (
          <ScheduleGrid ctx={ctx} programme={programme} admin={admin} run={run}
            expanded={expanded} onToggleExpand={toggleExpand}
            onEditGate={(g) => setEditGate(g)} onRemove={askRemovePhase}
            onAddGate={(pl) => run(`Gate added to ${pl.phase.name}`, addGate(pl.phase, data, tempId, PHASE_FORUM(programme)))} />
        )}
      </section>

      {adding && <AddPhaseForm ctx={ctx} project={project} initialKind={adding} onCancel={() => setAdding(undefined)} />}
      {savingTemplate && <SaveTemplateDialog ctx={ctx} project={project} onCancel={() => setSavingTemplate(false)} />}
      {editGate && <GateForm ctx={ctx} gate={editGate} onCancel={() => setEditGate(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}

/** Live-grid schedule editor: edit phase names, start/end dates, status, and gate dates in place with live cascade. */
type PhaseRow = PhasePlan & { id: string };
type PhaseDraft = { name: string; start: string; end: string; status: number; gateDue: string };

function ScheduleGrid({ ctx, programme, admin, run, expanded, onToggleExpand, onEditGate, onRemove, onAddGate }: {
  ctx: Ctx; programme: Programme; admin: boolean; run: Run;
  expanded: Set<string>; onToggleExpand(id: string): void;
  onEditGate(g: Gate): void; onRemove(pl: PhasePlan): void; onAddGate(pl: PhasePlan): void;
}) {
  const { data } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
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
    const gateChanged = !!r.gate && !!d.gateDue && d.gateDue !== (r.gate.due ?? "");
    if (datesChanged) {
      if (!d.start || !d.end) return { ok: false, reason: "Enter both start and end dates." };
      const resched = reschedulePhase(projectPhases, ix.gateByPhase, ph.id, d.start as ISODay, d.end as ISODay, ix.milestones);
      if (!resched.ok) return resched;
      // When the user also explicitly moved this phase's gate in the same edit, let setGateDate own the gate patch.
      outs.push(gateChanged ? { ...resched, patches: resched.patches.filter((pt) => !(pt.collection === "gates" && pt.id === r.gate!.id)) } : resched);
    }
    if (d.status !== (ph.status ?? RecordStatus.NotStarted)) {
      outs.push(setPhaseStatus(r, d.status));
    }
    if (gateChanged) {
      outs.push(setGateDate(projectPhases, ix.gateByPhase, r.gate!.id, d.gateDue as ISODay, ix.milestones));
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
    const editedId = grid.edit.row.id;
    const phasePatch = new Map<string, { start?: ISODay; end?: ISODay }>();
    const gatePatch = new Map<string, { due?: ISODay }>();
    for (const pt of grid.out.patches) {
      if (pt.collection === "phases") phasePatch.set(pt.id, pt.set as { start?: ISODay; end?: ISODay });
      if (pt.collection === "gates") gatePatch.set(pt.id, pt.set as { due?: ISODay });
    }
    if (!phasePatch.size && !gatePatch.size) return undefined;
    let pushed = 0;
    for (const id of phasePatch.keys()) if (id !== editedId) pushed++;
    let ready: ISODay | undefined;
    for (const pl of programme.phases) {
      if (pl.phase.type === PhaseType.Deinstall) continue;
      const g = pl.gate;
      const gDue = g ? (gatePatch.get(g.id)?.due ?? g.due) : undefined;
      const pEnd = phasePatch.get(pl.phase.id)?.end ?? pl.phase.end;
      const cand = (g && !pl.assessment?.open ? gDue : undefined) ?? pEnd;
      if (cand && (!ready || cand > ready)) ready = cand;
    }
    const opening = programme.project.opening;
    const slip = opening && ready && ready > opening ? daysBetween(opening, ready) : 0;
    if (pushed === 0 && slip === 0) return undefined;
    const parts: string[] = [];
    if (pushed > 0) parts.push(`Pushes ${pushed} later ${pushed === 1 ? "phase" : "phases"}`);
    if (slip > 0) parts.push(`Opening +${slip}d late`);
    else if (opening) parts.push("Opening on track");
    return { text: parts.join(" · "), risk: slip > 0 };
  }, [grid.edit?.row, grid.out, programme]);

  return (
    <div className="gp-lg-wrap">
      <Table size="small" aria-label="Phase schedule grid" className="gp-table gp-lg-table">
        <TableHeader><TableRow>
          <TableHeaderCell>Phase</TableHeaderCell>
          <TableHeaderCell className="gp-col-date">Start</TableHeaderCell>
          <TableHeaderCell className="gp-col-date">End</TableHeaderCell>
          <TableHeaderCell className="gp-col-xs gp-num">Duration</TableHeaderCell>
          <TableHeaderCell className="gp-col-s">Status</TableHeaderCell>
          <TableHeaderCell className="gp-col-gate">Gate</TableHeaderCell>
          <TableHeaderCell className="gp-col-xs gp-num">Milestones</TableHeaderCell>
          <TableHeaderCell className="gp-lg-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
        </TableRow></TableHeader>
        <TableBody>
          {(() => {
            const pr = programme.project;
            const permanent = pr.type === ProjectType.Permanent;
            const after = (pl: PhaseRow) => !!pr.opening && !!pl.forecastStart && pl.forecastStart >= pr.opening;
            const beforeRows = rows.filter((r) => !after(r));
            const afterRows = rows.filter(after);
            const daysText = (s?: string, e?: string) => (s && e && e >= s ? `${workdaysBetween(s as ISODay, e as ISODay)}d` : "—");
            const renderRow = (pl: PhaseRow, i: number) => {
              const ph = pl.phase;
              const of = subPhaseOf(ph, projectPhases);
              const g = pl.gate;
              const a = pl.assessment;
              const editing = grid.edit?.row?.id === pl.id;
              const isExp = expanded.has(pl.id);
              const ms = pl.milestones;
              const msDone = ms.filter((m) => m.done).length;
              const criteria = g ? sortCriteria(data.gateCriteria.filter((c) => c.gateId === g.id)) : [];
              const rawMilestones = data.milestones.filter((m) => m.phaseId === ph.id)
                .sort((x, y) => (x.date ?? "").localeCompare(y.date ?? "") || x.name.localeCompare(y.name));
              return (
                <Fragment key={pl.id}>
                <TableRow ref={(el) => { grid.rowRefs.current[i] = el; }}
                  tabIndex={i === grid.anchor && !grid.edit ? 0 : -1}
                  className={"gp-explog-row" + (admin ? " is-editable" : "") + (editing ? " is-editing" : "") + (isExp ? " is-expanded" : "") + (grid.savedId === pl.id ? " is-saved" : "")}
                  onClick={() => { if (admin && !grid.edit) grid.open(pl); }}
                  onKeyDown={(e) => (editing ? grid.onEditKey(e, () => grid.focusRow(i)) : grid.onRowKey(e, i, pl))}
                  onFocus={() => grid.setAnchor(i)}>
                  {editing ? (
                    <>
                      <TableCell>
                        <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label={of ? "Sub-phase name" : "Phase name"}
                          value={grid.edit!.draft.name} onChange={(_, x) => grid.patch({ name: x.value })} />
                      </TableCell>
                      <TableCell className="gp-col-date">
                        <Input size="small" type="date" className="gp-lg-input" aria-label="Start date"
                          value={grid.edit!.draft.start} onChange={(_, x) => grid.patch({ start: x.value })} />
                      </TableCell>
                      <TableCell className="gp-col-date">
                        <Input size="small" type="date" className="gp-lg-input" aria-label="End date"
                          value={grid.edit!.draft.end} onChange={(_, x) => grid.patch({ end: x.value })} />
                      </TableCell>
                      <TableCell className="gp-col-xs gp-num gp-muted">{daysText(grid.edit!.draft.start, grid.edit!.draft.end)}</TableCell>
                      <TableCell className="gp-col-s">
                        <Dropdown size="small" className="gp-lg-select" aria-label="Status"
                          value={RECORD_STATUS_LABEL[grid.edit!.draft.status] ?? ""}
                          selectedOptions={[String(grid.edit!.draft.status)]}
                          onOptionSelect={(_, x) => x.optionValue && grid.patch({ status: Number(x.optionValue) })}>
                          {Object.entries(RECORD_STATUS_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
                        </Dropdown>
                      </TableCell>
                      <TableCell className="gp-col-gate">
                        {g ? (
                          <Input size="small" type="date" className="gp-lg-input" aria-label="Gate date"
                            value={grid.edit!.draft.gateDue} onChange={(_, x) => grid.patch({ gateDue: x.value })} />
                        ) : <span className="gp-muted">No gate</span>}
                      </TableCell>
                      <TableCell className="gp-col-xs gp-num gp-muted">{ms.length ? `${msDone}/${ms.length}` : "—"}</TableCell>
                      <LiveEditActions valid={!!grid.out?.ok} onSave={grid.save} onCancel={() => grid.close(() => grid.focusRow(i))} />
                    </>
                  ) : (
                    <>
                      <TableCell>
                        <span className="gp-cell-main">
                          <span className="gp-expand-slot">
                            <button type="button" className="gp-expand-btn" aria-expanded={isExp}
                              aria-label={`${isExp ? "Collapse" : "Expand"} milestones and gate criteria for ${ph.name}`}
                              onClick={(ev) => { ev.stopPropagation(); onToggleExpand(pl.id); }}
                              onKeyDown={(ev) => ev.stopPropagation()}>
                              {isExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                            </button>
                          </span>
                          {ph.name}
                          {pl.locked && <LockClosed16Regular aria-label="Locked" className="gp-plan-lock" />}
                        </span>
                        {of && <span className="gp-cell-sub">Sub-phase of {of}</span>}
                        {pl.slip > 0 && <span className="gp-cell-sub gp-spend-sub is-overdue">Forecast {fmtRange(pl.forecastStart, pl.forecastEnd)} (+{pl.slip}d)</span>}
                      </TableCell>
                      <TableCell className="gp-nowrap">{ph.start ? fmtDay(ph.start, true) : <span className="gp-muted">—</span>}</TableCell>
                      <TableCell className="gp-nowrap">{ph.end ? fmtDay(ph.end, true) : <span className="gp-muted">—</span>}</TableCell>
                      <TableCell className="gp-num gp-muted">{daysText(ph.start, ph.end)}</TableCell>
                      <TableCell>
                        <span className={"gp-pill " + (ph.status === RecordStatus.AtRisk ? "is-warn" : ph.status === RecordStatus.Complete ? "is-ok" : "is-neutral")}>
                          {RECORD_STATUS_LABEL[ph.status ?? 0] ?? "Not started"}
                        </span>
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        {g && a ? (
                          <div className="gp-grid-gatecell">
                            <button type="button" className="gp-link-btn gp-inline-gate" onClick={() => ctx.open({ type: "gate", id: g.id })}>
                              <GateMark state={a.state} readiness={a.readiness} size={14} locked={pl.locked} />
                              <span className="gp-nowrap">{gateName(g)}</span>
                            </button>
                            <span className="gp-cell-sub">
                              {g.due ? fmtDay(g.due, true) : "Undated"}{a.total ? ` · ${a.met + a.waived}/${a.total} complete` : ""}
                            </span>
                          </div>
                        ) : (
                          admin && isGated(ph.type) ? (
                            <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => onAddGate(pl)}>Add gate</Button>
                          ) : <span className="gp-muted">—</span>
                        )}
                      </TableCell>
                      <TableCell className="gp-num">{ms.length ? `${msDone}/${ms.length}` : <span className="gp-muted">—</span>}</TableCell>
                      <LiveRowActions
                        onRemove={admin ? () => onRemove(pl) : undefined} removeLabel={of ? `Remove sub-phase ${ph.name}` : `Remove phase ${ph.name}`} />
                    </>
                  )}
                </TableRow>
                {isExp && (
                  <TableRow className="gp-plan-expanded-row">
                    <TableCell colSpan={8} className="gp-plan-expanded-cell">
                      <div className="gp-plan-expanded-grid">
                        <div className="gp-plan-expanded-sec">
                          <div className="gp-plan-expanded-k">Milestones {rawMilestones.length > 0 && <span>({msDone}/{rawMilestones.length})</span>}</div>
                          <Milestones ctx={ctx} phase={ph} gate={g} list={rawMilestones} admin={admin} run={run} />
                        </div>
                        <div className="gp-plan-expanded-sec">
                          {g && a ? (
                            <>
                              <div className="gp-plan-gate-head">
                                <GateMark state={a.state} readiness={a.readiness} size={16} locked={pl.locked} />
                                <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "gate", id: g.id })}>
                                  <b>{gateName(g)}</b>
                                </button>
                                <span className="gp-muted gp-small">
                                  {GATE_STATE_LABEL[a.state]} · {g.due ? fmtDay(g.due) : "No date"}{isGateOverride(g, ph) ? " (set)" : ""}
                                  {g.forum ? ` · ${g.forum}` : ""}{a.total ? ` · ${a.met + a.waived}/${a.total} complete` : ""}
                                </span>
                                <span className="gp-spacer" />
                                {admin && <Tooltip content={`Edit ${gateName(g)}`} relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => onEditGate(g)} /></Tooltip>}
                              </div>
                              <Requirements ctx={ctx} gate={g} criteria={criteria} admin={admin} decided={a.open || a.state === "failed"} run={run} />
                            </>
                          ) : (
                            <div className="gp-muted gp-small">
                              No gate. {admin && isGated(ph.type) && <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => onAddGate(pl)}>Add gate</Button>}
                            </div>
                          )}
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
                </Fragment>
              );
            };
            return (
              <Fragment>
                {beforeRows.map((pl) => renderRow(pl, rows.indexOf(pl)))}
                {pr.opening && (
                  <TableRow className="gp-plan-runrow">
                    <TableCell>
                      <span className="gp-cell-main gp-plan-runlabel">
                        <span className="gp-run-swatch" aria-hidden="true" />
                        {permanent ? "Opens to public" : "Open to public"}
                      </span>
                    </TableCell>
                    <TableCell className="gp-nowrap">{fmtDay(pr.opening, true)}</TableCell>
                    <TableCell className="gp-nowrap">{!permanent && pr.closing ? fmtDay(pr.closing, true) : <span className="gp-muted">—</span>}</TableCell>
                    <TableCell className="gp-num gp-muted">{!permanent && pr.closing ? daysText(pr.opening, pr.closing) : "—"}</TableCell>
                    <TableCell><span className="gp-pill is-run">{permanent ? "Permanent" : "Open to public"}</span></TableCell>
                    <TableCell colSpan={3} />
                  </TableRow>
                )}
                {afterRows.map((pl) => renderRow(pl, rows.indexOf(pl)))}
              </Fragment>
            );
          })()}
          {editPreview && !grid.reason && (
            <TableRow className="gp-plan-preview-row">
              <TableCell colSpan={8}>
                <div className={"gp-plan-preview" + (editPreview.risk ? " is-risk" : "")} role="status" aria-live="polite">
                  {editPreview.text} — press Enter to save or Esc to cancel.
                </div>
              </TableCell>
            </TableRow>
          )}
          <LiveNoteRow reason={grid.reason} colSpan={8} noteRef={grid.noteRef} />
        </TableBody>
      </Table>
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
  const [openComments, setOpenComments] = useState<string>();
  const cmtCounts = commentCounts(ctx.data.comments, CommentTarget.Milestone);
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
            <CommentToggle count={cmtCounts.get(m.id) ?? 0} open={openComments === m.id}
              onClick={() => setOpenComments((cur) => (cur === m.id ? undefined : m.id))} what={m.name} />
            {admin && (
              <span className="gp-crit-tools">
                <Tooltip content="Edit" relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditing({ id: m.id, name: m.name, date: m.date ?? "" })} /></Tooltip>
                <Tooltip content="Remove" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => setRemoving(m)} /></Tooltip>
              </span>
            )}
            {openComments === m.id && (
              <div className="gp-ms-cmt">
                <CommentThread ctx={ctx} targetType={CommentTarget.Milestone} targetId={m.id} projectId={phase.projectId} compact />
              </div>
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
