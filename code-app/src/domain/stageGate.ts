/**
 * Stage-gate rules for a project's programme. Pure, unit-tested (tests/stageGate.test.ts).
 *
 * The model (the museum's operating model):
 * - A project — almost always an exhibition — belongs to a site and a gallery within it.
 * - It runs through ordered phases from the canonical set (Idea development → Content development → Design
 *   development → Implementation → Deinstall), then opens to the public between `opening` and `closing`.
 * - Each phase is closed by one gate, and its length is the time it takes to close that gate (`phase.end === gate.due`):
 *   the gate IS the phase boundary. Setting a gate's date (`setGateDate`) moves the phase's end to match; moving a
 *   phase moves its gate with it.
 * - Phases may hold milestones (dated checkpoints inside the phase). They don't gate anything; they move with their
 *   phase when it is pushed later.
 * - Hard stage-gate: phase N+1 is locked until phase N's gate passes (Approved or Conditional go). Work may not be
 *   marked started in a locked phase, and a gate cannot be decided before the gate ahead of it has passed.
 * - Push-forward only: when a gate slips, every later phase moves later just enough to start the working day after
 *   it (a gap is used up first). Moving a gate earlier never pulls later phases in; they gain slack.
 * - An undecided gate whose date has gone by is forecast for today: it cannot be decided in the past.
 * - The opening date never moves by itself. A last gate forecast on or after opening is an opening risk.
 *   A permanent project has no public run: `opening` is its single opening milestone (a permanent gate set).
 */
import { CheckStatus, CriterionStatus, GateDecisionValue, GateStatus, PhaseType, ProjectType, RecordStatus, isStartedStatus } from "./choices.ts";
import { addDays, addWorkdays, daysBetween, fmtDay, isISODay, isWorkday, nextWorkday, relDays, rollForward, workdaysBetween, type NonWorkingDays } from "./dates.ts";
import type { AcceptanceCriterion, Collection, Gate, GateCriterion, GateDecision, ISODay, Milestone, Phase, Portfolio, Project } from "./types.ts";

/** What a gate is called everywhere: its own title ("Design development gate"); its number ("Gate 3") only when it has none. */
export const gateName = (g: { name?: string; label?: string }): string => g.name?.trim() || g.label || "Gate";

/* ------------------------------------------------------------------ gates */

export type GateState = "passed" | "conditional" | "failed" | "hold" | "overdue" | "due-soon" | "in-review" | "upcoming";

export interface GateAssessment {
  state: GateState;
  /** Passed or Conditional go: the next phase may start. */
  open: boolean;
  met: number; waived: number; notMet: number; pending: number; total: number;
  /** Met + waived as a share of the criteria; the stored readiness when the gate has no criteria rows. */
  readiness: number;
  /** Criteria still holding the gate (not met first, then pending). */
  blockers: GateCriterion[];
  /** Every criterion, in plan order. */
  criteria: GateCriterion[];
  /** Days from today to the decision date (negative when overdue). */
  daysToDecision?: number;
  /** One line a committee member can act on. */
  verdict: string;
  /** The verdict without the state it opens with, for places that already show the state (badge, mark). */
  detail: string;
  tone: "success" | "warning" | "danger" | "info" | "neutral";
  latest?: GateDecision;
}

export const DUE_SOON_DAYS = 21;

export const isGateOpen = (g: Pick<Gate, "status">): boolean => g.status === GateStatus.Passed;

export function sortCriteria(list: GateCriterion[]): GateCriterion[] {
  return [...list].sort((a, b) => (a.sequence ?? 99) - (b.sequence ?? 99) || a.name.localeCompare(b.name));
}

export function sortDecisions(list: GateDecision[]): GateDecision[] {
  // Newest first; same-day entries keep their recorded order reversed (later id last recorded).
  return [...list].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || list.indexOf(b) - list.indexOf(a));
}

export function assessGate(gate: Gate, criteria: GateCriterion[], decisions: GateDecision[], today: ISODay): GateAssessment {
  const c = sortCriteria(criteria);
  const met = c.filter((x) => x.status === CriterionStatus.Met).length;
  const waived = c.filter((x) => x.status === CriterionStatus.Waived).length;
  const notMetList = c.filter((x) => x.status === CriterionStatus.NotMet);
  const pendingList = c.filter((x) => x.status !== CriterionStatus.Met && x.status !== CriterionStatus.Waived && x.status !== CriterionStatus.NotMet);
  const total = c.length;
  const readiness = total ? Math.round(((met + waived) / total) * 100) : (gate.readiness ?? 0);
  const latest = sortDecisions(decisions)[0];
  const daysToDecision = gate.due ? daysBetween(today, gate.due) : undefined;
  const blockers = [...notMetList, ...pendingList];
  const base = { met, waived, notMet: notMetList.length, pending: pendingList.length, total, readiness, blockers, criteria: c, daysToDecision, latest };

  if (gate.status === GateStatus.Passed) {
    const conditional = gate.decision === GateDecisionValue.Conditional;
    // The conditions are the requirements still open: once they are all settled, the conditions are met.
    const met = conditional && total > 0 && !blockers.length;
    const detail = met ? "Conditions met." : conditional ? "Next phase can start, with conditions." : "Next phase can start.";
    return { ...base, state: conditional ? "conditional" : "passed", open: true, tone: conditional && !met ? "warning" : "success",
      verdict: met ? "Passed with conditions: conditions met." : `${conditional ? "Passed with conditions" : "Passed"}: ${detail[0].toLowerCase()}${detail.slice(1)}`, detail };
  }
  if (gate.status === GateStatus.Failed) {
    const detail = "Phase repeats, then returns to this gate.";
    return { ...base, state: "failed", open: false, tone: "danger", verdict: `Sent back: ${detail.toLowerCase()}`, detail };
  }
  if (latest?.decision === GateDecisionValue.Hold) {
    const detail = blockerText(base);
    return { ...base, state: "hold", open: false, tone: "danger",
      verdict: `On hold since ${latest.date ? fmtDay(latest.date) : "the last review"}. ${detail}`, detail };
  }
  const state: GateState = daysToDecision !== undefined && daysToDecision < 0 ? "overdue"
    : daysToDecision !== undefined && daysToDecision <= DUE_SOON_DAYS ? "due-soon"
      : gate.status === GateStatus.InReview ? "in-review" : "upcoming";
  const ready = total > 0 && blockers.length === 0;
  const detail = ready ? "Ready to decide." : total === 0 ? "No requirements yet." : blockerText(base);
  const verdict = state === "overdue" ? `Overdue. ${detail}` : detail;
  const tone = state === "overdue" ? "danger" : ready ? "success" : "info";
  return { ...base, state, open: false, tone, verdict, detail };
}

