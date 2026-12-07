/** Assignment notifications: the "you've been assigned" email the app sends the moment work lands on someone —
 *  a gate requirement, a milestone, a RAID item or a spending request (the records that carry a muse_assignee
 *  column; a gate decision belongs to a committee, so it has no one person to email). One email per person per
 *  change, sent as whoever made it (ui/notify.ts); the daily digest of what's still open is the Power Automate
 *  flow "Assignee digest" (docs/flows-spec.md). Pure: no React, no Fluent, no mail client. */
import { KIND_LABEL, dueText, type AssignmentKind } from "./assignments.ts";
import { BODY, CLASSIFICATION, escapeHtml as esc, isEmail, recordDay } from "./approvalRecord.ts";
import { BRAND } from "./brand.ts";
import { RAID_TYPE_LABEL } from "./choices.ts";
import { gateName, type Changes } from "./stageGate.ts";
import type { ISODay, Portfolio, User } from "./types.ts";

/** Fluent's actionable blue (DESIGN.md: blue is current, selected, actionable) — the button, not the brand. */
const BLUE = "#0f6cbd";
/** Fluent neutralForeground2: secondary lines in the email, 4.5:1 on white. */
const GREY = "#616161";
/** The email's hairlines (the Hairline First Rule: strokes, not shadows). */
const LINE = "#e0e0e0";

/** The work collections: their records carry an assignee (muse_assignee). */
const WORK: Partial<Record<string, AssignmentKind>> = { gateCriteria: "requirement", milestones: "milestone", raidItems: "raid", expenses: "request" };

