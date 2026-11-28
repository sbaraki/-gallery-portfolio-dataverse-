/** Pretend mail for sample mode, so the spending route can be tried without Outlook: sending is logged to the
 *  console, and nothing leaves the browser. The EO's reply isn't simulated any more — the PM decides when it
 *  arrived, exactly as in live mode. */
import type { Mailbox } from "./sources.ts";
import type { OutgoingMail } from "./mail.ts";

export function sampleMailbox(): Mailbox {
  return {
    async send(m: OutgoingMail) {
      console.info("[sample mail] from %s to %s: %s", m.from ?? "you", m.to, m.subject);
    },
    async dev() { return false; }
  };
}
