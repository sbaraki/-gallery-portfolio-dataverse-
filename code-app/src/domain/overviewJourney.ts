/** Project overview journey: existing programme rules shaped into rows for the docked rail. Pure, unit-tested. */
import { PhaseType, ProjectType, RecordStatus } from "./choices.ts";
import { daysBetween, fmtDay, fmtRange, relDays } from "./dates.ts";
import { gateTiming, type GateState, type GateTiming, type PhasePlan, type Programme } from "./stageGate.ts";
import type { ISODay } from "./types.ts";

export type JourneyRowState = GateState | "complete" | "in-progress" | "at-risk" | "unconfirmed" | "not-started" | "live" | "ended" | "unset";
export type JourneyRowTone = "neutral" | "ok" | "warn" | "bad" | "brand" | "run";

export interface JourneyRow {
  key: string;
  kind: "phase" | "opening";
  name: string;
  state: JourneyRowState;
  tone: JourneyRowTone;
  completed: boolean;
  current: boolean;
  locked: boolean;
  plan?: PhasePlan;
  timing?: GateTiming;
  dates?: string;
  count?: string;
}

export interface JourneyProgress {
  passed: number;
  total: number;
}

export const JOURNEY_COLLAPSE_AFTER = 6;

export function journeyProgress(programme: Programme): JourneyProgress {
  const gates = programme.phases.filter((plan) => plan.gate && plan.assessment);
  return { passed: gates.filter((plan) => plan.assessment?.open).length, total: gates.length };
}

function phaseRow(plan: PhasePlan, programme: Programme, today: ISODay): JourneyRow {
  const assessment = plan.assessment;
  const completed = !!assessment?.open || (!plan.gate && plan.phase.status === RecordStatus.Complete);
  let current = plan === programme.currentGate;
  let state: JourneyRowState;
  let tone: JourneyRowTone;

  if (assessment) {
    state = assessment.state;
    if (assessment.open) tone = assessment.state === "conditional" ? "warn" : "ok";
    else if (plan.locked) tone = "neutral";
    else if (assessment.state === "hold" || assessment.state === "failed" || assessment.state === "overdue") tone = "bad";
    else tone = current ? "brand" : "neutral";
  } else {
    switch (plan.phase.status) {
      case RecordStatus.Complete: state = "complete"; break;
      case RecordStatus.InProgress: state = "in-progress"; break;
      case RecordStatus.AtRisk: state = "at-risk"; break;
      case RecordStatus.Unconfirmed: state = "unconfirmed"; break;
      default: state = "not-started";
    }
    if (completed) tone = "ok";
    else if (plan.locked) tone = "neutral";
    else if (state === "at-risk" || plan.slip > 0) tone = "bad";
    else if (state === "in-progress") tone = "brand";
    else tone = "neutral";
    if (!programme.currentGate && !plan.locked && state === "in-progress") {
      current = programme.phases.find((candidate) => !candidate.gate && candidate.phase.status === RecordStatus.InProgress) === plan;
    }
  }

  const start = plan.forecastStart ?? plan.phase.start;
  const end = plan.forecastEnd ?? plan.phase.end;
  return {
    key: plan.phase.id,
    kind: "phase",
    name: plan.phase.name,
    state,
    tone,
    completed,
    current,
    locked: plan.locked,
    plan,
    timing: assessment ? gateTiming(plan, today, programme) : undefined,
    dates: !assessment && start && end ? fmtRange(start, end) : undefined
  };
}

function openingRow(programme: Programme, today: ISODay): JourneyRow {
  const { project } = programme;
  const permanent = project.type === ProjectType.Permanent;
  const name = permanent ? "Opening" : "Public run";
  if (!project.opening) {
    return { key: `opening:${project.id}`, kind: "opening", name, state: "unset", tone: "neutral", completed: false, current: false, locked: false, count: "Not scheduled" };
  }

  const opening = project.opening;
  const ended = !!project.closing && today > project.closing;
  const live = !ended && today >= opening;
  const singleDay = permanent || !project.closing || project.closing < opening;
  const dates = singleDay ? fmtDay(opening) : fmtRange(opening, project.closing);
  const days = daysBetween(today, opening);
  const count = ended ? "Run ended" : live ? (permanent ? "Open" : "Now open") : relDays(days);
  return {
    key: `opening:${project.id}`,
    kind: "opening",
    name,
    state: ended ? "ended" : live ? "live" : "upcoming",
    tone: ended ? "neutral" : "run",
    completed: ended,
    current: live,
    locked: false,
    dates,
    count
  };
}

/** Phases keep their programme order; the public run sits immediately before Deinstall, as on the Roadmap. */
export function journeyRows(programme: Programme, today: ISODay): JourneyRow[] {
  const rows = programme.phases.map((plan) => phaseRow(plan, programme, today));
  const deinstallAt = rows.findIndex((row) => row.plan?.phase.type === PhaseType.Deinstall);
  rows.splice(deinstallAt >= 0 ? deinstallAt : rows.length, 0, openingRow(programme, today));
  return rows;
}

/** Hold back the oldest completed phases after six rows, never the current row, its next row, or the public run. */
export function collapseJourneyRows(rows: readonly JourneyRow[], showAll: boolean, limit = JOURNEY_COLLAPSE_AFTER): {
  visible: JourneyRow[];
  hidden: number;
  total: number;
} {
  if (showAll || rows.length <= limit) return { visible: [...rows], hidden: 0, total: rows.length };

  let anchor = rows.findIndex((row) => row.current);
  if (anchor < 0) anchor = rows.findIndex((row) => !row.completed);
  if (anchor < 0) anchor = rows.length - 1;
  const protectedRows = new Set<number>([anchor, anchor + 1]);
  rows.forEach((row, index) => { if (row.kind === "opening") protectedRows.add(index); });

  const hiddenRows = new Set<number>();
  const needed = rows.length - limit;
  for (let index = 0; index < anchor && hiddenRows.size < needed; index++) {
    const row = rows[index];
    if (row.kind === "phase" && row.completed && !protectedRows.has(index)) hiddenRows.add(index);
  }
  return {
    visible: rows.filter((_, index) => !hiddenRows.has(index)),
    hidden: hiddenRows.size,
    total: rows.length
  };
}
