/** Docked right-rail inspector bodies for Roadmap & Portfolio records:
 *  - Unified Stage (Phase + closing Gate via GatePanel)
 *  - Standalone Phase (when a phase has no closing gate)
 *  - Gallery & RAID item (distilled copy, in-place Edit mode) */
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Textarea } from "@fluentui/react-components";
import { ArrowUndo16Regular, Checkmark16Regular, ChevronRight16Regular, Delete16Regular, Edit16Regular } from "@fluentui/react-icons";
import { useState } from "react";
import { tempId } from "../data/store.ts";
import {
  CommentTarget, PRIORITY_LABEL, Priority, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType, RECORD_STATUS_LABEL
} from "../domain/choices.ts";
import { daysBetween, fmtDay, fmtRange, relDays } from "../domain/dates.ts";
import { projectComponents } from "../domain/components.ts";
import {
  closeRaid, isOpenRaid, isOverdueRaid, isRaidAlert, projectChecklistOptions,
  removeRaid, saveRaid
} from "../domain/project.ts";
import { summarizeProjects } from "../domain/roadmap.ts";
import { subPhaseOf } from "../domain/setup.ts";
import { gateName, type Changes, type Index, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay, Portfolio } from "../domain/types.ts";
import { gateTitle, money } from "./bits.tsx";
import { isFinished } from "../domain/list.ts";
import { phaseHue, segClass } from "./Timeline.tsx";
import type { Ctx } from "./ctx.ts";
import { RaidForm } from "./forms.tsx";
import { GatePanel } from "./GatePanel.tsx";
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

      {(plan.slip > 0 || ph.baselineEnd) && (
        <dl className="gp-meta-grid">
          {plan.slip > 0 && <div><dt>Planned</dt><dd>{fmtRange(ph.start, ph.end)}</dd></div>}
          {ph.baselineEnd && <div><dt>Baseline</dt><dd>{fmtRange(ph.baselineStart, ph.baselineEnd)}</dd></div>}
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
                  {" · "}{money(s.approvedSpend)}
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
        components={projectComponents(data, r.projectId)}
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
            <dt>Checklist item</dt>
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
