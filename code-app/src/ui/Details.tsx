/** Inspector drawer body for sub-project records: Gate (GatePanel), Phase, Gallery, and RAID item.
 *  (Spending requests render via RequestDetails in SpendingTab.tsx, hosted by the same OpenRecord shell.) */
import { Button } from "@fluentui/react-components";
import { Add16Regular, ArrowUndo16Regular, Checkmark16Regular, ChevronRight16Regular, Edit16Regular } from "@fluentui/react-icons";
import { useState } from "react";
import { tempId } from "../data/store.ts";
import {
  PHASE_TYPE_LABEL, PRIORITY_LABEL, Priority, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType, RECORD_STATUS_LABEL, RecordStatus
} from "../domain/choices.ts";
import { daysBetween, fmtDay, fmtRange, relDays } from "../domain/dates.ts";
import { isOpenRaid, isOverdueRaid, isRaidAlert, saveRaid } from "../domain/project.ts";
import { summarizeProjects } from "../domain/roadmap.ts";
import { subPhaseOf } from "../domain/setup.ts";
import type { Changes, Index, PhasePlan, Programme } from "../domain/stageGate.ts";
import type { ISODay, Portfolio } from "../domain/types.ts";
import { EssenceLine, Fact, gateTitle, money } from "./bits.tsx";
import { isFinished } from "../domain/list.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { phaseHue, segClass } from "./Timeline.tsx";
import type { Ctx } from "./ctx.ts";
import { RaidForm } from "./forms.tsx";
import { InlineText } from "./InlineEdit.tsx";
import { Milestones, runner } from "./PlanTab.tsx";
import { GatePanel } from "./GatePanel.tsx";
import type { InspectorOpen } from "./route.ts";
import { EditPhaseForm, GalleryForm } from "./setupForms.tsx";

