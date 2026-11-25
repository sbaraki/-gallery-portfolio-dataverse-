/** Assignments: everything someone has to do, across every project, in one list — gate decisions (the approver's),
 *  requirements to deliver, checklist items to satisfy, milestones, RAID items and spending requests. The portfolio's
 *  Assignments tab reads it; a row opens the record where the work is done. Pure: no React, no Fluent. */
import { CheckStatus, CriterionStatus, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, CRITERION_LABEL, CHECK_LABEL } from "./choices.ts";
import { daysBetween } from "./dates.ts";
import { isFinished } from "./list.ts";
import { stageOf, STAGE_LABEL } from "./project.ts";
import { isSettled } from "./requirements.ts";
import { isMilestoneDone } from "./setup.ts";
import { gateName, type GateState, type Programme } from "./stageGate.ts";
import type { ISODay, Portfolio } from "./types.ts";

export type AssignmentKind = "gate" | "requirement" | "check" | "milestone" | "raid" | "request";
export const KIND_LABEL: Record<AssignmentKind, string> = {
  gate: "Gate decision", requirement: "Requirement", check: "Checklist item", milestone: "Milestone", raid: "RAID", request: "Spending request"
};
export const KIND_PLURAL: Record<AssignmentKind, string> = {
  gate: "Gate decisions", requirement: "Requirements", check: "Checklist items", milestone: "Milestones", raid: "RAID items", request: "Spending requests"
};

/** Where an assignment stands: still to do, waiting on a reviewer, sent back, or finished. */
export type AssignmentState = "todo" | "review" | "returned" | "done";

/** The record that opens when an assignment is chosen. */
export type AssignmentTarget =
  | { type: "gate" | "phase"; id: string }
  | { type: "project"; id: string; tab: "raid" | "spending" };

export interface Assignment {
  key: string;
  kind: AssignmentKind;
  name: string;
  /** Who it's assigned to: a person, or for a gate decision its approver (a committee). */
  owner?: string;
  projectId: string;
  project: string;
  /** What it belongs to: the gate, the requirement (for a checklist item), the phase. */
  partOf?: string;
  due?: ISODay;
  state: AssignmentState;
  /** The status in the record's own words ("Submitted", "With EO", "In progress"). */
  status: string;
  overdue: boolean;
  /** For a gate decision: the gate's state, so it can draw its mark. */
  gateState?: GateState;
  target: AssignmentTarget;
}

