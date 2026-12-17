/** Docked right-rail inspector bodies for Roadmap & Portfolio records:
 *  - Unified Stage (Phase + closing Gate via GatePanel)
 *  - Standalone Phase (when a phase has no closing gate)
 *  - Gallery & RAID item (distilled copy, in-place Edit mode) */
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Textarea, Tooltip } from "@fluentui/react-components";
import { Add16Regular, ArrowUndo16Regular, Checkmark16Regular, CheckmarkCircle16Filled, ChevronRight16Regular, Circle16Regular, Delete16Regular, Dismiss12Regular, Edit16Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import { FEATURES } from "../config/features.ts";
import { tempId } from "../data/store.ts";
import {
  BUDGET_LINE_LABEL, BUILD_ROUTE_LABEL, CommentTarget, DELIVERABLE_STATUS_LABEL, DeliverableStatus,
  deliverableStatusOf, PRIORITY_LABEL, Priority, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL,
  RaidStatus, RaidType, RECORD_STATUS_LABEL
} from "../domain/choices.ts";
import {
  addSubtask, assignDeliverable, effectiveDueOf, isSubtaskDone, isSubtaskFrozen, removeDeliverable,
  removeSubtask, setDeliverableLink, setDeliverableNotes, setDeliverableStatus, subtasksOf, toggleSubtask, updateSubtask
} from "../domain/components.ts";
import { daysBetween, fiscalLabel, fmtDay, fmtRange, relDays } from "../domain/dates.ts";
import {
  closeRaid, isAwaiting, isOpenRaid, isOverdueRaid, isRaidAlert, projectChecklistOptions,
  removeRaid, saveRaid, spentOf, STAGE_LABEL, stageOf
} from "../domain/project.ts";
import { type Actor } from "../domain/requirements.ts";
import { summarizeProjects } from "../domain/roadmap.ts";
import { assignableNames, subPhaseOf } from "../domain/setup.ts";
import { byPhaseOrder, gateName, type Changes, type Index, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { AcceptanceCriterion, ISODay, Phase, Portfolio } from "../domain/types.ts";
import { gateTitle, money, Person } from "./bits.tsx";
import { isFinished } from "../domain/list.ts";
import { phaseHue, segClass } from "./Timeline.tsx";
import type { Ctx } from "./ctx.ts";
import { RaidForm, WorkplanItemForm } from "./forms.tsx";
import { GatePanel } from "./GatePanel.tsx";
import { AssignMenu, DeliverableStatusPill, runner } from "./PlanTab.tsx";
import { myName, RefLink } from "./Requirements.tsx";
import { ConfirmDialog, EditPhaseForm, GalleryForm } from "./setupForms.tsx";
import { UpdatesSection } from "./UpdatesSection.tsx";
import type { InspectorOpen } from "./route.ts";

export interface DetailsProps {
  ctx: Ctx;
  data: Portfolio;
  ix: Index;
  programmes: Programme[];
  selection: InspectorOpen;
  today: ISODay;
  canEdit: boolean;
  onSelect(s: InspectorOpen): void;
  apply(label: string, c: Changes): void;
  refuse(reason: string): void;
  onDecide(plan: PhasePlan, programme: Programme): void;
  onOpenProject(id: string): void;
}

export function findPlan(programmes: Programme[], pred: (pl: PhasePlan) => boolean): { plan: PhasePlan; programme: Programme } | undefined {
  for (const programme of programmes) for (const plan of programme.phases) if (pred(plan)) return { plan, programme };
  return undefined;
}

export function detailsTitle(sel: InspectorOpen, data: Portfolio, programmes: Programme[]): { title: string; subtitle?: string; kindLabel?: string } {
  if (sel.type === "gate") {
    const f = findPlan(programmes, (pl) => pl.gate?.id === sel.id);
    const g = f?.plan.gate ?? data.gates.find((x) => x.id === sel.id);
    if (f) {
      const of = subPhaseOf(f.plan.phase, f.programme.phases.map((x) => x.phase));
      const parts = [of ? `Sub-phase of ${of}` : undefined, g ? gateTitle(g) : undefined].filter(Boolean);
      return { title: f.plan.phase.name, subtitle: parts.join(" · ") || undefined };
    }
    return { title: g ? gateTitle(g) : "Gate" };
  }
  if (sel.type === "phase") {
    const f = findPlan(programmes, (pl) => pl.phase.id === sel.id);
    const of = f ? subPhaseOf(f.plan.phase, f.programme.phases.map((x) => x.phase)) : undefined;
    return {
      title: f?.plan.phase.name ?? "Phase",
      subtitle: f?.plan.gate ? gateTitle(f.plan.gate) : of ? `Sub-phase of ${of}` : undefined,
      kindLabel: of ? `Sub-phase of ${of}` : undefined
    };
  }
  if (sel.type === "gallery") {
    const g = data.galleries.find((x) => x.id === sel.id);
    return { title: g?.name ?? "Gallery", kindLabel: "Gallery" };
  }
  if (sel.type === "request") {
    const e = data.expenses.find((x) => x.id === sel.id);
    return { title: e?.name ?? "Spending request", kindLabel: "Spending request" };
  }
  if (sel.type === "workplan") {
    const c = data.gateCriteria.find((x) => x.id === sel.id);
    return {
      title: c?.name ?? "Scope",
      subtitle: c?.buildRoute !== undefined ? BUILD_ROUTE_LABEL[c.buildRoute] : undefined,
      kindLabel: c?.code ?? "Deliverable"
    };
  }
  const r = data.raidItems.find((x) => x.id === sel.id);
  return {
    title: r?.name ?? "Log item",
    kindLabel: r ? RAID_TYPE_LABEL[r.type ?? RaidType.Risk] : "Log item"
  };
}

export function Details(props: DetailsProps) {
  const { selection, programmes } = props;
  const key = selection.type + ":" + selection.id;
  if (selection.type === "gate") return <GatePanel key={key} {...props} />;
  if (selection.type === "phase") {
    const found = findPlan(programmes, (pl) => pl.phase.id === selection.id);
    if (found?.plan.gate && found.plan.assessment) return <GatePanel key={key} {...props} />;
    return <PhaseDetails key={key} {...props} />;
  }
  if (selection.type === "gallery") return <GalleryDetails key={key} {...props} />;
  if (selection.type === "workplan") return <WorkplanItemDetails key={key} {...props} />;
  if (selection.type === "raid") return <RaidDetails key={key} {...props} />;
  return null;
}

/* ----------------------------------------------------- standalone phase */

function PhaseDetails({ ctx, programmes, selection, canEdit }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const found = findPlan(programmes, (pl) => pl.phase.id === selection.id);
  const ph = found?.plan.phase;
  if (!found || !ph) return <p className="gp-muted">Phase not found.</p>;
  const { plan, programme } = found;

  if (editing) {
    return <EditPhaseForm ctx={ctx} plan={plan} onCancel={() => setEditing(false)} />;
  }

  const prevPlan = programme.phases[plan.index - 1];
  const tone = segClass(plan);
  const state = plan.startedEarly ? "Started early" : tone === "is-done" ? "Complete" : tone === "is-locked" ? "Locked"
    : plan.slip > 0 ? "Late" : RECORD_STATUS_LABEL[ph.status ?? 0] ?? "In progress";
  const band = plan.startedEarly ? "is-failed" : tone === "is-late" ? "is-late" : tone === "is-active" ? "is-current" : "is-quiet";
  const why = plan.locked ? `Waits on ${gateTitle(plan.waitsOn)}.`
    : plan.slip > 0 && prevPlan?.gate && !prevPlan.assessment?.open ? `Starts after ${gateTitle(prevPlan.gate)}.` : undefined;

  return (
    <div className={"gp-details" + (canEdit ? " has-foot" : "")}>
      <div className={"gp-stage-strip " + band}>
        <div className="gp-stage-strip-row">
          <span className={"gp-phasemark is-compact " + tone + " " + phaseHue(plan)} aria-hidden="true" />
          <span className="gp-stage-strip-state">{state}</span>
          <span className="gp-stage-strip-when">{fmtRange(plan.forecastStart, plan.forecastEnd)}</span>
          {plan.slip > 0 && tone !== "is-done" && <span className="gp-stage-strip-count">+{plan.slip}d</span>}
        </div>
        {why && <p className="gp-stage-strip-note">{why}</p>}
      </div>

      {plan.slip > 0 && (
        <dl className="gp-meta-grid">
          <div><dt>Planned</dt><dd>{fmtRange(ph.start, ph.end)}</dd></div>
        </dl>
      )}

      {canEdit && (
        <div className="gp-panel-foot">
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit phase</Button>
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- gallery */

function GalleryDetails({ ctx, data, programmes, selection, today, canEdit, onOpenProject }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const [showFinished, setShowFinished] = useState(false);
  const g = data.galleries.find((x) => x.id === selection.id);
  if (!g) return <p className="gp-muted">Gallery not found.</p>;

  if (editing) {
    return <GalleryForm ctx={ctx} gallery={g} onCancel={() => setEditing(false)} />;
  }

  const sums = summarizeProjects(data);
  const byProject = new Map(programmes.map((p) => [p.project.id, p]));
  const all = data.projects.filter((x) => x.galleryId === g.id)
    .sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""));
  const finished = all.filter(isFinished);
  const projects = showFinished ? all : all.filter((x) => !isFinished(x));

  return (
    <div className={"gp-details" + (canEdit ? " has-foot" : "")}>
      <section className="gp-sec">
        <h3>Projects</h3>
        <ul className="gp-projlist">
          {projects.map((pr) => {
            const s = sums.get(pr.id)!;
            const plan = byProject.get(pr.id);
            const open = pr.opening && pr.opening <= today && (!pr.closing || pr.closing >= today);
            return (
              <li key={pr.id}><button onClick={() => onOpenProject(pr.id)}>
                <ChevronRight16Regular className="gp-projlist-go" aria-hidden="true" />
                <b>{pr.name}{pr.type === ProjectType.Permanent && <span className="gp-pill is-perm">Permanent</span>}</b>
                <span className="gp-muted">
                  {open ? "Open" : plan?.opening ? `Opens ${fmtDay(plan.opening.date, true)}` : RECORD_STATUS_LABEL[pr.status ?? 0]}
                  {FEATURES.spending ? ` · ${money(s.approvedSpend)}` : ""}
                </span>
              </button></li>
            );
          })}
        </ul>
        {!projects.length && <p className="gp-muted">{finished.length ? "No current projects." : "No projects yet."}</p>}
        {finished.length > 0 && !showFinished && (
          <Button size="small" appearance="subtle" onClick={() => setShowFinished(true)}>Show {finished.length} finished</Button>
        )}
      </section>
      {canEdit && (
        <div className="gp-panel-foot">
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit gallery</Button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ raid */

function RaidDetails({ ctx, data, selection, today }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closureNote, setClosureNote] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const r = data.raidItems.find((x) => x.id === selection.id);
  if (!r) return <p className="gp-muted">Log item not found.</p>;

  if (editing) {
    return (
      <RaidForm
        item={r}
        projectId={r.projectId}
        projectMembers={data.projectMembers}
        checklist={projectChecklistOptions(data, r.projectId)}
        today={today}
        users={ctx.users}
        me={ctx.user}
        inline
        onCancel={() => setEditing(false)}
        onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setEditing(false); } })}
      />
    );
  }

  const linkedCrit = r.criterionId ? data.gateCriteria.find((c) => c.id === r.criterionId) : undefined;
  const linkedGate = linkedCrit ? data.gates.find((g) => g.id === linkedCrit.gateId) : undefined;

  const canWork = ctx.can("member", r.projectId);
  const isAdmin = ctx.can("admin");
  const open = isOpenRaid(r);
  const overdue = isOverdueRaid(r, today);
  const alert = isRaidAlert(r, today);
  const prio = r.priority ?? Priority.Medium;
  const band = !open ? "is-passed" : alert || overdue ? "is-hold" : prio === Priority.Medium ? "is-due-soon" : "is-quiet";
  const when = !r.due ? undefined : open ? relDays(daysBetween(today, r.due)) : fmtDay(r.due, true);
  const statusText = RAID_STATUS_LABEL[r.status ?? RaidStatus.Open] ?? "Open";

  const confirmClose = () => {
    const out = closeRaid(r, closureNote, { name: ctx.user ?? ctx.me.name, id: ctx.me.id }, () => tempId("upd"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply("Log item closed", out, "member", {
      onDone: (ok) => {
        if (ok) {
          setClosing(false);
          setClosureNote("");
        }
      }
    });
  };

  const reopen = () => {
    const out = saveRaid(r, r.projectId, {
      name: r.name,
      type: r.type ?? RaidType.Risk,
      priority: prio,
      status: RaidStatus.Open,
      due: r.due,
      details: r.details,
      assignee: r.assignee ?? ctx.user ?? "",
      waitingOnExternal: r.waitingOnExternal,
      criterionId: r.criterionId
    }, () => tempId("raid"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return false; }
    ctx.apply("Log item reopened", out, "member");
  };

  return (
    <div className={"gp-details" + (canWork || isAdmin ? " has-foot" : "")}>
      <div className={"gp-stage-strip " + band}>
        <div className="gp-stage-strip-row">
          <span className="gp-pill is-neutral">{RAID_TYPE_LABEL[r.type ?? RaidType.Risk] ?? "Risk"}</span>
          <span className="gp-stage-strip-state">{statusText}</span>
          {when && <span className="gp-stage-strip-when">{when}</span>}
          <span className={"gp-pill " + (prio === Priority.High ? "is-bad" : prio === Priority.Medium ? "is-warn" : "is-neutral")} style={{ marginLeft: "auto" }}>
            {PRIORITY_LABEL[prio] ?? "Medium"}
          </span>
        </div>
      </div>

      <dl className="gp-meta-grid">
        <div><dt>Owner</dt><dd>{r.assignee || "Unassigned"}</dd></div>
        <div><dt>Due</dt><dd>{r.due ? fmtDay(r.due, true) : "—"}</dd></div>
        {linkedCrit && linkedGate && (
          <div className="gp-meta-wide">
            <dt>Scope</dt>
            <dd>
              <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "gate", id: linkedGate.id })}>
                {linkedCrit.name} · {gateName(linkedGate)}
              </button>
            </dd>
          </div>
        )}
      </dl>

      <section className="gp-sec">
        <h3>Details</h3>
        {r.details ? (
          <p className="gp-request-why">{r.details}</p>
        ) : (
          <p className="gp-muted">No details yet.</p>
        )}
      </section>

      <UpdatesSection ctx={ctx} target={{ targetType: CommentTarget.Raid, targetId: r.id, projectId: r.projectId, name: r.name }} />

      {(canWork || isAdmin) && (
        <div className="gp-panel-foot">
          {canWork && (open ? (
            <Button appearance="primary" icon={<Checkmark16Regular />} onClick={() => { setClosureNote(""); setClosing(true); }}>Close item</Button>
          ) : (
            <Button appearance="secondary" icon={<ArrowUndo16Regular />} onClick={reopen}>Reopen</Button>
          ))}
          {canWork && <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit</Button>}
          {isAdmin && (
            <Button appearance="subtle" icon={<Delete16Regular />} style={{ marginLeft: "auto" }} onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          )}
        </div>
      )}
      {closing && (
        <Dialog open onOpenChange={(_, d) => { if (!d.open) setClosing(false); }}>
          <DialogSurface className="gp-modal-narrow">
            <form onSubmit={(e) => { e.preventDefault(); confirmClose(); }}>
              <DialogBody>
                <DialogTitle>Close {r.name}?</DialogTitle>
                <DialogContent>
                  <Field label="Closure note">
                    <Textarea
                      value={closureNote}
                      onChange={(_, d) => setClosureNote(d.value)}
                      rows={3}
                      resize="vertical"
                      placeholder="Add a closure note (optional)…"
                      autoFocus
                    />
                  </Field>
                </DialogContent>
                <DialogActions>
                  <Button type="button" onClick={() => setClosing(false)}>Cancel</Button>
                  <Button type="submit" appearance="primary" icon={<Checkmark16Regular />}>Close item</Button>
                </DialogActions>
              </DialogBody>
            </form>
          </DialogSurface>
        </Dialog>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${r.name}?`}
          action="Delete item"
          body="Can't be undone."
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            ctx.apply("Log item deleted", removeRaid(r, data.comments), "admin", {
              onDone: (ok) => { if (ok) ctx.closeInspector(); }
            });
          }}
        />
      )}
    </div>
  );
}

/* --------------------------------------------------------- scope deliverable */

function WorkplanItemDetails({ ctx, data, ix, selection, today, onSelect }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    setEditing(false);
    setEditingNotes(false);
  }, [selection.id]);
  const [newTask, setNewTask] = useState("");
  const [newAssignee, setNewAssignee] = useState("");
  const [newDue, setNewDue] = useState("");
  const [newPhaseId, setNewPhaseId] = useState("");
  const [editingSubId, setEditingSubId] = useState<string | undefined>(undefined);
  const [editSubName, setEditSubName] = useState("");
  const [editSubAssignee, setEditSubAssignee] = useState("");
  const [editSubDue, setEditSubDue] = useState("");
  const [editSubPhaseId, setEditSubPhaseId] = useState("");

  const r = data.gateCriteria.find((x) => x.id === selection.id);
  const gate = r ? data.gates.find((g) => g.id === r.gateId) : undefined;
  const projectId = gate?.projectId;
  const projectPhases = useMemo<Phase[]>(
    () => (projectId ? [...data.phases.filter((p) => p.projectId === projectId)].sort(byPhaseOrder) : []),
    [data.phases, projectId]
  );
  const phaseById = useMemo(() => new Map(projectPhases.map((p) => [p.id, p])), [projectPhases]);

  if (!r || !gate || !projectId) return <p className="gp-muted">Scope item not found.</p>;

  const admin = ctx.can("admin");
  const member = ctx.can("member", projectId);
  const canWork = admin || member;
  const team = assignableNames(data, projectId);
  const delStatus = deliverableStatusOf(r);
  const complete = delStatus === DeliverableStatus.Complete;
  const who: Actor = { by: myName(ctx) ?? "", today };
  const run = runner(ctx);

  if (editing) {
    return (
      <WorkplanItemForm
        item={r}
        gate={gate}
        gates={data.gates}
        phases={data.phases}
        project={data.projects.find((p) => p.id === projectId)}
        allCriteria={data.gateCriteria}
        existingSubtasks={data.acceptanceCriteria.filter((a) => a.requirementId === r.id)}
        projectId={projectId}
        projectMembers={data.projectMembers}
        today={today}
        users={ctx.users}
        me={ctx.user}
        inline
        onCancel={() => setEditing(false)}
        onSave={(l, c, done) => ctx.apply(l, c, "admin", { onDone: (ok) => { done(ok); if (ok) setEditing(false); } })}
      />
    );
  }

  const subtasks = subtasksOf(r.id, data.acceptanceCriteria);
  const subtasksDone = subtasks.filter(isSubtaskDone).length;
  const effDue = effectiveDueOf(r, subtasks);
  const linkedExpenses = data.expenses.filter((e) => e.criterionId === r.id);
  const linkedCommitted = linkedExpenses
    .filter((e) => stageOf(e) === "approved")
    .reduce((sum, e) => sum + (e.amount ?? 0), 0);
  const linkedPending = linkedExpenses
    .filter(isAwaiting)
    .reduce((sum, e) => sum + (e.amount ?? 0), 0);
  const linkedSpent = linkedExpenses
    .filter((e) => stageOf(e) === "approved")
    .reduce((sum, e) => sum + spentOf(e, data.expenseLines).spent, 0);
  const late = !complete && !!effDue.date && effDue.date < today;
  const band = complete ? "is-passed" : late ? "is-hold" : "is-quiet";
  const when = !effDue.date ? undefined : !complete ? relDays(daysBetween(today, effDue.date)) : fmtDay(effDue.date, true);

  const submitNewSubtask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTask.trim()) return;
    const out = addSubtask(
      r,
      subtasks,
      {
        name: newTask,
        assignee: newAssignee || undefined,
        due: (newDue || undefined) as ISODay | undefined,
        phaseId: newPhaseId || undefined
      },
      tempId,
      ix.gateByPhase
    );
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`Subtask added to ${r.name}`, out, admin ? "admin" : "member", {
      onDone: (ok) => {
        if (ok) {
          setNewTask("");
          setNewDue("");
          setNewPhaseId("");
        }
      }
    });
  };

  const startEditSub = (sub: AcceptanceCriterion) => {
    setEditingSubId(sub.id);
    setEditSubName(sub.name);
    setEditSubAssignee(sub.assignee ?? "");
    setEditSubDue(sub.due ?? "");
    setEditSubPhaseId(sub.phaseId ?? "");
  };

  const saveEditSub = (sub: AcceptanceCriterion) => {
    const out = updateSubtask(
      sub,
      {
        name: editSubName,
        assignee: editSubAssignee || undefined,
        due: (editSubDue || undefined) as ISODay | undefined,
        phaseId: editSubPhaseId || undefined
      },
      ix.gateByPhase
    );
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    if (!out.patches.length) { setEditingSubId(undefined); return; }
    ctx.apply("Subtask saved", out, admin ? "admin" : "member", {
      onDone: (ok) => { if (ok) setEditingSubId(undefined); }
    });
  };

  return (
    <div className={"gp-details" + (admin ? " has-foot" : "")}>
      <div className={"gp-stage-strip " + band}>
        <div className="gp-stage-strip-row">
          <DeliverableStatusPill
            status={delStatus}
            name={r.name}
            canEdit={canWork}
            onChange={(next) => run(`${r.name} → ${DELIVERABLE_STATUS_LABEL[next]}`, setDeliverableStatus(r, next, who), admin ? "admin" : "member")}
          />
          {when && (
            <span className="gp-stage-strip-when">
              {effDue.source === "subtask" ? `Next task ${when}` : when}
            </span>
          )}
        </div>
      </div>

      <dl className="gp-meta-grid">
        <div>
          <dt>Phase</dt>
          <dd>{(gate?.phaseId ? phaseById.get(gate.phaseId)?.name : undefined) ?? <span className="gp-muted">—</span>}</dd>
        </div>
        <div>
          <dt>Owner</dt>
          <dd>
            <AssignMenu
              value={r.assignee}
              team={team}
              users={ctx.users}
              canAssign={admin}
              what={r.name}
              onAssign={(whoName) => run(whoName ? `${r.name} assigned to ${whoName}` : `${r.name} unassigned`, assignDeliverable(r, team, whoName))}
            />
          </dd>
        </div>
        <div><dt>Build plan</dt><dd>{r.buildRoute !== undefined ? BUILD_ROUTE_LABEL[r.buildRoute] : <span className="gp-muted">—</span>}</dd></div>
        <div>
          <dt>Target delivery</dt>
          <dd className={!complete && !!r.due && r.due < today ? "gp-cell-bad" : undefined}>
            {r.due ? fmtDay(r.due) : <span className="gp-muted">—</span>}
          </dd>
        </div>
        <div><dt>Category</dt><dd>{r.budgetLine !== undefined ? (BUDGET_LINE_LABEL[r.budgetLine] ?? <span className="gp-muted">—</span>) : <span className="gp-muted">—</span>}</dd></div>
        <div><dt>FY</dt><dd>{r.targetFy !== undefined ? fiscalLabel(r.targetFy) : <span className="gp-muted">—</span>}</dd></div>
        <div><dt>Estimate</dt><dd>{r.estimate !== undefined ? money(r.estimate) : <span className="gp-muted">—</span>}</dd></div>
      </dl>

      <section className="gp-sec">
        <h3>Link</h3>
        <RefLink
          url={r.documentUrl}
          what={r.name}
          canEdit={canWork}
          label
          onSave={(url) => run(url ? `Link saved on ${r.name}` : `Link removed from ${r.name}`, setDeliverableLink(r, url), admin ? "admin" : "member")}
        />
        {!r.documentUrl && !canWork && <p className="gp-muted">None</p>}
      </section>

      <section className="gp-sec">
        <div className="gp-sc-head">
          <h3>
            Subtasks
            {subtasks.length > 0 && <span className="gp-tab-head-count">{subtasksDone}/{subtasks.length}</span>}
          </h3>
        </div>
        {subtasks.length > 0 ? (
          <ul className="gp-subtask-list">
            {subtasks.map((sub) => {
              const done = isSubtaskDone(sub);
              const frozen = isSubtaskFrozen(sub, ix.gateByPhase);
              const subLate = !done && !!sub.due && sub.due < today;
              const phase = sub.phaseId ? phaseById.get(sub.phaseId) : undefined;
              const isEditingThis = editingSubId === sub.id;

              if (isEditingThis) {
                return (
                  <li key={sub.id} className="gp-subtask-item is-editing">
                    <div className="gp-subtask-form">
                      <Input
                        size="small"
                        value={editSubName}
                        onChange={(_, d) => setEditSubName(d.value)}
                        placeholder="Subtask"
                        aria-label="Subtask title"
                        autoFocus
                      />
                      <div className="gp-subtask-form-row">
                        <Dropdown
                          size="small"
                          placeholder="Assignee"
                          value={editSubAssignee}
                          selectedOptions={[editSubAssignee]}
                          onOptionSelect={(_, d) => setEditSubAssignee(d.optionValue ?? "")}
                        >
                          <Option value="">Unassigned</Option>
                          {team.map((t) => <Option key={t} value={t}>{t}</Option>)}
                        </Dropdown>
                        <Input
                          size="small"
                          type="date"
                          value={editSubDue}
                          onChange={(_, d) => setEditSubDue(d.value)}
                          aria-label="Subtask due date"
                        />
                        <Dropdown
                          size="small"
                          placeholder="Phase (optional)"
                          value={editSubPhaseId ? (phaseById.get(editSubPhaseId)?.name ?? "") : ""}
                          selectedOptions={[editSubPhaseId]}
                          onOptionSelect={(_, d) => setEditSubPhaseId(d.optionValue ?? "")}
                        >
                          <Option value="">No phase tag</Option>
                          {projectPhases.map((p) => <Option key={p.id} value={p.id}>{p.name}</Option>)}
                        </Dropdown>
                      </div>
                      <div className="gp-subtask-form-acts">
                        <Button size="small" appearance="primary" icon={<Checkmark16Regular />} onClick={() => saveEditSub(sub)}>Save</Button>
                        <Button size="small" appearance="subtle" onClick={() => setEditingSubId(undefined)}>Cancel</Button>
                      </div>
                    </div>
                  </li>
                );
              }

              return (
                <li key={sub.id} className={"gp-subtask-item" + (done ? " is-done" : "") + (frozen ? " is-frozen" : "")}>
                  <div className="gp-subtask-row">
                    {canWork && !frozen ? (
                      <Checkbox
                        className="gp-req-check"
                        checked={done}
                        aria-label={done ? `Mark ${sub.name} open` : `Mark ${sub.name} complete`}
                        onChange={() => run(
                          done ? `${sub.name} reopened` : `${sub.name} complete`,
                          toggleSubtask(sub, ix.gateByPhase),
                          admin ? "admin" : "member"
                        )}
                      />
                    ) : (
                      <Tooltip content={frozen ? "Locked — phase gate decided" : (done ? "Complete" : "Open")} relationship="label">
                        <span className="gp-sc-box" aria-hidden="true">
                          {frozen ? <LockClosed16Regular /> : done ? <CheckmarkCircle16Filled /> : <Circle16Regular />}
                        </span>
                      </Tooltip>
                    )}
                    <div className="gp-subtask-body">
                      <span className="gp-subtask-name">{sub.name}</span>
                      {(sub.assignee || sub.due || phase) && (
                        <div className="gp-subtask-meta">
                          {sub.assignee && <Person name={sub.assignee} users={ctx.users} size={16} className="gp-muted" />}
                          {sub.due && (
                            <span className={subLate ? "gp-cell-bad" : "gp-muted"}>
                              {fmtDay(sub.due, true)}{subLate ? " · late" : ""}
                            </span>
                          )}
                          {phase && <span className="gp-subtask-phase">{phase.name}</span>}
                        </div>
                      )}
                    </div>
                    {canWork && !frozen && (
                      <div className="gp-subtask-acts">
                        <Tooltip content="Edit subtask" relationship="label">
                          <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${sub.name}`} onClick={() => startEditSub(sub)} />
                        </Tooltip>
                        {admin && (
                          <Tooltip content="Delete subtask" relationship="label">
                            <Button
                              size="small"
                              appearance="subtle"
                              icon={<Dismiss12Regular />}
                              aria-label={`Delete ${sub.name}`}
                              onClick={() => run(`Removed ${sub.name}`, removeSubtask(sub, ix.gateByPhase), "admin")}
                            />
                          </Tooltip>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="gp-muted">No subtasks yet.</p>
        )}

        {canWork && (
          <form className="gp-subtask-add" onSubmit={submitNewSubtask}>
            <Input
              size="small"
              value={newTask}
              onChange={(_, d) => setNewTask(d.value)}
              placeholder="Add a subtask…"
              aria-label="New subtask"
            />
            {newTask.trim().length > 0 && (
              <div className="gp-subtask-form-row">
                <Dropdown
                  size="small"
                  placeholder="Assignee"
                  value={newAssignee}
                  selectedOptions={[newAssignee]}
                  onOptionSelect={(_, d) => setNewAssignee(d.optionValue ?? "")}
                >
                  <Option value="">Unassigned</Option>
                  {team.map((t) => <Option key={t} value={t}>{t}</Option>)}
                </Dropdown>
                <Input
                  size="small"
                  type="date"
                  value={newDue}
                  onChange={(_, d) => setNewDue(d.value)}
                  aria-label="New subtask due date"
                />
                {projectPhases.length > 0 && (
                  <Dropdown
                    size="small"
                    placeholder="Phase (optional)"
                    value={newPhaseId ? (phaseById.get(newPhaseId)?.name ?? "") : ""}
                    selectedOptions={[newPhaseId]}
                    onOptionSelect={(_, d) => setNewPhaseId(d.optionValue ?? "")}
                  >
                    <Option value="">No phase tag</Option>
                    {projectPhases.map((p) => <Option key={p.id} value={p.id}>{p.name}</Option>)}
                  </Dropdown>
                )}
                <Button size="small" appearance="primary" type="submit" icon={<Add16Regular />}>Add</Button>
              </div>
            )}
          </form>
        )}
      </section>

      {FEATURES.spending && linkedExpenses.length > 0 && (
        <section className="gp-sec">
          <h3>
            Linked spending
            <span className="gp-tab-head-count">{linkedExpenses.length}</span>
          </h3>
          <div className="gp-td-sub" style={{ marginBottom: 8 }}>
            {[
              linkedCommitted > 0 ? `Committed ${money(linkedCommitted)}` : undefined,
              linkedSpent > 0 ? `Spent ${money(linkedSpent)}` : undefined,
              linkedPending > 0 ? `In approval ${money(linkedPending)}` : undefined
            ].filter(Boolean).join(" · ") || "No committed spend yet"}
          </div>
          <ul className="gp-subtask-list">
            {linkedExpenses.map((e) => (
              <li key={e.id} className="gp-subtask-item">
                <button
                  type="button"
                  className="gp-sb-rowbtn gp-ledger-title-btn"
                  style={{ width: "100%", justifyContent: "space-between", display: "flex", gap: 8 }}
                  onClick={() => onSelect({ type: "request", id: e.id })}
                >
                  <span>{e.name}</span>
                  <span className="gp-muted">
                    {e.amount !== undefined ? money(e.amount) : ""} · {STAGE_LABEL[stageOf(e)]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="gp-sec">
        <div className="gp-sc-head">
          <h3>Notes</h3>
          {canWork && !editingNotes && (
            <Button
              size="small"
              appearance="subtle"
              onClick={() => { setNotesDraft(r.description ?? ""); setEditingNotes(true); }}
            >
              {r.description ? "Edit" : "Add notes"}
            </Button>
          )}
        </div>
        {editingNotes ? (
          <form
            className="gp-notes-edit"
            onSubmit={(e) => {
              e.preventDefault();
              const out = setDeliverableNotes(r, notesDraft);
              if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
              if (!out.patches.length) { setEditingNotes(false); return; }
              ctx.apply(out.summary[0] ?? `Notes saved on ${r.name}`, out, admin ? "admin" : "member", {
                onDone: (ok) => { if (ok) setEditingNotes(false); }
              });
            }}
          >
            <Textarea
              value={notesDraft}
              onChange={(_, d) => setNotesDraft(d.value)}
              rows={6}
              resize="vertical"
              placeholder="Brief details, scope notes, constraints, or vendor context…"
              aria-label={`Notes for ${r.name}`}
              autoFocus
            />
            <div className="gp-subtask-form-acts">
              <Button size="small" appearance="primary" type="submit">Save</Button>
              <Button size="small" appearance="subtle" type="button" onClick={() => setEditingNotes(false)}>Cancel</Button>
            </div>
          </form>
        ) : r.description ? (
          <p className="gp-notes">{r.description}</p>
        ) : (
          <p className="gp-muted gp-small">No notes yet.</p>
        )}
      </section>

      <UpdatesSection
        ctx={ctx}
        target={{ targetType: CommentTarget.Requirement, targetId: r.id, projectId, name: r.name }}
      />

      {admin && (
        <div className="gp-panel-foot">
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit</Button>
          <Button appearance="subtle" icon={<Delete16Regular />} style={{ marginLeft: "auto" }} onClick={() => setConfirmDelete(true)}>
            Delete
          </Button>
        </div>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${r.name}?`}
          action="Delete"
          body={`Removes this scope item${subtasks.length ? ` and its ${subtasks.length} ${subtasks.length === 1 ? "subtask" : "subtasks"}` : ""} from Scope. Can't be undone.`}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            const out = removeDeliverable(r, subtasks);
            if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
            ctx.apply(`${r.name} deleted`, out, "admin", {
              onDone: (ok) => { if (ok) ctx.closeInspector(); }
            });
          }}
        />
      )}
    </div>
  );
}
