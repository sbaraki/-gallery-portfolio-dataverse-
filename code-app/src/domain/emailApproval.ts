/** The emailed approval route (docs/app-strategy.md, "Spending approval: PM vets, EO approves by email"):
 *  a member submits, the PM vets it and emails the EO ("FOR APPROVAL", sent as the PM, CC the shared mailbox), the EO
 *  replies in Outlook, the app finds the reply in the PM's mailbox, the PM records the approval, and the reply itself
 *  (exported .eml, with the chain quoted below it) becomes the record, as a PDF for the spender's SAP Concur claim.
 *  Pure, unit-tested (tests/emailApproval.test.ts). */
import { ExpenseStatus } from "./choices.ts";
import { bodyText, RULE, type ParsedEmail } from "./eml.ts";
import {
  APPROVALS_INBOX, CLASSIFICATION, RECORD_TIME_ZONE, escapeHtml as esc, isEmail, paragraphHtml as para,
  requestBlock, requestHtml, type RecordInput, type RecordLine, type RequestBlock
} from "./approvalRecord.ts";
import { matchesSearch } from "./list.ts";
import { applyApproval, approvalActions, type ApprovalRoute, type Budget } from "./project.ts";
import type { Changes, Outcome } from "./stageGate.ts";
import type { Expense, ISODay, Setting, User } from "./types.ts";

/* ------------------------------------------------------------------ settings */

/** Setting keys (muse_setting.muse_name). */
export const SETTING = { eoEmail: "spending.eoEmail" } as const;

export const settingOf = (settings: Setting[], key: string) => settings.find((s) => s.name === key)?.value?.trim() || undefined;

/** Set, change or clear a setting. The EO's address must be one address. */
export function saveSetting(settings: Setting[], key: string, value: string, newId: () => string): Outcome {
  const v = value.trim();
  if (key === SETTING.eoEmail && v && !isEmail(v)) return { ok: false, reason: "Enter one email address, like name@gov.ab.ca." };
  const row = settings.find((s) => s.name === key);
  if (!row) {
    if (!v) return { ok: true, patches: [], creates: [], summary: [] };
    return { ok: true, patches: [], creates: [{ collection: "settings", record: { id: newId(), name: key, value: v } }], summary: ["Setting saved."] };
  }
  if ((row.value ?? "") === v) return { ok: true, patches: [], creates: [], summary: [] };
  return { ok: true, patches: [{ collection: "settings", id: row.id, set: { value: v || undefined }, prev: { value: row.value } }], creates: [], summary: [v ? "Setting saved." : "Setting cleared."] };
}

/** Emailed when there is an EO to email and the app can send and read mail; otherwise one admin decision. */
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
 *  "EXP-3F2A9C1B": short, stable, from the row id, so its emails already sent still match. */
export function requestRef(e: Pick<Expense, "id"> & { reference?: string }): string {
  if (e.reference?.trim()) return e.reference.trim();
  const hex = e.id.toLowerCase();
  const head = /^[0-9a-f]{8}-/.test(hex) ? hex.slice(0, 8) : hash8(hex);
  return "EXP-" + head.toUpperCase();
}
export const refTag = (e: Pick<Expense, "id"> & { reference?: string }) => `[${requestRef(e)}]`;

/* ------------------------------------------------------------------ step 2: the PM sends it to the EO */

export interface ForApprovalEmail { to: string; cc: string[]; subject: string; html: string }

/** The "FOR APPROVAL" email in the template's words: the PM's note (if any), the request block, the classification.
 *  The reference rides in the subject so the EO's reply can be found. */
export function forApprovalEmail(input: RecordInput & { eoEmail: string; note?: string; dev: boolean; inbox?: string }): ForApprovalEmail {
  const { expense: e, project, eoEmail, note, dev } = input;
  const block = requestBlock(input);
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:11pt">`
    + (note?.trim() ? `<p>${para(note.trim())}</p>` : "")
    + requestHtml(block)
    + `<p style="color:#666;font-size:9pt">Classification: ${esc(CLASSIFICATION)} · Request ${esc(requestRef(e))}</p></div>`;
  return { to: eoEmail, cc: [input.inbox ?? APPROVALS_INBOX], subject: `${dev ? "[DEV] " : ""}FOR APPROVAL - ${project} - ${e.name} ${refTag(e)}`, html };
}

