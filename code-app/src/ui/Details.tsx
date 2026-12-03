/** Docked right-rail inspector bodies for Roadmap & Portfolio records:
 *  - Unified Stage (Phase + closing Gate via GatePanel)
 *  - Standalone Phase (when a phase has no closing gate)
 *  - Project Inspector (Overview | RAID | Spending — keeps all Roadmap links inside the Roadmap)
 *  - Gallery & RAID item (distilled copy, in-place Edit mode) */
import { Button, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { Add16Regular, ArrowUndo16Regular, Checkmark16Regular, ChevronRight16Regular, Delete16Regular, Edit16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import {
  CommentTarget, PHASE_TYPE_LABEL, PRIORITY_LABEL, Priority, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType, RECORD_STATUS_LABEL, RecordStatus
} from "../domain/choices.ts";
import { commentCounts } from "../domain/comments.ts";
import { CommentCountBadge, CommentThread } from "./CommentThread.tsx";
import { daysBetween, fmtDay, fmtRange, relDays } from "../domain/dates.ts";
import { teamOf } from "../domain/access.ts";
import { isAwaiting, isOpenRaid, isOverdueRaid, isRaidAlert, nextReference, projectView, removeRaid, saveRaid, stageOf, STAGE_LABEL } from "../domain/project.ts";
import { galleryCollisions, summarizeProjects } from "../domain/roadmap.ts";
import { subPhaseOf } from "../domain/setup.ts";
import { gateName, openingGap, openGateConditions, type Changes, type Index, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay, Portfolio } from "../domain/types.ts";
import { BudgetMeter, gateTitle, money } from "./bits.tsx";
import { isFinished } from "../domain/list.ts";
import { GateMark } from "./GateMark.tsx";
import { phaseHue, segClass } from "./Timeline.tsx";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, RaidForm } from "./forms.tsx";
import { InlineText } from "./InlineEdit.tsx";
import { Milestones, runner } from "./PlanTab.tsx";
import { GatePanel } from "./GatePanel.tsx";
import { ConfirmDialog } from "./setupForms.tsx";
import type { InspectorOpen } from "./route.ts";
import { EditPhaseForm, GalleryForm, ProjectDetailsForm } from "./setupForms.tsx";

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
    return { title: g?.name ?? "Gallery" };
  }
  if (sel.type === "request") {
    const e = data.expenses.find((x) => x.id === sel.id);
    return { title: e?.name ?? "Spending request" };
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

/* ----------------------------------------------------------- project (rail) */

export type ProjectRailTab = "overview" | "raid" | "spending";

/** Group consecutive sub-phases sharing the same macro phase type (matching ProjectWorkspace Overview). */
function groupRailStages(list: PhasePlan[]): { type?: number; items: PhasePlan[] }[] {
  const groups: { type?: number; items: PhasePlan[] }[] = [];
  for (const pl of list) {
    const t = pl.phase.type;
    const prev = groups[groups.length - 1];
    if (prev && t !== undefined && prev.type === t) prev.items.push(pl);
    else groups.push({ type: t, items: [pl] });
  }
  return groups;
}

export function ProjectInspector({ ctx, programmes, projectId, tab, onSelect, onClose }: {
  ctx: Ctx;
  programmes: Programme[];
  projectId: string;
  tab: ProjectRailTab;
  onSelect(s: InspectorOpen): void;
  onClose(): void;
}) {
  const { data, today } = ctx;
  const [editing, setEditing] = useState(false);
  const [addingRaid, setAddingRaid] = useState(false);
  const [addingExpense, setAddingExpense] = useState(false);
  const [showClosedRaid, setShowClosedRaid] = useState(false);

  useEffect(() => {
    setEditing(false);
    setAddingRaid(false);
    setAddingExpense(false);
  }, [tab, projectId]);
  const project = data.projects.find((p) => p.id === projectId);
  const programme = programmes.find((p) => p.project.id === projectId);
  const view = useMemo(() => (project ? projectView(data, project, today, programme?.end) : undefined), [data, project, today, programme?.end]);

  if (!project || !programme || !view) return <p className="gp-muted">Project not found.</p>;

  if (editing) {
    return (
      <ProjectDetailsForm
        ctx={ctx}
        project={project}
        inline
        onCancel={() => setEditing(false)}
        onDeleted={() => { setEditing(false); onClose(); }}
      />
    );
  }

  if (addingRaid) {
    return (
      <RaidForm
        projectId={project.id}
        today={today}
        users={ctx.users}
        me={ctx.user}
        inline
        onCancel={() => setAddingRaid(false)}
        onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setAddingRaid(false); } })}
      />
    );
  }

  if (addingExpense) {
    return (
      <ExpenseForm
        projectId={project.id}
        today={today}
        users={ctx.users}
        me={ctx.user}
        meId={ctx.me.id}
        inline
        remaining={view.budget.remaining - view.budget.inApproval}
        refFor={(fy) => nextReference(project, fy, data.expenses)}
        onCancel={() => setAddingExpense(false)}
        onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setAddingExpense(false); } })}
      />
    );
  }

  const canAdmin = ctx.can("admin");
  const canWork = ctx.can("member", project.id);
  const b = view.budget;
  const openConditions = openGateConditions(programme);
  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = view.expenses.filter(isAwaiting);
  const roomConflicts = (project.galleryId ? galleryCollisions(programmes).get(project.galleryId) : undefined)
    ?.filter((c) => c.a.id === project.id || c.b.id === project.id) ?? [];
  const attnCount = openConditions.length + alerts.length + waiting.length + roomConflicts.length;
  const openRaids = view.raid.filter(isOpenRaid);
  const closedRaids = view.raid.filter((r) => !isOpenRaid(r));
  const shownRaids = showClosedRaid ? view.raid : openRaids;

  const toOpen = project.opening ? daysBetween(today, project.opening) : undefined;
  const { days: gapDays } = openingGap(programme);
  const permanent = project.type === ProjectType.Permanent;
  const countdownText = !project.opening
    ? undefined
    : toOpen! > 0
      ? `${toOpen}d to opening · ${fmtDay(project.opening, true)}`
      : !permanent && project.closing && daysBetween(today, project.closing) >= 0
        ? `Open · ${daysBetween(today, project.closing)}d left`
        : permanent
          ? `Opened ${fmtDay(project.opening, true)}`
          : `Closed ${fmtDay(project.closing ?? project.opening, true)}`;

  const hasFoot = canAdmin || ((tab === "raid" || tab === "spending") && canWork);
  return (
    <div className={"gp-details" + (hasFoot ? " has-foot" : "")}>
      {tab === "overview" && (
        <>
          {countdownText && (
            <div className={"gp-stage-strip " + (gapDays > 0 ? "is-hold" : "is-run")}>
              <div className="gp-stage-strip-row">
                <span className="gp-stage-strip-state">{countdownText}</span>
              </div>
            </div>
          )}

          {b.budget > 0 && (
            <section className="gp-sec">
              <div className="gp-sec-rowhead">
                <h3>Budget</h3>
                <span className="gp-count">{money(b.committed)} / {money(b.budget)}</span>
              </div>
              <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
              <dl className="gp-meta-grid">
                <div><dt>Committed</dt><dd>{money(b.committed)}</dd></div>
                <div><dt>Pending</dt><dd>{money(b.inApproval)}</dd></div>
                <div><dt>Remaining</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
              </dl>
            </section>
          )}

          {attnCount > 0 && (
            <section className="gp-sec gp-sec-rule">
              <div className="gp-sec-rowhead">
                <h3>Needs attention</h3>
                <span className="gp-count">{attnCount}</span>
              </div>
              <ul className="gp-attn">
                {roomConflicts.map((c) => {
                  const other = c.a.id === project.id ? c.b : c.a;
                  return (
                    <li key={`rc:${c.a.id}:${c.b.id}`}>
                      <button type="button" className="gp-attn-row" onClick={() => ctx.open({ type: "project", id: other.id })}>
                        <span className="gp-pill is-warn">Room conflict</span>
                        <span className="gp-attn-name">{other.name}</span>
                        <span className="gp-muted">{fmtRange(c.start, c.end)} ({c.days}d)</span>
                        <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
                {openConditions.map((pl) => (
                  <li key={"c:" + pl.gate!.id}>
                    <button type="button" className="gp-attn-row" onClick={() => onSelect({ type: "gate", id: pl.gate!.id })}>
                      <span className="gp-pill is-warn">Gate</span>
                      <span className="gp-attn-name">{gateName(pl.gate!)}</span>
                      <span className="gp-muted">{pl.assessment!.blockers.length} open</span>
                      <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                    </button>
                  </li>
                ))}
                {alerts.slice(0, 5).map((r) => (
                  <li key={r.id}>
                    <button type="button" className="gp-attn-row" onClick={() => onSelect({ type: "raid", id: r.id })}>
                      <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>{RAID_TYPE_LABEL[r.type ?? 100000000]}</span>
                      <span className="gp-attn-name">{r.name}<CommentCountBadge count={commentCounts(data.comments, CommentTarget.Raid).get(r.id) ?? 0} /></span>
                      <span className="gp-muted">{isOverdueRaid(r, today) ? relDays(daysBetween(today, r.due!)) : PRIORITY_LABEL[r.priority ?? 0]}</span>
                      <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                    </button>
                  </li>
                ))}
                {waiting.slice(0, 5).map((e) => (
                  <li key={e.id}>
                    <button type="button" className="gp-attn-row" onClick={() => onSelect({ type: "request", id: e.id })}>
                      <span className="gp-pill is-neutral">{STAGE_LABEL[stageOf(e)]}</span>
                      <span className="gp-attn-name">{e.name}</span>
                      <span className="gp-muted gp-num">{money(e.amount ?? 0)}</span>
                      <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="gp-sec gp-sec-rule">
            <div className="gp-sec-rowhead">
              <h3>Stages</h3>
              <span className="gp-count">{programme.phases.length}</span>
            </div>
            <ul className="gp-attn gp-rail-stages">
              {groupRailStages(programme.phases).map((grp) => {
                if (grp.items.length === 1) {
                  const pl = grp.items[0];
                  const a = pl.assessment;
                  const isNow = pl === programme.currentGate;
                  return (
                    <li key={pl.phase.id}>
                      <button
                        type="button"
                        className={"gp-attn-row" + (isNow ? " is-current-stage" : "")}
                        onClick={() => onSelect(pl.gate ? { type: "gate", id: pl.gate.id } : { type: "phase", id: pl.phase.id })}
                      >
                        {a
                          ? <GateMark state={a.state} readiness={a.readiness} size={14} locked={pl.locked} />
                          : <span className={"gp-rail-stage-swatch " + phaseHue(pl)} aria-hidden="true" />}
                        <span className="gp-attn-name">{pl.phase.name}</span>
                        {isNow && a && a.total > 0 && (
                          <span className="gp-rail-stage-prog">{a.met + a.waived}/{a.total}</span>
                        )}
                        <span className="gp-muted">{fmtDay(pl.forecastEnd, true)}</span>
                        <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                      </button>
                    </li>
                  );
                }
                const groupTitle = (grp.type !== undefined ? PHASE_TYPE_LABEL[grp.type] : undefined) || "Phase group";
                return (
                  <li key={`grp:${grp.items[0].phase.id}`} className="gp-rail-stagegrp">
                    <div className="gp-rail-stagegrp-head">
                      <span className={"gp-phasemark is-compact is-active " + phaseHue(grp.items[0])} aria-hidden="true" />
                      <span className="gp-rail-stagegrp-title">{groupTitle}</span>
                      <span className="gp-count">{grp.items.length} sub-phases</span>
                    </div>
                    <ul className="gp-rail-stagegrp-list">
                      {grp.items.map((pl) => {
                        const a = pl.assessment;
                        const isNow = pl === programme.currentGate;
                        return (
                          <li key={pl.phase.id}>
                            <button
                              type="button"
                              className={"gp-attn-row" + (isNow ? " is-current-stage" : "")}
                              onClick={() => onSelect(pl.gate ? { type: "gate", id: pl.gate.id } : { type: "phase", id: pl.phase.id })}
                            >
                              {a
                                ? <GateMark state={a.state} readiness={a.readiness} size={14} locked={pl.locked} />
                                : <span className={"gp-rail-stage-swatch " + phaseHue(pl)} aria-hidden="true" />}
                              <span className="gp-attn-name">{pl.phase.name}</span>
                              {isNow && a && a.total > 0 && (
                                <span className="gp-rail-stage-prog">{a.met + a.waived}/{a.total}</span>
                              )}
                              <span className="gp-muted">{fmtDay(pl.forecastEnd, true)}</span>
                              <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </section>

          {(() => {
            const members = teamOf(data, project.id);
            return (
              <section className="gp-sec gp-sec-rule">
                <div className="gp-sec-rowhead">
                  <h3>Team</h3>
                  <span className="gp-count">{members.length}</span>
                  <span className="gp-spacer" />
                  <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "project", id: project.id, tab: "team", full: true })}>
                    {canAdmin ? "Manage" : "View all"}
                  </button>
                </div>
                {members.length === 0 ? (
                  <p className="gp-muted">No team assigned yet.</p>
                ) : (
                  <ul className="gp-attn">
                    {members.slice(0, 6).map((m) => (
                      <li key={m.id} className="gp-attn-static">
                        <span className="gp-attn-name">{m.name}</span>
                        {m.role && <span className="gp-muted">{m.role}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })()}
        </>
      )}

      {tab === "raid" && (
        <section className="gp-sec">
          <div className="gp-sec-rowhead">
            <h3>{showClosedRaid ? "All log items" : "Open log items"}</h3>
            <span className="gp-count">{shownRaids.length}</span>
          </div>
          {shownRaids.length === 0 ? (
            <p className="gp-muted">No open log items.</p>
          ) : (
            <ul className="gp-attn">
              {shownRaids.map((r) => {
                const open = isOpenRaid(r);
                return (
                  <li key={r.id}>
                    <button type="button" className="gp-attn-row" onClick={() => onSelect({ type: "raid", id: r.id })}>
                      <span className={"gp-pill " + (!open ? "is-neutral" : r.priority === Priority.High ? "is-bad" : r.priority === Priority.Medium ? "is-warn" : "is-neutral")}>
                        {RAID_TYPE_LABEL[r.type ?? 100000000]}
                      </span>
                      <span className="gp-attn-name">{r.name}<CommentCountBadge count={commentCounts(data.comments, CommentTarget.Raid).get(r.id) ?? 0} /></span>
                      <span className="gp-muted">{!open ? "Closed" : r.due ? fmtDay(r.due, true) : PRIORITY_LABEL[r.priority ?? 0]}</span>
                      <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {closedRaids.length > 0 && (
            <Button size="small" appearance="subtle" style={{ alignSelf: "flex-start" }} onClick={() => setShowClosedRaid((v) => !v)}>
              {showClosedRaid ? "Hide closed" : `Show ${closedRaids.length} closed`}
            </Button>
          )}
        </section>
      )}

      {tab === "spending" && (
        <section className="gp-sec">
          <div className="gp-sec-rowhead">
            <h3>Spending requests</h3>
            <span className="gp-count">{view.expenses.length}</span>
          </div>
          {view.expenses.length === 0 ? (
            <p className="gp-muted">No spending requests yet.</p>
          ) : (
            <ul className="gp-attn">
              {view.expenses.map((e) => {
                const st = stageOf(e);
                return (
                  <li key={e.id}>
                    <button type="button" className="gp-attn-row" onClick={() => onSelect({ type: "request", id: e.id })}>
                      <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                      <span className="gp-attn-name">{e.name}</span>
                      <span className="gp-muted gp-num">{money(e.amount ?? 0)}</span>
                      <ChevronRight16Regular className="gp-attn-go" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {hasFoot && (
        <div className="gp-panel-foot">
          {tab === "raid" && canWork && (
            <Button appearance="primary" icon={<Add16Regular />} onClick={() => setAddingRaid(true)}>Add log item</Button>
          )}
          {tab === "spending" && canWork && (
            <Button appearance="primary" icon={<Add16Regular />} onClick={() => setAddingExpense(true)}>New request</Button>
          )}
          {canAdmin && (
            <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit project</Button>
          )}
        </div>
      )}
    </div>
  );
}

/* ----------------------------------------------------- standalone phase */

function PhaseDetails({ ctx, programmes, selection, canEdit }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const found = findPlan(programmes, (pl) => pl.phase.id === selection.id);
  const ph = found?.plan.phase;
  if (!found || !ph) return <p className="gp-muted">Phase not found.</p>;
  const { plan, programme } = found;

  if (editing) {
    return <EditPhaseForm ctx={ctx} plan={plan} inline onCancel={() => setEditing(false)} />;
  }

  const prevPlan = programme.phases[plan.index - 1];
  const ms = plan.milestones;
  const msDone = ms.filter((m) => m.done).length;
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

      {(ms.length > 0 || (canEdit && ph.status !== RecordStatus.Complete)) && (
        <section className="gp-sec">
          <h3>Milestones {ms.length > 0 && <span className="gp-count">{msDone}/{ms.length}</span>}</h3>
          <Milestones ctx={ctx} phase={ph} gate={plan.gate} list={ms.map((x) => x.milestone)} admin={canEdit} run={runner(ctx)} />
        </section>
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
    return <GalleryForm ctx={ctx} gallery={g} inline onCancel={() => setEditing(false)} />;
  }

  const sums = summarizeProjects(data);
  const byProject = new Map(programmes.map((p) => [p.project.id, p]));
  const all = data.projects.filter((x) => x.galleryId === g.id)
    .sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""));
  const finished = all.filter(isFinished);
  const projects = showFinished ? all : all.filter((x) => !isFinished(x));
  const conflicts = galleryCollisions(programmes).get(g.id) ?? [];

  return (
    <div className={"gp-details" + (canEdit ? " has-foot" : "")}>
      {conflicts.length > 0 && (
        <MessageBar intent="warning" layout="multiline">
          <MessageBarBody>
            <b>Gallery occupancy conflict</b>
            {conflicts.map((c) => (
              <div key={`${c.a.id}:${c.b.id}`}>
                {c.a.name} &amp; {c.b.name} overlap {fmtRange(c.start, c.end)} ({c.days}d).
              </div>
            ))}
          </MessageBarBody>
        </MessageBar>
      )}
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
          <Button appearance="primary" icon={<Add16Regular />} onClick={() => ctx.newProject(g.id)}>New project</Button>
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const r = data.raidItems.find((x) => x.id === selection.id);
  if (!r) return <p className="gp-muted">Log item not found.</p>;

  if (editing) {
    return (
      <RaidForm
        item={r}
        projectId={r.projectId}
        today={today}
        users={ctx.users}
        me={ctx.user}
        inline
        onCancel={() => setEditing(false)}
        onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setEditing(false); } })}
      />
    );
  }

  const canWork = ctx.can("member", r.projectId);
  const isAdmin = ctx.can("admin");
  const open = isOpenRaid(r);
  const overdue = isOverdueRaid(r, today);
  const alert = isRaidAlert(r, today);
  const prio = r.priority ?? Priority.Medium;
  const band = !open ? "is-passed" : alert || overdue ? "is-hold" : prio === Priority.Medium ? "is-due-soon" : "is-quiet";
  const when = !r.due ? undefined : open ? relDays(daysBetween(today, r.due)) : fmtDay(r.due, true);
  const statusText = RAID_STATUS_LABEL[r.status ?? RaidStatus.Open] ?? "Open";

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
    ctx.apply("Log item closed", out, "member");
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
      </dl>

      <section className="gp-sec">
        <h3>{open ? "Details" : "Resolution"}</h3>
        {closing ? (
          <InlineText initial={r.details ?? ""} label="Resolution" showLabel multiline saveLabel="Resolve"
            onSave={closeWithResolution} onCancel={() => setClosing(false)} />
        ) : r.details ? (
          <p className="gp-request-why">{r.details}</p>
        ) : (
          <p className="gp-muted">No details yet.</p>
        )}
      </section>

      <section className="gp-sec gp-sec-rule" aria-label="Comments">
        <CommentThread ctx={ctx} targetType={CommentTarget.Raid} targetId={r.id} projectId={r.projectId} heading="Comments" />
      </section>

      {(canWork || isAdmin) && (
        <div className="gp-panel-foot">
          {canWork && (open ? (
            <Button appearance="primary" icon={<Checkmark16Regular />} disabled={closing} onClick={() => setClosing(true)}>Resolve</Button>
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
