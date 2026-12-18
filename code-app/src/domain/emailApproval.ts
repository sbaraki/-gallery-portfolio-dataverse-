/** The emailed approval route (docs/app-strategy.md, "Spending approval: PM drafts the email, EO approves by email"):
 *  a member submits; the PM vets the request against the project budget and drafts the standard "FOR APPROVAL" email
 *  at the push of a button — the app downloads it as an .eml that opens in Outlook, addressed to the EO, and the PM
 *  sends it themselves. The EO's reply lands in the PM's mailbox; nothing is parsed. When the approval arrives, the
 *  When the approval arrives, the PM approves the request in the app and optionally attaches the EO's email
 *  (PDF). The requester is emailed the decision (approve or return) as the signed-in PM.
 *  Pure, unit-tested (tests/emailApproval.test.ts). */
import type { Me, Role } from "./access.ts";
import { ExpenseStatus } from "./choices.ts";
import {
  CLASSIFICATION, escapeHtml as esc, isEmail, paragraphHtml as para,
  BODY, requestBlock, requestHtml, type RecordInput
} from "./approvalRecord.ts";
import { openLink } from "./assignmentMail.ts";
import { matchesSearch } from "./list.ts";
import { applyApproval, approvalActions, type Budget } from "./project.ts";
import type { Changes, Outcome } from "./stageGate.ts";
import type { Expense, ISODay, Setting, User } from "./types.ts";

/* ------------------------------------------------------------------ settings */

/** Setting keys (muse_setting.muse_name). The intake-notice flow reads spending.pmEmail; keep the keys. */
export const SETTING = {
  eoEmail: "spending.eoEmail",
  /** Where intake notices go: the PM who triages new requests (the spending-intake-notice flow emails it). */
  pmEmail: "spending.pmEmail",
  appUrl: "notifications.appUrl",
  /** Customizer-only master switch for automatic in-app email notifications ("true" = on; unset/anything else = off). */
  emailEnabled: "notifications.emailEnabled"
} as const;

export const settingOf = (settings: Setting[], key: string) => settings.find((s) => s.name === key)?.value?.trim() || undefined;

/** Automatic in-app email notifications (assignment notices & spending decision emails) are OFF by default
 *  until a Customizer explicitly turns them on in Settings -> Notifications. */
export const emailNotificationsEnabled = (settings: Setting[]): boolean =>
  settingOf(settings, SETTING.emailEnabled) === "true";

const normId = (id?: string) => id?.trim().replace(/^\{|\}$/g, "").toLowerCase();

/** Only the designated PM (and always a Customizer or Admin) sees the PM triage queue and can send EO emails or record EO
 *  decisions. Members never see it; if another Admin is ever added, spending.pmEmail keeps EO triage to the one PM. */
export function isSpendingPm(role: Role, settings: Setting[], me: Me, users: User[]): boolean {
  if (role !== "customizer" && role !== "admin") return false;
  const pmEmail = settingOf(settings, SETTING.pmEmail);
  if (!pmEmail || !users.length) return true;
  const myId = normId(me.id);
  const mine = (myId ? users.find((u) => normId(u.id) === myId) : undefined)
    ?? (me.name ? users.find((u) => u.name.trim().toLowerCase() === me.name!.trim().toLowerCase()) : undefined);
  return !!mine?.email && mine.email.trim().toLowerCase() === pmEmail.toLowerCase();
}