export interface DetailsProps {
  /** The shell: the panel edits through the same rules and dialogs as the project page. */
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

export function detailsTitle(sel: InspectorOpen, data: Portfolio, programmes: Programme[]): { title: string; kindLabel?: string } {
  if (sel.type === "gate") {
    const f = findPlan(programmes, (pl) => pl.gate?.id === sel.id);
    const g = f?.plan.gate ?? data.gates.find((x) => x.id === sel.id);
    return { title: g ? gateTitle(g) : "Gate" };
  }
  if (sel.type === "phase") {
    const f = findPlan(programmes, (pl) => pl.phase.id === sel.id);
    const of = f ? subPhaseOf(f.plan.phase, f.programme.phases.map((x) => x.phase)) : undefined;
    return { title: f?.plan.phase.name ?? "Phase", kindLabel: of ? `Sub-phase of ${of}` : undefined };
  }
  if (sel.type === "gallery") {
    const g = data.galleries.find((x) => x.id === sel.id);
    return { title: g?.name ?? "Gallery" };
  }
  if (sel.type === "request") {
    const e = data.expenses.find((x) => x.id === sel.id);
    return { title: e?.name ?? "Spending request" };
  }
  const r = data.raidItems.find((x) => x.id === sel.id);
  return {
    title: r?.name ?? "RAID item",
    kindLabel: r ? RAID_TYPE_LABEL[r.type ?? RaidType.Risk] : "RAID item"
  };
}

export function Details(props: DetailsProps) {
  const { selection } = props;
  // Keyed by record, so a half-finished edit never carries over to the next thing selected.
  const key = selection.type + ":" + selection.id;
  if (selection.type === "gate") return <GatePanel key={key} {...props} />;
  if (selection.type === "phase") return <PhaseDetails key={key} {...props} />;
  if (selection.type === "gallery") return <GalleryDetails key={key} {...props} />;
  if (selection.type === "raid") return <RaidDetails key={key} {...props} />;
  return null;
}

/* ----------------------------------------------------------------- phase */

function PhaseDetails({ ctx, programmes, selection, canEdit, onSelect }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const found = findPlan(programmes, (pl) => pl.phase.id === selection.id);
  const ph = found?.plan.phase;
  if (!found || !ph) return <p className="gp-muted">Phase not found.</p>;
  const { plan, programme } = found;
  const a = plan.assessment;
  const prevPlan = programme.phases[plan.index - 1];
  const parentPhase = subPhaseOf(ph, programme.phases.map((x) => x.phase));
  const typeLabel = ph.type !== undefined ? PHASE_TYPE_LABEL[ph.type] : undefined;
  return (
    <div className={"gp-details" + (canEdit ? " has-foot" : "")}>
      <PhaseSummary plan={plan} prev={prevPlan} />
      <dl className="gp-facts">
        {parentPhase ? (
          <Fact label="Full phase">{parentPhase}</Fact>
        ) : typeLabel && typeLabel.toLowerCase() !== ph.name.trim().toLowerCase() ? (
          <Fact label="Phase">{typeLabel}</Fact>
        ) : null}
        {/* The band says where it runs now; the plan (and the baseline) only when they differ from it. */}
        {plan.slip > 0 && <Fact label="Planned">{fmtRange(ph.start, ph.end)}</Fact>}
        {ph.baselineEnd && <Fact label="Baseline">{fmtRange(ph.baselineStart, ph.baselineEnd)}{plan.baselineSlip ? <span className="gp-rel is-overdue"> · {plan.baselineSlip} days later</span> : null}</Fact>}
        {plan.gate && a && (
          <Fact label="Closed by">
            <button className="gp-link-btn gp-inline-gate" onClick={() => onSelect({ type: "gate", id: plan.gate!.id })}>
              <GateMark state={a.state} readiness={a.readiness} size={14} /> {gateTitle(plan.gate)}
            </button>
            <span className="gp-muted"> · {GATE_STATE_LABEL[a.state]}</span>
          </Fact>
        )}
      </dl>
      {/* A finished phase takes no new milestones: with none, the section would be an empty heading. */}
      {(plan.milestones.length > 0 || (canEdit && ph.status !== RecordStatus.Complete)) && (
        <section className="gp-sec">
          <h3>Milestones {plan.slip > 0 && plan.milestones.length > 0 && <span className="gp-count">{plan.milestones.filter((m) => m.done).length} of {plan.milestones.length} done</span>}</h3>
          <Milestones ctx={ctx} phase={ph} gate={plan.gate} list={plan.milestones.map((x) => x.milestone)} admin={canEdit} run={runner(ctx)} />
        </section>
      )}
      {canEdit && (
        <div className="gp-panel-foot">
          <Button appearance="primary" icon={<Edit16Regular />} onClick={() => setEditing(true)}>{parentPhase ? "Edit sub-phase" : "Edit phase"}</Button>
        </div>
      )}
      {editing && <EditPhaseForm ctx={ctx} plan={plan} onCancel={() => setEditing(false)} />}
    </div>
  );
}

/** Where the phase stands, as the modal's headline (the gate modal's band, in the phase's own terms): the bar in the
 *  roadmap's tone for it, its state and where it runs now, the one reason that matters (what it waits on, or work
 *  marked started too early), and on the right how late it runs, or its milestones when it is on time. */
function PhaseSummary({ plan, prev }: { plan: PhasePlan; prev?: PhasePlan }) {
  const ph = plan.phase;
  const a = plan.assessment;
  const tone = segClass(plan);
  const state = plan.startedEarly ? "Started early" : tone === "is-done" ? "Complete" : tone === "is-locked" ? "Locked"
    : plan.slip > 0 ? "Late" : RECORD_STATUS_LABEL[ph.status ?? 0] ?? "In progress";
  // A held or overdue gate has no honest end date: its forecast would just move with today.
  const waitsOnPrev = plan.slip > 0 && !!prev?.gate && !prev.assessment?.open;
  const openEnded = plan.slip > 0 && !!a && (a.state === "hold" || a.state === "overdue") && !waitsOnPrev;
  const why = plan.startedEarly ? `Marked ${RECORD_STATUS_LABEL[ph.status ?? 0]?.toLowerCase()} before ${gateTitle(plan.waitsOn)} passed.`
    : plan.locked ? `Waits on ${gateTitle(plan.waitsOn)}.`
    : waitsOnPrev ? `Starts after ${gateTitle(prev!.gate)}, forecast ${fmtDay(prev!.gateForecast, true)}.` : undefined;
  const ms = plan.milestones;
  const msDone = ms.filter((m) => m.done).length;
  const band = plan.startedEarly ? "is-failed" : tone === "is-late" ? "is-late" : tone === "is-active" ? "is-current" : "is-quiet";
  return (
    <div className={"gp-verdictband " + band}>
      <div className="gp-verdictband-row">
        <span className={"gp-phasemark " + tone + " " + phaseHue(plan)} aria-hidden="true" />
        <div className="gp-verdictband-main">
          <p className="gp-verdictband-state">{state} <span className="gp-verdictband-when">
            {openEnded ? <>{fmtDay(plan.forecastStart)} – open-ended</> : fmtRange(plan.forecastStart, plan.forecastEnd)}
          </span></p>
          {why && <p className="gp-verdictband-why">{why}</p>}
        </div>
        {plan.slip > 0 && tone !== "is-done" ? (
          <p className="gp-verdictband-figure" aria-label={`${plan.slip} working days late`}>
            <span className="gp-verdictband-num">+{plan.slip}</span>
            <span className="gp-verdictband-unit" aria-hidden="true">working days</span>
          </p>
        ) : ms.length > 0 && (
          <p className="gp-verdictband-figure" aria-label={`${msDone} of ${ms.length} milestones done`}>
            <span className="gp-verdictband-num">{msDone}<span className="gp-verdictband-of">/{ms.length}</span></span>
            <span className="gp-verdictband-unit" aria-hidden="true">milestones</span>
          </p>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- gallery */

function GalleryDetails({ ctx, data, programmes, selection, today, canEdit, onOpenProject }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const [showFinished, setShowFinished] = useState(false);
  const g = data.galleries.find((x) => x.id === selection.id);
  if (!g) return <p className="gp-muted">Gallery not found.</p>;
  const site = data.locations.find((l) => l.id === g.locationId);
  const sums = summarizeProjects(data);
  const byProject = new Map(programmes.map((p) => [p.project.id, p]));
  const all = data.projects.filter((x) => x.galleryId === g.id)
    .sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""));
  // Past exhibitions pile up in a room: finished projects wait behind a link.
  const finished = all.filter(isFinished);
  const projects = showFinished ? all : all.filter((x) => !isFinished(x));
  return (
    <div className={"gp-details" + (canEdit ? " has-foot" : "")}>
      <dl className="gp-facts">
        {site && <Fact label="Site"><span className="gp-dot" style={{ background: site.color ?? "var(--gp-muted)" }} /> {site.name}</Fact>}
      </dl>
      <section className="gp-sec">
        <h3>Projects <span className="gp-count">{projects.length}</span></h3>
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
                  {open ? "Open to public" : plan?.opening ? `Opens ${fmtDay(plan.opening.date, true)}` : RECORD_STATUS_LABEL[pr.status ?? 0]}
                  {" · "}{s.openRaid} open RAID · {money(s.approvedSpend)} committed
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
          <Button appearance="primary" icon={<Add16Regular />} onClick={() => ctx.newProject(g.id)}>New project</Button>
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit gallery</Button>
        </div>
      )}
      {editing && <GalleryForm ctx={ctx} gallery={g} onCancel={() => setEditing(false)} />}
    </div>
  );
}

/* ------------------------------------------------------------------ raid */

function RaidDetails({ ctx, data, selection, today }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const [closing, setClosing] = useState(false);
  const r = data.raidItems.find((x) => x.id === selection.id);
  if (!r) return <p className="gp-muted">RAID item not found.</p>;
  const canWork = ctx.can("member", r.projectId);
  const open = isOpenRaid(r);
  const overdue = isOverdueRaid(r, today);
  const alert = isRaidAlert(r, today);
  const prio = r.priority ?? Priority.Medium;
  const band = !open ? "is-passed" : alert || overdue ? "is-hold" : prio === Priority.Medium ? "is-due-soon" : "is-quiet";
  const when = !r.due ? undefined
    : open ? relDays(daysBetween(today, r.due))
    : `Due ${fmtDay(r.due, true)}`;
  const statusText = RAID_STATUS_LABEL[r.status ?? RaidStatus.Open] ?? "Open";
  const typeText = RAID_TYPE_LABEL[r.type ?? RaidType.Risk] ?? "Risk";

  const closeWithResolution = (resolution: string) => {
    const out = saveRaid(r, r.projectId, {
      name: r.name,
      type: r.type ?? RaidType.Risk,
      priority: prio,
      status: RaidStatus.Closed,
      due: r.due,
      details: resolution,
      assignee: r.assignee ?? ctx.user ?? ""
    }, () => tempId("raid"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return false; }
    ctx.apply("RAID item closed", out, "member");
    setClosing(false);
  };

  const reopen = () => {
    const out = saveRaid(r, r.projectId, {
      name: r.name,
      type: r.type ?? RaidType.Risk,
      priority: prio,
      status: RaidStatus.Open,
      due: r.due,
      details: r.details,
      assignee: r.assignee ?? ctx.user ?? ""
    }, () => tempId("raid"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply("RAID item reopened", out, "member");
  };

  return (
    <div className={"gp-details" + (canWork ? " has-foot" : "")}>
      <div className={"gp-verdictband " + band}>
        <div className="gp-verdictband-row">
          <div className="gp-verdictband-main">
            <p className="gp-verdictband-state">
              {statusText}
              {when && <span className="gp-verdictband-when">{when}</span>}
            </p>
            {alert && !overdue && <p className="gp-verdictband-why">High-priority {typeText.toLowerCase()} flagged for attention.</p>}
          </div>
          <span className={"gp-pill " + (prio === Priority.High ? "is-bad" : prio === Priority.Medium ? "is-warn" : "is-neutral")}>
            {PRIORITY_LABEL[prio] ?? "Medium"} priority
          </span>
        </div>
      </div>

      <EssenceLine items={[
        { label: "Type", value: typeText },
        { label: "Owner", value: r.assignee || "Unassigned" },
        { label: "Due", value: r.due ? fmtDay(r.due) : "No due date" },
      ]} />

      <section className="gp-sec">
        <h3>{open ? "Details" : "Resolution"}</h3>
        {closing ? (
          <InlineText initial={r.details ?? ""} label="How it was resolved" showLabel multiline saveLabel="Resolve item"
            onSave={closeWithResolution} onCancel={() => setClosing(false)} />
        ) : r.details ? (
          <p className="gp-request-why">{r.details}</p>
        ) : (
          <p className="gp-muted">No details recorded yet.</p>
        )}
      </section>

      {canWork && (
        <div className="gp-panel-foot">
          {open ? (
            <Button appearance="primary" icon={<Checkmark16Regular />} disabled={closing} onClick={() => setClosing(true)}>Resolve item</Button>
          ) : (
            <Button appearance="secondary" icon={<ArrowUndo16Regular />} onClick={reopen}>Reopen</Button>
          )}
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit item</Button>
        </div>
      )}
      {editing && (
        <RaidForm item={r} projectId={r.projectId} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setEditing(false)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setEditing(false); } })} />
      )}
    </div>
  );
}