/** Sent: the request is With EO from this moment. Only after the email went. */
export function markSent(e: Expense, at: string): Changes {
  const send = approvalActions(e, "email").find((a) => a.key === "send");
  if (!send) return { ok: true, patches: [], creates: [], summary: [] };
  const set = { ...send.set, sentToEoAt: at };
  return { ok: true, patches: [{ collection: "expenses", id: e.id, set, prev: { status: e.status, step: e.step, sentToEoAt: e.sentToEoAt } }], creates: [], summary: [`${e.name} sent to the EO.`] };
}

/** Days the request has waited on the EO, and whether that is too long. */
export const STALE_DAYS = 5;
export function waitingDays(e: Expense, today: ISODay): number | undefined {
  if (e.status !== ExpenseStatus.InReview || !e.sentToEoAt) return undefined;
  const from = Date.parse(edmontonDay(e.sentToEoAt) + "T12:00:00Z"), to = Date.parse(today + "T12:00:00Z");
  return Number.isNaN(from) || Number.isNaN(to) ? undefined : Math.max(0, Math.round((to - from) / 86_400_000));
}
export const isStale = (e: Expense, today: ISODay) => (waitingDays(e, today) ?? 0) >= STALE_DAYS;

/* ------------------------------------------------------------------ step 4: finding the EO's reply */

/** A message as a mailbox search returns it. `from` is an address. */
export interface MailSummary { id: string; from: string; fromName?: string; subject: string; receivedAt: string; preview: string }

/** "Michael Thome <m.thome@x.ca>" or "m.thome@x.ca" -> "m.thome@x.ca" */
export const addressOf = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();

/** Allow for clocks: a reply can't be older than the request it answers, give or take a minute. */
const after = (m: MailSummary, sentAt?: string) => !sentAt || Date.parse(m.receivedAt) >= Date.parse(sentAt) - 60_000;