/** When a gate is decided, said one way everywhere (decision cards, the gate panel, roadmap labels, project and
 *  portfolio pages). The date shown is the one that matters for the state:
 *  - decided → the decision date; on hold → since the hold, against the date it was due;
 *  - overdue → how late, against the date it was due (never "forecast today", which reads as a new due date);
 *  - pushed by the gate before it → the forecast, with the planned date as a note; otherwise → the due date. */
export interface GateTiming {
  /** "Due", "Was due", "Forecast" or "Decided": what `date` is. */
  dateLabel: string;
  date?: ISODay;
  /** Relative phrase for the state: "in 19 days", "overdue by 20 days", "on hold since Oct 30", "decided Nov 2". */
  phrase: string;
  /** Compact form for labels next to a gate name: "Dec 8", "forecast Dec 15", "overdue by 20 days", "since Oct 30". */
  short: string;
  /** Why the date differs from the plan, when it does: "planned Dec 8, pushed by G3". */
  note?: string;
}

export function gateTiming(plan: PhasePlan, today: ISODay, programme?: Programme): GateTiming | undefined {
  const g = plan.gate;
  const a = plan.assessment;
  if (!g || !a) return undefined;
  if (a.open) {
    const date = g.decisionDate ?? g.due;
    return { dateLabel: "Decided", date, phrase: date ? `decided ${fmtDay(date, true)}` : "decided", short: date ? `decided ${fmtDay(date, true)}` : "decided" };
  }
  const late = !!g.due && g.due < today;
  if (a.state === "hold") {
    const since = a.latest?.date;
    const s = since ? `since ${fmtDay(since, true)}` : "since the last review";
    return { dateLabel: late ? "Was due" : "Due", date: g.due, phrase: `on hold ${s}`, short: s };
  }
  if (a.state === "failed") {
    return { dateLabel: late ? "Was due" : "Due", date: g.due, phrase: "sent back", short: "sent back" };
  }
  if (a.state === "overdue") {
    const p = relDays(a.daysToDecision!);
    return { dateLabel: "Was due", date: g.due, phrase: p, short: p };
  }
  const f = plan.gateForecast;
  if (f && g.due && f > g.due) {
    const before = programme?.phases[plan.index - 1]?.gate ?? plan.waitsOn;
    return { dateLabel: "Forecast", date: f, phrase: relDays(daysBetween(today, f)), short: `forecast ${fmtDay(f, true)}`,
      note: `planned ${fmtDay(g.due, true)}, pushed by ${before ? gateName(before) : "the gate before it"}` };
  }
  if (!g.due) return { dateLabel: "Due", phrase: "undated", short: "undated" };
  return { dateLabel: "Due", date: g.due, phrase: relDays(a.daysToDecision!), short: fmtDay(g.due, true) };
}

/** The requirements a gate's hover card lists: what still holds the gate first (not met, then open), then what is
 *  settled, in plan order; at most `max`, with the rest counted. */
export function gateCardLines(a: Pick<GateAssessment, "blockers" | "criteria">, max = 5): { lines: GateCriterion[]; more: number } {
  const held = new Set(a.blockers.map((c) => c.id));
  const ordered = [...a.blockers, ...a.criteria.filter((c) => !held.has(c.id))];
  return { lines: ordered.slice(0, max), more: Math.max(0, ordered.length - max) };
}

/** "Blocked" only when a criterion has failed; criteria that simply aren't settled yet are "pending". */
function blockerText(a: { notMet: number; pending: number }): string {
  if (a.notMet) return `Blocked: ${[`${a.notMet} incomplete`, a.pending ? `${a.pending} open` : ""].filter(Boolean).join(", ")}.`;
  if (a.pending) return `${a.pending} requirement${a.pending === 1 ? "" : "s"} open.`;
  return "Ready to decide.";
}

/* -------------------------------------------------------------- programme */

export interface PhasePlan {
  phase: Phase;
  gate?: Gate;
  assessment?: GateAssessment;
  index: number;
  /** Locked: the gate before this phase has not passed. */
  locked: boolean;
  /** The gate this phase waits on, when locked. */
  waitsOn?: Gate;
  /** Forecast dates after pushing for late gates (equal to the record's dates when nothing slips). */
  forecastStart?: ISODay;
  forecastEnd?: ISODay;
  gateForecast?: ISODay;
  /** The end of the phase's work, before an undecided gate past its date holds it open to today. */
  workEnd?: ISODay;
  /** Working days the forecast end is later than the recorded end. */
  slip: number;
  /** Calendar days the recorded end is later than the baseline end. */
  baselineSlip?: number;
  /** Work marked started in a locked phase. */
  startedEarly: boolean;
  /** Deliberately planned to start on or before the previous phase's boundary (fast-tracked overlap). */
  fastTracked: boolean;
  /** The phase's milestones by date, each forecast with the phase (an open milestone moves when the phase is pushed). */
  milestones: { milestone: Milestone; forecast?: ISODay; done: boolean }[];
}

export interface Programme {
  project: Project;
  phases: PhasePlan[];
  /** The first undecided gate, in phase order: what the project is waiting on. */
  currentGate?: PhasePlan;
  /** The project's opening (run start, or opening milestone for a permanent project) vs the last gate forecast. */
  opening?: { date: ISODay; lastGateForecast?: ISODay; floatDays?: number; atRisk: boolean };
  start?: ISODay;
  end?: ISODay;
  warnings: string[];
}

