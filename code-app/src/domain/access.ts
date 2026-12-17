/**
 * Who can change what. Pure, unit-tested (tests/access.test.ts).
 *
 * Three tiers, backed by Dataverse security roles (schema/security.json) plus the System Customizer identity:
 * - Customizer (app owner): owns institutional setup (sites, galleries, key dates, templates, settings) and the
 *   shared master schedule (creating/editing/archiving/deleting projects, adding/editing/moving/removing phases &
 *   gates, timeline drag/lock, baselines).
 * - Admin (EXHIBITIONS ROADMAP ADMIN): runs day-to-day governance across the portfolio — gate decisions,
 *   checklists & requirements, team staffing, spending approvals & guarded budget forecasts, project log, exports —
 *   without any risk of accidentally mutating the shared master schedule or institutional setup.
 * - Member (EXHIBITIONS ROADMAP MEMBER): sees the whole institutional roadmap; does project work on projects
 *   they are assigned to (RAID items, spending requests, expenses against approved requests, reference links on
 *   gate requirements, comments, private tasks).
 */
import type { Outcome, Changes } from "./stageGate.ts";
import { ExpenseStatus, PROJECT_ROLE_LABEL, PROJECT_ROLE_ORDER } from "./choices.ts";
import type { Portfolio, ProjectMember, User } from "./types.ts";

export type Role = "customizer" | "admin" | "member";
export type Need = "customizer" | "admin" | "member";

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

/** Can I do a project's work (RAID, spending requests, expenses, milestones)? Customizers & admins everywhere; members on their projects. */
export function canWorkOn(role: Role, data: Pick<Portfolio, "projectMembers">, projectId: string | undefined, me: Me): boolean {
  if (role === "customizer" || role === "admin") return true;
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
    if (row && Object.keys(p.set).some((k) => /Id$/.test(k))) add(p.collection, { ...row, ...p.set } as Row);
  }
  for (const c of change.creates) add(c.collection, c.record as Row);
  for (const r of change.removes ?? []) add(r.collection, byId(r.collection, r.id));
  return { projects, other };
}

/** Collections that belong exclusively to System Customizer (institutional setup & phase schedule). */
const ADMIN_FORBIDDEN_COLLECTIONS = new Set(["locations", "galleries", "keyDates", "templates", "settings", "phases"]);

/** Collections Admins may never create or delete (projects & gates belong to the master schedule). */
const ADMIN_NO_CREATE_OR_DELETE = new Set(["projects", "gates"]);

/** Fields Admins may patch on schedule tables: budget forecast allocations on projects, and formal decision fields on gates. */
const ADMIN_PATCH_FIELDS: Record<string, string[]> = {
  projects: ["budgetAllocations"],
  gates: ["status", "decision", "decisionDate", "decisionBy"]
};

/** Collections a member may patch (and create, except gateCriteria/milestones): mirrors schema/security.json. */
const MEMBER_WRITABLE_COLLECTIONS = new Set(["raidItems", "expenses", "expenseLines", "comments", "gateCriteria", "acceptanceCriteria", "milestones"]);
const MEMBER_NO_CREATE_COLLECTIONS = new Set(["gateCriteria", "milestones"]);

/** Collections a member may touch only on these fields: gate requirement rows (reference links and notes),
 *  plus deliverable lifecycle status on Scope deliverable rows (`deliverableStatus !== undefined`). */
const MEMBER_LINK_ONLY: Record<string, string[]> = { gateCriteria: ["documentUrl", "description"] };
const MEMBER_DELIVERABLE_FIELDS = new Set(["documentUrl", "description", "deliverableStatus", "status", "reviewedOn", "reviewedBy"]);

/** Fields a member may patch on their project's work rows — never approval-workflow fields, authorship,
 *  or re-parenting links. gateCriteria is handled separately above (Scope status vs links/notes). */
const MEMBER_PATCH_FIELDS: Record<string, string[]> = {
  raidItems: ["name", "type", "priority", "status", "due", "details", "assignee", "waitingOnExternal", "criterionId"],
  expenses: ["name", "amount", "paymentMethod", "sourceOfFunds", "justification", "assignee", "ownerId", "budgetLine", "vendor", "date", "fiscalYear", "criterionId"],
  expenseLines: ["name", "amount", "date", "vendor", "reference", "notes", "assignee", "fiscalYear"],
  comments: ["body"],
  acceptanceCriteria: ["name", "status", "assignee", "due", "phaseId", "note", "documentUrl", "sequence"]
};

