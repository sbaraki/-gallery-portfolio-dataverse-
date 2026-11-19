/**
 * Stage-gate rules for a project's programme. Pure, unit-tested (tests/stageGate.test.ts).
 *
 * The model (the museum's operating model):
 * - A project — almost always an exhibition — belongs to a site and a gallery within it.
 * - It runs through ordered phases from the canonical set (Idea development → Content development → Design
 *   development → Implementation → Deinstall), then opens to the public between `opening` and `closing`.
 * - Each phase is closed by one gate, dated on the phase's last day: the gate IS the phase boundary.
 * - Hard stage-gate: phase N+1 is locked until phase N's gate passes (Approved or Conditional go). Work may not be
 *   marked started in a locked phase, and a gate cannot be decided before the gate ahead of it has passed.
 * - Push-forward only: when a gate slips, every later phase moves later just enough to start the working day after
 *   it (a gap is used up first). Moving a gate earlier never pulls later phases in; they gain slack.
 * - An undecided gate whose date has gone by is forecast for today: it cannot be decided in the past.
 * - The opening date never moves by itself. A last gate forecast on or after opening is an opening risk.
 *   A permanent project has no public run: `opening` is its single opening milestone (a permanent gate set).
 */
import { CriterionStatus, GateDecisionValue, GateStatus, PhaseType, ProjectType, RecordStatus, isStartedStatus } from "./choices.ts";
import { addDays, daysBetween, fmtDay, isWorkday, maxDay, nextWorkday, relDays, rollForward, workdaysBetween } from "./dates.ts";
import type { Collection, Gate, GateCriterion, GateDecision, ISODay, Phase, Portfolio, Project } from "./types.ts";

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
  const base = { met, waived, notMet: notMetList.length, pending: pendingList.length, total, readiness, blockers, daysToDecision, latest };

  if (gate.status === GateStatus.Passed) {
    const conditional = gate.decision === GateDecisionValue.Conditional;
    const detail = conditional ? "The next phase may proceed while the conditions are met." : "The next phase may proceed.";
    return { ...base, state: conditional ? "conditional" : "passed", open: true, tone: conditional ? "warning" : "success",
      verdict: `${conditional ? "Passed with conditions" : "Passed"}: ${detail[0].toLowerCase()}${detail.slice(1)}`, detail };
  }
  if (gate.status === GateStatus.Failed) {
    const detail = "The phase repeats its work and returns to this gate.";
    return { ...base, state: "failed", open: false, tone: "danger", verdict: `Recycled: ${detail.toLowerCase()}`, detail };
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
  const detail = state === "overdue" ? (ready ? "All criteria met: ready to decide." : blockerText(base))
    : ready ? "Ready for decision: every criterion is met or waived."
      : total === 0 ? "No exit criteria recorded yet."
        : blockerText(base);
  const verdict = state === "overdue" ? `Decision overdue. ${detail}` : detail;
  const tone = state === "overdue" ? "danger" : ready ? "success" : state === "due-soon" ? "warning" : "info";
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
    return { dateLabel: late ? "Was due" : "Due", date: g.due, phrase: "recycled", short: "recycled" };
  }
  if (a.state === "overdue") {
    const p = relDays(a.daysToDecision!);
    return { dateLabel: "Was due", date: g.due, phrase: p, short: p };
  }
  const f = plan.gateForecast;
  if (f && g.due && f > g.due) {
    const before = programme?.phases[plan.index - 1]?.gate ?? plan.waitsOn;
    return { dateLabel: "Forecast", date: f, phrase: relDays(daysBetween(today, f)), short: `forecast ${fmtDay(f, true)}`,
      note: `planned ${fmtDay(g.due, true)}, pushed by ${before?.label ?? "the gate before it"}` };
  }
  if (!g.due) return { dateLabel: "Due", phrase: "undated", short: "undated" };
  return { dateLabel: "Due", date: g.due, phrase: relDays(a.daysToDecision!), short: fmtDay(g.due, true) };
}

