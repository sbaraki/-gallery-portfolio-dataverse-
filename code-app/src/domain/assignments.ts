/** Assignments: everything someone has to do, across every project, in one list — gate decisions (the approver's),
 *  requirements to deliver (each with its checklist progress), milestones, RAID items and spending requests. Work that
 *  leads to a gate carries the gate's id, so the list can show it under the gate it blocks. The portfolio's
 *  Assignments tab reads it; a row opens the record where the work is done. Pure: no React, no Fluent. */
import { CriterionStatus, DELIVERABLE_STATUS_LABEL, deliverableStatusOf, isDeliverableComplete, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, CRITERION_LABEL } from "./choices.ts";
import { effectiveDueOf, isSubtaskDone, subtasksOf } from "./components.ts";
import { addMonths, daysBetween } from "./dates.ts";
import { isStale, waitingDays } from "./emailApproval.ts";
import { isFinished } from "./list.ts";
import { budgetOf, isRaidAlert, stageOf, STAGE_LABEL } from "./project.ts";
import { hasReferenceLink, isSettled, parseLabel } from "./requirements.ts";
import { gateName, gateTiming, type GateState, type Programme } from "./stageGate.ts";
import type { Expense, ISODay, Portfolio } from "./types.ts";

/** Checklist items are not listed on their own: only an admin can tick them, and the requirement row carries their
 *  progress ("Checklist 2 of 5"). */
export type AssignmentKind = "gate" | "requirement" | "milestone" | "raid" | "request";
export const KIND_LABEL: Record<AssignmentKind, string> = {
  gate: "Gate decision", requirement: "Requirement", milestone: "Milestone", raid: "Log item", request: "Spending request"
};
export const KIND_PLURAL: Record<AssignmentKind, string> = {
  gate: "Gate decisions", requirement: "Requirements", milestone: "Milestones", raid: "Log items", request: "Spending requests"
};

/** Where an assignment stands: still to do, waiting on someone else (a spending request with its approver), sent back,
 *  or finished. Waiting work is not in anyone's To do. */
export type AssignmentState = "todo" | "review" | "returned" | "done";

/** The record that opens when an assignment is chosen. */
export type AssignmentTarget =
  | { type: "gate" | "phase" | "workplan"; id: string }
  | { type: "project"; id: string; tab: "raid" | "spending"; item: string };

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
  /** The status in the record's own words ("Open", "Submitted", "In progress"). */
  status: string;
  overdue: boolean;
  /** For a gate decision: the gate's state, so it can draw its mark. */
  gateState?: GateState;
  /** The gate this work leads to (the gate itself, its requirements, its phase's milestones). */
  gateId?: string;
  /** How the date reads, when not "in 3 days" / "2 days late": a gate's own timing ("since Oct 30"). */
  when?: string;
  /** Progress under the name: "1 of 4 met" for a gate, "Checklist 2 of 5" for a requirement. */
  progress?: string;
  /** The owner is an approver (a committee), not a person from the directory. */
  approver?: boolean;
  /** For a RAID item: whether it is an active alert (High-priority risk/issue, or overdue action/decision). */
  alert?: boolean;
  /** For a spending request: commitment amount, whether it exceeds remaining project budget, days with EO, staleness, and raised date. */
  amount?: number;
  overBudget?: boolean;
  waitingDays?: number;
  stale?: boolean;
  submittedOn?: ISODay;
  /** True when the item is waiting on an external party. */
  waitingOnExternal?: boolean;
  target: AssignmentTarget;
}

