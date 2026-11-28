/** The spending request as the museum's approval email template lays it out (the "FOR APPROVAL" email the PM drafts
 *  for the EO). The draft email — plain text and HTML — and the request panel's facts all use this one block, so
 *  they can't say different things. Pure (tests/approvalRecord.test.ts). */
import { BUDGET_LINE_LABEL, PAYMENT_METHOD_LABEL } from "./choices.ts";
import type { Expense, User } from "./types.ts";
import { fiscalLabel, isFiscalYear } from "./dates.ts";
import { fundsLabel } from "./project.ts";
import { BRAND } from "./brand.ts";

/** Email body: Segoe UI in the org's Process Black. Exported so the draft email matches. */
export const BODY = `font-family:Segoe UI,Arial,sans-serif;font-size:11pt;color:${BRAND.black}`;

export const CLASSIFICATION = "Protected A";
/** The museum's time zone: approval times read as Edmonton time wherever they're shown. */
export const RECORD_TIME_ZONE = "America/Edmonton";

const cad = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });

export interface RecordLine { label: string; value: string }

export interface RequestBlock {
  /** "Requesting EO approval to spend up to $600 in support of Hockey: Faster Than Ever." */
  intro: string;
  /** TITLE … CATEGORY, in the template's order and words. */
  lines: RecordLine[];
  /** "Submitted by Krystal Newcombe on Nov 18, 2026", or as much of it as is known. */
  submitted?: string;
}

/** A moment as the app shows it: "Nov 19, 2026, 1:46 PM" in Edmonton time. */
export function recordMoment(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", { timeZone: RECORD_TIME_ZONE, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A day as the app shows it: "Nov 19, 2026". */
export function recordDay(day: string): string {
  const d = new Date(day.slice(0, 10) + "T12:00:00Z");
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

export interface RecordInput {
  expense: Expense;
  project: string;
  /** The directory, to name the submitter. */
  users: User[];
  /** When the request was first submitted (the row's created date), if known. */
  submittedOn?: string;
}

/** The request as the template lays it out: the intro, TITLE … CATEGORY, and who submitted it. */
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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const para = (s: string) => esc(s).replace(/\n/g, "<br>");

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

/** Typed "Also tell" entries as addresses: typed addresses as they are, names through the directory.
 *  Names nobody can be found for come back in `unknown`, so they can be fixed before the email goes. */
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
