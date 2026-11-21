/** Settings → Spending approvals: the EO's address. Set, requests go PM → EO by email and the EO's reply is the
 *  record; empty, an admin approves in one click (docs/app-strategy.md, "Spending approval"). */
import { Button, Field, Input } from "@fluentui/react-components";
import { useEffect, useState } from "react";
import { APPROVALS_INBOX } from "../domain/approvalRecord.ts";
import { eoUser, saveSetting, SETTING, settingOf } from "../domain/emailApproval.ts";
import { tempId } from "../data/store.ts";
import { routeFor } from "./approval.ts";
import type { Ctx } from "./ctx.ts";

export function SpendingSettings({ ctx }: { ctx: Ctx }) {
  const saved = settingOf(ctx.data.settings, SETTING.eoEmail) ?? "";
  const [value, setValue] = useState(saved);
  const [error, setError] = useState<string>();
  useEffect(() => setValue(saved), [saved]);
  const admin = ctx.can("admin");
  const eo = eoUser(ctx.users, saved);
  const route = routeFor(ctx);
  const save = () => {
    const out = saveSetting(ctx.data.settings, SETTING.eoEmail, value, () => tempId("setting"));
    if (!out.ok) { setError(out.reason); return; }
    setError(undefined);
    if (out.patches.length || out.creates.length) ctx.apply("EO for spending approvals", out, "admin");
  };
  return (
    <>
      <h2 className="gp-page-sub gp-settings-section" id="spending-approvals">Spending approvals</h2>
      <section className="gp-panel" aria-labelledby="spending-approvals">
        <form className="gp-settings-row" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field label="EO's email address" validationState={error ? "error" : undefined} validationMessage={error}
            hint={eo ? `${eo.name}${eo.title ? `, ${eo.title}` : ""}` : saved ? "Not in the directory: the approval will name them from their email." : "Leave empty to approve requests in the app in one click."}>
            <Input type="email" value={value} disabled={!admin} onChange={(_, d) => setValue(d.value)} placeholder="name@gov.ab.ca" />
          </Field>
          {admin && <Button appearance="primary" type="submit" disabled={value.trim() === saved}>Save</Button>}
        </form>
        <p className="gp-muted gp-small">
          {saved
            ? route === "email"
              ? `The PM vets each request, then sends it to the EO from their own mailbox, CC ${APPROVALS_INBOX}. The EO replies by email; the app finds the reply, and that email becomes the approval record.`
              : "Set, but this environment can't send and read mail yet (the Outlook connection or the newest schema is missing), so approvals stay one click."
            : "Admins approve requests in the app; the record is emailed to the shared mailbox."}
        </p>
      </section>
    </>
  );
}