/** Every assignment in the portfolio's current projects (finished projects are left out), soonest due first. */
export function assignments(data: Portfolio, programmes: Programme[], today: ISODay): Assignment[] {
  const out: Assignment[] = [];
  const live = new Map(data.projects.filter((p) => !isFinished(p)).map((p) => [p.id, p]));
  const late = (due: ISODay | undefined, state: AssignmentState) => !!due && state !== "done" && due < today;
  const gateById = new Map(data.gates.map((g) => [g.id, g]));
  const planByGate = new Map(programmes.flatMap((p) => p.phases.filter((pl) => pl.gate).map((pl) => [pl.gate!.id, pl] as const)));
  const decided = (gateId: string) => { const a = planByGate.get(gateId)?.assessment; return !!a && (a.open || a.state === "failed"); };

  for (const g of data.gates) {
    const pr = live.get(g.projectId);
    const pl = planByGate.get(g.id);
    if (!pr || !pl?.assessment) continue;
    const a = pl.assessment;
    const state: AssignmentState = a.open || a.state === "failed" ? "done" : "todo";
    const due = pl.gateForecast ?? g.due;
    out.push({
      key: "gate:" + g.id, kind: "gate", name: gateName(g), owner: g.forum, projectId: pr.id, project: pr.name, partOf: pl.phase.name,
      due: g.due ?? due, state, status: a.total ? `${a.met + a.waived} of ${a.total} met` : "No requirements",
      overdue: a.state === "overdue" || a.state === "hold", gateState: a.state, target: { type: "gate", id: g.id }
    });
  }

  const reqById = new Map(data.gateCriteria.map((r) => [r.id, r]));
  for (const r of data.gateCriteria) {
    const g = gateById.get(r.gateId);
    const pr = g && live.get(g.projectId);
    if (!g || !pr) continue;
    const s = r.status ?? CriterionStatus.Pending;
    const state: AssignmentState = isSettled(r) || decided(g.id) ? "done" : s === CriterionStatus.Submitted ? "review" : s === CriterionStatus.NotMet ? "returned" : "todo";
    out.push({
      key: "req:" + r.id, kind: "requirement", name: r.name, owner: r.assignee, projectId: pr.id, project: pr.name, partOf: gateName(g),
      due: g.due, state, status: CRITERION_LABEL[s] ?? "Open", overdue: late(g.due, state), target: { type: "gate", id: g.id }
    });
  }

  for (const c of data.acceptanceCriteria) {
    const r = reqById.get(c.requirementId);
    const g = r && gateById.get(r.gateId);
    const pr = g && live.get(g.projectId);
    if (!r || !g || !pr) continue;
    const s = c.status ?? CheckStatus.Open;
    const state: AssignmentState = s === CheckStatus.Met || s === CheckStatus.NotApplicable || isSettled(r) || decided(g.id) ? "done"
      : s === CheckStatus.NotMet ? "returned" : r.status === CriterionStatus.Submitted ? "review" : "todo";
    out.push({
      key: "check:" + c.id, kind: "check", name: c.name, owner: r.assignee, projectId: pr.id, project: pr.name, partOf: r.name,
      due: g.due, state, status: state === "review" ? "To review" : CHECK_LABEL[s] ?? "Open", overdue: late(g.due, state), target: { type: "gate", id: g.id }
    });
  }

  const phaseById = new Map(data.phases.map((p) => [p.id, p]));
  for (const m of data.milestones) {
    const ph = phaseById.get(m.phaseId);
    const pr = ph && live.get(ph.projectId);
    if (!ph || !pr) continue;
    const state: AssignmentState = isMilestoneDone(m) ? "done" : "todo";
    out.push({
      key: "ms:" + m.id, kind: "milestone", name: m.name, owner: m.assignee, projectId: pr.id, project: pr.name, partOf: ph.name,
      due: m.date, state, status: state === "done" ? "Done" : "Not done", overdue: late(m.date, state), target: { type: "phase", id: ph.id }
    });
  }

  for (const r of data.raidItems) {
    const pr = live.get(r.projectId);
    if (!pr) continue;
    const s = r.status ?? RaidStatus.Open;
    const state: AssignmentState = s === RaidStatus.Closed ? "done" : "todo";
    out.push({
      key: "raid:" + r.id, kind: "raid", name: r.name, owner: r.assignee, projectId: pr.id, project: pr.name,
      partOf: RAID_TYPE_LABEL[r.type ?? 100000000], due: r.due, state, status: RAID_STATUS_LABEL[s] ?? "Open",
      overdue: late(r.due, state), target: { type: "project", id: pr.id, tab: "raid" }
    });
  }

  for (const e of data.expenses) {
    const pr = live.get(e.projectId);
    if (!pr) continue;
    const st = stageOf(e);
    const state: AssignmentState = st === "approved" ? "done" : st === "returned" ? "returned" : "review";
    out.push({
      key: "exp:" + e.id, kind: "request", name: e.name, owner: e.assignee, projectId: pr.id, project: pr.name,
      partOf: e.reference, due: undefined, state, status: STAGE_LABEL[st], overdue: false, target: { type: "project", id: pr.id, tab: "spending" }
    });
  }

  return out.sort(byDue);
}

/** Soonest due first; undated last; then by project and name. */
export function byDue(a: Assignment, b: Assignment): number {
  return (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.project.localeCompare(b.project) || a.name.localeCompare(b.name);
}

export type StatusFilter = "todo" | "overdue" | "review" | "done" | "all";
/** Who: everyone, a named person, or nobody yet. */
export type OwnerFilter = { kind: "all" } | { kind: "person"; name: string } | { kind: "none" };

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export function filterAssignments(list: Assignment[], f: { status: StatusFilter; owner: OwnerFilter; kinds?: AssignmentKind[] }): Assignment[] {
  return list.filter((x) =>
    (f.status === "all" || (f.status === "done" ? x.state === "done" : f.status === "overdue" ? x.overdue && x.state !== "done"
      : f.status === "review" ? x.state === "review" : x.state !== "done"))
    && (f.owner.kind === "all" || (f.owner.kind === "none" ? !x.owner?.trim() : same(x.owner, f.owner.name)))
    && (!f.kinds?.length || f.kinds.includes(x.kind)));
}

/** Counts for the tab's headline: what's still to do, how much is late, what waits on a reviewer. */
export function assignmentCounts(list: Assignment[]): { todo: number; overdue: number; review: number; done: number } {
  let todo = 0, overdue = 0, review = 0, done = 0;
  for (const x of list) {
    if (x.state === "done") { done++; continue; }
    todo++;
    if (x.overdue) overdue++;
    if (x.state === "review") review++;
  }
  return { todo, overdue, review, done };
}

/** Everyone who holds something, A–Z (approvers included). */
export function owners(list: Assignment[]): string[] {
  const seen = new Map<string, string>();
  for (const x of list) { const n = x.owner?.trim(); if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n); }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** "in 3 days", "today", "2 days late": how a due date reads beside today. */
export function dueText(due: ISODay | undefined, today: ISODay): string {
  if (!due) return "";
  const d = daysBetween(today, due);
  return d === 0 ? "today" : d > 0 ? `in ${d} day${d === 1 ? "" : "s"}` : `${-d} day${d === -1 ? "" : "s"} late`;
}
