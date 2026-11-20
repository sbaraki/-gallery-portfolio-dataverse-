/**
 * Who can change what. Pure, unit-tested (tests/access.test.ts).
 *
 * Two roles, decided by Dataverse security roles (schema/security.json), not by the app:
 * - Admin: manages sites, galleries, projects, schedules, gates, budgets, spending approvals and assignments.
 * - Member: sees everything; does the work on projects they are assigned to: RAID items, spending requests,
 *   expenses against approved requests, ticking milestones.
 *
 * Assignment is the `muse_projectmembers` table: one row per person per project, Project lead or Team member.
 * Dataverse enforces the role (a member can't touch schedules, gates, budgets or approvals, and deletes
 * nothing); these rules add the per-project boundary, and the audit log records every change.
 */
import type { Outcome, Changes } from "./stageGate.ts";
import type { Portfolio, ProjectMember, User } from "./types.ts";

export type Role = "admin" | "member";

/** muse_projectrole: the integers are the contract. */
export const ProjectRole = { Lead: 100000000, Team: 100000001 } as const;
export const PROJECT_ROLE_LABEL: Record<number, string> = { [ProjectRole.Lead]: "Project lead", [ProjectRole.Team]: "Team member" };

/** The signed-in person: their Dataverse user id when the host knows it, and their display name. */
export interface Me { id?: string; name?: string }

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Is this assignment me? By user id; by name only for a row that has no user (seeded or typed-in rows). */
export function isMe(m: ProjectMember, me: Me): boolean {
  if (m.userId) return same(m.userId, me.id);
  return same(m.name, me.name);
}

/** A project's team: leads first, then by name. */
export function teamOf(data: Pick<Portfolio, "projectMembers">, projectId: string): ProjectMember[] {
  return data.projectMembers.filter((m) => m.projectId === projectId).sort((a, b) =>
    Number(a.role !== ProjectRole.Lead) - Number(b.role !== ProjectRole.Lead) || a.name.localeCompare(b.name));
}

/** The projects I'm assigned to. */
export function myProjectIds(data: Pick<Portfolio, "projectMembers">, me: Me): Set<string> {
  return new Set(data.projectMembers.filter((m) => isMe(m, me)).map((m) => m.projectId));
}

/** Can I do a project's work (RAID, spending requests, expenses, milestones)? Admins everywhere; members on their projects. */
export function canWorkOn(role: Role, data: Pick<Portfolio, "projectMembers">, projectId: string | undefined, me: Me): boolean {
  if (role === "admin") return true;
  return !!projectId && data.projectMembers.some((m) => m.projectId === projectId && isMe(m, me));
}

type Row = Record<string, unknown> & { id: string };
const rows = (data: Portfolio, c: string) => (data as unknown as Record<string, Row[]>)[c] ?? [];

/**
 * The projects a change touches, found from the records themselves (an expense line through its request, a
 * milestone through its phase, ...). `other` is true when it touches anything that isn't one project's work
 * (sites, galleries, key dates, templates) or a record that can't be traced. One check for every member change,
 * so no screen can forget to scope one.
 */
export function projectsTouched(data: Portfolio, change: Pick<Changes, "patches" | "creates" | "removes">): { projects: Set<string>; other: boolean } {
  const projects = new Set<string>();
  let other = false;
  const byId = (c: string, id: unknown) => rows(data, c).find((r) => r.id === id);
  const parentOf = (c: string, r: Row | undefined): string | undefined => {
    if (!r) return undefined;
    switch (c) {
      case "projects": return r.id;
      case "phases": case "gates": case "raidItems": case "expenses": case "projectMembers": return r.projectId as string | undefined;
      case "milestones": return parentOf("phases", byId("phases", r.phaseId));
      case "gateCriteria": case "gateDecisions": return parentOf("gates", byId("gates", r.gateId));
      case "expenseLines": return parentOf("expenses", byId("expenses", r.expenseId));
      default: return undefined;
    }
  };
  const add = (c: string, r: Row | undefined) => {
    const p = parentOf(c, r);
    if (p) projects.add(p); else other = true;
  };
  for (const p of change.patches) add(p.collection, byId(p.collection, p.id));
  for (const c of change.creates) add(c.collection, c.record as Row);
  for (const r of change.removes ?? []) add(r.collection, byId(r.collection, r.id));
  return { projects, other };
}

/** May this person make this change? Admin changes need an admin; project work needs the project. */
export function mayApply(role: Role, data: Portfolio, change: Pick<Changes, "patches" | "creates" | "removes">, me: Me, need: "admin" | "member"): boolean {
  if (role === "admin") return true;
  if (need === "admin") return false;
  const { projects, other } = projectsTouched(data, change);
  return !other && projects.size > 0 && [...projects].every((p) => canWorkOn(role, data, p, me));
}

/** Assign someone from the directory to a project (an admin's act). One row per person per project. */
export function assignPerson(data: Pick<Portfolio, "projectMembers" | "projects">, projectId: string, user: User | undefined,
  role: number, newId: () => string): Outcome {
  if (!user) return { ok: false, reason: "Pick a person." };
  if (!data.projects.some((p) => p.id === projectId)) return { ok: false, reason: "That project no longer exists." };
  if (role !== ProjectRole.Lead && role !== ProjectRole.Team) return { ok: false, reason: "Pick a role." };
  const dup = data.projectMembers.find((m) => m.projectId === projectId && (same(m.userId, user.id) || (!m.userId && same(m.name, user.name))));
  if (dup) return { ok: false, reason: `${user.name} is already on this project.` };
  return {
    ok: true, patches: [],
    creates: [{ collection: "projectMembers", record: { id: newId(), projectId, userId: user.id, name: user.name, role } }],
    summary: [`${user.name} added as ${PROJECT_ROLE_LABEL[role].toLowerCase()}.`]
  };
}

/** Make someone the lead, or back to a team member. */
export function setMemberRole(m: ProjectMember, role: number): Outcome {
  if (role !== ProjectRole.Lead && role !== ProjectRole.Team) return { ok: false, reason: "Pick a role." };
  if (m.role === role) return { ok: true, patches: [], creates: [], summary: [] };
  return {
    ok: true, patches: [{ collection: "projectMembers", id: m.id, set: { role }, prev: { role: m.role } }], creates: [],
    summary: [`${m.name} is now ${PROJECT_ROLE_LABEL[role].toLowerCase()}.`]
  };
}

/** Take someone off a project. Their past work stays; they just can't change it any more. */
export function unassign(m: ProjectMember): Changes {
  return { ok: true, patches: [], creates: [], removes: [{ collection: "projectMembers", id: m.id }], summary: [`${m.name} removed from the project.`] };
}
