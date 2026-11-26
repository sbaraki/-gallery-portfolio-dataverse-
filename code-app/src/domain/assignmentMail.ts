/** Assignment notifications: the "you've been assigned" email the app sends the moment work lands on someone —
 *  a gate requirement, a milestone, a RAID item or a spending request (the records that carry a muse_assignee
 *  column; a gate decision belongs to a committee, so it has no one person to email). One email per person per
 *  change, sent as whoever made it (ui/notify.ts); the daily digest of what's still open is the Power Automate
 *  flow "Assignee digest" (docs/flows-spec.md). Pure: no React, no Fluent, no mail client. */
import { KIND_LABEL, dueText, type AssignmentKind } from "./assignments.ts";
import { BODY, CLASSIFICATION, escapeHtml as esc, isEmail, recordDay } from "./approvalRecord.ts";
import { RAID_TYPE_LABEL } from "./choices.ts";
import { gateName, type Changes } from "./stageGate.ts";
import type { ISODay, Portfolio, User } from "./types.ts";

/** The work collections: their records carry an assignee (muse_assignee). */
const WORK: Partial<Record<string, AssignmentKind>> = { gateCriteria: "requirement", milestones: "milestone", raidItems: "raid", expenses: "request" };

/** The work as the email says it: what it is, where, and when it's due. */
export interface AssignedWork {
  kind: AssignmentKind;
  name: string;
  project: string;
  /** What it belongs to: the gate, the phase, the RAID type, the request's reference. */
  partOf?: string;
  due?: ISODay;
}

/** One email: everything one person was just assigned. */
export interface AssignmentNoticeMail {
  /** The assignee's display name, for the toast that says who was told. */
  name: string;
  to: string;
  subject: string;
  html: string;
}

export interface AssignmentNotices {
  /** One email per person the directory has an address for, in the order they were assigned. */
  emails: AssignmentNoticeMail[];
  /** Assigned people with no email address in the directory: nothing could go to them. */
  noEmail: string[];
}

/** The record as the email reads it, from the row as it now stands (a patch merged over what it was). */
function workOf(kind: AssignmentKind, row: Record<string, unknown>, data: Portfolio): AssignedWork {
  const project = (id: unknown) => data.projects.find((p) => p.id === id)?.name ?? "the project";
  const name = String(row.name ?? "");
  if (kind === "requirement") {
    const gate = data.gates.find((g) => g.id === row.gateId);
    return { kind, name, project: project(gate?.projectId), partOf: gate ? gateName(gate) : undefined, due: gate?.due };
  }
  if (kind === "milestone") {
    const phase = data.phases.find((p) => p.id === row.phaseId);
    return { kind, name, project: project(phase?.projectId), partOf: phase?.name, due: row.date as ISODay | undefined };
  }
  if (kind === "raid") {
    return { kind, name, project: project(row.projectId), partOf: RAID_TYPE_LABEL[row.type as number], due: row.due as ISODay | undefined };
  }
  return { kind, name, project: project(row.projectId), partOf: (row.reference as string | undefined)?.trim() || undefined };
}

const norm = (s: string) => s.trim().toLowerCase();

/** Work newly assigned by this change: created with an assignee, or handed to a new person. A change that only
 *  renames or reschedules work nobody new holds tells no one, and neither does taking work off someone. */
export function newlyAssigned(data: Portfolio, change: Changes): { assignee: string; work: AssignedWork }[] {
  const out: { assignee: string; work: AssignedWork }[] = [];
  for (const c of change.creates) {
    const kind = WORK[c.collection];
    const a = typeof c.record.assignee === "string" ? c.record.assignee.trim() : "";
    if (kind && a) out.push({ assignee: a, work: workOf(kind, c.record, data) });
  }
  for (const p of change.patches) {
    const kind = WORK[p.collection];
    const a = typeof p.set.assignee === "string" ? p.set.assignee.trim() : "";
    if (!kind || !a) continue;
    const rows = (data as unknown as Record<string, { id: string; assignee?: string }[]>)[p.collection] ?? [];
    const before = rows.find((r) => r.id === p.id)?.assignee ?? (p.prev as { assignee?: string } | undefined)?.assignee;
    if (before !== undefined && norm(before) === norm(a)) continue;
    out.push({ assignee: a, work: workOf(kind, { ...rows.find((r) => r.id === p.id), ...p.set }, data) });
  }
  return out;
}

/** The assignee's directory entry, by name (the record keeps the display name; case and edges don't matter). */
export const userByName = (users: User[], name: string) =>
  users.find((u) => norm(u.name) === norm(name));

/** The notice emails a change should send: grouped to one per person, everyone the directory can reach. */
export function assignmentNotices(data: Portfolio, change: Changes, users: User[], opts: { today: ISODay; by?: string; dev?: boolean; skip?: string }): AssignmentNotices {
  const per = new Map<string, { assignee: string; work: AssignedWork[] }>();
  for (const x of newlyAssigned(data, change)) {
    if (opts.skip && norm(opts.skip) === norm(x.assignee)) continue; // you assigned yourself: no email to you
    const key = norm(x.assignee);
    const group = per.get(key) ?? per.set(key, { assignee: x.assignee, work: [] }).get(key)!;
    group.work.push(x.work);
  }
  const emails: AssignmentNoticeMail[] = [], noEmail: string[] = [];
  for (const { assignee, work } of per.values()) {
    const email = userByName(users, assignee)?.email;
    if (email && isEmail(email)) emails.push({ name: assignee, to: email, subject: noticeSubject(work, opts.dev), html: noticeHtml(work, opts) });
    else noEmail.push(assignee);
  }
  return { emails, noEmail };
}

/** One item: "Assigned to you: Final drawings (Mammoths)". Several: what they add up to. */
export function noticeSubject(work: AssignedWork[], dev?: boolean): string {
  const what = work.length === 1 ? `${work[0].name} (${work[0].project})` : `${work.length} items`;
  return `${dev ? "[DEV] " : ""}Assigned to you: ${what}`;
}

const APP = "Exhibitions Roadmap";

/** The email: what landed on them, each item with its project, its context and its due day. */
export function noticeHtml(work: AssignedWork[], opts: { today: ISODay; by?: string }): string {
  const item = (w: AssignedWork) => {
    const lines = [`<b>${esc(w.name)}</b>`, `${esc(KIND_LABEL[w.kind])} · ${esc(w.project)}`];
    if (w.partOf) lines.push(esc(w.partOf));
    if (w.due) lines.push(`Due ${recordDay(w.due)} (${esc(dueText(w.due, opts.today))})`);
    return `<p>${lines.join("<br>")}</p>`;
  };
  return `<div style="${BODY}">`
    + `<p>You've been assigned <b>${work.length === 1 ? "a new item" : `${work.length} new items`}</b> in ${APP}${opts.by ? ` by ${esc(opts.by)}` : ""}:</p>`
    + work.map(item).join("")
    + `<p>Open ${APP} to see it under your name in Assignments.</p>`
    + `<p style="color:#666;font-size:9pt">Classification: ${esc(CLASSIFICATION)} · ${APP}</p></div>`;
}