/** How late the work is for opening day: the last gate before the run forecast to pass after it. `days` is 0 when it
 *  is ready in time (or passed). Shown as dates (ready X, N days after opening), never as a banner. */
export function openingGap(p: Programme): { ready?: ISODay; days: number } {
  const o = p.opening;
  if (!o?.atRisk || !o.lastGateForecast || o.lastGateForecast <= o.date) return { days: 0 };
  return { ready: o.lastGateForecast, days: daysBetween(o.date, o.lastGateForecast) };
}

export interface Index {
  phasesByProject: Map<string, Phase[]>;
  gateByPhase: Map<string, Gate>;
  gatesByProject: Map<string, Gate[]>;
  criteriaByGate: Map<string, GateCriterion[]>;
  decisionsByGate: Map<string, GateDecision[]>;
  /** Phase-tagged subtasks (muse_requirementcriterion) per phase. */
  subtasksByPhase: Map<string, AcceptanceCriterion[]>;
  /** Milestones per phase, by date. */
  milestonesByPhase: Map<string, Milestone[]>;
  milestones: Milestone[];
  /** Gate ids seated on a phase of their own project by fallback (their phaseId was missing, foreign or taken). */
  reseat: Set<string>;
  /** Gates with no phase of their own project left to close: they cannot be shown on a programme. */
  strayGatesByProject: Map<string, Gate[]>;
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };

export function indexPortfolio(p: Pick<Portfolio, "phases" | "gates" | "gateCriteria" | "gateDecisions"> & Partial<Pick<Portfolio, "milestones" | "acceptanceCriteria">>): Index {
  const phaseById = new Map<string, Phase>();
  const phasesByProject = new Map<string, Phase[]>();
  for (const ph of p.phases) {
    phaseById.set(ph.id, ph);
    push(phasesByProject, ph.projectId, ph);
  }
  for (const list of phasesByProject.values()) list.sort(byPhaseOrder);
  const gateByPhase = new Map<string, Gate>();
  const gatesByProject = new Map<string, Gate[]>();
  const strays: Gate[] = [];
  for (const g of p.gates) {
    push(gatesByProject, g.projectId, g);
    const owner = g.phaseId ? phaseById.get(g.phaseId) : undefined;
    // The gate closes a phase of ITS OWN project; a second gate on the same phase has nowhere to sit.
    if (owner && owner.projectId === g.projectId && !gateByPhase.has(g.phaseId!)) gateByPhase.set(g.phaseId!, g);
    else strays.push(g);
  }
  // A stray gate (no phase, a foreign phase, or a double-booked phase) is seated on the project's first
  // unclaimed phase so it stays visible and auditable — with a warning, not silently.
  const reseat = new Set<string>();
  for (const g of strays) {
    const free = (phasesByProject.get(g.projectId) ?? []).find((ph) => !gateByPhase.has(ph.id));
    if (free) { gateByPhase.set(free.id, g); reseat.add(g.id); }
  }
  const seated = new Set([...gateByPhase.values()].map((g) => g.id));
  const strayGatesByProject = new Map<string, Gate[]>();
  for (const g of strays) if (!seated.has(g.id)) push(strayGatesByProject, g.projectId, g);
  const criteriaByGate = new Map<string, GateCriterion[]>();
  for (const c of p.gateCriteria) push(criteriaByGate, c.gateId, c);
  const decisionsByGate = new Map<string, GateDecision[]>();
  for (const d of p.gateDecisions) push(decisionsByGate, d.gateId, d);
  const subtasksByPhase = new Map<string, AcceptanceCriterion[]>();
  for (const s of p.acceptanceCriteria ?? []) {
    if (s.phaseId) push(subtasksByPhase, s.phaseId, s);
  }
  const milestones = p.milestones ?? [];
  const milestonesByPhase = new Map<string, Milestone[]>();
  for (const m of milestones) push(milestonesByPhase, m.phaseId, m);
  for (const list of milestonesByPhase.values()) list.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.name.localeCompare(b.name));
  return { phasesByProject, gateByPhase, gatesByProject, criteriaByGate, decisionsByGate, subtasksByPhase, milestonesByPhase, milestones, reseat, strayGatesByProject };
}

export const byPhaseOrder = (a: Phase, b: Phase): number =>
  (a.sequence ?? 99) - (b.sequence ?? 99) || (a.start ?? "").localeCompare(b.start ?? "") || a.id.localeCompare(b.id);

