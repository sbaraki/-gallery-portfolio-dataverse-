/** A project's team: who is on it. Everyone on a team is a team member (no lead or other designation). Admins add
 *  and remove people; the team can change the project's work (RAID, spending requests, expenses, milestones);
 *  everyone else sees it read-only. */
import { Button, Dropdown, Option, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { Add20Regular, Delete16Regular } from "@fluentui/react-icons";
import { useMemo, useState, type ReactNode } from "react";
import { tempId } from "../data/store.ts";
import { assignPerson, isMe, teamOf, unassign } from "../domain/access.ts";
import type { Project, ProjectMember } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { ConfirmDialog } from "./setupForms.tsx";

export function TeamTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  const admin = ctx.can("admin");
  const onTeam = teamOf(ctx.data, project.id).some((m) => isMe(m, ctx.me));
  return (
    <section className="gp-panel gp-panel-flush">
      {!admin && !onTeam && <p className="gp-muted gp-team-note">Read-only</p>}
      <TeamMembers ctx={ctx} project={project} empty={<p className="gp-empty">No team members.</p>} />
    </section>
  );
}

/** One project's team: member rows, add-person picker, and confirm-before-remove flow. */
export function TeamMembers({ ctx, project, empty }: {
  ctx: Ctx; project: Project; empty: ReactNode;
}) {
  const admin = ctx.can("admin");
  const team = useMemo(() => teamOf(ctx.data, project.id), [ctx.data, project.id]);
  const free = ctx.users.filter((u) => !team.some((m) => m.userId === u.id));
  const [pick, setPick] = useState<string>();
  const [removing, setRemoving] = useState<ProjectMember>();

  const add = () => {
    const out = assignPerson(ctx.data, project.id, ctx.users.find((u) => u.id === pick), () => tempId("pm"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(out.summary[0], out);
    setPick(undefined);
  };

  return (
    <>
      {admin && (
        <div className="gp-tabletools">
          {ctx.users.length ? (
            <>
              <Dropdown aria-label="Person" placeholder="Person"
                value={ctx.users.find((u) => u.id === pick)?.name ?? ""}
                selectedOptions={pick ? [pick] : []} onOptionSelect={(_, d) => setPick(d.optionValue)}>
                {free.map((u) => <Option key={u.id} value={u.id} text={u.name}>{u.title ? `${u.name} · ${u.title}` : u.name}</Option>)}
              </Dropdown>
              <Button appearance="primary" icon={<Add20Regular />}
                disabled={!pick} onClick={add}>Add to team</Button>
            </>
          ) : <span className="gp-empty">Directory unavailable.</span>}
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
                <span className="gp-cell-main">{m.name}{isMe(m, ctx.me) && <span className="gp-pill is-info gp-ml">You</span>}</span>
                {!m.userId && <span className="gp-cell-sub">Not linked</span>}
              </TableCell>
              {admin && (
                <TableCell>
                  <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => setRemoving(m)}>Remove</Button>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!team.length && empty}
      {removing && (
        <ConfirmDialog title={`Remove ${removing.name}?`} action="Remove" body="They come off this project's team; their past work stays."
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => { const m = removing; setRemoving(undefined); ctx.apply(`${m.name} removed`, unassign(m)); }} />
      )}
    </>
  );
}
