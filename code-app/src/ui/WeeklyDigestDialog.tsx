/** PM-only Weekly Portfolio Digest dialog: previews the Outlook-safe HTML summary and emails it
 *  to the PM only so they can review and forward it wider at their discretion. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, MessageBar, MessageBarBody, Radio, RadioGroup, Spinner, Textarea
} from "@fluentui/react-components";
import { Mail16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { SETTING, settingOf } from "../domain/emailApproval.ts";
import { filterPortfolio, isFiltered } from "../domain/roadmap.ts";
import { buildWeeklyDigest, digestHtml, digestSubject, pmRecipient } from "../domain/weeklyDigest.ts";
import { useReturnFocus } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { resolveAppBase } from "./route.ts";

export function WeeklyDigestDialog({ ctx, onClose }: { ctx: Ctx; onClose(): void }) {
  useReturnFocus();
  const filtered = isFiltered(ctx.filter);
  const [scope, setScope] = useState<"all" | "filtered">("all");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [dev, setDev] = useState(false);

  useEffect(() => {
    let live = true;
    ctx.source.mail?.dev().then((d) => { if (live) setDev(d); }, () => {});
    return () => { live = false; };
  }, [ctx.source.mail]);

  const recipient = useMemo(
    () => pmRecipient(ctx.data.settings ?? [], ctx.me, ctx.users),
    [ctx.data.settings, ctx.me, ctx.users]
  );

  const appUrl = useMemo(
    () => resolveAppBase(settingOf(ctx.data.settings ?? [], SETTING.appUrl)),
    [ctx.data.settings]
  );

  const scopedData = useMemo(
    () => (filtered && scope === "filtered"
      ? filterPortfolio(ctx.data, ctx.filter, { me: ctx.me, today: ctx.today })
      : ctx.data),
    [ctx.data, ctx.filter, ctx.me, ctx.today, filtered, scope]
  );

  const scopeLabel = filtered && scope === "filtered" ? "Filtered view" : undefined;

  const digest = useMemo(
    () => buildWeeklyDigest(scopedData, { today: ctx.today, appUrl, scopeLabel }),
    [scopedData, ctx.today, appUrl, scopeLabel]
  );

  const subject = useMemo(() => digestSubject(digest, { dev }), [digest, dev]);
  const html = useMemo(() => digestHtml(digest, { note, appUrl, dev }), [digest, note, appUrl, dev]);
  const previewDoc = useMemo(
    () => `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:16px;background:#fff;}</style></head><body>${html}</body></html>`,
    [html]
  );

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !recipient.email) return;
    if (!ctx.source.mail) {
      setError("Outlook isn't connected in this environment.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await ctx.source.mail.send({
        to: recipient.email,
        subject,
        html,
        label: "Protected A"
      });
      ctx.toast(`Weekly digest sent to ${recipient.email}.`, "success");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !busy) onClose(); }}>
      <DialogSurface className="gp-dialog gp-digest-dialog">
        <form onSubmit={handleSend}>
          <DialogBody>
            <DialogTitle>Weekly portfolio digest</DialogTitle>
            <DialogContent className="gp-form">
              <p className="gp-digest-hint">
                {recipient.email
                  ? <>Sends only to <b>{recipient.email}</b>. Review in Outlook and forward wider at your discretion.</>
                  : "Sends only to you so you can review in Outlook and forward wider at your discretion."}
              </p>

              {!recipient.email && (
                <MessageBar intent="warning">
                  <MessageBarBody>
                    No PM email address found. Set your PM email in Settings → Spending approvals first.
                  </MessageBarBody>
                </MessageBar>
              )}

              {error && (
                <MessageBar intent="error">
                  <MessageBarBody>{error}</MessageBarBody>
                </MessageBar>
              )}

              {filtered && (
                <Field label="Scope">
                  <RadioGroup layout="horizontal" value={scope} onChange={(_, d) => setScope(d.value as "all" | "filtered")}>
                    <Radio value="all" label="Entire portfolio" />
                    <Radio value="filtered" label="Current filtered view" />
                  </RadioGroup>
                </Field>
              )}

              <Field label="Optional intro note">
                <Textarea
                  rows={2}
                  resize="vertical"
                  placeholder="Add brief context or highlights for leadership (optional)…"
                  value={note}
                  onChange={(_, d) => setNote(d.value)}
                />
              </Field>

              <div className="gp-digest-preview-wrap">
                <div className="gp-digest-subject">
                  <span className="gp-muted">Subject:</span> {subject}
                </div>
                <iframe
                  className="gp-digest-preview"
                  title="Weekly portfolio digest preview"
                  srcDoc={previewDoc}
                  sandbox=""
                />
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="subtle" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button
                appearance="primary"
                type="submit"
                disabled={busy || !recipient.email || !ctx.source.mail}
                icon={busy ? <Spinner size="tiny" /> : <Mail16Regular />}
              >
                {busy ? "Sending…" : "Send to me"}
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