export function planProject(project: Project, ix: Index, today: ISODay, nonWorking?: NonWorkingDays): Programme {
  const phases = ix.phasesByProject.get(project.id) ?? [];
  const out: PhasePlan[] = [];
  const warnings: string[] = [];
  for (const g of ix.strayGatesByProject.get(project.id) ?? []) {
    warnings.push(`${gateName(g)} has no phase.`);
  }
  // Data-hygiene warnings: the operating model's shape, said out loud when the records break it.
  const seenSequences = new Set<number>();
  for (const [i, ph] of phases.entries()) {
    if (ph.sequence !== undefined && seenSequences.has(ph.sequence)) warnings.push(`${ph.name} shares step ${ph.sequence} with another phase.`);
    else if (ph.sequence !== undefined) seenSequences.add(ph.sequence);
    if (ph.type === PhaseType.Deinstall && phases.slice(i + 1).some((x) => x.type !== PhaseType.Deinstall)) warnings.push(`${ph.name} should be last.`);
    if (ph.start && ph.end && ph.start > ph.end) warnings.push(`${ph.name} ends before it starts.`);
  }
  if (project.type === ProjectType.Permanent) {
    if (project.closing) warnings.push("Permanent projects don't close. Clear the closing date.");
  } else if (project.opening === undefined && phases.length) {
    warnings.push("No opening date.");
  }
  if (project.opening && project.closing && project.closing < project.opening) {
    warnings.push(`Closes before it opens.`);
  }
  let prevGateForecast: ISODay | undefined;
  let prevPhaseEnd: ISODay | undefined;
  let prevGate: Gate | undefined;
  let prevOpen = true;

  phases.forEach((phase, index) => {
    const gate = ix.gateByPhase.get(phase.id);
    const phaseSubtasks = ix.subtasksByPhase.get(phase.id) ?? [];
    const gateItems: GateCriterion[] = gate
      ? (phaseSubtasks.length > 0
        ? phaseSubtasks.map((s) => ({
            id: s.id,
            name: s.name,
            gateId: gate.id,
            sequence: s.sequence,
            assignee: s.assignee,
            due: s.due,
            status: s.status === CheckStatus.Met
              ? CriterionStatus.Met
              : s.status === CheckStatus.NotApplicable
                ? CriterionStatus.Waived
                : s.status === CheckStatus.NotMet
                  ? CriterionStatus.NotMet
                  : CriterionStatus.Pending
          }))
        : (ix.criteriaByGate.get(gate.id) ?? []).filter((c) => c.deliverableStatus === undefined))
      : [];
    const assessment = gate ? assessGate(gate, gateItems, ix.decisionsByGate.get(gate.id) ?? [], today) : undefined;
    const locked = index > 0 && !prevOpen;
    const phaseDone = !!assessment?.open || (!gate && phase.status === RecordStatus.Complete);
    // Deliberate fast-track: planned to start on or before the previous phase's own work end.
    const fastTracked = !phaseDone && !!phase.start && !!prevPhaseEnd && phase.start <= prevPhaseEnd;

    let forecastStart = phase.start;
    let forecastEnd = phase.end;
    let shift = 0;
    if (!phaseDone && phase.start && prevGateForecast) {
      const earliest = nextWorkday(prevGateForecast, nonWorking);
      const effectiveStart = rollForward(phase.start, nonWorking);
      if (earliest > effectiveStart) {
        shift = workdaysBetween(effectiveStart, earliest, nonWorking);
        forecastStart = earliest;
        forecastEnd = phase.end ? shiftAfter(phase.end, shift, nonWorking) : undefined;
        if (forecastEnd && forecastEnd < forecastStart) forecastEnd = forecastStart;
      }
    }
    let gateForecast: ISODay | undefined;
    if (gate) {
      if (assessment?.open) gateForecast = gate.decisionDate ?? gate.due;
      else {
        const planned = gate.due ?? phase.end;
        // Pushed with its phase by the same working days, and never in the past: an undecided gate can't be decided before today.
        let f = planned && shift ? shiftAfter(planned, shift, nonWorking) : planned;
        if (shift && forecastStart && f && f < forecastStart) f = forecastStart;
        if (f && f < today) f = rollForward(today, nonWorking);
        gateForecast = f;
      }
    }
    // A phase is the length it takes to close its gate: when undecided and dated, the gate date governs the phase end.
    let workEnd = gate && !assessment?.open && gate.due
      ? (shift ? shiftAfter(gate.due, shift, nonWorking) : gate.due)
      : forecastEnd;
    if (shift && forecastStart && workEnd && workEnd < forecastStart) workEnd = forecastStart;
    if (gate && gateForecast && !assessment?.open) forecastEnd = gateForecast;
    const plannedEnd = gate && !assessment?.open && gate.due ? gate.due : phase.end;
    const slip = !phaseDone && plannedEnd && forecastEnd ? workdaysBetween(plannedEnd, forecastEnd, nonWorking) : 0;
    const baselineSlip = phase.baselineEnd && plannedEnd ? daysBetween(phase.baselineEnd, plannedEnd) : undefined;
    const startedEarly = locked && isStartedStatus(phase.status);
    if (startedEarly) warnings.push(`${phase.name} started before ${prevGate ? gateName(prevGate) : "the previous gate"} passed.`);
    if (fastTracked) warnings.push(`${phase.name} fast-tracks ahead of ${prevGate ? gateName(prevGate) : "the previous phase"} (overlap).`);
    if (gate && phase.start && gate.due && gate.due < phase.start) warnings.push(`${gateName(gate)} is before ${phase.name} starts.`);
    if (gate && ix.reseat.has(gate.id)) warnings.push(`${gateName(gate)} is shown on ${phase.name} but isn't linked to it.`);
    if (gate && gate.status === GateStatus.Passed && gate.decision === undefined) {
      warnings.push(`${gateName(gate)} passed with no decision recorded.`);
    }

    const legacyMs = (ix.milestonesByPhase.get(phase.id) ?? []).map((m) => {
      const done = m.status === RecordStatus.Complete;
      return { milestone: m, done, forecast: m.date && shift && !done ? shiftAfter(m.date, shift, nonWorking) : m.date };
    });
    const datedItems = (gate ? ix.criteriaByGate.get(gate.id) ?? [] : [])
      .filter((c) => !!c.due)
      .map((c) => {
        const done = c.status === CriterionStatus.Met || c.status === CriterionStatus.Waived;
        const m: Milestone = {
          id: c.id, name: c.name, phaseId: phase.id, date: c.due,
          status: done ? RecordStatus.Complete : RecordStatus.NotStarted, assignee: c.assignee
        };
        return { milestone: m, done, forecast: c.due && shift && !done ? shiftAfter(c.due, shift, nonWorking) : c.due };
      });
    const milestones = [...datedItems, ...legacyMs]
      .sort((a, b) => (a.milestone.date ?? "").localeCompare(b.milestone.date ?? "") || a.milestone.name.localeCompare(b.milestone.name));
    out.push({ phase, gate, assessment, index, locked, waitsOn: locked ? prevGate : undefined,
      forecastStart, forecastEnd, workEnd, gateForecast, slip, baselineSlip: baselineSlip || undefined, startedEarly, fastTracked, milestones });

    prevGateForecast = gateForecast ?? forecastEnd ?? prevGateForecast;
    prevPhaseEnd = (gate && !assessment?.open ? gate.due : undefined) ?? phase.end ?? prevPhaseEnd;
    if (gate) prevGate = gate;
    prevOpen = !!assessment?.open || (!gate && prevOpen);
  });

  const currentGate = out.find((p) => p.gate && !p.assessment?.open);
  // The opening risk hangs on the last dated gate BEFORE the public run — the deinstall phase that follows
  // a run can close weeks after opening without threatening it, so post-run phases never count.
  const last = out.filter((p) => p.gate && p.phase.type !== PhaseType.Deinstall && (p.gateForecast || p.forecastEnd)).pop();
  let opening: Programme["opening"];
  if (project.opening) {
    const lastGateForecast = last?.gateForecast ?? last?.forecastEnd;
    const floatDays = lastGateForecast ? workdaysBetween(lastGateForecast, project.opening, nonWorking) : undefined;
    const atRisk = !!lastGateForecast && lastGateForecast >= project.opening && !(last?.assessment?.open);
    // atRisk feeds the Schedule health only: no "opening at risk" banner. The dates speak; stakeholders judge the risk.
    opening = { date: project.opening, lastGateForecast, floatDays, atRisk };
  }
  const dates = [
    ...out.flatMap((p) => [p.phase.start, p.forecastEnd, p.gateForecast]),
    project.start, project.opening, project.closing
  ].filter((d): d is ISODay => !!d).sort();
  return { project, phases: out, currentGate, opening, start: dates[0], end: dates[dates.length - 1], warnings };
}

