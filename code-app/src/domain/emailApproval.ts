/** The emailed approval route (docs/app-strategy.md, "Spending approval: PM vets, EO approves by email"):
 *  a member submits; the PM vets it and the app emails the EO from the shared mailbox ("FOR APPROVAL", CC the PM);
 *  the EO replies in Outlook as now, and because the email came from the shared mailbox the reply lands there whether
 *  they Reply or Reply All; the EO reply flow (docs/flows-spec.md) logs it on the request with the email itself
 *  (.eml); the PM approves or returns it with one click. Pure, unit-tested (tests/emailApproval.test.ts). */
import { ExpenseStatus } from "./choices.ts";
import {
  APPROVALS_INBOX, CLASSIFICATION, RECORD_TIME_ZONE, escapeHtml as esc, isEmail, paragraphHtml as para,
  BODY, requestBlock, requestHtml, type RecordInput
} from "./approvalRecord.ts";
import { matchesSearch } from "./list.ts";
import { applyApproval, approvalActions, type ApprovalRoute, type Budget } from "./project.ts";
import type { Changes, Outcome } from "./stageGate.ts";
import type { Expense, ISODay, Setting, User } from "./types.ts";

/* ------------------------------------------------------------------ settings */

/** Setting keys (muse_setting.muse_name). The EO reply flow reads spending.eoEmail too: keep the key. */
export const SETTING = { eoEmail: "spending.eoEmail", appUrl: "notifications.appUrl" } as const;

export const settingOf = (settings: Setting[], key: string) => settings.find((s) => s.name === key)?.value?.trim() || undefined;

/** Set, change or clear a setting. The EO's address must be one address; the app's address must be https. */
export function saveSetting(settings: Setting[], key: string, value: string, newId: () => string): Outcome {
  const v = value.trim();
  if (key === SETTING.eoEmail && v && !isEmail(v)) return { ok: false, reason: "Enter one email address, like name@gov.ab.ca." };
  if (key === SETTING.appUrl && v && !/^https:\/\/\S+\.\S+/i.test(v)) return { ok: false, reason: "Paste the app's address as it opens (https), from its Play link." }
  const row = settings.find((s) => s.name === key);
  if (!row) {
    if (!v) return { ok: true, patches: [], creates: [], summary: [] };
    return { ok: true, patches: [], creates: [{ collection: "settings", record: { id: newId(), name: key, value: v } }], summary: ["Setting saved."] };
  }
  if ((row.value ?? "") === v) return { ok: true, patches: [], creates: [], summary: [] };
  return { ok: true, patches: [{ collection: "settings", id: row.id, set: { value: v || undefined }, prev: { value: row.value } }], creates: [], summary: [v ? "Setting saved." : "Setting cleared."] };
}

/** Emailed when there is an EO to email and the app can send mail; otherwise one admin decision. */
export const routeOf = (settings: Setting[], canMail: boolean): ApprovalRoute => (canMail && settingOf(settings, SETTING.eoEmail) ? "email" : "direct");

/** The EO as the directory knows them (for their name and title), by address. */
export const eoUser = (users: User[], eoEmail: string | undefined) =>
  eoEmail ? users.find((u) => u.email?.toLowerCase() === eoEmail.toLowerCase()) : undefined;

/** Who can be picked as the EO: people in the user list with an email address (the request goes to them by email),
 *  matching what's typed (name, title or address). The first `limit`, and how many more there are. */
export function eoChoices(users: User[], search: string, limit = 50): { shown: User[]; more: number } {
  const all = users.filter((u) => u.email && isEmail(u.email) && matchesSearch(search, [u.name, u.title, u.email]));
  return { shown: all.slice(0, limit), more: Math.max(0, all.length - limit) };
}

/* ------------------------------------------------------------------ the reference */

/** FNV-1a, for ids that aren't GUIDs (the sample's). */
const hash8 = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
};

/** The request's reference, as stored (HOCKEY-FY26-27-004). A request raised before references were stored uses
 *  "EXP-3F2A9C1B": short, stable, from the row id. Sending it stores it, so the flow can find the request by it. */
