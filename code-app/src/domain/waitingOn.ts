/** The "Waiting On Me" stream (docs/my-work-stream/README.md): one urgency-ordered list of what waits on the
 *  viewer. Role is a lens over the same stream — the PM lens adds the spending decision rows, the member lens is
 *  their own assignments — and every row action comes from the domain state machine (approvalActions), never
 *  from feature flags. The stream holds only what waits on the viewer: work waiting on an approver and finished
 *  work are not in it. Pure: no React, no Fluent. Unit-tested (tests/waitingOn.test.ts). */
import { assignments, dueText, KIND_LABEL, type Assignment, type AssignmentKind, type AssignmentTarget } from "./assignments.ts";
import { fmtDay } from "./dates.ts";
import { isStale, waitingDays } from "./emailApproval.ts";
import { isFinished } from "./list.ts";
import { approvalActions, stageOf, STAGE_LABEL } from "./project.ts";
import type { Programme } from "./stageGate.ts";
import type { ISODay, Portfolio } from "./types.ts";

/** What a row waits on: the viewer (their move now) or the EO (the PM owns the follow-up). */
export type WaitOn = "you" | "eo";

/** The one primary action a row offers, straight from the domain state machine. */
export interface StreamAction {
  key: "draft" | "approve";
  label: string;
  /** The request this action decides. */
  expenseId: string;
}

export interface StreamItem {
  key: string;
  kind: AssignmentKind;
  /** The kind in the app's words ("Scope item", "Log item", "Spending request"). */
  kindLabel: string;
  name: string;
  project: string;
  projectId: string;
  partOf?: string;
  waitOn: WaitOn;
  /** How the wait reads when it is not the viewer's: "EO · 6d waiting", "EO · sent today". */
  waitLabel?: string;
  due?: ISODay;
  /** The app's existing due language: "today", "in 3 days", "Nov 13 · late", or a gate's own timing. */
  dueLabel?: string;
  /** Oldest first inside an urgency rank (a request's submitted date, an assignment's). */
  submittedOn?: ISODay;
  overdue: boolean;
  stale?: boolean;
  /** Days the request has waited with the EO (drives stale-first ordering). */
  waitingDays?: number;
  /** Urgency rank: 0 overdue, 1 stale wait, 2 actionable now (due today or PM intake), 3 the rest. */
  urgency: number;
  /** The one primary action the domain allows now, if any. */
  action?: StreamAction;
  /** A Scope subtask the viewer can check off in one click (permission is the UI's call). */
  checkoff?: { subtaskId: string };
  amount?: number;
  overBudget?: boolean;
  /** The record's own status word ("Submitted", "Pending", "Returned", "Open"). */
  status?: string;
  target: AssignmentTarget;
}

export interface WaitingOnOptions {
  /** Spending rows are included only when the spending feature is on (the UI passes FEATURES.spending). */
  includeSpending?: boolean;
  /** The PM lens: adds the spending decision rows, portfolio-wide — never silently scoped by a roadmap filter. */
  pm?: boolean;
}

const samePerson = (a: string | undefined, b: string) =>
  !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

/** One of the viewer's own assignment rows, in stream shape. */
function itemFromAssignment(a: Assignment, today: ISODay): StreamItem {
  const due = a.when ?? (a.due ? dueText(a.due, today) : undefined);
  const dueLabel = a.overdue && a.due ? `${fmtDay(a.due, true)} · late` : due;
  const subtaskId = a.kind === "scope" && a.key.startsWith("sub:") ? a.key.slice(4) : undefined;
  return {
    key: a.key,
    kind: a.kind,
    kindLabel: KIND_LABEL[a.kind],
    name: a.name,
    project: a.project,
    projectId: a.projectId,
    partOf: a.partOf,
    waitOn: "you",
    due: a.due,
    dueLabel,
    submittedOn: a.submittedOn,
    overdue: a.overdue,
    urgency: a.overdue ? 0 : dueLabel === "today" ? 2 : 3,
    checkoff: subtaskId ? { subtaskId } : undefined,
    amount: a.amount,
    overBudget: a.overBudget,
    status: a.status,
    target: a.target
  };
}

