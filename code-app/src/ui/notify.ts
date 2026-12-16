/** The "you've been assigned" email (domain/assignmentMail.ts): sent as the signed-in user once the change that
 *  assigned the work has saved, so an email never describes work that didn't land. Sample mode logs it instead
 *  (data/sampleMail.ts). Failures are reported, never thrown: the assignment itself is already saved. */
import { FEATURES } from "../config/features.ts";
import { isEmail } from "../domain/approvalRecord.ts";
import { assignmentNotices } from "../domain/assignmentMail.ts";
import { emailNotificationsEnabled, SETTING, settingOf } from "../domain/emailApproval.ts";
import type { Mailbox } from "../data/sources.ts";
import type { Changes } from "../domain/stageGate.ts";
import type { ISODay, Portfolio, User } from "../domain/types.ts";

export interface NotifyInput {
  mail?: Mailbox;
  /** The directory, to resolve an assignee's name to their address. */
  users: User[];
  /** The portfolio as it was before the change: the change itself carries what the records became. */
  data: Portfolio;
  today: ISODay;
  /** Who made the assignment, shown in the email intro. */
  assignedBy?: string;
}

export interface NotifyReport {
  /** Everyone the email reached, by name. */
  told: string[];
  /** Whose email didn't send. */
  failed: string[];
  /** Who was assigned but has no address in the directory. */
  noEmail: string[];
}

export async function notifyAssignees(input: NotifyInput, change: Changes): Promise<NotifyReport> {
  const report: NotifyReport = { told: [], failed: [], noEmail: [] };
  if (!FEATURES.emailAutomation) return report;
  if (!input.mail) return report;
  if (!emailNotificationsEnabled(input.data.settings ?? [])) return report;
  const dev = await input.mail.dev().catch(() => false);
  const { emails, noEmail } = assignmentNotices(input.data, change, input.users, {
    today: input.today, dev,
    assignedBy: input.assignedBy,
    // The app's own address (the setting, so DEV and PROD differ): the email's button opens the item in the app.
    appUrl: settingOf(input.data.settings ?? [], SETTING.appUrl)
  });
  report.noEmail = noEmail;
  for (const m of emails) {
    if (!isEmail(m.to)) { report.noEmail.push(m.name); continue; }
    try {
      await input.mail.send({ to: m.to, subject: m.subject, html: m.html, label: "Protected A" });
      report.told.push(m.name);
    } catch {
      report.failed.push(m.name);
    }
  }
  return report;
}
