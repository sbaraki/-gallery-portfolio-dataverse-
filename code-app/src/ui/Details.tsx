/** A record modal's body for a gate, phase or gallery: what it is, what holds it, and what an admin can change. */
import { Button, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { Add16Regular, ChevronRight16Regular, Edit16Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useState } from "react";
import { PROJECT_TYPE_LABEL, ProjectType, RECORD_STATUS_LABEL } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { summarizeProjects } from "../domain/roadmap.ts";
import type { Changes, Index, PhasePlan, Programme } from "../domain/stageGate.ts";
import type { ISODay, Portfolio } from "../domain/types.ts";
import { Fact, gateTitle, money } from "./bits.tsx";
import { isFinished } from "../domain/list.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { Selection } from "./Timeline.tsx";
import type { Ctx } from "./ctx.ts";
import { Milestones, runner } from "./PlanTab.tsx";
import { GatePanel } from "./GatePanel.tsx";
import { EditPhaseForm, GalleryForm } from "./setupForms.tsx";

export interface DetailsProps {
  /** The shell: the panel edits through the same rules and dialogs as the project page. */
  ctx: Ctx;
  data: Portfolio;
  ix: Index;
  programmes: Programme[];
  selection: NonNullable<Selection>;
  today: ISODay;
  canEdit: boolean;
  onSelect(s: Selection): void;
  apply(label: string, c: Changes): void;
  refuse(reason: string): void;
  onDecide(plan: PhasePlan, programme: Programme): void;
  onOpenProject(id: string): void;
  /** Admins: save this project's plan as a template. */
  onSaveTemplate?(id: string): void;
}

export function findPlan(programmes: Programme[], pred: (pl: PhasePlan) => boolean): { plan: PhasePlan; programme: Programme } | undefined {
  for (const programme of programmes) for (const plan of programme.phases) if (pred(plan)) return { plan, programme };
  return undefined;
}

export function detailsTitle(sel: NonNullable<Selection>, data: Portfolio, programmes: Programme[]): { kicker: string; title: string } {
  if (sel.type === "gate") {
    const f = findPlan(programmes, (pl) => pl.gate?.id === sel.id);
    const g = f?.plan.gate ?? data.gates.find((x) => x.id === sel.id);
    return { kicker: f ? f.programme.project.name : "", title: g ? gateTitle(g) : "Gate" };
  }
  if (sel.type === "phase") {
    const f = findPlan(programmes, (pl) => pl.phase.id === sel.id);
    return { kicker: f ? `Phase · ${f.programme.project.name}` : "Phase", title: f?.plan.phase.name ?? "Phase" };
  }
  if (sel.type === "gallery") {
    const g = data.galleries.find((x) => x.id === sel.id);
    const site = data.locations.find((l) => l.id === g?.locationId);
    return { kicker: site ? `Gallery · ${site.name}` : "Gallery", title: g?.name ?? "Gallery" };
  }
  const p = data.projects.find((x) => x.id === sel.id);
  const gallery = data.galleries.find((g) => g.id === p?.galleryId);
  const site = data.locations.find((l) => l.id === gallery?.locationId);
  const kicker = (PROJECT_TYPE_LABEL[p?.type ?? ProjectType.Traveller] ?? "Project") + " · " + (site ? `${site.name} · ` : "") + (gallery?.name ?? "");
  return { kicker, title: p?.name ?? "Project" };
}

export function Details(props: DetailsProps) {
  const { selection } = props;
  // Keyed by record, so a half-finished edit never carries over to the next thing selected.
  const key = selection.type + ":" + selection.id;
  if (selection.type === "gate") return <GatePanel key={key} {...props} />;
  if (selection.type === "phase") return <PhaseDetails key={key} {...props} />;
  if (selection.type === "gallery") return <GalleryDetails key={key} {...props} />;
  return null; // a project opens as its own view (ProjectScreen.tsx)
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
  return (
    <div className={"gp-details" + (canEdit ? " has-foot" : "")}>
      {plan.locked && (
        <MessageBar intent="warning" icon={<LockClosed16Regular />} layout="multiline">
          <MessageBarBody>Locked until <b>{gateTitle(plan.waitsOn)}</b> passes.</MessageBarBody>
        </MessageBar>
      )}
      {plan.startedEarly && <MessageBar intent="error"><MessageBarBody>Marked {RECORD_STATUS_LABEL[ph.status ?? 0]?.toLowerCase()} before {gateTitle(plan.waitsOn)} passed.</MessageBarBody></MessageBar>}
      {/* Late because of the gate before it: say which. (Its own gate's hold is in "Closed by" below.) */}
      {plan.slip > 0 && prevPlan?.gate && !prevPlan.assessment?.open && (
        <MessageBar intent="warning" layout="multiline"><MessageBarBody>
          Starts after {gateTitle(prevPlan.gate)}, forecast {fmtDay(prevPlan.gateForecast, true)}.
        </MessageBarBody></MessageBar>
      )}
      <dl className="gp-facts">
        <Fact label="Planned">{fmtRange(ph.start, ph.end)}</Fact>
        {/* A held or overdue gate has no honest end date: its forecast would just move with today. */}
        {plan.slip > 0 && <Fact label="Forecast">{a && (a.state === "hold" || a.state === "overdue") && !(prevPlan?.gate && !prevPlan.assessment?.open)
          ? <>{fmtDay(plan.forecastStart)} – <span className="gp-rel is-overdue">open-ended</span></> : fmtRange(plan.forecastStart, plan.forecastEnd)}</Fact>}
        {ph.baselineEnd && <Fact label="Baseline">{fmtRange(ph.baselineStart, ph.baselineEnd)}{plan.baselineSlip ? <span className="gp-rel is-overdue"> · {plan.baselineSlip} days later</span> : null}</Fact>}
        <Fact label="Status">{RECORD_STATUS_LABEL[ph.status ?? 0] ?? "—"}</Fact>
        {plan.gate && a && (
          <Fact label="Closed by">
            <button className="gp-link-btn gp-inline-gate" onClick={() => onSelect({ type: "gate", id: plan.gate!.id })}>
              <GateMark state={a.state} readiness={a.readiness} size={14} /> {gateTitle(plan.gate)}
            </button>
            <span className="gp-muted"> · {GATE_STATE_LABEL[a.state]}</span>
          </Fact>
        )}
      </dl>
      {(plan.milestones.length > 0 || canEdit) && (
        <section className="gp-sec">
          <h3>Milestones {plan.milestones.length > 0 && <span className="gp-count">{plan.milestones.filter((m) => m.done).length} of {plan.milestones.length} done</span>}</h3>
          <Milestones ctx={ctx} phase={ph} gate={plan.gate} list={plan.milestones.map((x) => x.milestone)} admin={canEdit} run={runner(ctx)} />
        </section>
      )}
      {canEdit && (
        <div className="gp-panel-foot">
          <Button appearance="primary" icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit phase</Button>
        </div>
      )}
      {editing && <EditPhaseForm ctx={ctx} plan={plan} onCancel={() => setEditing(false)} />}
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
