/** The side panel: what a gate, phase, gallery or project is, what holds it, and what an admin can change. */
import {
  Button, Dropdown, Field, Input, MessageBar, MessageBarBody, Option, Tooltip
} from "@fluentui/react-components";
import { Add16Regular, Edit16Regular, LockClosed16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import {
  DECIDED_LABEL, PROJECT_TYPE_LABEL, ProjectType, RAID_TYPE_LABEL, RECORD_STATUS_LABEL, RaidStatus, RaidType, RecordStatus, Priority
} from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { summarizeProjects } from "../domain/roadmap.ts";
import {
  gateMarkDay, gateTiming, gateUnlocks, reschedulePhase, setPhaseStatus, sortCriteria, sortDecisions, type Changes, type Index, type Outcome, type PhasePlan,
  type Programme
} from "../domain/stageGate.ts";
import type { ISODay, Portfolio, RaidItem } from "../domain/types.ts";
import { Fact, GateStateBadge, money } from "./bits.tsx";
import { isFinished } from "../domain/list.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { Selection } from "./Timeline.tsx";
import type { Ctx } from "./ctx.ts";
import { RaidDialog } from "./forms.tsx";
import { Criteria, Milestones, runner } from "./PlanTab.tsx";
import { EditPhaseDialog, GalleryDialog, GateDialog, ProjectDetailsDialog } from "./setupForms.tsx";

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

const MSG_INTENT = { success: "success", warning: "warning", danger: "error", info: "info", neutral: "info" } as const;

export function findPlan(programmes: Programme[], pred: (pl: PhasePlan) => boolean): { plan: PhasePlan; programme: Programme } | undefined {
  for (const programme of programmes) for (const plan of programme.phases) if (pred(plan)) return { plan, programme };
  return undefined;
}

export function detailsTitle(sel: NonNullable<Selection>, data: Portfolio, programmes: Programme[]): { kicker: string; title: string } {
  if (sel.type === "gate") {
    const f = findPlan(programmes, (pl) => pl.gate?.id === sel.id);
    const g = f?.plan.gate ?? data.gates.find((x) => x.id === sel.id);
    return { kicker: f ? `Gate · ${f.programme.project.name}` : "Gate", title: g ? `${g.label ?? ""} ${g.name}`.trim() : "Gate" };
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
  if (selection.type === "gate") return <GateDetails key={key} {...props} />;
  if (selection.type === "phase") return <PhaseDetails key={key} {...props} />;
  if (selection.type === "gallery") return <GalleryDetails key={key} {...props} />;
  return <ProjectDetails key={key} {...props} />;
}

/* ------------------------------------------------------------------ gate */

function GateDetails({ ctx, ix, programmes, selection, today, canEdit, onSelect, onDecide }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const found = findPlan(programmes, (pl) => pl.gate?.id === selection.id);
  if (!found) return <p className="gp-muted">No phase.</p>;
  const { plan, programme } = found;
  const g = plan.gate!;
  const a = plan.assessment!;
  const criteria = sortCriteria(ix.criteriaByGate.get(g.id) ?? []);
  const trail = sortDecisions(ix.decisionsByGate.get(g.id) ?? []);
  const t = gateTiming(plan, today, programme)!;
  const unlock = gateUnlocks(plan, programme);
  return (
    <div className="gp-details">
      <div className="gp-verdict">
        <GateStateBadge a={a} />
        {/* The badge names the state; the bar says only what follows from it. */}
        <MessageBar intent={MSG_INTENT[a.tone]} layout="multiline"><MessageBarBody>{a.detail}</MessageBarBody></MessageBar>
      </div>
      {plan.locked && (
        <MessageBar intent="warning" icon={<LockClosed16Regular />}>
          <MessageBarBody>Waits on {plan.waitsOn?.label ?? "the previous gate"}</MessageBarBody>
        </MessageBar>
      )}
      <dl className="gp-facts">
        <Fact label={t.dateLabel}>
          {t.date ? fmtDay(t.date) : "Undated"}
          {!a.open && t.date && <span className={"gp-rel is-" + a.state}> · {t.phrase}</span>}
          {t.note && <span className="gp-muted"> ({t.note})</span>}
        </Fact>
        {g.forum && <Fact label="Approver">{g.forum}</Fact>}
        <Fact label="Closes">
          <button className="gp-link-btn" onClick={() => onSelect({ type: "phase", id: plan.phase.id })}>{plan.phase.name}</button>
          <span className="gp-muted"> · {fmtRange(plan.forecastStart, gateMarkDay(plan) !== plan.gateForecast ? plan.workEnd ?? plan.forecastEnd : plan.forecastEnd)}</span>
        </Fact>
        <Fact label="Unlocks">
          {unlock?.kind === "phase" ? <button className="gp-link-btn" onClick={() => onSelect({ type: "phase", id: unlock.plan.phase.id })}>{unlock.plan.phase.name}</button>
            : unlock ? <>Opening {fmtDay(unlock.date)}</> : "—"}
        </Fact>
      </dl>

      <section className="gp-sec">
        <h3>Requirements <span className="gp-count">{a.total ? `${a.met + a.waived}/${a.total}` : "none"}</span></h3>
        {g.criteriaNote && !criteria.length && <p className="gp-muted gp-small">{g.criteriaNote}</p>}
        <Criteria ctx={ctx} gate={g} criteria={criteria} admin={canEdit} decided={a.open || a.state === "failed"} run={runner(ctx)} />
      </section>

      <section className="gp-sec">
        <h3>Decisions <span className="gp-count">{trail.length}</span></h3>
        {!trail.length && <p className="gp-muted">None yet.</p>}
        <ol className="gp-trail">
          {trail.map((d) => (
            <li key={d.id} className={"is-" + (d.decision ?? 0)}>
              <span className="gp-trail-head">
                <b>{DECIDED_LABEL[d.decision ?? 0] ?? "Decision"}</b>
                <span className="gp-muted">{fmtDay(d.date)}{d.by ? ` · ${d.by}` : ""}</span>
              </span>
              {d.rationale && <span className="gp-trail-why">{d.rationale}</span>}
            </li>
          ))}
        </ol>
      </section>

      {canEdit && (
        <div className="gp-actions">
          <Tooltip content={plan.locked ? `Waits on ${plan.waitsOn?.label ?? "the previous gate"}` : "Close this gate"} relationship="description">
            <Button appearance="primary" disabled={plan.locked} onClick={() => onDecide(plan, programme)}>
              {a.open ? "Change decision" : "Close Gate"}
            </Button>
          </Tooltip>
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit gate</Button>
        </div>
      )}
      {editing && <GateDialog ctx={ctx} gate={g} onCancel={() => setEditing(false)} />}
    </div>
  );
}

/* ----------------------------------------------------------------- phase */

function PhaseDetails({ ctx, ix, programmes, selection, canEdit, onSelect, apply, refuse }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const found = findPlan(programmes, (pl) => pl.phase.id === selection.id);
  const ph = found?.plan.phase;
  const [start, setStart] = useState(ph?.start ?? "");
  const [end, setEnd] = useState(ph?.end ?? "");
  useEffect(() => { setStart(ph?.start ?? ""); setEnd(ph?.end ?? ""); }, [ph?.id, ph?.start, ph?.end]);
  const preview: Outcome | undefined = useMemo(() => {
    if (!found || !start || !end || (start === ph?.start && end === ph?.end)) return undefined;
    return reschedulePhase(ix.phasesByProject.get(found.programme.project.id) ?? [], ix.gateByPhase, found.plan.phase.id, start, end, ix.milestones);
  }, [found, ix, start, end, ph?.start, ph?.end]);
  if (!found || !ph) return <p className="gp-muted">Phase not found.</p>;
  const { plan, programme } = found;
  const a = plan.assessment;
  const prevPlan = programme.phases[plan.index - 1];
  return (
    <div className="gp-details">
      {plan.locked && (
        <MessageBar intent="warning" icon={<LockClosed16Regular />} layout="multiline">
          <MessageBarBody>Locked until <b>{plan.waitsOn?.label} {plan.waitsOn?.name}</b> passes. Work in this phase can't be marked started until then.</MessageBarBody>
        </MessageBar>
      )}
      {plan.startedEarly && <MessageBar intent="error"><MessageBarBody>Marked {RECORD_STATUS_LABEL[ph.status ?? 0]?.toLowerCase()} before {plan.waitsOn?.label} passed.</MessageBarBody></MessageBar>}
      {plan.slip > 0 && (
        <MessageBar intent="warning" layout="multiline"><MessageBarBody>
          Running late: {prevPlan?.gate && !prevPlan.assessment?.open ? `${prevPlan.gate.label} is forecast ${fmtDay(prevPlan.gateForecast, true)}, so this phase can't start before ${fmtDay(plan.forecastStart, true)}.` : `its gate can't be decided before today.`}
        </MessageBarBody></MessageBar>
      )}
      <dl className="gp-facts">
        <Fact label="Planned">{fmtRange(ph.start, ph.end)}</Fact>
        {plan.slip > 0 && <Fact label="Forecast">{fmtRange(plan.forecastStart, plan.forecastEnd)}</Fact>}
        {ph.baselineEnd && <Fact label="Baseline">{fmtRange(ph.baselineStart, ph.baselineEnd)}{plan.baselineSlip ? <span className="gp-rel is-overdue"> · {plan.baselineSlip} days later</span> : null}</Fact>}
        {!canEdit && <Fact label="Status">{RECORD_STATUS_LABEL[ph.status ?? 0] ?? "—"}</Fact>}
        {plan.gate && a && (
          <Fact label="Closed by">
            <button className="gp-link-btn gp-inline-gate" onClick={() => onSelect({ type: "gate", id: plan.gate!.id })}>
              <GateMark state={a.state} readiness={a.readiness} size={14} /> {plan.gate.label} {plan.gate.name}
            </button>
            <span className="gp-muted"> · {GATE_STATE_LABEL[a.state]}</span>
          </Fact>
        )}
      </dl>
      {(plan.milestones.length > 0 || canEdit) && (
        <section className="gp-sec">
          <h3>Milestones <span className="gp-count">{plan.milestones.length ? `${plan.milestones.filter((m) => m.done).length}/${plan.milestones.length}` : "none"}</span></h3>
          <Milestones ctx={ctx} phase={ph} gate={plan.gate} list={plan.milestones.map((x) => x.milestone)} admin={canEdit} run={runner(ctx)} />
        </section>
      )}
      {canEdit && (
        <section className="gp-sec">
          <h3>Dates</h3>
          <div className="gp-two">
            <Field label="Start"><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>
            <Field label="End"><Input type="date" value={end} onChange={(_, d) => setEnd(d.value)} /></Field>
          </div>
          {preview && !preview.ok && <MessageBar intent="warning"><MessageBarBody>{preview.reason}</MessageBarBody></MessageBar>}
          {preview?.ok && preview.summary.length > 0 && (
            <MessageBar intent="info" layout="multiline"><MessageBarBody>{preview.summary.join(" ")}</MessageBarBody></MessageBar>
          )}
          <div className="gp-actions">
            <Button appearance="primary" disabled={!preview?.ok} onClick={() => preview?.ok && apply(`Rescheduled ${ph.name}`, preview)}>Apply</Button>
            <Button disabled={!preview} onClick={() => { setStart(ph.start ?? ""); setEnd(ph.end ?? ""); }}>Reset</Button>
          </div>
        </section>
      )}
      {canEdit && (
        <section className="gp-sec">
          <h3>Status</h3>
          <Field label="Status">
            <Dropdown value={RECORD_STATUS_LABEL[ph.status ?? RecordStatus.NotStarted]} selectedOptions={[String(ph.status ?? RecordStatus.NotStarted)]}
              onOptionSelect={(_, d) => {
                const out = setPhaseStatus(plan, Number(d.optionValue));
                if (out.ok) apply(`${ph.name}: ${RECORD_STATUS_LABEL[Number(d.optionValue)]}`, out); else refuse(out.reason);
              }}>
              {[RecordStatus.NotStarted, RecordStatus.InProgress, RecordStatus.AtRisk, RecordStatus.Complete].map((v) => (
                <Option key={v} value={String(v)} disabled={plan.locked && v !== RecordStatus.NotStarted}>{RECORD_STATUS_LABEL[v]}</Option>
              ))}
            </Dropdown>
          </Field>
        </section>
      )}
      {canEdit && (
        <div className="gp-actions">
          <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit phase</Button>
        </div>
      )}
      {editing && <EditPhaseDialog ctx={ctx} plan={plan} onCancel={() => setEditing(false)} />}
    </div>
  );
}

/* --------------------------------------------------------------- gallery */

function GalleryDetails({ ctx, data, programmes, selection, today, canEdit, onSelect, onOpenProject }: DetailsProps) {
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
    <div className="gp-details">
      <dl className="gp-facts">
        {site && <Fact label="Site"><span className="gp-dot" style={{ background: site.color ?? "var(--gp-muted)" }} /> {site.name}</Fact>}
        <Fact label="Projects">{all.length}{finished.length > 0 && <span className="gp-muted"> · {finished.length} finished</span>}</Fact>
      </dl>
      <section className="gp-sec">
        <h3>Projects <span className="gp-count">{projects.length}</span></h3>
        <ul className="gp-projlist">
          {projects.map((pr) => {
            const s = sums.get(pr.id)!;
            const plan = byProject.get(pr.id);
            const open = pr.opening && pr.opening <= today && (!pr.closing || pr.closing >= today);
            return (
              <li key={pr.id}><button onClick={() => onSelect({ type: "project", id: pr.id })}>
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
      <p className="gp-muted gp-small">Today is {fmtDay(today)}. Each project carries its own phases and gates; open one to see its stage-gate plan.</p>
      {/* One project: open it straight away. Several: the list above is the choice, so no arbitrary "first" button. */}
      <div className="gp-actions">
        {projects.length === 1 && <Button appearance="primary" onClick={() => onOpenProject(projects[0].id)}>Open {projects[0].name}</Button>}
        {canEdit && <Button icon={<Add16Regular />} onClick={() => ctx.newProject(g.id)}>New project</Button>}
        {canEdit && <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit gallery</Button>}
      </div>
      {editing && <GalleryDialog ctx={ctx} gallery={g} onCancel={() => setEditing(false)} />}
    </div>
  );
}

/* --------------------------------------------------------------- project */

function ProjectDetails({ ctx, data, ix, programmes, selection, today, canEdit, onSelect, apply, onOpenProject, onSaveTemplate }: DetailsProps) {
  const [editing, setEditing] = useState(false);
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const pr = data.projects.find((x) => x.id === selection.id);
  const programme = programmes.find((p) => p.project.id === pr?.id);
  const g = pr ? data.galleries.find((x) => x.id === pr.galleryId) : undefined;
  const site = g ? data.locations.find((l) => l.id === g.locationId) : undefined;
  const [opening, setOpening] = useState(pr?.opening ?? "");
  const [closing, setClosing] = useState(pr?.closing ?? "");
  useEffect(() => { setOpening(pr?.opening ?? ""); setClosing(pr?.closing ?? ""); }, [pr?.id, pr?.opening, pr?.closing]);
  if (!pr) return <p className="gp-muted">Project not found.</p>;
  const s = summarizeProjects(data).get(pr.id)!;
  const raid = data.raidItems.filter((r) => r.projectId === pr.id && r.status !== RaidStatus.Closed)
    .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9) || (a.due ?? "").localeCompare(b.due ?? ""));
  const permanent = pr.type === ProjectType.Permanent;
  const dirty = opening !== (pr.opening ?? "") || closing !== (pr.closing ?? "");
  const runBad = !!opening && !!closing && closing < opening;
  const criteriaCount = programme ? programme.phases.reduce((n, pl) => n + (ix.criteriaByGate.get(pl.gate?.id ?? "")?.length ?? 0), 0) : 0;
  // RAID is the team's work: admins anywhere, members on their own projects (domain/access.ts).
  const canRaid = ctx.can("member", pr.id);
  return (
    <div className="gp-details">
      {programme?.warnings.map((w) => <MessageBar key={w} intent="warning" layout="multiline"><MessageBarBody>{w}</MessageBarBody></MessageBar>)}
      <dl className="gp-facts">
        <Fact label={permanent ? "Opening milestone" : "Public run"}>
          {pr.opening ? (permanent || !pr.closing ? fmtDay(pr.opening) : fmtRange(pr.opening, pr.closing)) : "—"}
          {programme?.opening && !programme.phases.every((pl) => pl.assessment?.open) && (
            <span className="gp-muted">
            </span>
          )}
        </Fact>
        <Fact label="Site · gallery">{site ? `${site.name} · ` : ""}{g ? g.name : "—"}</Fact>
        <Fact label="Status">{PROJECT_TYPE_LABEL[pr.type ?? ProjectType.Traveller]} · {RECORD_STATUS_LABEL[pr.status ?? 0] ?? "—"} · {pr.progress ?? 0}%</Fact>
        <Fact label="Budget">{pr.budget !== undefined ? money(pr.budget) : "—"}</Fact>
        <Fact label="Spending">{money(s.approvedSpend)} committed{s.spend ? ` · ${money(s.spend)} spent` : ""}{s.pendingSpend ? ` · ${money(s.pendingSpend)} in approval` : ""}</Fact>
      </dl>

      {programme && (
        <section className="gp-sec">
          <h3>Stage gates <span className="gp-count">{programme.phases.filter((pl) => pl.gate).length} gates · {criteriaCount} requirements</span></h3>
          <ol className="gp-stepper">
            {programme.phases.map((pl) => (
              <li key={pl.phase.id} className={(pl.assessment?.open ? "is-done" : pl.locked ? "is-locked" : "is-current") + (pl === programme.currentGate ? " is-now" : "")}>
                <button className="gp-step-phase" onClick={() => onSelect({ type: "phase", id: pl.phase.id })}>
                  <span className="gp-step-num" aria-hidden="true" />
                  <span><b>{pl.phase.name}</b><span className="gp-muted">{fmtRange(pl.forecastStart, pl.forecastEnd)}{pl.slip ? " · late" : ""}</span></span>
                  {pl.locked && <LockClosed16Regular className="gp-lock" />}
                </button>
                {pl.gate && pl.assessment && (
                  <button className="gp-step-gate" onClick={() => onSelect({ type: "gate", id: pl.gate!.id })}>
                    <GateMark state={pl.assessment.state} readiness={pl.assessment.readiness} size={16} locked={pl.locked} />
                    <span><b>{pl.gate.label}</b> {pl.gate.name}<span className="gp-muted">{GATE_STATE_LABEL[pl.assessment.state]} · {gateTiming(pl, today, programme)!.short}</span></span>
                  </button>
                )}
              </li>
            ))}
            {pr.opening && (
              <li className="is-run">
                <span className="gp-step-phase"><span className="gp-step-num gp-run-swatch" />
                  <span><b>{permanent ? "Opens to public" : "Open to public"}</b>
                    <span className="gp-muted">{permanent ? `${fmtDay(pr.opening)} · permanent` : pr.closing ? fmtRange(pr.opening, pr.closing) : `${fmtDay(pr.opening, true)} – closing to confirm`}</span></span>
                </span>
              </li>
            )}
          </ol>
          {!programme.phases.length && <p className="gp-muted">No phases yet.</p>}
        </section>
      )}

      <section className="gp-sec">
        <h3>Open RAID <span className="gp-count">{raid.length}</span></h3>
        <ul className="gp-raid">
          {raid.slice(0, 6).map((r) => {
            const body = (
              <>
                <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : r.priority === Priority.Medium ? "is-warn" : "is-neutral")}>{RAID_TYPE_LABEL[r.type ?? RaidType.Risk] ?? "—"}</span>
                <span>{r.name}{r.assignee && <span className="gp-assignee">{r.assignee}</span>}{r.due && <span className="gp-muted"> · {fmtDay(r.due, true)}</span>}</span>
              </>
            );
            return <li key={r.id}>{canRaid ? <button type="button" className="gp-raid-row" onClick={() => setRaidEdit(r)}>{body}</button> : body}</li>;
          })}
          {!raid.length && <li className="gp-muted">Nothing open.</li>}
        </ul>
        {raid.length > 6 && (
          <button type="button" className="gp-link-btn gp-small" onClick={() => ctx.go({ view: "project", id: pr.id, tab: "raid" })}>All {raid.length} open items</button>
        )}
        {canRaid && <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setRaidEdit("new")}>RAID item</Button>}
      </section>

      {canEdit && (
        <section className="gp-sec">
          <h3>{permanent ? "Opening" : "Run"}</h3>
          <div className="gp-two">
            <Field label="Opens"><Input type="date" value={opening} onChange={(_, d) => setOpening(d.value)} /></Field>
            {!permanent && (
              <Field label="Closes" validationMessage={runBad ? "Before it opens" : undefined}>
                <Input type="date" value={closing} onChange={(_, d) => setClosing(d.value)} />
              </Field>
            )}
          </div>
          <div className="gp-actions">
            <Button appearance={dirty ? "primary" : "secondary"} disabled={!dirty || !!runBad || !opening} onClick={() => apply(`${permanent ? "Opening milestone" : "Public run"} for ${pr.name}`, {
              ok: true, creates: [], summary: [],
              patches: [{ collection: "projects", id: pr.id, set: { opening: opening || undefined, closing: permanent ? undefined : closing || undefined }, prev: { opening: pr.opening, closing: pr.closing } }]
            })}>{permanent ? "Save milestone" : "Save run dates"}</Button>
          </div>
        </section>
      )}
      <div className="gp-actions">
        <Button appearance={canEdit && dirty ? "secondary" : "primary"} onClick={() => onOpenProject(pr.id)}>Open project</Button>
        {canEdit && <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit details</Button>}
        {canEdit && onSaveTemplate && programme?.phases.length ? <Button onClick={() => onSaveTemplate(pr.id)}>Save as template</Button> : null}
      </div>
      {editing && <ProjectDetailsDialog ctx={ctx} project={pr} onCancel={() => setEditing(false)} onDeleted={() => { setEditing(false); onSelect(undefined); }} />}
      {raidEdit && (
        <RaidDialog item={raidEdit === "new" ? undefined : raidEdit} projectId={pr.id} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setRaidEdit(undefined)} onSave={(l, c) => { ctx.apply(l, c, "member"); setRaidEdit(undefined); }} />
      )}
    </div>
  );
}

