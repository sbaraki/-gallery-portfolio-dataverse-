/** Settings → Spending approvals: who the EO is (the draft is addressed to them) and where intake notices go.
 *  Both are picked from the user list, or typed when the directory isn't reachable
 *  (docs/app-strategy.md, "Spending approval: PM drafts the email, EO approves by email"). */
import { Button, Combobox, Field, Input, Option } from "@fluentui/react-components";
import { useEffect, useMemo, useState } from "react";
import { eoChoices, eoUser, saveSetting, SETTING, settingOf } from "../domain/emailApproval.ts";
import type { User } from "../domain/types.ts";
import { tempId } from "../data/store.ts";
import type { Ctx } from "./ctx.ts";

export function SpendingSettings({ ctx }: { ctx: Ctx }) {
  const eo = settingOf(ctx.data.settings, SETTING.eoEmail);
  const pm = settingOf(ctx.data.settings, SETTING.pmEmail);
  const admin = ctx.can("admin");
  const [error, setError] = useState<string>();
  const store = (key: string, label: string, email: string) => {
    const out = saveSetting(ctx.data.settings, key, email, () => tempId("setting"));
    if (!out.ok) { setError(out.reason); return; }
    setError(undefined);
    if (out.patches.length || out.creates.length) ctx.apply(email ? label : `${label} cleared`, out, "admin");
  };
  return (
    <>
      <h2 className="gp-page-sub gp-settings-section" id="spending-approvals">Spending approvals</h2>
      <section className="gp-panel" aria-labelledby="spending-approvals">
        {!admin ? (
          <div className="gp-settings-lines">
            <p className="gp-settings-line"><span className="gp-muted">EO</span> {nameOf(ctx.users, eo)}</p>
            <p className="gp-settings-line"><span className="gp-muted">Intake notices to</span> {nameOf(ctx.users, pm)}</p>
          </div>
        ) : ctx.users.some((u) => u.email) ? (
          <div className="gp-settings-lines">
            <EmailPick key={eo ?? "none"} label="EO" hint="The Draft EO email button addresses the draft to them."
              users={ctx.users} saved={eo} error={error} onSave={(email) => store(SETTING.eoEmail, "EO for spending approvals", email)} />
            <EmailPick key={pm ?? "none2"} label="Intake notices to" hint="A new spending request emails them the moment it's raised (the intake-notice flow)."
              users={ctx.users} saved={pm} error={error} onSave={(email) => store(SETTING.pmEmail, "Intake notices for spending", email)} />
          </div>
        ) : (
          <div className="gp-settings-lines">
            <EmailField label="EO's email address" saved={eo ?? ""} error={error} onSave={(email) => store(SETTING.eoEmail, "EO for spending approvals", email)} />
            <EmailField label="Intake notices to" saved={pm ?? ""} error={error} onSave={(email) => store(SETTING.pmEmail, "Intake notices for spending", email)} />
          </div>
        )}
      </section>
    </>
  );
}

const nameOf = (users: User[], email: string | undefined) => {
  if (!email) return "None";
  const u = eoUser(users, email);
  return u ? `${u.name} · ${u.email}` : email;
};

/** Search the user list and pick someone: only people with an email address are offered (the email goes to them). */
function EmailPick({ label, hint, users, saved, error, onSave }: {
  label: string; hint: string; users: User[]; saved: string | undefined; error?: string; onSave(email: string): void;
}) {
  const chosen = eoUser(users, saved);
  const [query, setQuery] = useState(chosen?.name ?? "");
  const [pick, setPick] = useState<User | undefined>(chosen);
  useEffect(() => { setQuery(chosen?.name ?? ""); setPick(chosen); }, [saved, chosen?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // While the box shows the chosen name, the list offers everyone; typing narrows it.
  const search = pick && query === pick.name ? "" : query;
  const { shown, more } = useMemo(() => eoChoices(users, search), [users, search]);
  const changed = !!pick?.email && pick.email.toLowerCase() !== saved?.toLowerCase();
  return (
    <form className="gp-settings-row" onSubmit={(e) => { e.preventDefault(); if (changed) onSave(pick!.email!); }}>
      <Field label={label} hint={hint} validationState={error ? "error" : undefined} validationMessage={error}>
        <Combobox value={query} selectedOptions={pick ? [pick.id] : []} onChange={(ev) => { setQuery(ev.target.value); setPick(undefined); }}
          onOptionSelect={(_, d) => { const u = users.find((x) => x.id === d.optionValue); setPick(u); setQuery(u?.name ?? ""); }}>
          {shown.map((u) => (
            <Option key={u.id} value={u.id} text={u.name}>
              <span className="gp-person-opt">
                <span>{u.name}</span>
                <span className="gp-cell-sub">{[u.title, u.email].filter(Boolean).join(" · ")}</span>
              </span>
            </Option>
          ))}
          {!shown.length && <Option disabled value="" text="">No match</Option>}
          {more > 0 && <Option disabled value="" text="">{`${more} more`}</Option>}
        </Combobox>
      </Field>
      <Button appearance="primary" type="submit" disabled={!changed}>Save</Button>
      {saved && <Button appearance="subtle" onClick={() => onSave("")}>Clear</Button>}
    </form>
  );
}

/** Without a user list (the directory isn't reachable), the address is typed. */
function EmailField({ label, saved, error, onSave }: { label: string; saved: string; error?: string; onSave(email: string): void }) {
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  return (
    <form className="gp-settings-row" onSubmit={(e) => { e.preventDefault(); onSave(value); }}>
      <Field label={label} validationState={error ? "error" : undefined} validationMessage={error}>
        <Input type="email" value={value} onChange={(_, d) => setValue(d.value)} />
      </Field>
      <Button appearance="primary" type="submit" disabled={value.trim() === saved}>Save</Button>
    </form>
  );
}