/** The day `n` workdays strictly after `d` — no rollForward first, so a weekend `d` isn't inflated
 *  by a day (the forecast keeps the phase's exact duration even when its recorded end is a weekend). */
function shiftAfter(d: ISODay, n: number, nonWorking?: NonWorkingDays): ISODay {
  let x = d;
  let skipped = 0;
  for (let i = 0; i < n;) {
    x = addDays(x, 1);
    if (isWorkday(x, nonWorking)) {
      i++;
      skipped = 0;
    } else if (++skipped > 400) {
      return shiftAfter(d, n);
    }
  }
  return x;
}

function shiftWorkdays(d: ISODay, n: number, nonWorking?: NonWorkingDays): ISODay {
  let x = rollForward(d, nonWorking);
  for (let i = 0; i < n; i++) x = nextWorkday(x, nonWorking);
  return x;
}

/* ------------------------------------------------------------------ edits */

/** A change to one record, with what it replaces so it can be undone. */
export interface Patch<T = Record<string, unknown>> {
  collection: Collection;
  id: string;
  set: Partial<T>;
  prev: Partial<T>;
}
export interface NewRecord { collection: Collection; record: Record<string, unknown> & { id: string } }
/** A record to delete. Rules list children before their parent, so every delete is explicit and in a safe order. */
export interface Removal { collection: Collection; id: string }

export interface Refusal { ok: false; reason: string }
/** Removes can't be undone (Dataverse would issue new ids on re-create): the UI confirms them first. */
export interface Changes { ok: true; patches: Patch[]; creates: NewRecord[]; removes?: Removal[]; summary: string[] }
export type Outcome = Changes | Refusal;

const pick = <T extends object>(obj: T, keys: (keyof T)[]): Partial<T> =>
  Object.fromEntries(keys.map((k) => [k, obj[k]])) as Partial<T>;

/** The day a phase hands over to the next: its gate's decision (passed), its gate's date, or its own end. */
export const boundaryOf = (p: Phase, g: Gate | undefined): ISODay | undefined =>
  g && isGateOpen(g) ? (g.decisionDate ?? g.due ?? p.end) : (g?.due ?? p.end);

/** Push the phases after `from` forward so each starts the working day after the boundary before it, each keeping
 *  its duration (push-forward only: slack absorbs a move). Open milestones move by the same days and each gate stays
 *  on its phase's last day. Returns a refusal reason if a later phase whose gate has already passed would be pushed. */
function pushLater(ordered: Phase[], from: number, boundary: ISODay | undefined, gateByPhase: Map<string, Gate>,
  milestones: Milestone[], patches: Patch[], summary: string[], nonWorking?: NonWorkingDays): string | undefined {
  for (let j = from + 1; j < ordered.length && boundary; j++) {
    const p = ordered[j];
    if (!p.start || !p.end) {
      if (j + 1 < ordered.length) summary.push(`${p.name} has no dates, so later phases stay put.`);
      return undefined;
    }
    const earliest = nextWorkday(boundary, nonWorking);
    const effectiveStart = rollForward(p.start, nonWorking);
    if (effectiveStart >= earliest) return undefined;
    const g = gateByPhase.get(p.id);
    if (g && isGateOpen(g)) {
      return `${gateName(g)} has passed; ${p.name} can't be pushed.`;
    }
    const pEnd = g?.due ?? p.end;
    const len = workdaysBetween(effectiveStart, pEnd, nonWorking);
    const moved = workdaysBetween(effectiveStart, earliest, nonWorking);
    const ne = shiftWorkdays(earliest, len, nonWorking);
    summary.push(`${p.name} moves to ${fmtDay(earliest, true)} – ${fmtDay(ne)}.`);
    patches.push({ collection: "phases", id: p.id, set: { start: earliest, end: ne }, prev: pick(p, ["start", "end"]) });
    if (g) {
      if (ne !== g.due) patches.push({ collection: "gates", id: g.id, set: { due: ne }, prev: pick(g, ["due"]) });
      boundary = ne;
    } else boundary = ne;
    for (const m of milestones) {
      if (m.phaseId === p.id && m.date && m.status !== RecordStatus.Complete) {
        patches.push({ collection: "milestones", id: m.id, set: { date: shiftAfter(m.date, moved, nonWorking) }, prev: pick(m, ["date"]) });
      }
    }
  }
  return undefined;
}

/**
 * Move a phase to new dates. Its gate moves with the phase's last day (if an explicit `gateDue` is given, the phase's
 * end reacts to match it); open milestones on the phase move or stay inside its bounds; later phases are pushed forward
 * just enough to start the working day after the gate before them, each keeping its duration.
 */
