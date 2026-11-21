/** Settings → Spending approvals: who the EO is, picked from the user list. Set, requests go PM → EO by email and the
 *  EO's reply is the record; none, an admin approves in one click (docs/app-strategy.md, "Spending approval"). */
import { Button, Combobox, Field, Input, Option } from "@fluentui/react-components";
import { useEffect, useMemo, useState } from "react";
import { APPROVALS_INBOX } from "../domain/approvalRecord.ts";
import { eoChoices, eoUser, saveSetting, SETTING, settingOf } from "../domain/emailApproval.ts";
import type { User } from "../domain/types.ts";
import { tempId } from "../data/store.ts";
import { routeFor } from "./approval.ts";
import type { Ctx } from "./ctx.ts";

export function SpendingSettings({ ctx }: { ctx: Ctx }) {
  const saved = settingOf(ctx.data.settings, SETTING.eoEmail) ?? "";
  const eo = eoUser(ctx.users, saved);
  const admin = ctx.can("admin");
  const route = routeFor(ctx);
  const [error, setError] = useState<string>();
  const store = (email: string) => {
    const out = saveSetting(ctx.data.settings, SETTING.eoEmail, email, () => tempId("setting"));
    if (!out.ok) { setError(out.reason); return; }
    setError(undefined);
    if (out.patches.length || out.creates.length) ctx.apply(email ? "EO for spending approvals" : "No EO for spending approvals", out, "admin");
  };
  return (
    <>
      <h2 className="gp-page-sub gp-settings-section" id="spending-approvals">Spending approvals</h2>
      <section className="gp-panel" aria-labelledby="spending-approvals">
        {!admin ? (
          <p className="gp-settings-line"><span className="gp-muted">EO</span> {eo ? `${eo.name} · ${eo.email}` : saved || "None"}</p>
        ) : ctx.users.some((u) => u.email) ? (
          <EoPicker users={ctx.users} saved={saved} eo={eo} error={error} onSave={store} />
        ) : (
          <EoAddress saved={saved} error={error} onSave={store} />
        )}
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

/** Search the user list and pick the EO. Only people with an email address are offered: the request goes to them by email. */
function EoPicker({ users, saved, eo, error, onSave }: { users: User[]; saved: string; eo?: User; error?: string; onSave(email: string): void }) {
  const [query, setQuery] = useState(eo?.name ?? "");
  const [pick, setPick] = useState<User | undefined>(eo);
  useEffect(() => { setQuery(eo?.name ?? ""); setPick(eo); }, [saved, eo?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // While the box shows the chosen name, the list offers everyone; typing narrows it.
  const search = pick && query === pick.name ? "" : query;
  const { shown, more } = useMemo(() => eoChoices(users, search), [users, search]);
  const changed = !!pick?.email && pick.email.toLowerCase() !== saved.toLowerCase();
  const hint = pick ? [pick.email, pick.title].filter(Boolean).join(" · ")
    : saved ? `The EO now: ${eo?.name ?? `${saved} (not in the user list)`}. Choose someone to change it.`
      : "No EO yet: admins approve requests in the app in one click.";
  return (
    <form className="gp-settings-row" onSubmit={(e) => { e.preventDefault(); if (changed) onSave(pick!.email!); }}>
      <Field label="EO" validationState={error ? "error" : undefined} validationMessage={error} hint={hint}>
        <Combobox value={query} selectedOptions={pick ? [pick.id] : []} placeholder="Search by name, title or email"
          onChange={(ev) => { setQuery(ev.target.value); setPick(undefined); }}
          onOptionSelect={(_, d) => { const u = users.find((x) => x.id === d.optionValue); setPick(u); setQuery(u?.name ?? ""); }}>
          {shown.map((u) => (
            <Option key={u.id} value={u.id} text={u.name}>
              <span className="gp-person-opt">
                <span>{u.name}</span>
                <span className="gp-cell-sub">{[u.title, u.email].filter(Boolean).join(" · ")}</span>
              </span>
            </Option>
          ))}
          {!shown.length && <Option disabled value="" text="">Nobody in the user list matches.</Option>}
          {more > 0 && <Option disabled value="" text="">{`Keep typing to narrow ${more} more.`}</Option>}
        </Combobox>
      </Field>
      <Button appearance="primary" type="submit" disabled={!changed}>Save</Button>
      {saved && <Button appearance="subtle" onClick={() => onSave("")}>Remove EO</Button>}
    </form>
  );
}

/** Without a user list (the directory isn't reachable), the EO's address is typed. */
function EoAddress({ saved, error, onSave }: { saved: string; error?: string; onSave(email: string): void }) {
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  return (
    <form className="gp-settings-row" onSubmit={(e) => { e.preventDefault(); onSave(value); }}>
      <Field label="EO's email address" validationState={error ? "error" : undefined} validationMessage={error}
        hint={saved ? "The user list isn't available, so the EO is named by address." : "Leave empty to approve requests in the app in one click."}>
        <Input type="email" value={value} onChange={(_, d) => setValue(d.value)} placeholder="name@gov.ab.ca" />
      </Field>
      <Button appearance="primary" type="submit" disabled={value.trim() === saved}>Save</Button>
    </form>
  );
}