/** Every assignment in the portfolio's current projects (finished projects are left out), soonest due first. */
export function assignments(
  data: Portfolio,
  programmes: Programme[],
  today: ISODay,
  opts?: { includeSpending?: boolean }
): Assignment[] {
  const out: Assignment[] = [];
  const live = new Map(data.projects.filter((p) => !isFinished(p)).map((p) => [p.id, p]));
  const late = (due: ISODay | undefined, state: AssignmentState) => !!due && state !== "done" && due < today;
  const gateById = new Map(data.gates.map((g) => [g.id, g]));
  const planByGate = new Map(programmes.flatMap((p) => p.phases.filter((pl) => pl.gate).map((pl) => [pl.gate!.id, pl] as const)));
  const decided = (gateId: string) => {
    const a = planByGate.get(gateId)?.assessment;
    // A conditional pass unlocks the next phase, but its unsettled requirements remain open work until settled.
    return !!a && ((a.open && a.state !== "conditional") || a.state === "failed");
  };

  for (const g of data.gates) {
    const pr = live.get(g.projectId);
    const pl = planByGate.get(g.id);
    if (!pr || !pl?.assessment) continue;
    const a = pl.assessment;
    const state: AssignmentState = a.open || a.state === "failed" ? "done" : "todo";
    const prog = programmes.find((p) => p.project.id === pr.id);
    const t = gateTiming(pl, today, prog);
    out.push({
      key: "gate:" + g.id, kind: "gate", name: gateName(g), owner: g.forum, approver: true, projectId: pr.id, project: pr.name, partOf: pl.phase.name,
      due: t?.date ?? g.due, when: a.state === "hold" || a.state === "failed" ? t?.short : undefined, state, status: GATE_STATUS[a.state],
      progress: a.total ? `${a.met + a.waived} of ${a.total} complete` : undefined,
      overdue: a.state === "overdue" || a.state === "hold", gateState: a.state, gateId: g.id, target: { type: "gate", id: g.id }
    });
  }

  const planByPhase = new Map(programmes.flatMap((p) => p.phases.map((pl) => [pl.phase.id, pl] as const)));
  const critById = new Map(data.gateCriteria.map((c) => [c.id, c]));

  for (const r of data.gateCriteria) {
    const g = gateById.get(r.gateId);
    const pr = g && live.get(g.projectId);
    if (!g || !pr) continue;
    const isDel = r.deliverableStatus !== undefined;
    const subs = subtasksOf(r.id, data.acceptanceCriteria);
    if (isDel) {
      // When a deliverable has subtasks, My Work lists those subtasks directly (where the actions live)
      // instead of duplicating the parent deliverable. Only deliverables with no subtasks yet appear on their own.
      if (subs.length === 0) {
        const st = deliverableStatusOf(r);
        const state: AssignmentState = isDeliverableComplete(r) ? "done" : "todo";
        const due = effectiveDueOf(r, subs).date;
        out.push({
          key: "req:" + r.id, kind: "requirement", name: r.name, owner: r.assignee, projectId: pr.id, project: pr.name,
          partOf: "Scope", due, state, status: DELIVERABLE_STATUS_LABEL[st] ?? "Open", overdue: late(due, state),
          gateId: g.id, waitingOnExternal: r.waitingOnExternal, target: { type: "workplan", id: r.id }
        });
      }
    } else {
      const s = r.status ?? CriterionStatus.Pending;
      const state: AssignmentState = isSettled(r) || decided(g.id) ? "done" : s === CriterionStatus.NotMet ? "returned" : "todo";
      const linkReady = hasReferenceLink(r);
      const due = r.due ?? g.due;
      out.push({
        key: "req:" + r.id, kind: "requirement", name: r.name, owner: r.assignee, projectId: pr.id, project: pr.name, partOf: gateName(g),
        due, state, status: linkReady ? "Link added" : (CRITERION_LABEL[s] ?? "Open"), overdue: late(due, state), gateId: g.id,
        progress: parseLabel(r.category).text || undefined, waitingOnExternal: r.waitingOnExternal, target: { type: "gate", id: g.id }
      });
    }
  }

  for (const sub of data.acceptanceCriteria) {
    const parent = critById.get(sub.requirementId);
    const g = parent ? gateById.get(parent.gateId) : undefined;
    const pr = g && live.get(g.projectId);
    if (!parent || !g || !pr) continue;
    const pl = sub.phaseId ? planByPhase.get(sub.phaseId) : undefined;
    const targetGate = pl?.gate ?? g;
    const done = isSubtaskDone(sub);
    const state: AssignmentState = done ? "done" : "todo";
    const due = sub.due ?? pl?.gate?.due;
    out.push({
      key: "sub:" + sub.id, kind: "requirement", name: sub.name, owner: sub.assignee, projectId: pr.id, project: pr.name,
      partOf: parent.name, due, state, status: done ? "Complete" : "Open", overdue: late(due, state),
      gateId: targetGate.id, progress: pl ? pl.phase.name : undefined, target: { type: "workplan", id: parent.id }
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
      overdue: late(r.due, state), alert: isRaidAlert(r, today), waitingOnExternal: r.waitingOnExternal, target: { type: "project", id: pr.id, tab: "raid", item: r.id }
    });
  }

  const includeSpending = opts?.includeSpending ?? true;
  if (includeSpending) {
    const expByProject = new Map<string, Expense[]>();
    for (const e of data.expenses) {
      if (!live.has(e.projectId)) continue;
      const list = expByProject.get(e.projectId);
      if (list) list.push(e);
      else expByProject.set(e.projectId, [e]);
    }
    const budgetByProject = new Map(
      [...live.values()].map((pr) => [pr.id, budgetOf(pr.budget, expByProject.get(pr.id) ?? [])])
    );

    for (const e of data.expenses) {
      const pr = live.get(e.projectId);
      if (!pr) continue;
      const st = stageOf(e);
      const state: AssignmentState = st === "approved" ? "done" : st === "returned" ? "returned" : "review";
      const pb = budgetByProject.get(pr.id)!;
      const amount = e.amount ?? 0;
      out.push({
        key: "exp:" + e.id, kind: "request", name: e.name, owner: e.assignee, projectId: pr.id, project: pr.name,
        partOf: e.reference, due: undefined, state, status: STAGE_LABEL[st], overdue: false,
        amount,
        overBudget: pb.budget > 0 && st !== "approved" && amount > pb.remaining,
        waitingDays: waitingDays(e, today),
        stale: isStale(e, today),
        submittedOn: e.submittedOn ?? e.date,
        target: { type: "project", id: pr.id, tab: "spending", item: e.id }
      });
    }
  }

  return out.sort(byDue);
}

