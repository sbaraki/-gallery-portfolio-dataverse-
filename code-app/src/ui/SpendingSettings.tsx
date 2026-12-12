/** Settings dialog → Email & notifications → spending approval recipients:
 *  Expenditure Officer (EO) and intake notice recipient (read by the intake flow from muse_setting). */
import { Button, Combobox, Field, Input, Option } from "@fluentui/react-components";
import { useEffect, useMemo, useState } from "react";
import { eoChoices, eoUser, saveSetting, SETTING, settingOf } from "../domain/emailApproval.ts";
import type { User } from "../domain/types.ts";
import { tempId } from "../data/store.ts";
import type { Ctx } from "./ctx.ts";

export function SpendingSettings({ ctx }: { ctx: Ctx }) {
  const eo = settingOf(ctx.data.settings, SETTING.eoEmail);
  const pm = settingOf(ctx.data.settings, SETTING.pmEmail);
  const admin = ctx.can("customizer");
  const [eoError, setEoError] = useState<string>();
  const [pmError, setPmError] = useState<string>();

  const store = (key: string, label: string, email: string, onErr: (msg?: string) => void) => {
    const out = saveSetting(ctx.data.settings, key, email, () => tempId("setting"));
    if (!out.ok) { onErr(out.reason); return; }
    onErr(undefined);
    if (out.patches.length || out.creates.length) ctx.apply(email ? label : `${label} cleared`, out, "customizer");
  };

  const hasDirectory = ctx.users.some((u) => u.email);

  return (
    <>
      <div className="gp-cfg-row">
        <div className="gp-cfg-info">
          <div className="gp-cfg-label">Expenditure Officer (EO)</div>
        </div>
        <div className="gp-cfg-control">
          {!admin ? (
            <span className="gp-cfg-roval">{nameOf(ctx.users, eo)}</span>
          ) : hasDirectory ? (
            <EmailPick key={eo ?? "none-eo"} ariaLabel="Expenditure Officer" placeholder="Pick a person…"
              users={ctx.users} saved={eo} error={eoError}
              onSave={(email) => store(SETTING.eoEmail, "Expenditure Officer saved", email, setEoError)} />
          ) : (
            <EmailField ariaLabel="Expenditure Officer email" placeholder="name@organization.org"
              saved={eo ?? ""} error={eoError}
              onSave={(email) => store(SETTING.eoEmail, "Expenditure Officer saved", email, setEoError)} />
          )}
        </div>
      </div>

      <div className="gp-cfg-row">
        <div className="gp-cfg-info">
          <div className="gp-cfg-label">Spending intake notices</div>
        </div>
        <div className="gp-cfg-control">
          {!admin ? (
            <span className="gp-cfg-roval">{nameOf(ctx.users, pm)}</span>
          ) : hasDirectory ? (
            <EmailPick key={pm ?? "none-pm"} ariaLabel="Spending intake notices" placeholder="Pick a person…"
              users={ctx.users} saved={pm} error={pmError}
              onSave={(email) => store(SETTING.pmEmail, "Spending intake notices saved", email, setPmError)} />
          ) : (
            <EmailField ariaLabel="Spending intake notices email" placeholder="name@organization.org"
              saved={pm ?? ""} error={pmError}
              onSave={(email) => store(SETTING.pmEmail, "Spending intake notices saved", email, setPmError)} />
          )}
        </div>
      </div>
    </>
  );
}

const nameOf = (users: User[], email: string | undefined) => {
  if (!email) return "Not set";
  const u = eoUser(users, email);
  return u ? `${u.name} (${u.email})` : email;
};

/** Search the directory and pick someone with an email address. */
function EmailPick({ ariaLabel, placeholder, users, saved, error, onSave }: {
  ariaLabel: string; placeholder: string; users: User[]; saved: string | undefined; error?: string; onSave(email: string): void;
}) {
  const chosen = eoUser(users, saved);
  const [query, setQuery] = useState(chosen?.name ?? "");
  const [pick, setPick] = useState<User | undefined>(chosen);
  useEffect(() => { setQuery(chosen?.name ?? ""); setPick(chosen); }, [saved, chosen?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const search = pick && query === pick.name ? "" : query;
  const { shown, more } = useMemo(() => eoChoices(users, search), [users, search]);
  const changed = !!pick?.email && pick.email.toLowerCase() !== saved?.toLowerCase();

  return (
    <form className="gp-settings-form" onSubmit={(e) => { e.preventDefault(); if (changed) onSave(pick!.email!); }}>
      <Field validationState={error ? "error" : undefined} validationMessage={error}>
        <div className="gp-settings-ctrl">
          <Combobox aria-label={ariaLabel} placeholder={placeholder}
            value={query} selectedOptions={pick ? [pick.id] : []}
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
            {!shown.length && <Option disabled value="" text="">No match</Option>}
            {more > 0 && <Option disabled value="" text="">{`${more} more`}</Option>}
          </Combobox>
          <Button appearance="primary" type="submit" disabled={!changed}>Save</Button>
          {saved && <Button appearance="subtle" onClick={() => onSave("")}>Clear</Button>}
        </div>
      </Field>
    </form>
  );
}

/** Fallback when the directory isn't reachable: type the email address directly. */
function EmailField({ ariaLabel, placeholder, saved, error, onSave }: {
  ariaLabel: string; placeholder: string; saved: string; error?: string; onSave(email: string): void;
}) {
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  return (
    <form className="gp-settings-form" onSubmit={(e) => { e.preventDefault(); onSave(value); }}>
      <Field validationState={error ? "error" : undefined} validationMessage={error}>
        <div className="gp-settings-ctrl">
          <Input type="email" aria-label={ariaLabel} placeholder={placeholder} value={value} onChange={(_, d) => setValue(d.value)} />
          <Button appearance="primary" type="submit" disabled={value.trim() === saved}>Save</Button>
          {saved && <Button appearance="subtle" onClick={() => onSave("")}>Clear</Button>}
        </div>
      </Field>
    </form>
  );
}