export function reschedulePhase(phases: Phase[], gateByPhase: Map<string, Gate>, phaseId: string, start: ISODay, end: ISODay,
  milestones: Milestone[] = [], gateDue?: ISODay, opts?: { allowOverlap?: boolean; nonWorking?: NonWorkingDays }): Outcome {
  if (!isISODay(start) || !isISODay(end)) return { ok: false, reason: "Pick a valid date." };
  if (gateDue !== undefined && !isISODay(gateDue)) return { ok: false, reason: "Pick a valid gate date." };
  const ordered = [...phases].sort(byPhaseOrder);
  const i = ordered.findIndex((p) => p.id === phaseId);
  if (i < 0) return { ok: false, reason: "Phase not found." };
  const ph = ordered[i];
  const own = gateByPhase.get(ph.id);
  if (own && isGateOpen(own)) {
    return { ok: false, reason: `${gateName(own)} has passed. Move the next phase instead.` };
  }
  const phaseEnd = own && gateDue !== undefined ? gateDue : end;
  if (phaseEnd < start) {
    return { ok: false, reason: own && gateDue !== undefined ? `${gateName(own)} (${fmtDay(phaseEnd)}) would be before ${ph.name} starts.` : "End is before start." };
  }
  let prevPhase: Phase | undefined;
  let prevGate: Gate | undefined;
  let prevEnd: ISODay | undefined;
  for (let k = i - 1; k >= 0; k--) {
    const g = gateByPhase.get(ordered[k].id);
    const b = boundaryOf(ordered[k], g);
    if (b) { prevPhase = ordered[k]; prevGate = g; prevEnd = b; break; }
  }
  const fastTracked = !!prevEnd && start <= prevEnd;
  if (fastTracked && !opts?.allowOverlap) {
    return { ok: false, reason: `${ph.name} must start after ${prevGate ? gateName(prevGate) : prevPhase!.name} (${fmtDay(prevEnd)}).` };
  }
  const patches: Patch[] = [];
  const summary: string[] = [];
  if (fastTracked) summary.push(`${ph.name} fast-tracks ahead of ${prevGate ? gateName(prevGate) : prevPhase!.name} (overlap).`);
  if (ph.start !== start || ph.end !== phaseEnd) patches.push({ collection: "phases", id: ph.id, set: { start, end: phaseEnd }, prev: pick(ph, ["start", "end"]) });
  const boundary: ISODay = phaseEnd;
  if (own && phaseEnd !== own.due) {
    patches.push({ collection: "gates", id: own.id, set: { due: phaseEnd }, prev: pick(own, ["due"]) });
  }
  // Open milestones on this phase stay inside [start, boundary]; if the whole phase moved, they move with it.
  const nw = opts?.nonWorking;
  const movedWhole = !!ph.start && !!ph.end && start !== ph.start && phaseEnd !== ph.end;
  const delta = movedWhole
    ? (rollForward(start, nw) >= rollForward(ph.start!, nw)
      ? workdaysBetween(rollForward(ph.start!, nw), rollForward(start, nw), nw)
      : -workdaysBetween(rollForward(start, nw), rollForward(ph.start!, nw), nw))
    : 0;
  for (const m of milestones) {
    if (m.phaseId !== ph.id || !m.date || m.status === RecordStatus.Complete) continue;
    let nd = delta !== 0 ? addWorkdays(m.date, delta, nw) : m.date;
    if (nd < start) nd = start;
    if (nd > boundary) nd = boundary;
    if (nd !== m.date) patches.push({ collection: "milestones", id: m.id, set: { date: nd }, prev: pick(m, ["date"]) });
  }
  const refused = pushLater(ordered, i, boundary, gateByPhase, milestones, patches, summary, nw);
  if (refused) return { ok: false, reason: refused };
  return { ok: true, patches, creates: [], summary };
}

/**
 * Set a gate's date. The phase reacts so its end matches the gate date (`phase.end === gate.due`).
 * A later date pushes the phases after it forward (push-forward only); an earlier date shrinks the phase
 * and leaves later phases where they are (and clamps open milestones on its phase).
 */
export function setGateDate(phases: Phase[], gateByPhase: Map<string, Gate>, gateId: string, date: ISODay | undefined,
  milestones: Milestone[] = [], nonWorking?: NonWorkingDays): Outcome {
  const ordered = [...phases].sort(byPhaseOrder);
  const i = ordered.findIndex((p) => gateByPhase.get(p.id)?.id === gateId);
  if (i < 0) return { ok: false, reason: "Gate not found." };
  const ph = ordered[i];
  const g = gateByPhase.get(ph.id)!;
  if (isGateOpen(g)) return { ok: false, reason: `${gateName(g)} has passed.` };
  if (date !== undefined && !isISODay(date)) return { ok: false, reason: "Pick a valid date." };
  const due = date ?? ph.end;
  if (!due) return { ok: false, reason: `${ph.name} has no end date.` };
  if (ph.start && due < ph.start) return { ok: false, reason: `Pick a day on or after ${ph.name} starts (${fmtDay(ph.start)}).` };
  if (due === g.due && due === ph.end) return { ok: true, patches: [], creates: [], summary: [] };
  const patches: Patch[] = [];
  if (due !== g.due) patches.push({ collection: "gates", id: g.id, set: { due }, prev: pick(g, ["due"]) });
  if (due !== ph.end) patches.push({ collection: "phases", id: ph.id, set: { end: due }, prev: pick(ph, ["end"]) });
  const summary: string[] = [];
  for (const m of milestones) {
    if (m.phaseId === ph.id && m.date && m.status !== RecordStatus.Complete && m.date > due) {
      patches.push({ collection: "milestones", id: m.id, set: { date: due }, prev: pick(m, ["date"]) });
    }
  }
  const refused = pushLater(ordered, i, due, gateByPhase, milestones, patches, summary, nonWorking);
  if (refused) return { ok: false, reason: refused };
  return { ok: true, patches, creates: [], summary };
}

/** Change a phase's status. Starting work in a locked phase is refused. */
export function setPhaseStatus(plan: PhasePlan, status: number): Outcome {
  if (plan.locked && isStartedStatus(status)) {
    return { ok: false, reason: `${plan.phase.name} waits on ${plan.waitsOn ? gateName(plan.waitsOn) : "the previous gate"}.` };
  }
  return { ok: true, patches: [{ collection: "phases", id: plan.phase.id, set: { status }, prev: { status: plan.phase.status } }], creates: [], summary: [] };
}

export interface DecisionInput { decision: number; date: ISODay; by: string; rationale?: string;
  /** Today, when known: a decision can't be dated after it. */
  today?: ISODay }

