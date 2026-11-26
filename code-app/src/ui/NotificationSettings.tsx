/** Settings → Assignment emails: the app's own address (its Play link), so the "you've been assigned" email's
 *  button opens the item in the app (domain/assignmentMail.ts). DEV and PROD have different addresses, so it's
 *  a setting, set once per environment. Without it, the email still sends — it just has no button. */
import { Button, Field, Input } from "@fluentui/react-components";
import { useEffect, useState } from "react";
import { saveSetting, SETTING, settingOf } from "../domain/emailApproval.ts";
import { tempId } from "../data/store.ts";
import type { Ctx } from "./ctx.ts";

export function NotificationSettings({ ctx }: { ctx: Ctx }) {
  const saved = settingOf(ctx.data.settings, SETTING.appUrl) ?? "";
  const admin = ctx.can("admin");
  const [error, setError] = useState<string>();
  const store = (url: string) => {
    const out = saveSetting(ctx.data.settings, SETTING.appUrl, url, () => tempId("setting"));
    if (!out.ok) { setError(out.reason); return; }
    setError(undefined);
    if (out.patches.length || out.creates.length) ctx.apply(url ? "App address for assignment emails" : "No app address for assignment emails", out, "admin");
  };
  return (
    <>
      <h2 className="gp-page-sub gp-settings-section" id="assignment-emails">Assignment emails</h2>
      <section className="gp-panel" aria-labelledby="assignment-emails">
        {!admin ? (
          <p className="gp-settings-line"><span className="gp-muted">The app's address</span> {saved || "Not set — assignment emails have no button"}</p>
        ) : (
          <AppAddress saved={saved} error={error} onSave={store} />
        )}
      </section>
    </>
  );
}

/** The app's Play address, typed (it differs per environment; `pa app push` prints it). */
function AppAddress({ saved, error, onSave }: { saved: string; error?: string; onSave(url: string): void }) {
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  return (
    <form className="gp-settings-row" onSubmit={(e) => { e.preventDefault(); if (value.trim() !== saved) onSave(value); }}>
      <Field label="The app's address" validationState={error ? "error" : undefined} validationMessage={error}>
        <Input type="url" placeholder="https://apps.powerapps.com/play/e/…" value={value} onChange={(_, d) => setValue(d.value)} />
      </Field>
      <Button appearance="primary" type="submit" disabled={value.trim() === saved}>Save</Button>
      {saved && <Button appearance="subtle" onClick={() => onSave("")}>Remove</Button>}
    </form>
  );
}