/** A gate's status in one word, as its mark says it. */
const GATE_STATUS: Record<GateState, string> = {
  passed: "Passed", conditional: "Conditional", hold: "On hold", failed: "Sent back", overdue: "Overdue", "due-soon": "Upcoming", "in-review": "Upcoming", upcoming: "Upcoming"
};

/** Soonest due first; undated items last (sorted oldest submittedOn first); then by project and name. */
export function byDue(a: Assignment, b: Assignment): number {
  return (a.due ?? "9999").localeCompare(b.due ?? "9999")
    || (a.submittedOn ?? "9999").localeCompare(b.submittedOn ?? "9999")
    || a.project.localeCompare(b.project)
    || a.name.localeCompare(b.name);
}

export type StatusFilter = "todo" | "overdue" | "review" | "done" | "all";
/** The tabs: to do (mine to act on), overdue, waiting on someone else, done. */
export const STATUS_TABS: StatusFilter[] = ["todo", "overdue", "review", "done"];
/** Who: everyone, a named person, or nobody yet. */
export type OwnerFilter = { kind: "all" } | { kind: "person"; name: string } | { kind: "none" };

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export function filterAssignments(list: Assignment[], f: { status: StatusFilter; owner: OwnerFilter; kinds?: AssignmentKind[] }): Assignment[] {
  return list.filter((x) =>
    (f.status === "all" || (f.status === "done" ? x.state === "done" : f.status === "overdue" ? x.overdue && x.state !== "done"
      : f.status === "review" ? x.state === "review" : x.state !== "done" && x.state !== "review"))
    && (f.owner.kind === "all" || (f.owner.kind === "none" ? !x.owner?.trim() : same(x.owner, f.owner.name)))
    && (!f.kinds?.length || f.kinds.includes(x.kind)));
}

/** Counts for the tab's headline: what's still to do, how much is late, what waits on an approver. */
export function assignmentCounts(list: Assignment[]): { todo: number; overdue: number; review: number; done: number } {
  let todo = 0, overdue = 0, review = 0, done = 0;
  for (const x of list) {
    if (x.state === "done") { done++; continue; }
    if (x.state === "review") { review++; continue; }
    todo++;
    if (x.overdue) overdue++;
  }
  return { todo, overdue, review, done };
}

/** One holder's open load: what is still to do, how much of that is late, and what waits on someone else. Done work
 *  is not a load (a holder of only finished work stays listed, with zeros). */