/**
 * Record a decision on a gate: the gate's status and decision change and the decision trail gains an entry.
 * - Every decision needs a valid date; a pass always stamps the decision and its date, so a Passed gate always has both.
 * - Approved needs every criterion met or waived.
 * - Conditional go, Hold and Recycle need a rationale.
 * - A gate can't be decided while the gate before it is still undecided.
 * - A decision can't be dated in the future.
 * - A passed gate can't be un-passed (held or sent back) while a later gate has been decided: that later decision was
 *   made on the strength of this one, so it is changed first.
 */
export function recordDecision(plan: PhasePlan, programme: Programme, input: DecisionInput, newId: () => string): Outcome {
  const gate = plan.gate;
  if (!gate) return { ok: false, reason: "This phase has no gate." };
  if (plan.locked) return { ok: false, reason: `Waits on ${plan.waitsOn ? gateName(plan.waitsOn) : "the previous gate"}.` };
  if (!isISODay(input.date)) return { ok: false, reason: "Pick a valid date." };
  if (input.today && input.date > input.today) return { ok: false, reason: "A decision can't be dated in the future." };
  const validDecisions: number[] = [GateDecisionValue.Approved, GateDecisionValue.Conditional, GateDecisionValue.Hold, GateDecisionValue.Recycle];
  if (!validDecisions.includes(input.decision)) return { ok: false, reason: "Choose a valid decision." };
  const a = plan.assessment!;
  const passesNow = input.decision === GateDecisionValue.Approved || input.decision === GateDecisionValue.Conditional;
  if (!passesNow && isGateOpen(gate)) {
    const later = programme.phases.slice(plan.index + 1).find((x) =>
      x.gate && (isGateOpen(x.gate) || x.gate.status === GateStatus.Failed || x.assessment?.state === "hold"));
    if (later) return { ok: false, reason: `${gateName(later.gate!)} has been decided since. Change that decision first.` };
  }
  const needsWhy = input.decision !== GateDecisionValue.Approved;
  if (needsWhy && !input.rationale?.trim()) return { ok: false, reason: "Add a reason." };
  if (input.decision === GateDecisionValue.Approved && a.blockers.length) {
    // Say "not met" and "pending" apart: a pending criterion hasn't failed, it just isn't settled yet.
    const counts = [a.notMet ? `${a.notMet} incomplete` : "", a.pending ? `${a.pending} open` : ""].filter(Boolean).join(", ");
    return { ok: false, reason: `${counts}: ${a.blockers.map((b) => b.name).join("; ")}.` };
  }
  if (!input.by.trim()) return { ok: false, reason: "Add who decided." };
  const status = input.decision === GateDecisionValue.Approved || input.decision === GateDecisionValue.Conditional ? GateStatus.Passed
    : input.decision === GateDecisionValue.Recycle ? GateStatus.Failed : GateStatus.InReview;
  const passes = status === GateStatus.Passed;
  const set: Partial<Gate> = passes
    ? { status, decision: input.decision, decisionDate: input.date, decisionBy: `${input.date} · ${input.by.trim()}` }
    : { status, decision: undefined, decisionDate: undefined, decisionBy: undefined };
  const label = gateName(gate);
  const verb = { [GateDecisionValue.Approved]: "passed", [GateDecisionValue.Conditional]: "passed with conditions", [GateDecisionValue.Hold]: "put on hold", [GateDecisionValue.Recycle]: "sent back" }[input.decision] ?? "decided";
  const summary = [`${label} ${verb} on ${fmtDay(input.date)}.`];
  const unlock = gateUnlocks(plan, programme);
  if (passes && unlock) {
    summary.push(unlock.kind === "opening" ? `Ready for opening (${fmtDay(unlock.date)}).` : `${unlock.plan.phase.name} is unlocked.`);
  }
  if (!passes && unlock?.kind === "phase") {
    summary.push(isGateOpen(gate) ? `${unlock.plan.phase.name} is locked again.` : `${unlock.plan.phase.name} stays locked.`);
  }
  return {
    ok: true,
    patches: [{ collection: "gates", id: gate.id, set, prev: pick(gate, ["status", "decision", "decisionDate", "decisionBy"]) }],
    creates: [{ collection: "gateDecisions", record: { id: newId(), name: `${label} ${verb}`, gateId: gate.id, decision: input.decision, date: input.date, by: input.by.trim(), rationale: input.rationale?.trim() || undefined } }],
    summary
  };
}

/** What passing a gate opens. The next phase — unless that phase only starts once the public run has begun
 *  (a deinstall after the run): then the gate stands between the work and the opening, and that is what it unlocks. */
export type GateUnlock = { kind: "phase"; plan: PhasePlan } | { kind: "opening"; date: ISODay };
export function gateUnlocks(plan: PhasePlan, programme: Programme): GateUnlock | undefined {
  const next = programme.phases[plan.index + 1];
  const opening = programme.project.opening;
  const afterRun = !!next && !!opening && (next.phase.type === PhaseType.Deinstall || (next.forecastStart ?? next.phase.start ?? "") >= opening);
  if (next && !afterRun) return { kind: "phase", plan: next };
  if (opening) return { kind: "opening", date: opening };
  return next ? { kind: "phase", plan: next } : undefined;
}

/** Where a gate is drawn: a held or overdue gate stays on the day it was due (its forecast rolls to today, which
 *  reads as a new due date); every other gate sits on its forecast. */
export function gateMarkDay(plan: PhasePlan): ISODay | undefined {
  const a = plan.assessment;
  if (plan.gate?.due && a && !a.open && (a.state === "overdue" || a.state === "hold")) return plan.gate.due;
  return plan.gateForecast ?? plan.gate?.due;
}

/** Set one exit criterion's status (and optionally evidence). */
export function setCriterion(c: GateCriterion, status: number, evidence?: string): Outcome {
  const set: Partial<GateCriterion> = { status };
  if (evidence !== undefined) set.evidence = evidence;
  return { ok: true, patches: [{ collection: "gateCriteria", id: c.id, set, prev: pick(c, ["status", "evidence"]) }], creates: [], summary: [] };
}

