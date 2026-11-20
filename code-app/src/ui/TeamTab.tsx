/** A project's team: who is on it. Everyone on a team is a team member (no lead or other designation). Admins add
 *  and remove people; the team can change the project's work (RAID, spending requests, expenses, milestones);
 *  everyone else sees it read-only. */
import { Button, Dropdown, Option, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { Add20Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import { assignPerson, isMe, teamOf, unassign } from "../domain/access.ts";
import type { Project } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";

export function TeamTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  const admin = ctx.can("admin");
  const team = useMemo(() => teamOf(ctx.data, project.id), [ctx.data, project.id]);
  const onTeam = team.some((m) => isMe(m, ctx.me));
  const free = ctx.users.filter((u) => !team.some((m) => m.userId === u.id));
  const [pick, setPick] = useState<string>();
  const [confirming, setConfirming] = useState<string>();

  const add = () => {
    const out = assignPerson(ctx.data, project.id, ctx.users.find((u) => u.id === pick), () => tempId("pm"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(out.summary[0], out);
    setPick(undefined);
  };

  return (
    <section className="gp-panel gp-panel-flush">
      <p className="gp-muted gp-team-note">
        {admin ? "Team members can update this project's RAID log, spending requests, expenses and milestones."
          : onTeam ? "You're on this team: you can update its RAID log, spending requests, expenses and milestones."
            : "You're not on this team, so this project is read-only for you."}
      </p>
      {admin && (
        <div className="gp-tabletools">
          {ctx.users.length ? (
            <>
              <Dropdown aria-label="Person" placeholder="Choose a person" value={ctx.users.find((u) => u.id === pick)?.name ?? ""}
                selectedOptions={pick ? [pick] : []} onOptionSelect={(_, d) => setPick(d.optionValue)}>
                {free.map((u) => <Option key={u.id} value={u.id} text={u.name}>{u.title ? `${u.name} · ${u.title}` : u.name}</Option>)}
              </Dropdown>
              <Button appearance="primary" icon={<Add20Regular />} disabled={!pick} onClick={add}>Add to team</Button>
            </>
          ) : <span className="gp-empty">The people directory isn't available, so nobody can be added right now.</span>}
        </div>
      )}
      <Table size="small" aria-label="Project team" className="gp-table">
        <TableHeader><TableRow>
          <TableHeaderCell>Team member</TableHeaderCell>
          {admin && <TableHeaderCell className="gp-col-team" aria-label="Actions" />}
        </TableRow></TableHeader>
        <TableBody>
          {team.map((m) => (
            <TableRow key={m.id}>
              <TableCell>
                <span className="gp-cell-main">{m.name}{isMe(m, ctx.me) && <span className="gp-assignee">You</span>}</span>
                {!m.userId && <span className="gp-cell-sub">Not linked to a directory account: remove and add them again from the list to link them.</span>}
              </TableCell>
              {admin && (
                <TableCell>
                  {confirming === m.id ? (
                    <span className="gp-inline-confirm">
                      <Button size="small" appearance="primary" onClick={() => { setConfirming(undefined); ctx.apply(`${m.name} removed`, unassign(m)); }}>Remove</Button>
                      <Button size="small" appearance="subtle" onClick={() => setConfirming(undefined)}>Keep</Button>
                    </span>
                  ) : <Button size="small" appearance="subtle" onClick={() => setConfirming(m.id)}>Remove…</Button>}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!team.length && <p className="gp-empty">Nobody is on the team yet{admin ? ": add the people doing the work." : "."}</p>}
    </section>
  );
}
