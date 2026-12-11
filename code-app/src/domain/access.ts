/**
 * Who can change what. Pure, unit-tested (tests/access.test.ts).
 *
 * Two roles, decided by Dataverse security roles (schema/security.json), not by the app:
 * - Admin: manages sites, galleries, projects, schedules, gates, budgets, spending approvals and assignments.
 * - Member: sees everything; does the work on projects they are assigned to: RAID items, spending requests,
 *   expenses against approved requests, ticking milestones, reference links on gate requirements and checklist items.
 *
 * Assignment is the `muse_projectmembers` table: one row per person per project. Everyone on a team is simply a
 * team member: there is no lead or other designation.
 * Dataverse enforces the role (a member can't touch schedules, gates, budgets or approvals, and deletes
 * nothing); these rules add the per-project boundary, and the audit log records every change.
 */
import type { Outcome, Changes } from "./stageGate.ts";
import { PROJECT_ROLE_LABEL, PROJECT_ROLE_ORDER } from "./choices.ts";
import type { Portfolio, ProjectMember, User } from "./types.ts";

export type Role = "admin" | "member";

/** The signed-in person: their Dataverse user id when the host knows it, and their display name. */
export interface Me { id?: string; name?: string }

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Is this assignment me? By user id; by name only for a row that has no user (seeded or typed-in rows). */
export function isMe(m: ProjectMember, me: Me): boolean {
  if (m.userId) return same(m.userId, me.id);
  return same(m.name, me.name);
}

/** A project's team, by name. */
export function teamOf(data: Pick<Portfolio, "projectMembers">, projectId: string): ProjectMember[] {
  return data.projectMembers.filter((m) => m.projectId === projectId).sort((a, b) => a.name.localeCompare(b.name));
}

/** A project's team resolved against the directory, for Owner pickers: A–Z by name. */
export function teamUsers(data: Pick<Portfolio, "projectMembers">, users: User[], projectId: string): User[] {
  const seen = new Set<string>();
  const out: User[] = [];
  for (const m of teamOf(data, projectId)) {
    const dir = (m.userId ? users.find((u) => same(u.id, m.userId)) : undefined)
      ?? users.find((u) => same(u.name, m.name));
    const user: User | undefined = dir ?? (m.name.trim() ? { id: m.userId || m.id, name: m.name.trim() } : undefined);
    if (!user) continue;
    const key = user.name.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(user);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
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
      case "phases": case "gates": case "raidItems": case "expenses": case "projectMembers": case "comments": return r.projectId as string | undefined;
      case "milestones": return parentOf("phases", byId("phases", r.phaseId));
      case "gateCriteria": case "gateDecisions": return parentOf("gates", byId("gates", r.gateId));
      case "acceptanceCriteria": return parentOf("gateCriteria", byId("gateCriteria", r.requirementId));
      case "expenseLines": return parentOf("expenses", byId("expenses", r.expenseId));
      default: return undefined;
    }
  };
  const add = (c: string, r: Row | undefined) => {
    const p = parentOf(c, r);
    if (p) projects.add(p); else other = true;
  };
  for (const p of change.patches) {
    const row = byId(p.collection, p.id);
    add(p.collection, row);
    // A patch that re-parents a record (another project, phase, request…) touches where it lands too.
    if (row && Object.keys(p.set).some((k) => /Id$/.test(k))) add(p.collection, { ...row, ...p.set } as Row);
  }
  for (const c of change.creates) add(c.collection, c.record as Row);
  for (const r of change.removes ?? []) add(r.collection, byId(r.collection, r.id));
  return { projects, other };
}

/** Collections a member may touch only on these fields: gate requirement rows. Members set reference
 *  links on them and nothing else — status, notes and shaping stay admin-only (the Dataverse role grants the tables
 *  Write, so this app-level check keeps member changes to the same shape). */
const MEMBER_LINK_ONLY: Record<string, string[]> = { gateCriteria: ["documentUrl"] };

/** May this person make this change? Admin changes need an admin; project work needs the project; deletes are
 *  admin-only (except each user's own private `personalTasks`, which Dataverse scopes via User-level privileges). */
export function mayApply(role: Role, data: Portfolio, change: Pick<Changes, "patches" | "creates" | "removes">, me: Me, need: "admin" | "member"): boolean {
  if (role === "admin") return true;
  if (need === "admin") return false;
  // Private personal tasks are owned per user (Dataverse Basic privileges): any signed-in user may create, edit, and delete their own.
  const allPersonal =
    change.patches.every((p) => p.collection === "personalTasks") &&
    change.creates.every((c) => c.collection === "personalTasks") &&
    (change.removes ?? []).every((r) => r.collection === "personalTasks") &&
    (change.patches.length + change.creates.length + (change.removes ?? []).length > 0);
  if (allPersonal) return true;
  // The member role has no Delete privilege on shared tables: removals are admin-only.
  if ((change.removes ?? []).length) return false;
  for (const p of change.patches) {
    const fields = MEMBER_LINK_ONLY[p.collection];
    if (fields && !Object.keys(p.set).every((k) => fields.includes(k))) return false;
  }
  if (change.creates.some((c) => MEMBER_LINK_ONLY[c.collection])) return false;
  if ((change.removes ?? []).some((r) => MEMBER_LINK_ONLY[r.collection])) return false;
  const { projects, other } = projectsTouched(data, change);
  return !other && projects.size > 0 && [...projects].every((p) => canWorkOn(role, data, p, me));
}

/** Canonical museum exhibition team roles offered when staffing a project (backed by ram2_role in Dataverse). */
export const MUSEUM_ROLES: readonly string[] = PROJECT_ROLE_ORDER.map((v) => PROJECT_ROLE_LABEL[v]);

/** Assign someone from the directory to a project (an admin's act), optionally with their exhibition role. One row per person per project. */
export function assignPerson(data: Pick<Portfolio, "projectMembers" | "projects">, projectId: string, user: User | undefined,
  newId: () => string, role?: string): Outcome {
  if (!user) return { ok: false, reason: "Pick a person." };
  if (!data.projects.some((p) => p.id === projectId)) return { ok: false, reason: "That project no longer exists." };
  const dup = data.projectMembers.find((m) => m.projectId === projectId && (same(m.userId, user.id) || (!m.userId && same(m.name, user.name))));
  if (dup) return { ok: false, reason: `${user.name} is already on this project.` };
  const cleanRole = role?.trim() || undefined;
  return {
    ok: true, patches: [],
    creates: [{ collection: "projectMembers", record: { id: newId(), projectId, userId: user.id, name: user.name, ...(cleanRole ? { role: cleanRole } : {}) } }],
    summary: [cleanRole ? `${user.name} added as ${cleanRole}.` : `${user.name} added to the team.`]
  };
}

/** Update a project team member's exhibition role (or clear it). */
export function updateMemberRole(m: ProjectMember, role: string | undefined): Changes {
  const clean = role?.trim() || undefined;
  return {
    ok: true,
    patches: [{ collection: "projectMembers", id: m.id, set: { role: clean }, prev: { role: m.role } }],
    creates: [],
    summary: [clean ? `${m.name} set as ${clean}.` : `${m.name}'s role cleared.`]
  };
}

/** Take someone off a project. Their past work stays; they just can't change it any more. */
export function unassign(m: ProjectMember): Changes {
  return { ok: true, patches: [], creates: [], removes: [{ collection: "projectMembers", id: m.id }], summary: [`${m.name} removed from the project.`] };
}
