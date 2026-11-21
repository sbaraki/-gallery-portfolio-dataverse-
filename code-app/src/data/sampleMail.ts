/** Pretend mail for sample mode, so the emailed approval route can be tried without Outlook or the EO reply flow:
 *  sending is logged to the console, and the sample EO "replies" to each FOR APPROVAL email at once, so the request
 *  shows a logged reply the way the flow would leave it. Nothing leaves the browser. */
import { subjectRef } from "../domain/emailApproval.ts";
import type { Mailbox } from "./sources.ts";
import type { OutgoingMail } from "./mail.ts";

const REPLY_WORDS = "Approved. Please use budget reference VE27-03.";

export function sampleMailbox(): Mailbox {
  return {
    async send(m: OutgoingMail) {
      console.info("[sample mail] from %s to %s: %s", m.from ?? "you", m.to, m.subject);
    },
    async dev() { return false; },
    sampleReply(m: OutgoingMail) {
      const at = new Date(Date.now() + 2 * 60_000).toISOString();
      return {
        eoReplyId: `sample-reply-${subjectRef(m.subject) ?? "request"}`, eoReplyAt: at, eoReplyFrom: m.to,
        eoReplyText: `${REPLY_WORDS} From: ${m.from ?? "you"} Sent: ${new Date().toUTCString()} To: ${m.to} Subject: ${m.subject}`
      };
    }
  };
}
