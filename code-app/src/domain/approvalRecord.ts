/** The approval record: the paper trail of one approved spending request, laid out as the museum's approval
 *  email thread (the requester's "FOR APPROVAL" email and the EO's reply). The PDF and the approval email are
 *  both drawn from this one structure, so they can't say different things. Pure (tests/approvalRecord.test.ts). */
import { ApprovalRecordStatus, BUDGET_LINE_LABEL, ExpenseStatus, PAYMENT_METHOD_LABEL } from "./choices.ts";
import type { Expense, User } from "./types.ts";
import { fiscalLabel, isFiscalYear } from "./dates.ts";
import { fundsLabel } from "./project.ts";
import { BRAND } from "./brand.ts";

/** Record and email body: Segoe UI in the org's Process Black. Exported so the approval-route email matches. */
export const BODY = `font-family:Segoe UI,Arial,sans-serif;font-size:11pt;color:${BRAND.black}`;

export const CLASSIFICATION = "Protected A";
/** The museum's time zone: approval times read as Edmonton time wherever the record is opened. */
export const RECORD_TIME_ZONE = "America/Edmonton";

export interface RecordLine { label: string; value: string }

export interface ApprovalRecord {
  recordId: string;
  project: string;
  /** "APPROVED - <Project> - <Title>" */
  subject: string;
  /** "Approval – <project> – <title> – <date>.pdf", safe as a file name. */
  fileName: string;
  approval: {
    by: string; title?: string;
    /** "Nov 19, 2026, 1:46 PM" (Edmonton), or the day alone for approvals made before times were kept. */
    when: string;
    budgetReference?: string; note?: string;
    cc: string[];
  };
  request: {
    /** "Requesting EO approval to spend up to $600 in support of Hockey: Faster Than Ever." */
    intro: string;
    /** TITLE … CATEGORY, in the template's order and words. */
    lines: RecordLine[];
    /** "Submitted by Krystal Newcombe on Nov 18, 2026", or as much of it as is known. */
    submitted?: string;
  };
  classification: string;
}

const cad = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });

/** A moment as the record shows it: "Nov 19, 2026, 1:46 PM" in Edmonton time. */
export function recordMoment(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", { timeZone: RECORD_TIME_ZONE, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A day as the record shows it: "Nov 19, 2026". */
export function recordDay(day: string): string {
  const d = new Date(day.slice(0, 10) + "T12:00:00Z");
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

/** File names can't hold \ / : * ? " < > |. */
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();

export interface RecordInput {
  expense: Expense;
  project: string;
  /** The directory, to name the approver (with their job title) and the submitter. */
  users: User[];
  /** When the request was first submitted (the row's created date), if known. */
  submittedOn?: string;
}

/** Can this request have a record? Only approved requests do; returns don't. */
export const hasRecord = (e: Expense) => e.status === ExpenseStatus.Approved;

export type RequestBlock = ApprovalRecord["request"];

/** The request as the template lays it out: the intro, TITLE … CATEGORY, and who submitted it. The "FOR APPROVAL"
 *  email, the approval email and the PDF all use this one block. */
export function requestBlock({ expense: e, project, users, submittedOn }: RecordInput): RequestBlock {
  const byId = (id?: string) => (id ? users.find((u) => u.id === id) : undefined);
  const submitter = byId(e.requestedById);
  const amount = cad(e.amount ?? 0);
  const lines: RecordLine[] = [
    { label: "TITLE", value: e.name },
    { label: "TOTAL COST", value: amount },
    { label: "PAYMENT METHOD", value: e.paymentMethod !== undefined ? PAYMENT_METHOD_LABEL[e.paymentMethod] ?? "Other" : "Not recorded" },
    { label: "SOURCE OF FUNDS", value: fundsLabel(e.sourceOfFunds) ?? "To be confirmed" },
    // The fiscal year it's budgeted in, when the request records one (requests raised before it was kept leave it out).
    ...(isFiscalYear(e.fiscalYear) ? [{ label: "FISCAL YEAR", value: fiscalLabel(e.fiscalYear) }] : []),
    { label: "RATIONALE", value: e.justification || "Not recorded" },
    { label: "OWNER", value: e.assignee || byId(e.ownerId)?.name || "Not recorded" },
    { label: "CATEGORY", value: e.budgetLine !== undefined ? BUDGET_LINE_LABEL[e.budgetLine] ?? "Other" : "Not recorded" }
  ];
  const submitted = submitter || submittedOn
    ? `Submitted${submitter ? ` by ${submitter.name}` : ""}${submittedOn ? ` on ${recordDay(submittedOn)}` : ""}`
    : undefined;
  return { intro: `Requesting EO approval to spend up to ${amount} in support of ${project}.`, lines, submitted };
}

export function buildApprovalRecord(input: RecordInput): ApprovalRecord {
  const { expense: e, project, users } = input;
  if (!hasRecord(e)) throw new Error("Only approved requests have an approval record.");
  const approver = e.approvedById ? users.find((u) => u.id === e.approvedById) : undefined;
  const when = e.approvedOn ? recordMoment(e.approvedOn) : e.decisionDate ? recordDay(e.decisionDate) : "Date not recorded";
  const day = (e.approvedOn ?? e.decisionDate ?? "").slice(0, 10);
  return {
    recordId: e.id,
    project,
    subject: `APPROVED - ${project} - ${e.name}`,
    fileName: safe(`Approval – ${project} – ${e.name}${day ? ` – ${day}` : ""}`) + ".pdf",
    approval: {
      by: approver?.name ?? e.decisionBy ?? "Not recorded",
      title: approver?.title,
      when,
      budgetReference: e.budgetReference,
      note: e.decisionNote,
      cc: (e.approvalCc ?? "").split(";").map((s) => s.trim()).filter(Boolean)
    },
    request: requestBlock(input),
    classification: CLASSIFICATION
  };
}

/** The record as plain text, top to bottom: the approval block, a divider, then the request. Used for the email
 *  body's text part and to test that nothing is lost between the record and what people read. */
export function recordText(r: ApprovalRecord): string {
  const a = r.approval;
  const top = [
    "Approved.",
    `${a.by}${a.title ? `, ${a.title}` : ""}`,
    a.when,
    ...(a.budgetReference ? [`Budget reference: ${a.budgetReference}`] : []),
    ...(a.note ? ["", a.note] : []),
    ...(a.cc.length ? ["", `CC: ${a.cc.join("; ")}`] : [])
  ];
  const req = [r.request.intro, "", ...r.request.lines.map((l) => `${l.label}: ${l.value}`), ...(r.request.submitted ? ["", r.request.submitted] : [])];
  return [...top, "", "―――――――――――――――――――――", "", ...req, "", `Classification: ${r.classification}`].join("\n");
}

/* ------------------------------------------------------------- the email and the steps after approval */

/** Where approval records go. The same shared mailbox for DEV and PROD (docs/backlog.md); DEV subjects say [DEV]. */
export const APPROVALS_INBOX = "ExhibitionsRoadmap@gov.ab.ca";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const para = (s: string) => esc(s).replace(/\n/g, "<br>");

export const emailSubject = (r: ApprovalRecord, dev: boolean) => (dev ? "[DEV] " : "") + r.subject;

/** The approval email: the approval block, then the request quoted below a rule, as the template lays it out. */
export function emailHtml(r: ApprovalRecord): string {
  const a = r.approval;
  const red = `style="color:${BRAND.red};font-weight:bold"`;
  const top = [
    "<p><b>Approved.</b></p>",
    `<p>${esc(a.by)}${a.title ? `, ${esc(a.title)}` : ""}<br>${esc(a.when)}</p>`,
    a.budgetReference ? `<p><span ${red}>BUDGET REFERENCE:</span> ${esc(a.budgetReference)}</p>` : "",
    a.note ? `<p>${para(a.note)}</p>` : ""
  ].join("");
  const req = requestHtml(r.request);
  return `<div style="${BODY}">${top}<hr style="border:none;border-top:1px solid #ccc">${req}`
    + `<p style="color:#666;font-size:9pt">Classification: ${esc(r.classification)} · Record ${esc(r.recordId)}</p></div>`;
}

const RED = `style="color:${BRAND.red};font-weight:bold"`;

/** The request block as email HTML: the intro, the red template labels, who submitted it. */
export function requestHtml(b: RequestBlock): string {
  return [
    `<p>${esc(b.intro)}</p>`,
    `<p>${b.lines.map((l) => `<span ${RED}>${esc(l.label)}:</span> ${para(l.value)}`).join("<br>")}</p>`,
    b.submitted ? `<p style="color:#666">${esc(b.submitted)}</p>` : ""
  ].join("");
}

export const escapeHtml = esc;
export const paragraphHtml = para;

export const isEmail = (s: string) => /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(s);

/** The approver's "Also tell" entries as addresses: typed addresses as they are, names through the directory.
 *  Names nobody can be found for come back in `unknown`, so the approver can fix them before approving. */
export function resolveCc(entries: string[], users: { name: string; email?: string }[]): { emails: string[]; unknown: string[] } {
  const emails: string[] = [], unknown: string[] = [];
  for (const raw of entries) {
    const e = raw.trim();
    if (!e) continue;
    if (isEmail(e)) { emails.push(e); continue; }
    const u = users.find((x) => x.name.toLowerCase() === e.toLowerCase());
    if (u?.email) emails.push(u.email); else unknown.push(e);
  }
  return { emails: [...new Set(emails.map((x) => x.toLowerCase()))], unknown };
}

/** What's left to do for an approved request's record. Saving the PDF comes first, then the email; "Failed" means
 *  the PDF is saved and the email didn't go, so a retry sends the email only (never a second PDF). */
export function nextRecordStep(status: number | undefined): "save" | "email" | undefined {
  if (status === ApprovalRecordStatus.Emailed) return undefined;
  if (status === ApprovalRecordStatus.Saved || status === ApprovalRecordStatus.Failed) return "email";
  return "save";
}
