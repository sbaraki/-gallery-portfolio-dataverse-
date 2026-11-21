/** Approval emails through the Office 365 Outlook connector (power.config.json connectionReferences), as the
 *  signed-in user: send, search their own mailbox (the EO's replies), and export a message as .eml (the record).
 *  Loaded only when mail is used, so the connector client stays out of the first load. */
import { Office365OutlookService } from "../generated/services/Office365OutlookService";
import { emlBytes } from "../domain/eml.ts";
import type { MailSummary } from "../domain/emailApproval.ts";

export interface OutgoingMail {
  to: string;
  cc?: string[];
  subject: string;
  html: string;
  /** The record (PDF); the FOR APPROVAL email has none. */
  attachment?: { name: string; bytes: Uint8Array };
  /** The sensitivity label to look for by name ("Protected A"); sent without one if the tenant has none by that name. */
  label?: string;
}

/** Bytes as base64, in chunks so a large PDF doesn't overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const why = (r: { error?: unknown }) => {
  const e = r.error as { message?: string } | string | undefined;
  return typeof e === "string" ? e : e?.message ?? "no details";
};

let labels: Promise<{ id: string; name: string }[]> | undefined;
/** The tenant's sensitivity labels, flattened (sub-labels included). Asked once a session. */
function sensitivityLabels(): Promise<{ id: string; name: string }[]> {
  return (labels ??= Office365OutlookService.GetSensitivityLabels().then((r) => {
    const out: { id: string; name: string }[] = [];
    const walk = (list?: { Id?: string; DisplayName?: string; SubLabels?: unknown[] }[]) => {
      for (const l of list ?? []) {
        if (l.Id && l.DisplayName) out.push({ id: l.Id, name: l.DisplayName });
        walk(l.SubLabels as typeof list);
      }
    };
    walk(r.success ? r.data?.value : []);
    return out;
  }).catch(() => []));
}

/** The label whose name matches, ignoring case and punctuation ("Protected A", "PROTECTED A", "Protected - A"). */
export function findLabel(list: { id: string; name: string }[], name: string): string | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return list.find((l) => norm(l.name) === norm(name))?.id;
}

export async function sendMail(m: OutgoingMail): Promise<void> {
  const sensitivity = m.label ? findLabel(await sensitivityLabels(), m.label) : undefined;
  const r = await Office365OutlookService.SendEmailV2({
    To: m.to,
    ...(m.cc?.length ? { Cc: m.cc.join(";") } : {}),
    Subject: m.subject,
    Body: m.html,
    Importance: "Normal",
    ...(m.attachment ? { Attachments: [{ Name: m.attachment.name, ContentBytes: toBase64(m.attachment.bytes) }] } : {}),
    ...(sensitivity ? { Sensitivity: sensitivity } : {})
  });
  if (!r.success) throw new Error("The email wasn't sent: " + why(r));
}

/** What to look for in the signed-in user's Inbox: a search (the request reference) or a sender, or both. */
export interface MailQuery { search?: string; from?: string; top?: number }

/** Search the signed-in user's Inbox. A search query goes to Outlook's own search, which covers the whole folder
 *  (the sender filter alone only looks at the newest 250 messages). The connector puts the query in quotes itself:
 *  quoting it again made Outlook refuse it ("An identifier was expected at position 0"). If Outlook still refuses a
 *  search and a sender is given, the sender's newest messages are read instead; the caller matches the subject. */
export async function searchMail(q: MailQuery): Promise<MailSummary[]> {
  const get = (search?: string) => Office365OutlookService.GetEmailsV3(
    "Inbox", undefined, undefined, undefined, search ? undefined : q.from, undefined, false, undefined, false, false,
    undefined, false, search, search ? q.top ?? 25 : Math.max(q.top ?? 25, 50));
  const term = q.search?.replace(/["\\]/g, "").trim() || undefined;
  let r = await get(term);
  if (!r.success && term && q.from) r = await get(undefined);
  if (!r.success) throw new Error("Couldn't search your mailbox: " + why(r));
  return (r.data?.value ?? []).filter((m) => m.id).map((m) => ({
    id: m.id!, from: m.from ?? "", subject: m.subject ?? "", receivedAt: m.receivedDateTime ?? "", preview: m.bodyPreview ?? ""
  }));
}

/** One message as .eml: the genuine email, headers and quoted chain included. */
export async function exportEml(messageId: string): Promise<Uint8Array> {
  const r = await Office365OutlookService.ExportEmail_V2(messageId);
  if (!r.success) throw new Error("Couldn't export the email from Outlook: " + why(r));
  return emlBytes(r.data);
}
