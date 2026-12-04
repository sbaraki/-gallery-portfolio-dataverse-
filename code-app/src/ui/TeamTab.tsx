/** A project's team: who is on it and which museum role they hold (Lead Curator, Exhibit Designer, Conservator, etc.).
 *  Admins add, update roles, and remove people; the team can change the project's work (RAID, spending requests,
 *  expenses, milestones); everyone else sees it read-only. */
import { Button, Dropdown, Option, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip } from "@fluentui/react-components";
import { Add20Regular, Delete16Regular } from "@fluentui/react-icons";
import { useMemo, useState, type ReactNode } from "react";
import { tempId } from "../data/store.ts";
import { assignPerson, isMe, MUSEUM_ROLES, teamOf, unassign, updateMemberRole } from "../domain/access.ts";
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

/** One project's team: member rows with museum role picker, add-person + role flow, and confirm-before-remove. */
export function TeamMembers({ ctx, project, empty }: {
  ctx: Ctx; project: Project; empty: ReactNode;
}) {
  const admin = ctx.can("admin");
  const team = useMemo(() => teamOf(ctx.data, project.id), [ctx.data, project.id]);
  const free = ctx.users.filter((u) => !team.some((m) => m.userId === u.id || (!m.userId && m.name.toLowerCase() === u.name.toLowerCase())));
  const [pick, setPick] = useState<string>();
  const [pickRole, setPickRole] = useState<string>("");
  const [removing, setRemoving] = useState<ProjectMember>();

  const add = () => {
    const out = assignPerson(ctx.data, project.id, ctx.users.find((u) => u.id === pick), () => tempId("pm"), pickRole || undefined);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(out.summary[0], out);
    setPick(undefined);
    setPickRole("");
  };

  return (
    <>
      {admin && (
        <div className="gp-tabletools">
          {ctx.users.length ? (
            <>
              <Dropdown size="small" aria-label="Person" placeholder="Person"
                value={ctx.users.find((u) => u.id === pick)?.name ?? ""}
                selectedOptions={pick ? [pick] : []} onOptionSelect={(_, d) => setPick(d.optionValue)}>
                {free.map((u) => <Option key={u.id} value={u.id} text={u.name}>{u.title ? `${u.name} · ${u.title}` : u.name}</Option>)}
              </Dropdown>
              <Dropdown size="small" aria-label="Role" placeholder="Role (optional)"
                value={pickRole}
                selectedOptions={pickRole ? [pickRole] : []}
                onOptionSelect={(_, d) => setPickRole(d.optionValue ?? "")}>
                <Option value="" text="No role">No role</Option>
                {MUSEUM_ROLES.map((r) => <Option key={r} value={r} text={r}>{r}</Option>)}
              </Dropdown>
              <Button size="small" appearance="primary" icon={<Add20Regular />}
                disabled={!pick} onClick={add}>Add to team</Button>
            </>
          ) : <span className="gp-empty">Directory unavailable.</span>}
        </div>
      )}
      <Table size="small" aria-label="Project team" className="gp-table">
        <TableHeader><TableRow>
          <TableHeaderCell>Team member</TableHeaderCell>
          <TableHeaderCell className="gp-col-m">Role</TableHeaderCell>
          {admin && <TableHeaderCell className="gp-col-team" aria-label="Actions" />}
        </TableRow></TableHeader>
        <TableBody>
          {team.map((m) => (
            <TableRow key={m.id}>
              <TableCell>
                <span className="gp-cell-main">{m.name}{isMe(m, ctx.me) && <span className="gp-pill is-info gp-ml">You</span>}</span>
                {!m.userId && <span className="gp-cell-sub">Not linked</span>}
              </TableCell>
              <TableCell>
                {admin ? (
                  <Dropdown size="small" className="gp-role-select" aria-label={`Role for ${m.name}`} placeholder="Set role"
                    value={m.role ?? ""}
                    selectedOptions={m.role ? [m.role] : [""]}
                    onOptionSelect={(_, d) => {
                      const next = d.optionValue || undefined;
                      if ((m.role ?? "") === (next ?? "")) return;
                      const out = updateMemberRole(m, next);
                      ctx.apply(out.summary[0], out);
                    }}>
                    <Option value="" text="No role">No role</Option>
                    {m.role && !MUSEUM_ROLES.includes(m.role) && <Option value={m.role} text={m.role}>{m.role}</Option>}
                    {MUSEUM_ROLES.map((r) => <Option key={r} value={r} text={r}>{r}</Option>)}
                  </Dropdown>
                ) : (
                  m.role ? <span className="gp-pill is-neutral">{m.role}</span> : <span className="gp-muted">—</span>
                )}
              </TableCell>
              {admin && (
                <TableCell className="gp-col-team-act">
                  <Tooltip content={`Remove ${m.name}`} relationship="label">
                    <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Remove ${m.name}`} onClick={() => setRemoving(m)} />
                  </Tooltip>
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
