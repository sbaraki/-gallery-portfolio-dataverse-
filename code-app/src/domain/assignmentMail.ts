/** Assignment notifications: the "you've been assigned" email the app sends the moment work lands on someone —
 *  a gate requirement, a milestone or a RAID item (spending request owners are notified once EO approval is
 *  confirmed, not on assignment). One email per person per change, sent as whoever made it (ui/notify.ts); the
 *  daily digest of what's still open is the Power Automate flow "Assignee digest" (docs/flows-spec.md).
 *  Pure: no React, no Fluent, no mail client. */
import { KIND_LABEL, dueText, type AssignmentKind } from "./assignments.ts";
import { BODY, escapeHtml as esc, isEmail, recordDay } from "./approvalRecord.ts";
import { BRAND } from "./brand.ts";
import { Priority, RAID_TYPE_LABEL } from "./choices.ts";
import { gateName, type Changes } from "./stageGate.ts";
import type { ISODay, Portfolio, User } from "./types.ts";

/** Fluent's actionable blue (DESIGN.md: blue is current, selected, actionable) — the button, not the brand. */
const BLUE = "#0f6cbd";
/** Fluent neutralForeground2: secondary lines in the email, 4.5:1 on white. */
const GREY = "#616161";

/** The work collections that send immediate assignment emails (excludes spending requests, which notify on EO approval). */
const WORK: Partial<Record<string, AssignmentKind>> = { gateCriteria: "requirement", milestones: "milestone", raidItems: "raid" };