/** Fields a member may set when creating a row (id and the parent link come with every record). */
const MEMBER_CREATE_FIELDS: Record<string, string[]> = {
  raidItems: ["id", "projectId", ...MEMBER_PATCH_FIELDS.raidItems],
  expenses: ["id", "projectId", "status", "step", "requestedById", "reference", ...MEMBER_PATCH_FIELDS.expenses],
  expenseLines: ["id", "expenseId", ...MEMBER_PATCH_FIELDS.expenseLines],
  comments: ["id", "name", "body", "targetType", "targetId", "projectId", "author", "authorId", "createdOn"],
  acceptanceCriteria: ["id", "requirementId", ...MEMBER_PATCH_FIELDS.acceptanceCriteria]
};

/** May this person make this change? Customizer can do everything; Admin runs governance without touching
 *  setup or master schedule; Member works on assigned projects and never deletes shared tables. */
export function mayApply(role: Role, data: Portfolio, change: Pick<Changes, "patches" | "creates" | "removes">, me: Me, need: Need): boolean {
  if (role === "customizer") return true;
  if (need === "customizer") return false;
  if (role === "admin") {
    for (const p of change.patches) {
      if (ADMIN_FORBIDDEN_COLLECTIONS.has(p.collection)) return false;
      const allowed = ADMIN_PATCH_FIELDS[p.collection];
      if (allowed && !Object.keys(p.set).every((k) => allowed.includes(k))) return false;
    }
    for (const c of change.creates) {
      if (ADMIN_FORBIDDEN_COLLECTIONS.has(c.collection) || ADMIN_NO_CREATE_OR_DELETE.has(c.collection)) return false;
    }
    for (const r of change.removes ?? []) {
      if (ADMIN_FORBIDDEN_COLLECTIONS.has(r.collection) || ADMIN_NO_CREATE_OR_DELETE.has(r.collection)) return false;
    }
    return true;
  }
  if (need === "admin") return false;
  // The member role has no Delete privilege on shared tables: removals are admin/customizer-only.
  if ((change.removes ?? []).length) return false;
  for (const p of change.patches) {
    if (!MEMBER_WRITABLE_COLLECTIONS.has(p.collection)) return false;
    if (p.collection === "gateCriteria") {
      const existing = data.gateCriteria.find((c) => c.id === p.id);
      const allowed = existing?.deliverableStatus !== undefined ? MEMBER_DELIVERABLE_FIELDS : new Set(MEMBER_LINK_ONLY.gateCriteria);
      if (!Object.keys(p.set).every((k) => allowed.has(k))) return false;
      continue;
    }
    if (p.collection === "expenses") {
      // Money moves only as the requester's own words: the one status change a member may make is
      // resubmitting a Returned request (back to Submitted, step 1). Approving one is the PM/EO's act.
      const allowed = [...MEMBER_PATCH_FIELDS.expenses, "status", "step"];
      if (!Object.keys(p.set).every((k) => allowed.includes(k))) return false;
      if ("status" in p.set || "step" in p.set) {
        const existing = data.expenses.find((e) => e.id === p.id);
        if (!existing || existing.status !== ExpenseStatus.Returned || p.set.status !== ExpenseStatus.Submitted || p.set.step !== 1) return false;
      }
      continue;
    }
    const fields = MEMBER_PATCH_FIELDS[p.collection] ?? MEMBER_LINK_ONLY[p.collection];
    if (fields && !Object.keys(p.set).every((k) => fields.includes(k))) return false;
  }
  for (const c of change.creates) {
    if (!MEMBER_WRITABLE_COLLECTIONS.has(c.collection) || MEMBER_NO_CREATE_COLLECTIONS.has(c.collection)) return false;
    const allowed = MEMBER_CREATE_FIELDS[c.collection];
    if (allowed && !Object.keys(c.record).every((k) => allowed.includes(k))) return false;
    if (c.collection === "expenses") {
      // A member's request starts life Submitted at step 1 — never pre-approved.
      if (c.record.status !== ExpenseStatus.Submitted || c.record.step !== 1) return false;
    }
    if (c.collection === "comments") {
      // Authorship is the signed-in person's, not a typed-in name.
      if (me.id && c.record.authorId !== undefined && !same(String(c.record.authorId), me.id)) return false;
      if (me.name && c.record.author !== undefined && !same(String(c.record.author), me.name)) return false;
    }
  }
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