/** Set, change or clear a setting. An email setting must be one address; the app's address must be https. */
export function saveSetting(settings: Setting[], key: string, value: string, newId: () => string): Outcome {
  const v = value.trim();
  if ((key === SETTING.eoEmail || key === SETTING.pmEmail) && v && !isEmail(v)) return { ok: false, reason: "Enter one email address, like name@gov.ab.ca." };
  if (key === SETTING.appUrl && v && !/^https:\/\/\S+\.\S+/i.test(v)) return { ok: false, reason: "Paste the app's address as it opens (https), from its Play link." }
  const row = settings.find((s) => s.name === key);
  if (!row) {
    if (!v) return { ok: true, patches: [], creates: [], summary: [] };
    return { ok: true, patches: [], creates: [{ collection: "settings", record: { id: newId(), name: key, value: v } }], summary: ["Setting saved."] };
  }
  if ((row.value ?? "") === v) return { ok: true, patches: [], creates: [], summary: [] };
  return { ok: true, patches: [{ collection: "settings", id: row.id, set: { value: v || undefined }, prev: { value: row.value } }], creates: [], summary: [v ? "Setting saved." : "Setting cleared."] };
}

/** The EO as the directory knows them (for their name and title), by address. */
export const eoUser = (users: User[], eoEmail: string | undefined) =>
  eoEmail ? users.find((u) => u.email?.toLowerCase() === eoEmail.toLowerCase()) : undefined;

/** Who can be picked as the EO: people in the user list with an email address (the draft is addressed to them),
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
 *  "EXP-3F2A9C1B": short, stable, from the row id. Drafting stores it, so the email and the request say the same. */
export function requestRef(e: Pick<Expense, "id"> & { reference?: string }): string {
  if (e.reference?.trim()) return e.reference.trim();
  const hex = e.id.toLowerCase();
  const head = /^[0-9a-f]{8}-/.test(hex) ? hex.slice(0, 8) : hash8(hex);
  return "EXP-" + head.toUpperCase();
}
/** The reference as the subject carries it, so the EO's reply can be filed against the request. */
export const refTag = (e: Pick<Expense, "id"> & { reference?: string }) => `[${requestRef(e)}]`;

/* ------------------------------------------------------------------ step 2: the PM drafts the email and sends it */

export interface ForApprovalEmail {
  /** The signed-in PM, as the draft's From: the email goes out in their own words and their own mailbox. */
  from: { name: string; email?: string };
  to: string;
  subject: string;
  html: string;
  /** The same message as plain text, for the .eml's alternative part. */
  text: string;
}

/** The request block as plain text, for the .eml's alternative part. */
const requestText = (b: ReturnType<typeof requestBlock>): string =>
  [b.intro, "", ...b.lines.map((l) => `${l.label}: ${l.value}`), ...(b.submitted ? ["", b.submitted] : [])].join("\n");

/** The "FOR APPROVAL" email in the template's words, as a draft: the PM's note (if any) signed with their name, the
 *  request block, the classification. Nothing is sent by the app — the PM reviews the draft and sends it. */
export function forApprovalEmail(input: RecordInput & {
  eoEmail: string; note?: string; dev: boolean; pm?: { name?: string; email?: string };
}): ForApprovalEmail {
  const { expense: e, project, eoEmail, note, dev, pm = {} } = input;
  const block = requestBlock(input);
  const html = `<div style="${BODY}">`
    + (note?.trim() ? `<p>${para(note.trim())}</p>` : "")
    + (pm.name?.trim() ? `<p>${esc(pm.name.trim())}</p>` : "")
    + requestHtml(block)
    + `<p style="color:#666;font-size:9pt">Classification: ${esc(CLASSIFICATION)}</p></div>`;
  const text = [
    ...(note?.trim() ? [note.trim(), ""] : []),
    ...(pm.name?.trim() ? [pm.name.trim(), ""] : []),
    requestText(block),
    "",
    `Classification: ${CLASSIFICATION}`
  ].join("\n");
  return { from: { name: pm.name ?? "", email: pm.email }, to: eoEmail, subject: `${dev ? "[DEV] " : ""}FOR APPROVAL - ${project} - ${e.name}`, html, text };
}

/** The base64 of bytes, folded the way MIME likes it (76 columns). */
const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/(.{76})/g, "$1\r\n ");
};