/** The work as the email says it: what it is, where, when it's due, and the hash that opens it. */
export interface AssignedWork {
  kind: AssignmentKind;
  name: string;
  project: string;
  /** What it belongs to: the gate, the phase, the RAID type, the request's reference. */
  partOf?: string;
  due?: ISODay;
  /** The hash route that opens the record over the app (ui/route.ts's format; see routeHash). */
  open: string;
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

/** The hash route that opens a record, in ui/route.ts's own format (formatRoute's counterpart here, so the
 *  domain stays free of React): "#/?work=1&gate=<id>", "#/?work=1&project=<id>&tab=raid&item=<id>", "#/?work=1". */
const routeHash = (params: Record<string, string>) =>
  "#/?" + Object.entries({ work: "1", ...params }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");

/** The hash that opens My Work on the roadmap (the destination for assignment emails). */
export const ASSIGNMENTS_HASH = "#/?work=1";

/** The emailed button's URL: the deep link twice over — as query parameters (the way the Power Apps player
 *  passes a play link's parameters through to the app: canvas apps receive theirs like this) and as the hash
 *  (the app's own routes, for when it opens directly) — so whichever form survives the trip, My Work and the
 *  record's modal open (ui/route.ts routeFromQuery reads the first, parseRoute the second). */
export function openLink(appUrl: string, open: string): string {
  const base = appUrl.trim().replace(/\/+$/, "");
  const clean = open.replace(/^#\/\?/, "");
  const params = new URLSearchParams(clean.includes("=") ? clean : "");
  if (!params.has("work")) params.set("work", "1");
  const qs = params.toString();
  return `${base}?${qs}#/?${qs}`;
}

/** The record as the email reads it, from the row as it now stands (a patch merged over what it was). */
function workOf(kind: AssignmentKind, row: Record<string, unknown>, data: Portfolio): AssignedWork {
  const project = (id: unknown) => data.projects.find((p) => p.id === id)?.name ?? "the project";
  const name = String(row.name ?? "");
  const id = String(row.id ?? "");
  if (kind === "requirement") {
    const gate = data.gates.find((g) => g.id === row.gateId);
    return { kind, name, project: project(gate?.projectId), partOf: gate ? gateName(gate) : undefined, due: gate?.due, open: routeHash({ gate: String(row.gateId ?? "") }) };
  }
  if (kind === "milestone") {
    const phase = data.phases.find((p) => p.id === row.phaseId);
    return { kind, name, project: project(phase?.projectId), partOf: phase?.name, due: row.date as ISODay | undefined, open: routeHash({ phase: String(row.phaseId ?? "") }) };
  }
  if (kind === "raid") {
    return {
      kind, name, project: project(row.projectId), partOf: RAID_TYPE_LABEL[row.type as number], due: row.due as ISODay | undefined,
      open: routeHash({ project: String(row.projectId ?? ""), tab: "raid", item: id })
    };
  }
  return {
    kind, name, project: project(row.projectId), partOf: (row.reference as string | undefined)?.trim() || undefined,
    open: routeHash({ project: String(row.projectId ?? ""), tab: "spending", item: id })
  };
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
    out.push({ assignee: a, work: workOf(kind, { ...rows.find((r) => r.id === p.id), ...p.set, id: p.id }, data) });
  }
  return out;
}

/** The assignee's directory entry, by name (the record keeps the display name; case and edges don't matter). */
export const userByName = (users: User[], name: string) =>
  users.find((u) => norm(u.name) === norm(name));

/** The notice emails a change should send: grouped to one per person, everyone the directory can reach — the
 *  actor included, so assigning yourself emails you too (that's the self-test). */
export function assignmentNotices(data: Portfolio, change: Changes, users: User[], opts: { today: ISODay; dev?: boolean; appUrl?: string }): AssignmentNotices {
  const per = new Map<string, { assignee: string; work: AssignedWork[] }>();
  for (const x of newlyAssigned(data, change)) {
    const key = norm(x.assignee);
    const group = per.get(key) ?? per.set(key, { assignee: x.assignee, work: [] }).get(key)!;
    group.work.push(x.work);
  }
  const emails: AssignmentNoticeMail[] = [], noEmail: string[] = [];
  for (const { assignee, work } of per.values()) {
    const user = userByName(users, assignee);
    const email = user?.email;
    if (email && isEmail(email)) {
      const name = user?.name ?? assignee; // the directory's spelling, for the greeting and the toast
      emails.push({ name, to: email, subject: noticeSubject(work, opts.dev), html: noticeHtml(work, { ...opts, name }) });
    } else noEmail.push(assignee);
  }
  return { emails, noEmail };
}

/** One item: "Assigned to you: Final drawings (Mammoths)". Several: what they add up to. */
export function noticeSubject(work: AssignedWork[], dev?: boolean): string {
  const what = work.length === 1 ? `${work[0].name} (${work[0].project})` : `${work.length} items`;
  return `${dev ? "[DEV] " : ""}Assigned to you: ${what}`;
}

const APP = "Exhibitions Roadmap";

/** Fluent's primary button as email HTML: blue fill, white text, 4px radius. Outlook draws it square; that
 *  reads as the same button. */
const button = (url: string, label: string) =>
  `<a href="${esc(url)}" style="display:inline-block;background:${BLUE};color:#fff;text-decoration:none;font-weight:600;padding:8px 20px;border-radius:4px">${esc(label)}</a>`;

/** The email: what landed on them — title, gate (or phase, or RAID type), type, project, due day — and the
 *  button that opens the item in the app (when the app's address is set; without it, the closing line says
 *  where to look). */
export function noticeHtml(work: AssignedWork[], opts: { today: ISODay; dev?: boolean; appUrl?: string; name?: string }): string {
  const appUrl = opts.appUrl?.trim().replace(/\/+$/, "");
  const item = (w: AssignedWork) => {
    const rel = w.due ? dueText(w.due, opts.today) : "";
    const late = rel.includes("late");
    const due = w.due ? `<p style="margin:4px 0 0;color:${late ? BRAND.red : GREY};${late ? "font-weight:600;" : ""}">Due ${recordDay(w.due)} (${esc(rel)})</p>` : "";
    const kindLabel = w.kind === "requirement" ? "Work" : KIND_LABEL[w.kind];
    const meta = [w.partOf, kindLabel, w.project].filter((x): x is string => !!x).map(esc).join(", ");
    return `<p style="margin:20px 0 0"><b>${esc(w.name)}</b></p>`
      + `<p style="margin:4px 0 0;color:${GREY}">${meta}</p>`
      + due;
  };
  const one = work.length === 1;
  const first = esc((opts.name ?? "Hello").trim().split(/\s+/)[0]);
  const intro = `<p style="margin:20px 0 0">Hi ${first},</p>`
    + `<p style="margin:12px 0 0">You have ${one ? "a new assignment" : `${work.length} new assignments`}.</p>`;
  const action = appUrl
    ? `<p style="margin:24px 0 0">${button(openLink(appUrl, one ? work[0].open : ASSIGNMENTS_HASH), `Open in ${APP}`)}</p>`
    : `<p style="margin:12px 0 0">Open ${APP} to see ${one ? "it" : "them"} in Assignments on the roadmap.</p>`;
  return `<div style="${BODY};max-width:600px;margin:0 auto">`
    + `<p style="margin:0 0 12px;font-size:13pt;font-weight:600">${APP}</p>`
    + `<hr style="border:none;border-top:1px solid ${LINE};margin:0">`
    + intro
    + work.map(item).join("")
    + action
    + `<hr style="border:none;border-top:1px solid ${LINE};margin:24px 0 0">`
    + `<p style="margin:8px 0 0;color:#666;font-size:9pt">Classification: ${esc(CLASSIFICATION)} · ${APP}</p></div>`;
}
