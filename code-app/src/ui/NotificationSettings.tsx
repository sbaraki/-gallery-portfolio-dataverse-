/** Settings → Notifications → Email notifications toggle (Customizer-only, off by default) & App link. */
import { Button, Field, Input, Switch } from "@fluentui/react-components";
import { useEffect, useState } from "react";
import { FEATURES } from "../config/features.ts";
import { emailNotificationsEnabled, saveSetting, SETTING, settingOf } from "../domain/emailApproval.ts";
import { tempId } from "../data/store.ts";
import type { Ctx } from "./ctx.ts";

export function NotificationSettings({ ctx }: { ctx: Ctx }) {
  const saved = settingOf(ctx.data.settings, SETTING.appUrl) ?? "";
  const enabled = emailNotificationsEnabled(ctx.data.settings);
  const customizer = ctx.can("customizer");
  const [error, setError] = useState<string>();
  const store = (url: string) => {
    const out = saveSetting(ctx.data.settings, SETTING.appUrl, url, () => tempId("setting"));
    if (!out.ok) { setError(out.reason); return; }
    setError(undefined);
    if (out.patches.length || out.creates.length) ctx.apply(url ? "App link saved" : "App link removed", out, "customizer");
  };
  const toggleEmail = (next: boolean) => {
    const out = saveSetting(ctx.data.settings, SETTING.emailEnabled, next ? "true" : "", () => tempId("setting"));
    if (!out.ok) return;
    if (out.patches.length || out.creates.length) {
      ctx.apply(next ? "Email notifications enabled" : "Email notifications disabled", out, "customizer");
    }
  };

  return (
    <>
      {FEATURES.emailAutomation && (
        <div className="gp-cfg-row">
          <div className="gp-cfg-info">
            <div className="gp-cfg-label">Email notifications</div>
            <div className="gp-muted gp-small">
              Off by default. Turn on to send automatic assignment and spending decision emails.
            </div>
          </div>
          <div className="gp-cfg-control">
            {!customizer ? (
              <span className="gp-cfg-roval">{enabled ? "On" : "Off"}</span>
            ) : (
              <Switch
                checked={enabled}
                label={enabled ? "On" : "Off"}
                aria-label="Enable email notifications"
                onChange={(_, d) => toggleEmail(d.checked)}
              />
            )}
          </div>
        </div>
      )}

      <div className="gp-cfg-row">
        <div className="gp-cfg-info">
          <div className="gp-cfg-label">App link</div>
          <div className="gp-muted gp-small">
            Used in notification emails to link back to this app. Paste the URL the app opens at.
          </div>
        </div>
        <div className="gp-cfg-control">
          {!customizer ? (
            <span className="gp-cfg-roval">{saved || "Not set"}</span>
          ) : (
            <AppAddress saved={saved} error={error} onSave={store} />
          )}
        </div>
      </div>
    </>
  );
}

/** App web address input with optional one-click fill when running on a hosted HTTPS URL. */
function AppAddress({ saved, error, onSave }: { saved: string; error?: string; onSave(url: string): void }) {
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  const hostedUrl = typeof window !== "undefined"
    && window.location.protocol === "https:"
    && !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname)
    ? `${window.location.origin}${window.location.pathname}`
    : undefined;
  const canUseCurrent = !!hostedUrl && hostedUrl !== saved;

  return (
    <form className="gp-settings-form" onSubmit={(e) => { e.preventDefault(); if (value.trim() !== saved) onSave(value); }}>
      <Field validationState={error ? "error" : undefined} validationMessage={error}>
        <div className="gp-settings-ctrl">
          <Input type="url" aria-label="App link" placeholder="https://apps.powerapps.com/play/e/…"
            value={value} onChange={(_, d) => setValue(d.value)} />
          <Button appearance="primary" type="submit" disabled={value.trim() === saved}>Save</Button>
          {saved && <Button appearance="subtle" onClick={() => onSave("")}>Clear</Button>}
        </div>
      </Field>
      {canUseCurrent && (
        <Button size="small" appearance="transparent" className="gp-cfg-useurl" onClick={() => setValue(hostedUrl!)}>
          Use current URL
        </Button>
      )}
    </form>
  );
}
