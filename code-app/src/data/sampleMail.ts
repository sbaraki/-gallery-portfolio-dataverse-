/** A pretend mailbox for sample mode, so the emailed approval route can be tried without Outlook: what the PM sends
 *  is kept (this browser session), and the EO "replies" to each FOR APPROVAL email at once, the way Outlook would:
 *  reply on top, the original quoted below an Outlook-style header block. Export gives that reply as a real .eml, so
 *  the same parser and PDF run as live. Nothing leaves the browser. */
import type { MailSummary } from "../domain/emailApproval.ts";
import type { Mailbox } from "./sources.ts";
import type { MailQuery, OutgoingMail } from "./mail.ts";

interface Sent { id: string; to: string; cc: string[]; subject: string; html: string; at: string }

const KEY = "gallery-portfolio.sample.mail.v1";

function load(): Sent[] {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as Sent[]; } catch { return []; }
}
function save(list: Sent[]) {
  try { sessionStorage.setItem(KEY, JSON.stringify(list)); } catch { /* session memory only */ }
}

const REPLY_WORDS = "Approved. Please use budget reference VE27-03.";
const plus = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString();
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function sampleMailbox(me: () => { name: string; email: string }): Mailbox {
  let sent = load();
  const replyOf = (s: Sent): MailSummary => ({
    id: "reply-" + s.id, from: s.to, subject: "RE: " + s.subject, receivedAt: plus(s.at, 2),
    preview: `${REPLY_WORDS} From: ${me().name} Sent: ${new Date(s.at).toUTCString()} To: ${s.to} Subject: ${s.subject}`
  });
  // Something else the EO sent after the latest request, so "Pick the reply" has more than the reply to show.
  const other = (from: string): MailSummary => ({
    id: "other-" + from, from, subject: "Quick question about next week",
    receivedAt: plus(sent.at(-1)?.at ?? new Date().toISOString(), 1), preview: "Do you have a minute on Tuesday?"
  });
  return {
    async send(m: OutgoingMail) {
      const s: Sent = { id: Math.random().toString(36).slice(2, 10), to: m.to, cc: m.cc ?? [], subject: m.subject, html: m.html, at: new Date().toISOString() };
      if (/FOR APPROVAL/.test(m.subject)) { sent = [...sent, s]; save(sent); }
      console.info("[sample mail] to %s: %s", m.to, m.subject);
    },
    async dev() { return false; },
    async search(q: MailQuery) {
      const replies = sent.map(replyOf);
      if (q.search) return replies.filter((r) => r.subject.toLowerCase().includes(q.search!.toLowerCase()));
      if (q.from) return [...replies.filter((r) => r.from.toLowerCase() === q.from!.toLowerCase()), other(q.from)];
      return replies;
    },
    async exportEml(id: string) {
      const s = sent.find((x) => "reply-" + x.id === id);
      if (!s) throw new Error("That email isn't in the sample mailbox any more (it lasts one browser session).");
      const r = replyOf(s);
      const html = `<html><body><p>${REPLY_WORDS}</p><p>&nbsp;</p>`
        + `<div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0in 0in 0in"><p><b>From:</b> ${esc(me().name)} &lt;${esc(me().email)}&gt;<br>`
        + `<b>Sent:</b> ${esc(new Date(s.at).toUTCString())}<br><b>To:</b> ${esc(s.to)}<br>${s.cc.length ? `<b>Cc:</b> ${esc(s.cc.join("; "))}<br>` : ""}`
        + `<b>Subject:</b> ${esc(s.subject)}</p></div>${s.html}</body></html>`;
      const eml = [
        `From: ${s.to}`, `To: ${me().name} <${me().email}>`, ...(s.cc.length ? [`Cc: ${s.cc.join(", ")}`] : []),
        `Subject: ${r.subject}`, `Date: ${new Date(r.receivedAt).toUTCString()}`, "MIME-Version: 1.0",
        `Content-Type: text/html; charset="utf-8"`, "Content-Transfer-Encoding: base64", "",
        btoa(String.fromCharCode(...new TextEncoder().encode(html))).replace(/.{76}/g, "$&\r\n")
      ].join("\r\n");
      return new TextEncoder().encode(eml);
    }
  };
}