/** The work as the email says it: what it is, where, when it's due, and the hash that opens it. */
export interface AssignedWork {
  kind: AssignmentKind;
  name: string;
  project: string;
  gallery?: string;
  opening?: ISODay;
  /** What it belongs to: the gate, the phase, the RAID type, the request's reference. */
  partOf?: string;
  due?: ISODay;
  /** Gate due date when a requirement has its own earlier/different target date. */
  gateDue?: ISODay;
  category?: string;
  description?: string;
  documentUrl?: string;
  highPriority?: boolean;
  waitingOnExternal?: boolean;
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
  const base = appUrl.trim().split("#")[0].replace(/\/+$/, "");
  const clean = open.replace(/^#\/\?/, "");
  const params = new URLSearchParams(clean.includes("=") ? clean : "");
  if (!params.has("work")) params.set("work", "1");
  const qs = params.toString();
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${qs}#/?${qs}`;
}

/** The record as the email reads it, from the row as it now stands (a patch merged over what it was). */
function workOf(kind: AssignmentKind, row: Record<string, unknown>, data: Portfolio): AssignedWork {
  const projectById = (id: unknown) => data.projects.find((p) => p.id === id);
  const projectMeta = (id: unknown) => {
    const p = projectById(id);
    const gallery = p ? data.galleries.find((g) => g.id === p.galleryId)?.name : undefined;
    return { project: p?.name ?? "the project", gallery, opening: p?.opening };
  };
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const name = String(row.name ?? "");
  const id = String(row.id ?? "");
  if (kind === "requirement") {
    const gate = data.gates.find((g) => g.id === row.gateId);
    const due = (str(row.due) as ISODay | undefined) ?? gate?.due;
    const gateDue = str(row.due) && gate?.due && row.due !== gate.due ? gate.due : undefined;
    return {
      kind, name, ...projectMeta(gate?.projectId),
      partOf: gate ? gateName(gate) : undefined,
      due, gateDue,
      category: str(row.category),
      description: str(row.description),
      documentUrl: str(row.documentUrl),
      waitingOnExternal: row.waitingOnExternal ? true : undefined,
      open: routeHash({ gate: String(row.gateId ?? "") })
    };
  }
  if (kind === "milestone") {
    const phase = data.phases.find((p) => p.id === row.phaseId);
    return {
      kind, name, ...projectMeta(phase?.projectId),
      partOf: phase?.name,
      due: row.date as ISODay | undefined,
      open: routeHash({ phase: String(row.phaseId ?? "") })
    };
  }
  return {
    kind, name, ...projectMeta(row.projectId),
    partOf: RAID_TYPE_LABEL[row.type as number],
    due: row.due as ISODay | undefined,
    description: str(row.details),
    highPriority: row.priority === Priority.High ? true : undefined,
    waitingOnExternal: row.waitingOnExternal ? true : undefined,
    open: routeHash({ project: String(row.projectId ?? ""), tab: "raid", item: id })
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
export function assignmentNotices(
  data: Portfolio,
  change: Changes,
  users: User[],
  opts: { today: ISODay; dev?: boolean; appUrl?: string; assignedBy?: string }
): AssignmentNotices {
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

/** One item: "Assigned to you: Final drawings (Mammoths)". Several: include project when all share one. */
export function noticeSubject(work: AssignedWork[], dev?: boolean): string {
  const singleProject = work.length > 1 && work.every((w) => w.project === work[0].project) ? ` (${work[0].project})` : "";
  const what = work.length === 1 ? `${work[0].name} (${work[0].project})` : `${work.length} items${singleProject}`;
  return `${dev ? "[DEV] " : ""}Assigned to you: ${what}`;
}

const APP = "Exhibitions Roadmap";
const SURFACE = "#f8f9fb";
const BORDER = "#d5dbe3";
const SOFT_LINE = "#e6eaf0";
const INK = "#111827";

const pill = (text: string, fg: string, bg: string, gap = false) =>
  `<span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:8.5pt;font-weight:600;color:${fg};background:${bg};white-space:nowrap${gap ? ";margin-left:4px" : ""}">${esc(text)}</span>`;

const clip = (text: string, max = 240) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};

const docLabel = (url: string) => {
  const clean = url.split(/[?#]/)[0].replace(/\/+$/, "");
  const last = clean.split("/").pop();
  if (!last) return "Open reference document";
  try { return decodeURIComponent(last); } catch { return last; }
};

const kindBadge = (w: AssignedWork) => {
  if (w.kind === "requirement") return pill("Work", "#1b6f8a", "#e8f4f8");
  if (w.kind === "milestone") return pill(KIND_LABEL.milestone, "#107c10", "#e8f5e9");
  return pill(w.partOf || KIND_LABEL.raid, "#9a3412", "#fff1e6");
};

const ctaLabel = (w: AssignedWork) =>
  w.kind === "requirement" ? "Open gate checklist"
  : w.kind === "milestone" ? "Open phase"
  : "Open log item";

/** Fluent's primary button as email HTML: blue fill, white text, 4px radius. Outlook draws it square; that
 *  reads as the same button. */
const button = (url: string, label: string) =>
  `<a href="${esc(url)}" style="display:inline-block;background:${BLUE};color:#ffffff;text-decoration:none;font-weight:600;font-size:10pt;padding:9px 20px;border-radius:4px">${esc(label)}</a>`;

/** The email: Outlook-safe header, who assigned it, structured item card(s) with urgency pills, context, and deep link. */
export function noticeHtml(work: AssignedWork[], opts: { today: ISODay; dev?: boolean; appUrl?: string; name?: string; assignedBy?: string }): string {
  const appUrl = opts.appUrl?.trim().replace(/\/+$/, "");
  const one = work.length === 1;
  const first = esc((opts.name ?? "Hello").trim().split(/\s+/)[0]);
  const actor = opts.assignedBy?.trim();
  const sameProject = work.length > 1 && work.every((w) => w.project === work[0].project);

  const preheaderText = one
    ? [work[0].project, work[0].partOf, work[0].due ? `Due ${recordDay(work[0].due)} (${dueText(work[0].due, opts.today)})` : undefined].filter(Boolean).join(" · ")
    : `${work.map((w) => w.name).slice(0, 3).join(" · ")}${sameProject ? ` — ${work[0].project}` : ""}`;

  const dueCell = (w: AssignedWork) => {
    if (!w.due) return "";
    const rel = dueText(w.due, opts.today);
    const late = rel.includes("late");
    const gateNote = w.gateDue ? ` · Gate due ${recordDay(w.gateDue)}` : "";
    return `<tr>`
      + `<td style="width:92px;padding:3px 8px 3px 0;color:${GREY};vertical-align:top">Due</td>`
      + `<td style="padding:3px 0;color:${late ? BRAND.red : INK}${late ? ";font-weight:600" : ""}">`
      + `<strong>${recordDay(w.due)}</strong> <span style="color:${late ? BRAND.red : GREY};font-weight:400">(${esc(rel)}${esc(gateNote)})</span>`
      + `</td></tr>`;
  };

  const singleCard = (w: AssignedWork) => {
    const badges = [
      kindBadge(w),
      w.category ? pill(w.category, "#526071", "#eef1f5", true) : "",
      w.highPriority ? pill("High priority", "#b91c1c", "#fdecec", true) : "",
      w.waitingOnExternal ? pill("Waiting on external", "#854d0e", "#fef9c3", true) : ""
    ].filter(Boolean).join("");

    const partRow = w.kind !== "raid" && w.partOf
      ? `<tr><td style="width:92px;padding:3px 8px 3px 0;color:${GREY};vertical-align:top">${w.kind === "requirement" ? "Gate" : "Phase"}</td><td style="padding:3px 0;color:${INK}">${esc(w.partOf)}</td></tr>`
      : "";

    const openingPill = w.opening
      ? `<span style="display:inline-block;margin-left:6px;padding:1px 7px;border-radius:9px;font-size:8pt;font-weight:600;color:#5b3fa8;background:#f2effb">Opens ${recordDay(w.opening)}</span>`
      : "";

    const descBlock = w.description
      ? `<p style="margin:10px 0 0;padding-top:10px;border-top:1px solid #eef1f5;font-size:9.5pt;color:#374151">${esc(clip(w.description))}</p>`
      : "";

    const docBlock = w.documentUrl
      ? `<p style="margin:8px 0 0;font-size:9pt"><span style="color:${GREY}">Reference doc: </span><a href="${esc(w.documentUrl)}" style="color:${BLUE};text-decoration:none;font-weight:600">${esc(docLabel(w.documentUrl))}</a></p>`
      : "";

    return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:18px 0 0;border:1px solid ${BORDER};background:#ffffff">`
      + `<tr><td style="padding:14px 16px 12px;background:${SURFACE};border-bottom:1px solid ${SOFT_LINE}">`
      + `<div style="margin:0 0 6px">${badges}</div>`
      + `<div style="font-size:12pt;font-weight:600;color:${INK}">${esc(w.name)}</div>`
      + `</td></tr>`
      + `<tr><td style="padding:12px 16px">`
      + `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:9.5pt">`
      + `<tr><td style="width:92px;padding:3px 8px 3px 0;color:${GREY};vertical-align:top">Exhibition</td><td style="padding:3px 0;color:${INK}"><strong>${esc(w.project)}</strong>${w.gallery ? `<span style="color:${GREY}"> · ${esc(w.gallery)}</span>` : ""}${openingPill}</td></tr>`
      + partRow
      + dueCell(w)
      + `</table>`
      + descBlock
      + docBlock
      + `</td></tr></table>`;
  };

  const multiTable = () =>
    `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:18px 0 0;border:1px solid ${BORDER};background:#ffffff">`
    + work.map((w, i) => {
      const border = i < work.length - 1 ? `border-bottom:1px solid ${SOFT_LINE};` : "";
      const rel = w.due ? dueText(w.due, opts.today) : "";
      const late = rel.includes("late");
      const url = appUrl ? openLink(appUrl, w.open) : undefined;
      const title = url
        ? `<a href="${esc(url)}" style="color:${BLUE};text-decoration:none">${esc(w.name)}</a>`
        : esc(w.name);
      const flags = [
        w.highPriority ? pill("High priority", "#b91c1c", "#fdecec", true) : "",
        w.waitingOnExternal ? pill("Waiting on external", "#854d0e", "#fef9c3", true) : ""
      ].filter(Boolean).join("");
      const meta = [w.partOf, w.project].filter((x): x is string => !!x).map(esc).join(" · ");
      return `<tr><td style="padding:12px 16px;${border}">`
        + `<div style="margin:0 0 4px">${kindBadge(w)}${flags}${meta ? `<span style="font-size:9pt;color:${GREY};margin-left:6px">${meta}</span>` : ""}</div>`
        + `<div style="font-size:10.5pt;font-weight:600;color:${INK}">${title}</div>`
        + (w.due ? `<div style="margin-top:3px;font-size:9pt;color:${late ? BRAND.red : GREY}${late ? ";font-weight:600" : ""}">Due ${recordDay(w.due)} (${esc(rel)})</div>` : "")
        + `</td></tr>`;
    }).join("")
    + `</table>`;

  const introLine = actor
    ? (one
      ? `${esc(actor)} assigned you ${work[0].kind === "raid" ? "a log item" : work[0].kind === "milestone" ? "a milestone" : "a new item"}.`
      : `${esc(actor)} assigned you <strong>${work.length} items</strong>${sameProject ? ` on ${esc(work[0].project)}` : ""}.`)
    : `You have ${one ? "a new assignment" : `${work.length} new assignments`}.`;

  const intro = `<p style="margin:20px 0 0">Hi ${first},</p><p style="margin:10px 0 0">${introLine}</p>`;

  const action = appUrl
    ? (one
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 0;border-collapse:collapse"><tr>`
        + `<td>${button(openLink(appUrl, work[0].open), ctaLabel(work[0]))}</td>`
        + `<td style="padding-left:14px;font-size:9.5pt"><a href="${esc(openLink(appUrl, ASSIGNMENTS_HASH))}" style="color:${BLUE};text-decoration:none;font-weight:500">View all in My hub</a></td>`
        + `</tr></table>`
      : `<p style="margin:20px 0 0">${button(openLink(appUrl, ASSIGNMENTS_HASH), `Open My hub (${work.length} items)`)}</p>`)
    : `<p style="margin:16px 0 0">Open ${APP} to see ${one ? "it" : "them"} in My hub on the roadmap.</p>`;

  const hint = `<p style="margin:20px 0 0;font-size:9pt;color:${GREY}">Reply to this email with questions, or open ${one ? "the item" : "any item above"} in ${APP} to update its status.</p>`;

  return `<div style="${BODY};line-height:1.45;max-width:600px;margin:0 auto">`
    + `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(preheaderText)}</div>`
    + `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;border-bottom:1px solid ${BORDER}">`
    + `<tr>`
    + `<td style="padding:0 0 10px;font-size:13pt;font-weight:600;color:${INK}">${APP}</td>`
    + (opts.dev ? `<td style="padding:0 0 10px;text-align:right;font-size:9pt;color:${GREY}">[DEV]</td>` : "")
    + `</tr></table>`
    + intro
    + (one ? singleCard(work[0]) : multiTable())
    + action
    + hint
    + `</div>`;
}