/* ---------------------------------------------------------- portfolio view */

export interface GateAgendaItem { project: Project; plan: PhasePlan; programme: Programme }

/** The gates that need a decision: every project's current gate, overdue and on-hold first, then soonest. */
export function decisionsDue(programmes: Programme[]): GateAgendaItem[] {
  const rank = (s: GateState) => (s === "overdue" ? 0 : s === "hold" ? 1 : s === "due-soon" ? 2 : 3);
  return programmes
    .filter((p) => p.currentGate)
    .map((p) => ({ project: p.project, plan: p.currentGate!, programme: p }))
    .sort((a, b) => rank(a.plan.assessment!.state) - rank(b.plan.assessment!.state) ||
      (a.plan.gate!.due ?? "").localeCompare(b.plan.gate!.due ?? ""));
}

/** Gates passed with conditions that still have unsettled requirements (open conditions). */
export const openGateConditions = (p: Programme): PhasePlan[] =>
  p.phases.filter((pl) => !!pl.gate && pl.assessment?.state === "conditional" && pl.assessment.blockers.length > 0);

/** Concise schedule variance summary for Project Overview: opening float and max baseline slip across phases. */
export interface ScheduleVariance {
  floatDays?: number;
  maxBaselineSlip?: number;
  slippedPhases: number;
}
export function scheduleVariance(p: Programme): ScheduleVariance {
  let maxBaselineSlip: number | undefined;
  let slippedPhases = 0;
  for (const pl of p.phases) {
    if (pl.slip > 0) slippedPhases++;
    if (pl.baselineSlip !== undefined) {
      if (maxBaselineSlip === undefined || pl.baselineSlip > maxBaselineSlip) maxBaselineSlip = pl.baselineSlip;
    } else if (pl.phase.baselineEnd && pl.phase.end) {
      if (maxBaselineSlip === undefined || 0 > maxBaselineSlip) maxBaselineSlip = 0;
    }
  }
  const gap = openingGap(p).days;
  const floatDays = gap > 0 ? -gap : p.opening?.floatDays;
  return { floatDays, maxBaselineSlip, slippedPhases };
}

export const programmeHealth = (p: Programme): "done" | "risk" | "watch" | "ok" => {
  if (p.opening?.atRisk || p.phases.some((x) => x.startedEarly || x.assessment?.state === "overdue" || x.assessment?.state === "hold" || x.assessment?.state === "failed")) return "risk";
  // A gate coming up is the plan working, not a risk: only a slip or deliberate fast-track overlap is worth watching.
  if (p.phases.some((x) => x.slip > 0 || (x.fastTracked && x.locked))) return "watch";
  const gated = p.phases.some((x) => x.gate);
  // "Done" needs every gate to have passed; phases without gates to close them read as watch,
  // not complete — an ungated programme is unfinished business, not a finished one.
  if (!p.currentGate && p.phases.length) return gated ? "done" : "watch";
  return "ok";
};

/** Live consequence preview of a proposed phase/gate schedule edit, computed by the real scheduling engine. */
export interface SchedulePreview {
  ok: boolean;
  reason?: string;
  pushedPhases: number;
  ready?: ISODay;
  openingSlipDays: number;
  nonWorkingDaysSpanned?: number;
}

/** Preview the real effect of a phase or gate date change by applying its patches to a copy of the project's
 *  schedule and running `planProject` + `openingGap`, so UI previews always match the scheduling engine exactly. */
export function previewScheduleChange(programme: Programme, ix: Index, out: Outcome, today: ISODay, movedPhaseId?: string, nonWorking?: NonWorkingDays): SchedulePreview {
  if (!out.ok) return { ok: false, reason: out.reason, pushedPhases: 0, openingSlipDays: 0 };
  const phaseSet = new Map<string, Partial<Phase>>();
  const gateSet = new Map<string, Partial<Gate>>();
  for (const pt of out.patches) {
    if (pt.collection === "phases") phaseSet.set(pt.id, { ...phaseSet.get(pt.id), ...(pt.set as Partial<Phase>) });
    if (pt.collection === "gates") gateSet.set(pt.id, { ...gateSet.get(pt.id), ...(pt.set as Partial<Gate>) });
  }
  let pushedPhases = 0;
  for (const id of phaseSet.keys()) if (id !== movedPhaseId) pushedPhases++;
  const projectId = programme.project.id;
  const nextPhases = (ix.phasesByProject.get(projectId) ?? []).map((p) => {
    const patch = phaseSet.get(p.id);
    return patch ? { ...p, ...patch } : p;
  });
  const nextGates = (ix.gatesByProject.get(projectId) ?? []).map((g) => {
    const patch = gateSet.get(g.id);
    return patch ? { ...g, ...patch } : g;
  });
  const nextIx = indexPortfolio({
    phases: nextPhases,
    gates: nextGates,
    gateCriteria: nextGates.flatMap((g) => ix.criteriaByGate.get(g.id) ?? []),
    gateDecisions: nextGates.flatMap((g) => ix.decisionsByGate.get(g.id) ?? []),
    milestones: nextPhases.flatMap((p) => ix.milestonesByPhase.get(p.id) ?? [])
  });
  const nextProg = planProject(programme.project, nextIx, today, nonWorking);
  const gap = openingGap(nextProg);
  let nonWorkingDaysSpanned = 0;
  if (nonWorking && nonWorking.size > 0) {
    const target = movedPhaseId ? nextPhases.filter((p) => p.id === movedPhaseId) : nextPhases.filter((p) => phaseSet.has(p.id));
    const spanned = new Set<ISODay>();
    for (const p of target) {
      if (!p.start || !p.end) continue;
      for (const d of nonWorking) if (d >= p.start && d <= p.end) spanned.add(d);
    }
    nonWorkingDaysSpanned = spanned.size;
  }
  return { ok: true, pushedPhases, ready: gap.ready ?? nextProg.opening?.lastGateForecast, openingSlipDays: gap.days, nonWorkingDaysSpanned };
}

/** For tests and tooling: ISO day n calendar days after today. */
export const inDays = (today: ISODay, n: number): ISODay => addDays(today, n);