export function requestRef(e: Pick<Expense, "id"> & { reference?: string }): string {
  if (e.reference?.trim()) return e.reference.trim();
  const hex = e.id.toLowerCase();
  const head = /^[0-9a-f]{8}-/.test(hex) ? hex.slice(0, 8) : hash8(hex);
  return "EXP-" + head.toUpperCase();
}
/** The reference as the subject carries it. The flow reads what's inside the last [ ] of the subject. */
export const refTag = (e: Pick<Expense, "id"> & { reference?: string }) => `[${requestRef(e)}]`;

/** What the EO reply flow does with a subject, for tests and for anyone reading the flow: the text inside its last
 *  brackets (so "RE: [DEV] FOR APPROVAL - … [HOCKEY-FY26-27-004]" gives HOCKEY-FY26-27-004). */
export const subjectRef = (subject: string): string | undefined => {
  const open = subject.lastIndexOf("[");
  if (open < 0) return undefined;
  const ref = subject.slice(open + 1).split("]")[0].trim();
  return ref || undefined;
};

/* ------------------------------------------------------------------ step 2: the PM sends it to the EO */

export interface ForApprovalEmail { from: string; to: string; cc: string[]; subject: string; html: string }

/** The "FOR APPROVAL" email in the template's words, from the shared mailbox: the PM's note (if any) signed with
 *  their name, the request block, the classification. The PM is CC'd so the thread is in their Inbox too. */
export function forApprovalEmail(input: RecordInput & {
  eoEmail: string; note?: string; dev: boolean; inbox?: string; pm?: { name?: string; email?: string };
}): ForApprovalEmail {
  const { expense: e, project, eoEmail, note, dev, pm } = input;
  const block = requestBlock(input);
  const html = `<div style="${BODY}">`
    + (note?.trim() ? `<p>${para(note.trim())}</p>` : "")
    + (pm?.name?.trim() ? `<p>${esc(pm.name.trim())}</p>` : "")
    + requestHtml(block)
    + `<p style="color:#666;font-size:9pt">Classification: ${esc(CLASSIFICATION)} · Request ${esc(requestRef(e))}</p></div>`;
  const cc = pm?.email && isEmail(pm.email) && pm.email.toLowerCase() !== eoEmail.toLowerCase() ? [pm.email.trim()] : [];
  return { from: input.inbox ?? APPROVALS_INBOX, to: eoEmail, cc, subject: `${dev ? "[DEV] " : ""}FOR APPROVAL - ${project} - ${e.name} ${refTag(e)}`, html };
}

/** Sent: the request is Submitted from this moment. Only after the email went. The reference the email carried is
 *  stored (older requests had none), and a reply logged in an earlier round is cleared, so a resubmitted request waits
 *  for a new one. */
export function markSent(e: Expense, at: string): Changes {
  const send = approvalActions(e, "email").find((a) => a.key === "send");
  if (!send) return { ok: true, patches: [], creates: [], summary: [] };
  const set: Partial<Expense> = { ...send.set, sentToEoAt: at };
  const prev: Partial<Expense> = { status: e.status, step: e.step, sentToEoAt: e.sentToEoAt };
  if (!e.reference?.trim()) { set.reference = requestRef(e); prev.reference = e.reference; }
  if (e.eoReplyAt || e.eoReplyId || e.eoReplyText || e.eoReplyFrom) {
    Object.assign(set, { eoReplyAt: undefined, eoReplyId: undefined, eoReplyText: undefined, eoReplyFrom: undefined });
    Object.assign(prev, { eoReplyAt: e.eoReplyAt, eoReplyId: e.eoReplyId, eoReplyText: e.eoReplyText, eoReplyFrom: e.eoReplyFrom });
  }
  return { ok: true, patches: [{ collection: "expenses", id: e.id, set, prev }], creates: [], summary: [`${e.name} sent to the EO.`] };
}

/** Days the request has waited on the EO, and whether that is too long. A logged reply ends the wait. */
export const STALE_DAYS = 5;
export function waitingDays(e: Expense, today: ISODay): number | undefined {
  if (e.status !== ExpenseStatus.InReview || !e.sentToEoAt || e.eoReplyAt) return undefined;
  const from = Date.parse(edmontonDay(e.sentToEoAt) + "T12:00:00Z"), to = Date.parse(today + "T12:00:00Z");
  return Number.isNaN(from) || Number.isNaN(to) ? undefined : Math.max(0, Math.round((to - from) / 86_400_000));
}
export const isStale = (e: Expense, today: ISODay) => (waitingDays(e, today) ?? 0) >= STALE_DAYS;