/** The draft as an .eml: one message with a plain-text and an HTML part, so it opens in Outlook with its formatting
 *  intact, addressed to the EO, ready for the PM to send. */
export function emlOf(m: ForApprovalEmail): Uint8Array {
  const oneLine = (s: string) => s.replace(/\r?\n/g, " ");
  const from = oneLine(m.from.email ? `${m.from.name || m.from.email} <${m.from.email}>` : m.from.name);
  const heads = [
    `From: ${from}`,
    `To: ${oneLine(m.to)}`,
    `Subject: ${oneLine(m.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@exhibitions.roadmap>`,
    "MIME-Version: 1.0",
    'Content-Type: multipart/alternative; boundary="gp-draft"'
  ].join("\r\n");
  const part = (type: string, body: string) =>
    `--gp-draft\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(new TextEncoder().encode(body))}\r\n`;
  return new TextEncoder().encode(heads + "\r\n" + part("text/plain", m.text) + part("text/html", m.html) + "--gp-draft--\r\n");
}

/** The draft's download name: "FOR APPROVAL - Hockey - Display cases.eml", plain characters. */
export function draftName(e: Expense, project: string): string {
  return `FOR APPROVAL - ${project} - ${e.name}`
    .replace(/[\\/:*?"<>|]+/g, "-").replace(/[^\x20-\x7E]+/g, "-").replace(/\s+/g, " ").trim() + ".eml";
}

/** Sent (or drafted) to the EO: the request is With EO from this moment, and the reference the email carried is
 *  stored (older requests had none). Also works when following up on a request already With EO (refreshes sentToEoAt). */
export function markDrafted(e: Expense, at: string): Changes {
  if (e.status !== ExpenseStatus.Submitted && e.status !== ExpenseStatus.InReview) {
    return { ok: true, patches: [], creates: [], summary: [] };
  }
  const set: Partial<Expense> = { status: ExpenseStatus.InReview, step: 1, sentToEoAt: at };
  const prev: Partial<Expense> = { status: e.status, step: e.step, sentToEoAt: e.sentToEoAt };
  if (!e.reference?.trim()) { set.reference = requestRef(e); prev.reference = e.reference; }
  return { ok: true, patches: [{ collection: "expenses", id: e.id, set, prev }], creates: [], summary: [`${e.name}: sent to EO.`] };
}

/** Pull a With EO request back to PM triage (Submitted) without returning it to the requester or emailing them —
 *  for when the PM downloaded the .eml draft, spotted a fix, and hasn't sent it (or wants to re-draft). */
export function recallDraft(e: Expense): Outcome {
  if (e.status !== ExpenseStatus.InReview) return { ok: false, reason: "Only a request with the EO can be pulled back to triage." };
  const set: Partial<Expense> = { status: ExpenseStatus.Submitted, step: 1, sentToEoAt: undefined };
  const prev: Partial<Expense> = { status: e.status, step: e.step, sentToEoAt: e.sentToEoAt };
  return { ok: true, patches: [{ collection: "expenses", id: e.id, set, prev }], creates: [], summary: [`${e.name}: pulled back to triage.`] };
}

/** Days the request has been with the EO, and whether that is too long (the PM chases it in their own mailbox). */
export const STALE_DAYS = 5;
export function waitingDays(e: Expense, today: ISODay): number | undefined {
  if (e.status !== ExpenseStatus.InReview || !e.sentToEoAt) return undefined;
  const from = Date.parse(edmontonDay(e.sentToEoAt) + "T12:00:00Z"), to = Date.parse(today + "T12:00:00Z");
  return Number.isNaN(from) || Number.isNaN(to) ? undefined : Math.max(0, Math.round((to - from) / 86_400_000));
}
export const isStale = (e: Expense, today: ISODay) => (waitingDays(e, today) ?? 0) >= STALE_DAYS;

/* ------------------------------------------------------------------ step 4: the PM approves, attaching the EO's email */

export interface EoDecision {
  eo?: User;
  /** Who is recording it (the signed-in PM). */
  recordedBy: string;
  /** This moment: the approval's time. */
  now: string;
  /** Optional explicit approval date (YYYY-MM-DD) when the EO replied earlier; defaults to today in Edmonton. */
  approvedDate?: ISODay;
  /** The EO's approval (their emailed PDF), saved on the request. */
  approvalFileName?: string;
  budgetReference?: string; note?: string;
}

/** The day a moment falls on in Edmonton, "YYYY-MM-DD". */
export function edmontonDay(iso: string): ISODay {
  const trimmed = iso.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed.slice(0, 10);
  return d.toLocaleDateString("en-CA", { timeZone: "America/Edmonton", year: "numeric", month: "2-digit", day: "2-digit" });
}

/** Record the EO's approval: the approver is the EO, the date defaults to today (or the EO's reply date), and any
 *  attached approval email is saved on the request as the record. Who recorded it is kept for audit. */
export function recordEoApproval(e: Expense, budget: Budget, d: EoDecision): Outcome {
  const action = approvalActions(e).find((a) => a.key === "approve");
  if (!action) return { ok: false, reason: "Send the request to the EO first — only a request with the EO can be recorded as approved." };
  const out = applyApproval(e, { ...action, key: "approve" }, budget, {
    today: d.approvedDate?.trim() || edmontonDay(d.now), by: d.eo?.name ?? "EO", byId: d.eo?.id, at: d.now,
    budgetReference: d.budgetReference, note: d.note
  });
  if (!out.ok) return out;
  const p = out.patches[0];
  Object.assign(p.set, { recordedBy: d.recordedBy, ...(d.approvalFileName ? { approvalFileName: d.approvalFileName } : {}) });
  Object.assign(p.prev, { recordedBy: e.recordedBy, approvalFileName: e.approvalFileName });
  return out;
}

/** Attach or replace the EO's approval email on an already-approved request. */
export function attachApprovalFile(e: Expense, fileName: string): Outcome {
  if (e.status !== ExpenseStatus.Approved) return { ok: false, reason: "Approve the request before attaching the EO's email." };
  const clean = fileName.trim();
  if (!clean) return { ok: false, reason: "Choose a file to attach." };
  return {
    ok: true,
    patches: [{ collection: "expenses", id: e.id, set: { approvalFileName: clean }, prev: { approvalFileName: e.approvalFileName } }],
    creates: [],
    summary: [`${e.name}: EO approval attached.`]
  };
}

/** Return a request to its requester, with the reason why. The requester is emailed the decision. */
export function returnRequest(e: Expense, budget: Budget, d: { by: string; at: string; note?: string }): Outcome {
  const action = approvalActions(e).find((a) => a.key === "return");
  if (!action) return { ok: false, reason: "Only a waiting request can be returned." };
  const out = applyApproval(e, action, budget);
  if (!out.ok) return out;
  const p = out.patches[0];
  Object.assign(p.set, { decisionDate: edmontonDay(d.at), decisionBy: d.by, ...(d.note?.trim() ? { decisionNote: d.note.trim() } : {}) });
  Object.assign(p.prev, { decisionDate: e.decisionDate, decisionBy: e.decisionBy, decisionNote: e.decisionNote });
  return out;
}

/* ------------------------------------------------------------------ the requester's decision email */

export interface DecisionNotice { to: string; subject: string; html: string }

const cad = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });

/** The decision emailed to the requester as the signed-in PM, the moment it's made: what was decided, the request,
 *  any note, and where to look next. Pure: the caller resolves the address and sends it (live) or logs it (sample). */
const BLUE = "#0f6cbd";
const GREY = "#616161";

export function decisionNotice(e: Expense, project: string, requester: { name: string; email?: string } | undefined, d: { approved: boolean; by: string; note?: string; budgetReference?: string; appUrl?: string }): DecisionNotice | undefined {
  if (!requester?.email || !isEmail(requester.email)) return undefined;
  const subject = `${d.approved ? "Approved" : "Returned"}: ${project} \u00b7 ${e.name}`;
  const amount = cad(e.amount ?? 0);
  const first = esc((requester.name || "Hello").trim().split(/\s+/)[0]);
  const by = d.by.trim();
  const note = d.note?.trim();
  const statusLabel = d.approved ? "Approved" : "Returned";
  const pillStyle = d.approved
    ? "color:#166534;background:#dcfce7"
    : "color:#b91c1c;background:#fdecec";
  const preheader = [
    `${statusLabel}: ${e.name}`,
    project,
    amount,
    d.approved && d.budgetReference ? `Budget ref ${d.budgetReference}` : undefined
  ].filter(Boolean).join(" · ");

  const rows: [string, string][] = [
    ["Exhibition", `<strong>${esc(project)}</strong>`],
    ["Amount", `<strong>${esc(amount)}</strong>`]
  ];
  if (d.approved && d.budgetReference) rows.push(["Budget ref", esc(d.budgetReference)]);
  if (e.vendor) rows.push(["Vendor", esc(e.vendor)]);
  if (e.reference) rows.push(["Reference", esc(e.reference)]);

  const metaTable = `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:9.5pt">`
    + rows.map(([k, v]) =>
      `<tr><td style="width:92px;padding:3px 8px 3px 0;color:${GREY};vertical-align:top">${k}</td><td style="padding:3px 0;color:#111827">${v}</td></tr>`
    ).join("")
    + `</table>`;

  const noteBlock = note
    ? `<div style="margin:10px 0 0;padding-top:10px;border-top:1px solid #eef1f5;font-size:9.5pt;color:#374151">${para(note)}</div>`
    : "";

  const card = `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:18px 0 0;border:1px solid #d5dbe3;background:#ffffff">`
    + `<tr><td style="padding:14px 16px 12px;background:#f8f9fb;border-bottom:1px solid #e6eaf0">`
    + `<div style="margin:0 0 6px"><span style="display:inline-block;padding:2px 8px;border-radius:10px;font-size:8.5pt;font-weight:600;${pillStyle};white-space:nowrap">${statusLabel}</span></div>`
    + `<div style="font-size:12pt;font-weight:600;color:#111827">${esc(e.name)}</div>`
    + `</td></tr>`
    + `<tr><td style="padding:12px 16px">${metaTable}${noteBlock}</td></tr>`
    + `</table>`;

  const nextStep = d.approved
    ? "Log expenses against it as they're incurred."
    : "Review the note above, then edit and resubmit when ready.";

  const url = d.appUrl
    ? openLink(d.appUrl, `#/?work=1&project=${encodeURIComponent(e.projectId)}&tab=spending&item=${encodeURIComponent(e.id)}`)
    : undefined;
  const action = url
    ? `<p style="margin:18px 0 0"><a href="${esc(url)}" style="display:inline-block;background:${BLUE};color:#ffffff;text-decoration:none;font-weight:600;font-size:10pt;padding:9px 20px;border-radius:4px">Open request</a></p>`
    : "";

  const html = `<div style="${BODY};line-height:1.45;max-width:600px;margin:0 auto">`
    + `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(preheader)}</div>`
    + `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;border-bottom:1px solid #d5dbe3">`
    + `<tr><td style="padding:0 0 10px;font-size:13pt;font-weight:600;color:#111827">Exhibitions Roadmap</td></tr>`
    + `</table>`
    + `<p style="margin:20px 0 0">Hi ${first},</p>`
    + `<p style="margin:10px 0 0">${esc(by)} ${d.approved ? "approved" : "returned"} your spending request.</p>`
    + card
    + `<p style="margin:16px 0 0;color:#374151">${nextStep}</p>`
    + action
    + `</div>`;
  return { to: requester.email, subject, html };
}