/** Mail from the EO since the request was sent, newest first: the candidates "Pick the reply" offers. */
export function eoMessages(msgs: MailSummary[], { eoEmail, sentAt }: { eoEmail: string; sentAt?: string }): MailSummary[] {
  const eo = eoEmail.toLowerCase();
  return msgs.filter((m) => addressOf(m.from) === eo && after(m, sentAt))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

/** The EO's replies to this request: from the EO, after the send, carrying the reference. Newest first. */
export function matchReplies(msgs: MailSummary[], { ref, eoEmail, sentAt }: { ref: string; eoEmail: string; sentAt?: string }): MailSummary[] {
  // The reference whole, not as the start of a longer one (…-004 must not match …-0041).
  const r = new RegExp(ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![0-9A-Za-z])", "i");
  return eoMessages(msgs, { eoEmail, sentAt }).filter((m) => r.test(m.subject));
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

/* ------------------------------------------------------------------ step 5: the PM records it */

export interface EoDecision {
  reply: MailSummary;
  eo?: User;
  /** Who is recording it (the signed-in PM). */
  recordedBy: string;
  budgetReference?: string; note?: string;
}

/** The day a moment falls on in Edmonton, "YYYY-MM-DD". */
export function edmontonDay(iso: string): ISODay {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-CA", { timeZone: RECORD_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
}

/** Record the EO's emailed approval: the approver is the EO and the moment is when their reply arrived; who recorded
 *  it and which email it came from are kept, so the record always points to one real message. */
export function recordEoApproval(e: Expense, budget: Budget, d: EoDecision): Outcome {
  const action = approvalActions(e, "email").find((a) => a.key === "record");
  if (!action) return { ok: false, reason: "Only a request that's with the EO can be recorded as approved." };
  if (!d.reply.id) return { ok: false, reason: "Choose the EO's reply first." };
  const out = applyApproval(e, { ...action, key: "approve" }, budget, {
    today: edmontonDay(d.reply.receivedAt), by: d.eo?.name ?? d.reply.fromName ?? d.reply.from, byId: d.eo?.id, at: d.reply.receivedAt,
    budgetReference: d.budgetReference, note: d.note
  });
  if (!out.ok) return out;
  const p = out.patches[0];
  Object.assign(p.set, { eoReplyId: d.reply.id, recordedBy: d.recordedBy });
  Object.assign(p.prev, { eoReplyId: e.eoReplyId, recordedBy: e.recordedBy });
  return out;
}

/* ------------------------------------------------------------------ step 6: the record is the real chain */

export interface ChainRecord {
  ref: string;
  /** The mailbox owner's name, printed at the top as Outlook does. */
  mailbox: string;
  /** From, Sent, To, Cc, Subject. */
  headers: RecordLine[];
  /** The reply as its reader sees it, quoted chain included. RULE lines mark the dividers. */
  body: string;
  /** The request as it was sent, when the reply doesn't quote it. */
  appended?: { heading: string; block: RequestBlock };
  /** "APPROVED - <Project> - <Title> [EXP-…]" */
  subject: string;
  fileName: string; emlName: string;
  classification: string;
}

/** "Thursday, November 19, 2026 1:46 PM", Outlook's print style, in Edmonton time. */
export function outlookMoment(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = d.toLocaleDateString("en-US", { timeZone: RECORD_TIME_ZONE, weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const time = d.toLocaleTimeString("en-US", { timeZone: RECORD_TIME_ZONE, hour: "numeric", minute: "2-digit" });
  return `${day} ${time}`;
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();

/** The record of an emailed approval, from the exported reply. */
export function buildChainRecord(input: RecordInput & { email: ParsedEmail; mailbox: string }): ChainRecord {
  const { expense: e, project, email } = input;
  const ref = requestRef(e);
  const body = bodyText(email);
  const sent = email.sentAt ?? e.approvedOn;
  const headers: RecordLine[] = [
    { label: "From", value: email.from },
    { label: "Sent", value: sent ? outlookMoment(sent) : email.headers.date ?? "" },
    { label: "To", value: email.to },
    ...(email.cc ? [{ label: "Cc", value: email.cc }] : []),
    { label: "Subject", value: email.subject }
  ];
  const quoted = body.includes(ref) || /Requesting EO approval/i.test(body);
  const day = (e.approvedOn ? edmontonDay(e.approvedOn) : e.decisionDate) ?? "";
  const base = safe(`Approval – ${project} – ${e.name}${day ? ` – ${day}` : ""}`);
  return {
    ref, mailbox: input.mailbox, headers, body,
    ...(quoted ? {} : { appended: { heading: `The request as sent${e.sentToEoAt ? ` on ${outlookMoment(e.sentToEoAt)}` : ""}`, block: requestBlock(input) } }),
    subject: `APPROVED - ${project} - ${e.name} ${refTag(e)}`,
    fileName: base + ".pdf", emlName: base + ".eml",
    classification: CLASSIFICATION
  };
}

/** The body split for drawing: header-like lines inside the chain ("From: …") keep their label apart. */
export function chainLines(body: string): ({ kind: "rule" } | { kind: "field"; label: string; value: string } | { kind: "text"; text: string })[] {
  return body.split("\n").map((l) => {
    if (l === RULE) return { kind: "rule" as const };
    const m = /^(From|Sent|Date|To|Cc|Subject):\s*(.*)$/.exec(l);
    return m ? { kind: "field" as const, label: m[1], value: m[2] } : { kind: "text" as const, text: l };
  });
}

/* ------------------------------------------------------------------ step 6b: the record to the spender */

/** Who gets the record: the spend owner (by directory id, then by name). */
export function spenderEmail(e: Expense, users: User[]): string | undefined {
  const byId = e.ownerId ? users.find((u) => u.id === e.ownerId) : undefined;
  const byName = !byId && e.assignee ? users.find((u) => u.name.toLowerCase() === e.assignee!.trim().toLowerCase()) : undefined;
  return (byId ?? byName)?.email;
}

/** The email that carries the PDF to the spender (CC the shared mailbox). */
export function spenderEmailHtml(r: ChainRecord, e: Expense): string {
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:11pt">`
    + `<p>The EO approved <b>${esc(e.name)}</b>${e.decisionBy ? ` (${esc(e.decisionBy)}` + (e.approvedOn ? `, ${esc(outlookMoment(e.approvedOn))})` : ")") : ""}.</p>`
    + `<p>The approval record is attached: the EO's email with the request below it. Attach it to your SAP Concur claim.</p>`
    + `<p style="color:#666;font-size:9pt">Classification: ${esc(r.classification)} · Request ${esc(r.ref)}${e.recordedBy ? ` · Recorded by ${esc(e.recordedBy)}` : ""}</p></div>`;
}