/** A PM decision row, straight from the request and the domain state machine. */
function itemFromRequest(e: Portfolio["expenses"][number], project: string, today: ISODay): StreamItem {
  const stage = stageOf(e);
  const primary = approvalActions(e).find((a) => a.key === "draft" || a.key === "approve");
  const days = waitingDays(e, today);
  const stale = isStale(e, today);
  const witheo = stage === "witheo";
  // Say It Twice: the wait label carries the status word plus its age — EO waits show days waiting, intake
  // shows the submitted date. A row with no date falls back to its status word.
  let waitLabel: string | undefined;
  if (witheo && days !== undefined) waitLabel = days === 0 ? "EO · sent today" : `EO · ${days}d waiting`;
  else if (stage === "submitted" && e.submittedOn) waitLabel = `Submitted ${fmtDay(e.submittedOn, true)}`;
  return {
    key: "exp:" + e.id,
    kind: "request",
    kindLabel: KIND_LABEL.request,
    name: e.name,
    project,
    projectId: e.projectId,
    partOf: e.reference,
    waitOn: witheo ? "eo" : "you",
    waitLabel,
    submittedOn: e.submittedOn ?? e.date,
    overdue: false,
    stale,
    waitingDays: days,
    urgency: witheo ? (stale ? 1 : 3) : 2,
    action: primary
      ? { key: primary.key as "draft" | "approve", label: primary.key === "draft" ? "Send to EO" : "Record approval", expenseId: e.id }
      : undefined,
    amount: e.amount ?? 0,
    status: STAGE_LABEL[stage],
    target: { type: "project", id: e.projectId, tab: "spending", item: e.id }
  };
}

/** Urgency first (overdue, then stalest waits, then actionable-now, then the rest), then the app's usual
 *  soonest-due, oldest-submitted order inside each rank. Stale waits rank by how long they have waited. */
function byUrgency(a: StreamItem, b: StreamItem): number {
  return a.urgency - b.urgency
    || (a.urgency === 1 ? (b.waitingDays ?? 0) - (a.waitingDays ?? 0) : 0)
    || (a.due ?? "9999").localeCompare(b.due ?? "9999")
    || (a.submittedOn ?? "9999").localeCompare(b.submittedOn ?? "9999")
    || a.project.localeCompare(b.project)
    || a.name.localeCompare(b.name);
}

/** Everything that waits on `me` right now, most urgent first.
 *  - The viewer's own move: their open assignments and their returned requests (a return is the assignee's
 *    move — the digest spec's rule). Work waiting on an approver and finished work stay out.
 *  - The PM lens adds the spending decision rows: Submitted (the PM's move: Send to EO or Return) and
 *    With EO (the EO's move; the PM owns the follow-up, stalest first). */
export function waitingOn(
  data: Portfolio,
  programmes: Programme[],
  today: ISODay,
  me: string,
  opts?: WaitingOnOptions
): StreamItem[] {
  const includeSpending = opts?.includeSpending ?? true;
  const list = assignments(data, programmes, today, { includeSpending });
  const out: StreamItem[] = [];

  for (const a of list) {
    if (!samePerson(a.owner, me)) continue;
    if (a.state === "done" || a.state === "review") continue;
    out.push(itemFromAssignment(a, today));
  }

  if (opts?.pm && includeSpending) {
    for (const e of data.expenses) {
      const stage = stageOf(e);
      if (stage !== "submitted" && stage !== "witheo") continue;
      const pr = data.projects.find((p) => p.id === e.projectId);
      if (!pr || isFinished(pr)) continue;
      out.push(itemFromRequest(e, pr.name, today));
    }
  }

  return out.sort(byUrgency);
}

/** The header badge: only rows whose move is the viewer's now — follow-ups waiting on the EO don't count. */
export function actionableCount(items: StreamItem[]): { total: number; overdue: number } {
  let total = 0, overdue = 0;
  for (const i of items) {
    if (i.waitOn !== "you") continue;
    total++;
    if (i.overdue) overdue++;
  }
  return { total, overdue };
}