/* ------------------------------------------------------------------ step 3: the EO's reply, as the flow logged it */

/** The reply the EO reply flow logged on a request that's Submitted: when, from whom, its own words, and a hint. */
export interface LoggedReply { at: string; from?: string; gist: string; hint?: "approved" | "declined" }

export function loggedReply(e: Expense): LoggedReply | undefined {
  if (e.status !== ExpenseStatus.InReview || !e.eoReplyAt) return undefined;
  const gist = replyGist(e.eoReplyText ?? "");
  return { at: e.eoReplyAt, from: e.eoReplyFrom, gist, hint: replyHint(gist) };
}

/** The reply's own words: its preview up to where the quoted chain starts. */
export function replyGist(preview: string, max = 240): string {
  const cut = preview.search(/(^|\s)(From:\s|-{2,}\s*Original Message|_{5,}|On .{6,80} wrote:|Sent from my )/i);
  const own = (cut >= 0 ? preview.slice(0, cut) : preview).replace(/\s+/g, " ").trim();
  return own.length > max ? own.slice(0, max - 1).trimEnd() + "…" : own;
}

/** A hint for the PM, never a decision: does the reply read as an approval or a refusal? */
export function replyHint(gist: string): "approved" | "declined" | undefined {
  const g = gist.toLowerCase();
  if (/\b(not approved|declined?|reject(ed)?|can'?t approve|cannot approve|do not approve|don'?t approve|denied)\b/.test(g)) return "declined";
  if (/\b(approved?|go ahead|ok to proceed|okay to proceed)\b/.test(g)) return "approved";
  return undefined;
}

/** A budget reference the reply gives, like VE27-03, to start the field with (the PM can change it). */
export function budgetRefIn(gist: string): string {
  return /\b[A-Z]{2,4}\d{2}-\d{2,3}\b/.exec(gist)?.[0] ?? "";
}

/* ------------------------------------------------------------------ step 4: the PM approves */

export interface EoDecision {
  eo?: User;
  /** Who is recording it (the signed-in PM). */
  recordedBy: string;
  /** This moment: the approval's time when no reply was logged (the EO approved some other way). */
  now: string;
  budgetReference?: string; note?: string;
}

/** The day a moment falls on in Edmonton, "YYYY-MM-DD". */
export function edmontonDay(iso: string): ISODay {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-CA", { timeZone: RECORD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
}

/** Record the EO's approval: the approver is the EO, and the moment is when their logged reply arrived (or now, when
 *  the EO approved outside the thread). Who recorded it is kept; the logged email stays on the request as the record. */
export function recordEoApproval(e: Expense, budget: Budget, d: EoDecision): Outcome {
  const action = approvalActions(e, "email").find((a) => a.key === "record");
  if (!action) return { ok: false, reason: "Only a request that's with the EO can be recorded as approved." };
  const at = e.eoReplyAt ?? d.now;
  const out = applyApproval(e, { ...action, key: "approve" }, budget, {
    today: edmontonDay(at), by: d.eo?.name ?? e.eoReplyFrom ?? "EO", byId: d.eo?.id, at,
    budgetReference: d.budgetReference, note: d.note
  });
  if (!out.ok) return out;
  const p = out.patches[0];
  Object.assign(p.set, { recordedBy: d.recordedBy });
  Object.assign(p.prev, { recordedBy: e.recordedBy });
  return out;
}

/** The saved email's download name: "EO approval - Hockey - Display cases - 2026-11-19.eml", plain characters. */
export function emlName(e: Expense, project: string): string {
  const day = e.eoReplyAt ? edmontonDay(e.eoReplyAt) : e.decisionDate ?? "";
  const base = `EO approval - ${project} - ${e.name}${day ? ` - ${day}` : ""}`;
  return base.replace(/[\\/:*?"<>|]+/g, "-").replace(/[^\x20-\x7E]+/g, "-").replace(/\s+/g, " ").trim() + ".eml";
}