/** "Blocked" only when a criterion has failed; criteria that simply aren't settled yet are "pending". */
function blockerText(a: { notMet: number; pending: number }): string {
  if (a.notMet) return `Blocked: ${a.notMet} not met${a.pending ? `, ${a.pending} pending` : ""}.`;
  if (a.pending) return `${a.pending} criteri${a.pending === 1 ? "on" : "a"} pending.`;
  return "Ready for decision.";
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

export interface Index {
  phasesByProject: Map<string, Phase[]>;
  gateByPhase: Map<string, Gate>;
  gatesByProject: Map<string, Gate[]>;
  criteriaByGate: Map<string, GateCriterion[]>;
  decisionsByGate: Map<string, GateDecision[]>;
  /** Gate ids seated on a phase of their own project by fallback (their phaseId was missing, foreign or taken). */
  reseat: Set<string>;
  /** Gates with no phase of their own project left to close: they cannot be shown on a programme. */
  strayGatesByProject: Map<string, Gate[]>;
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };

export function indexPortfolio(p: Pick<Portfolio, "phases" | "gates" | "gateCriteria" | "gateDecisions">): Index {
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
  return { phasesByProject, gateByPhase, gatesByProject, criteriaByGate, decisionsByGate, reseat, strayGatesByProject };
}

export const byPhaseOrder = (a: Phase, b: Phase): number =>
  (a.sequence ?? 99) - (b.sequence ?? 99) || (a.start ?? "").localeCompare(b.start ?? "");

export function planProject(project: Project, ix: Index, today: ISODay): Programme {
  const phases = ix.phasesByProject.get(project.id) ?? [];
  const out: PhasePlan[] = [];
  const warnings: string[] = [];
  for (const g of ix.strayGatesByProject.get(project.id) ?? []) {
    warnings.push(`${g.label ?? g.name} is not attached to any phase of this project, so it can't be shown on the programme. Give it a phase.`);
  }
  // Data-hygiene warnings: the operating model's shape, said out loud when the records break it.
  const seenSequences = new Set<number>();
  for (const [i, ph] of phases.entries()) {
    if (ph.sequence !== undefined && seenSequences.has(ph.sequence)) warnings.push(`${ph.name} shares sequence ${ph.sequence} with another phase; give each phase its own step.`);
    else if (ph.sequence !== undefined) seenSequences.add(ph.sequence);
    if (i < phases.length - 1 && ph.type === PhaseType.Deinstall) warnings.push(`${ph.name} should be the project's last phase.`);
    if (ph.start && ph.end && ph.start > ph.end) warnings.push(`${ph.name} starts on ${ph.start}, after it ends (${ph.end}).`);
  }
  if (project.type === ProjectType.Permanent) {
    if (project.closing) warnings.push("A permanent project runs indefinitely; clear its closing date.");
  } else if (project.opening === undefined && phases.length) {
    warnings.push("The exhibition has no public opening scheduled yet.");
  }
  if (project.opening && project.closing && project.closing < project.opening) {
    warnings.push(`The closing (${fmtDay(project.closing)}) is before the opening (${fmtDay(project.opening)}): fix the run.`);
  }
  let prevGateForecast: ISODay | undefined;
  let prevGate: Gate | undefined;
  let prevOpen = true;

  phases.forEach((phase, index) => {
    const gate = ix.gateByPhase.get(phase.id);
    const assessment = gate ? assessGate(gate, ix.criteriaByGate.get(gate.id) ?? [], ix.decisionsByGate.get(gate.id) ?? [], today) : undefined;
    const locked = index > 0 && !prevOpen;

    let forecastStart = phase.start;
    let forecastEnd = phase.end;
    if (phase.start && prevGateForecast) {
      const earliest = nextWorkday(prevGateForecast);
      if (earliest > phase.start) {
        const shift = workdaysBetween(phase.start, earliest);
        forecastStart = earliest;
        forecastEnd = phase.end ? shiftAfter(phase.end, shift) : undefined;
      }
    }
    let gateForecast: ISODay | undefined;
    if (gate) {
      if (assessment?.open) gateForecast = gate.decisionDate ?? gate.due;
      else {
        const planned = gate.due ?? phase.end;
        // Pushed with its phase, and never in the past: an undecided gate can't be decided before today.
        let f = planned && forecastEnd && phase.end && forecastEnd > phase.end ? maxDay(planned, forecastEnd) : planned;
        if (f && f < today) f = rollForward(today);
        gateForecast = f;
      }
    }
    const workEnd = forecastEnd;
    if (gate && gateForecast && forecastEnd && gateForecast > forecastEnd && !assessment?.open) forecastEnd = gateForecast;
    const slip = phase.end && forecastEnd ? workdaysBetween(phase.end, forecastEnd) : 0;
    const baselineSlip = phase.baselineEnd && phase.end ? daysBetween(phase.baselineEnd, phase.end) : undefined;
    const startedEarly = locked && isStartedStatus(phase.status);
    if (startedEarly) warnings.push(`${phase.name} is marked ${phase.status === RecordStatus.Complete ? "complete" : "started"} but ${prevGate?.label ?? "the previous gate"} has not passed.`);
    if (gate && phase.end && gate.due && gate.due !== phase.end) warnings.push(`${gate.label ?? gate.name} is dated ${gate.due}, not on ${phase.name}'s last day (${phase.end}).`);
    if (gate && ix.reseat.has(gate.id)) warnings.push(`${gate.label ?? gate.name} is not attached to a phase of this project; it is shown against ${phase.name}. Attach it in the record.`);
    if (gate && gate.status === GateStatus.Passed && gate.decision === undefined) {
      warnings.push(`${gate.label ?? gate.name} is passed without a recorded decision; say which outcome was taken.`);
    }

    out.push({ phase, gate, assessment, index, locked, waitsOn: locked ? prevGate : undefined,
      forecastStart, forecastEnd, workEnd, gateForecast, slip, baselineSlip: baselineSlip || undefined, startedEarly });

    prevGateForecast = gateForecast ?? forecastEnd;
    prevGate = gate;
    prevOpen = !!assessment?.open || (!gate && prevOpen);
  });

  const currentGate = out.find((p) => p.gate && !p.assessment?.open);
  // The opening risk hangs on the last gate BEFORE the public run — the deinstall phase that follows
  // a run can close weeks after opening without threatening it, so post-run phases never count.
  const last = out.filter((p) => p.gate && p.phase.type !== PhaseType.Deinstall).pop();
  let opening: Programme["opening"];
  if (project.opening) {
    const lastGateForecast = last?.gateForecast ?? last?.forecastEnd;
    const floatDays = lastGateForecast ? workdaysBetween(lastGateForecast, project.opening) : undefined;
    const atRisk = !!lastGateForecast && lastGateForecast >= project.opening && !(last?.assessment?.open);
    opening = { date: project.opening, lastGateForecast, floatDays, atRisk };
    if (atRisk) warnings.unshift(`Opening ${fmtDay(project.opening)} at risk: ${last?.gate?.label ?? "the last gate"} is forecast ${fmtDay(lastGateForecast)}.`);
  }
  const dates = [
    ...out.flatMap((p) => [p.phase.start, p.forecastEnd, p.gateForecast]),
    project.start, project.opening, project.closing
  ].filter((d): d is ISODay => !!d).sort();
  return { project, phases: out, currentGate, opening, start: dates[0], end: dates[dates.length - 1], warnings };
}

/** The day `n` workdays strictly after `d` — no rollForward first, so a weekend `d` isn't inflated
 *  by a day (the forecast keeps the phase's exact length even when its recorded end is a weekend). */
function shiftAfter(d: ISODay, n: number): ISODay {
  let x = d;
  for (let i = 0; i < n;) { x = addDays(x, 1); if (isWorkday(x)) i++; }
  return x;
}

function shiftWorkdays(d: ISODay, n: number): ISODay {
  let x = rollForward(d);
  for (let i = 0; i < n; i++) x = nextWorkday(x);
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

/**
 * Move a phase to new dates. Its gate follows the phase's last day; later phases are pushed forward just enough to
 * start the working day after the gate before them, each keeping its length (push-forward only).
 */
export function reschedulePhase(phases: Phase[], gateByPhase: Map<string, Gate>, phaseId: string, start: ISODay, end: ISODay): Outcome {
  if (end < start) return { ok: false, reason: "The end date is before the start date." };
  const ordered = [...phases].sort(byPhaseOrder);
  const i = ordered.findIndex((p) => p.id === phaseId);
  if (i < 0) return { ok: false, reason: "Phase not found." };
  const own = gateByPhase.get(ordered[i].id);
  if (own && isGateOpen(own)) {
    return { ok: false, reason: `${own.label ?? own.name} passed on ${fmtDay(own.decisionDate ?? own.due)}: ${ordered[i].name} is history — reschedule the next phase instead.` };
  }
  const prevGate = i > 0 ? gateByPhase.get(ordered[i - 1].id) : undefined;
  const prevEnd = i > 0
    ? (prevGate && isGateOpen(prevGate) ? (prevGate.decisionDate ?? prevGate.due ?? ordered[i - 1].end) : (prevGate?.due ?? ordered[i - 1].end))
    : undefined;
  if (prevEnd && start <= prevEnd) {
    return { ok: false, reason: `${ordered[i].name} cannot start on or before ${prevGate?.label ?? ordered[i - 1].name} (${fmtDay(prevEnd)}): a phase starts after the gate before it.` };
  }
  const patches: Patch[] = [];
  const summary: string[] = [];
  const movePhase = (p: Phase, s: ISODay, e: ISODay) => {
    if (p.start !== s || p.end !== e) patches.push({ collection: "phases", id: p.id, set: { start: s, end: e }, prev: pick(p, ["start", "end"]) });
    const g = gateByPhase.get(p.id);
    if (g && g.due !== e && !isGateOpen(g)) patches.push({ collection: "gates", id: g.id, set: { due: e }, prev: pick(g, ["due"]) });
    return g && isGateOpen(g) ? (g.decisionDate ?? g.due ?? e) : e;
  };
  let boundary = movePhase(ordered[i], start, end);
  for (let j = i + 1; j < ordered.length; j++) {
    const p = ordered[j];
    if (!p.start || !p.end) {
      if (j + 1 < ordered.length) summary.push(`${p.name} has no dates yet; the phases after it keep theirs.`);
      break;
    }
    const earliest = nextWorkday(boundary);
    if (p.start >= earliest) break; // slack absorbs the move; nothing later changes
    const len = workdaysBetween(p.start, p.end);
    const ns = earliest;
    const ne = shiftWorkdays(ns, len);
    summary.push(`${p.name} moves ${workdaysBetween(p.start, ns)} working days later, to ${fmtDay(ns, true)} – ${fmtDay(ne)}.`);
    boundary = movePhase(p, ns, ne);
  }
  return { ok: true, patches, creates: [], summary };
}

/** Change a phase's status. Starting work in a locked phase is refused. */
export function setPhaseStatus(plan: PhasePlan, status: number): Outcome {
  if (plan.locked && isStartedStatus(status)) {
    return { ok: false, reason: `${plan.phase.name} is locked until ${plan.waitsOn?.label ?? "the previous gate"} (${plan.waitsOn?.name ?? ""}) passes.` };
  }
  return { ok: true, patches: [{ collection: "phases", id: plan.phase.id, set: { status }, prev: { status: plan.phase.status } }], creates: [], summary: [] };
}

export interface DecisionInput { decision: number; date: ISODay; by: string; rationale?: string }

/**
 * Record a decision on a gate: the gate's status and decision change and the decision trail gains an entry.
 * - Approved needs every criterion met or waived.
 * - Conditional go, Hold and Recycle need a rationale.
 * - A gate can't be decided while the gate before it is still undecided.
 */
export function recordDecision(plan: PhasePlan, programme: Programme, input: DecisionInput, newId: () => string): Outcome {
  const gate = plan.gate;
  if (!gate) return { ok: false, reason: "This phase has no gate." };
  if (plan.locked) return { ok: false, reason: `${plan.waitsOn?.label ?? "The previous gate"} must pass before ${gate.label ?? gate.name} can be decided.` };
  const a = plan.assessment!;
  const needsWhy = input.decision !== GateDecisionValue.Approved;
  if (needsWhy && !input.rationale?.trim()) return { ok: false, reason: "Say why: a conditional go, hold or recycle needs a rationale on the record." };
  if (input.decision === GateDecisionValue.Approved && a.blockers.length) {
    // Say "not met" and "pending" apart: a pending criterion hasn't failed, it just isn't settled yet.
    const counts = [a.notMet ? `${a.notMet} not met` : "", a.pending ? `${a.pending} pending` : ""].filter(Boolean).join(", ");
    return { ok: false, reason: `${a.blockers.length} criteri${a.blockers.length === 1 ? "on is" : "a are"} still open (${counts}): ${a.blockers.map((b) => b.name).join("; ")}. Mark them met or waived, or record a conditional go.` };
  }
  if (!input.by.trim()) return { ok: false, reason: "Record who made the decision." };
  const status = input.decision === GateDecisionValue.Approved || input.decision === GateDecisionValue.Conditional ? GateStatus.Passed
    : input.decision === GateDecisionValue.Recycle ? GateStatus.Failed : GateStatus.InReview;
  const passes = status === GateStatus.Passed;
  const set: Partial<Gate> = passes
    ? { status, decision: input.decision, decisionDate: input.date, decisionBy: `${input.date} · ${input.by}` }
    : { status, decision: undefined, decisionDate: undefined, decisionBy: undefined };
  const label = gate.label ?? gate.name;
  const verb = { [GateDecisionValue.Approved]: "approved", [GateDecisionValue.Conditional]: "conditional go", [GateDecisionValue.Hold]: "hold", [GateDecisionValue.Recycle]: "recycle" }[input.decision] ?? "decision";
  const summary = [`${label} ${verb} on ${fmtDay(input.date)}.`];
  const next = programme.phases[plan.index + 1];
  if (passes && next) summary.push(`${next.phase.name} is unlocked.`);
  if (!passes && next) summary.push(`${next.phase.name} stays locked.`);
  const opening = openingImpact(programme, gate.due, passes);
  if (opening) summary.push(opening);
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

/** What a decision means for opening day, shown before it is recorded. Only gates due before the opening count:
 *  a post-run gate (deinstall) can't threaten it. Uses the programme's current forecast; it never claims a recovery. */
export function openingImpact(programme: Programme, gateDue: ISODay | undefined, passes: boolean): string | undefined {
  const o = programme.opening;
  if (!o || (gateDue && gateDue >= o.date)) return undefined;
  const day = fmtDay(o.date);
  if (o.atRisk) {
    const why = o.lastGateForecast ? `: the last gate is forecast ${fmtDay(o.lastGateForecast)}` : "";
    return passes ? `Opening ${day} is still at risk${why}.` : `Opening ${day} stays at risk${why}.`;
  }
  if (o.floatDays === undefined) return undefined;
  const float = `${o.floatDays} working day${o.floatDays === 1 ? "" : "s"} of float`;
  return passes ? `Opening ${day} keeps ${float}.`
    : `Opening ${day} has ${float}; while this gate stays open, later phases slip into it.`;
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

export const programmeHealth = (p: Programme): "done" | "risk" | "watch" | "ok" => {
  if (p.opening?.atRisk || p.phases.some((x) => x.startedEarly || x.assessment?.state === "overdue" || x.assessment?.state === "hold" || x.assessment?.state === "failed")) return "risk";
  if (p.phases.some((x) => x.slip > 0) || p.currentGate?.assessment?.state === "due-soon") return "watch";
  const gated = p.phases.some((x) => x.gate);
  // "Done" needs every gate to have passed; phases without gates to close them read as watch,
  // not complete — an ungated programme is unfinished business, not a finished one.
  if (!p.currentGate && p.phases.length) return gated ? "done" : "watch";
  return "ok";
};

/** For tests and tooling: ISO day n calendar days after today. */
export const inDays = (today: ISODay, n: number): ISODay => addDays(today, n);