export interface OwnerLoad {
  name: string;
  todo: number;
  overdue: number;
  waiting: number;
}

/** Everyone who holds something, A–Z, each with their open load read from this same list: people, then approvers
 *  (committees) apart. */
export function owners(list: Assignment[]): { people: OwnerLoad[]; approvers: OwnerLoad[] } {
  const people = new Map<string, OwnerLoad>(), approvers = new Map<string, OwnerLoad>();
  const slot = (m: Map<string, OwnerLoad>, n: string): OwnerLoad => {
    const k = n.toLowerCase();
    let e = m.get(k);
    if (!e) m.set(k, (e = { name: n, todo: 0, overdue: 0, waiting: 0 }));
    return e;
  };
  for (const x of list) {
    const n = x.owner?.trim();
    if (!n) continue;
    const e = slot(x.approver ? approvers : people, n);
    if (x.state === "done") continue;
    if (x.state === "review") { e.waiting++; continue; }
    e.todo++;
    if (x.overdue) e.overdue++;
  }
  for (const k of approvers.keys()) people.delete(k);
  const az = (m: Map<string, OwnerLoad>) => [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { people: az(people), approvers: az(approvers) };
}

/** "in 3 days", "today", "2 days late": how a due date reads beside today. */
export function dueText(due: ISODay | undefined, today: ISODay): string {
  if (!due) return "";
  const d = daysBetween(today, due);
  return d === 0 ? "today" : d > 0 ? `in ${d} day${d === 1 ? "" : "s"}` : `${-d} day${d === -1 ? "" : "s"} late`;
}

export interface CapacityMonth {
  /** Calendar month key: YYYY-MM. */
  month: string;
  /** Short month label ("Nov", or "Jan '27" at year boundaries / ends). */
  label: string;
  isCurrent: boolean;
  isPast: boolean;
  total: number;
  open: number;
  done: number;
  counts: Record<AssignmentKind, number>;
  owners: { name: string; count: number }[];
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Monthly capacity load looking back `lookbackMonths` and forward `forwardMonths` from `today`. */
export function capacityTimeline(
  list: Assignment[],
  today: ISODay,
  lookbackMonths = 3,
  forwardMonths = 6
): { months: CapacityMonth[]; peak: number; totalInWindow: number } {
  const curMonth = today.slice(0, 7);
  const anchor = (curMonth + "-01") as ISODay;
  const buckets = new Map<string, CapacityMonth & { ownerMap: Map<string, number> }>();
  const months: CapacityMonth[] = [];

  for (let offset = -lookbackMonths; offset <= forwardMonths; offset++) {
    const iso = addMonths(anchor, offset);
    const ym = iso.slice(0, 7);
    const mIdx = Number(ym.slice(5, 7)) - 1;
    const yr = ym.slice(2, 4);
    const label = mIdx === 0 || offset === -lookbackMonths ? `${MONTH_SHORT[mIdx]} '${yr}` : MONTH_SHORT[mIdx];
    const b: CapacityMonth & { ownerMap: Map<string, number> } = {
      month: ym,
      label,
      isCurrent: ym === curMonth,
      isPast: ym < curMonth,
      total: 0,
      open: 0,
      done: 0,
      counts: { gate: 0, requirement: 0, milestone: 0, raid: 0, request: 0 },
      owners: [],
      ownerMap: new Map(),
    };
    buckets.set(ym, b);
    months.push(b);
  }

  for (const a of list) {
    if (a.approver) continue;
    const owner = a.owner?.trim();
    const day = a.due ?? a.submittedOn;
    if (!owner || !day) continue;
    const b = buckets.get(day.slice(0, 7));
    if (!b) continue;
    b.total++;
    b.counts[a.kind] = (b.counts[a.kind] ?? 0) + 1;
    if (a.state === "done") b.done++;
    else b.open++;
    b.ownerMap.set(owner, (b.ownerMap.get(owner) ?? 0) + 1);
  }

  let peak = 1;
  let totalInWindow = 0;
  for (const b of buckets.values()) {
    if (b.total > peak) peak = b.total;
    totalInWindow += b.total;
    b.owners = [...b.ownerMap.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
    delete (b as Partial<typeof b>).ownerMap;
  }

  return { months, peak, totalInWindow };
}
