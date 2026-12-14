/** Decision emails through the Office 365 Outlook connector (power.config.json connectionReferences), sent as the
 *  signed-in PM: a spending request's requester is told the moment it's approved or returned. The EO's reply never
 *  touches the app — it lands in the PM's mailbox (docs/app-strategy.md, "Spending approval"). Loaded only when mail
 *  is used, so the connector client stays out of the first load. */
import { Office365OutlookService } from "../generated/services/Office365OutlookService";
import { withTimeout } from "../dataverse.ts";

const MAIL_TIMEOUT_MS = 30_000;

export interface OutgoingMail {
  /** A shared mailbox to send from (Send As). Left out: the signed-in user's own mailbox. */
  from?: string;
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
/** The tenant's sensitivity labels, flattened (sub-labels included). Cached once fetched; transient failures retry. */
function sensitivityLabels(): Promise<{ id: string; name: string }[]> {
  return (labels ??= withTimeout(Office365OutlookService.GetSensitivityLabels(), MAIL_TIMEOUT_MS, "Loading sensitivity labels").then((r) => {
    if (!r.success) { labels = undefined; return []; }
    const out: { id: string; name: string }[] = [];
    const walk = (list?: { Id?: string; DisplayName?: string; SubLabels?: unknown[] }[]) => {
      for (const l of list ?? []) {
        if (l.Id && l.DisplayName) out.push({ id: l.Id, name: l.DisplayName });
        walk(l.SubLabels as typeof list);
      }
    };
    walk(r.data?.value);
    return out;
  }).catch(() => { labels = undefined; return []; }));
}

/** The label whose name matches, ignoring case and punctuation ("Protected A", "PROTECTED A", "Protected - A"). */
export function findLabel(list: { id: string; name: string }[], name: string): string | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return list.find((l) => norm(l.name) === norm(name))?.id;
}

export async function sendMail(m: OutgoingMail): Promise<void> {
  const sensitivity = m.label ? findLabel(await sensitivityLabels(), m.label) : undefined;
  const message = {
    To: m.to,
    ...(m.cc?.length ? { Cc: m.cc.join(";") } : {}),
    Subject: m.subject,
    Body: m.html,
    Importance: "Normal" as const,
    ...(m.attachment ? { Attachments: [{ Name: m.attachment.name, ContentBytes: toBase64(m.attachment.bytes) }] } : {}),
    ...(sensitivity ? { Sensitivity: sensitivity } : {})
  };
  const r = await withTimeout(
    m.from
      ? Office365OutlookService.SharedMailboxSendEmailV2({ MailboxAddress: m.from, ...message })
      : Office365OutlookService.SendEmailV2(message),
    MAIL_TIMEOUT_MS,
    "Sending email"
  );
  if (!r.success) throw new Error(`The email wasn't sent${m.from ? ` from ${m.from}` : ""}: ` + why(r));
}
