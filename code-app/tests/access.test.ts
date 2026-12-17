/* Who can change what: admins everywhere, members on the projects they're assigned to; assigning people. */
import test from "node:test";
import assert from "node:assert/strict";
import { assignPerson, canWorkOn, isMe, myProjectIds, teamOf, teamUsers, unassign, updateMemberRole } from "../src/domain/access.ts";
import type { ProjectMember } from "../src/domain/types.ts";

const members: ProjectMember[] = [
  { id: "m1", name: "Priya Raghavan", projectId: "p1", userId: "u-priya" },
  { id: "m2", name: "Avery Chen", projectId: "p1", userId: "u-avery" },
  { id: "m3", name: "Avery Chen", projectId: "p2", userId: "u-avery" },
  { id: "m4", name: "Marcus Webb", projectId: "p3" } // typed in / seeded: no directory user
];
const data = { projectMembers: members, projects: [{ id: "p1", name: "P1", galleryId: "g" }, { id: "p2", name: "P2", galleryId: "g" }, { id: "p3", name: "P3", galleryId: "g" }] };
const avery = { id: "u-avery", name: "Avery Chen" };

test("members work only on their own projects; admins on all", () => {
  assert.ok(canWorkOn("member", data, "p1", avery));
  assert.ok(canWorkOn("member", data, "p2", avery));
  assert.ok(!canWorkOn("member", data, "p3", avery));
  assert.ok(!canWorkOn("member", data, undefined, avery));
  assert.ok(canWorkOn("admin", data, "p3", avery));
  assert.deepEqual([...myProjectIds(data, avery)].sort(), ["p1", "p2"]);
});

test("identity is the directory user; a namesake with another id is not me", () => {
  assert.ok(!isMe(members[1], { id: "u-other", name: "Avery Chen" }), "same name, different person");
  assert.ok(isMe(members[1], { id: "U-AVERY" }), "ids compare case-insensitively");
  assert.ok(isMe(members[3], { name: "marcus webb" }), "a row with no user matches by name");
  assert.ok(!isMe(members[3], {}), "nobody matches an unknown me");
});

test("a team is everyone on it, by name: all team members, no lead", () => {
  assert.deepEqual(teamOf(data, "p1").map((m) => m.name), ["Avery Chen", "Priya Raghavan"]);
});

test("assigning: one row per person per project", () => {
  let n = 0;
  const newId = () => "pm-" + n++;
  const out = assignPerson(data, "p3", { id: "u-jules", name: "Jules Moreau" }, newId);
  assert.ok(out.ok);
  assert.deepEqual(out.creates[0], { collection: "projectMembers", record: { id: "pm-0", projectId: "p3", userId: "u-jules", name: "Jules Moreau" } });
  assert.deepEqual(out.summary, ["Jules Moreau added to the team."]);
  const again = assignPerson(data, "p1", { id: "u-avery", name: "Avery Chen" }, newId);
  assert.ok(!again.ok && /already on this project/.test(again.reason));
  const namesake = assignPerson(data, "p3", { id: "u-marcus", name: "Marcus Webb" }, newId);
  assert.ok(!namesake.ok, "a name-only row for the same person counts as already assigned");
  assert.ok(!assignPerson(data, "p1", undefined, newId).ok);
  assert.ok(!assignPerson(data, "gone", avery, newId).ok);
});

test("a member change is traced to its project, however deep the record sits", async () => {
  const { mayApply, projectsTouched } = await import("../src/domain/access.ts");
  const { normalizePortfolio } = await import("../src/domain/types.ts");
  const d = normalizePortfolio({
    projects: data.projects, projectMembers: members,
    phases: [{ id: "ph1", name: "Ph", projectId: "p3" }], milestones: [{ id: "ms1", name: "M", phaseId: "ph1" }],
    expenses: [{ id: "e1", name: "E", projectId: "p1" }], expenseLines: [{ id: "l1", name: "L", expenseId: "e1" }],
    keyDates: [{ id: "k1", name: "Closure" }]
  } as never);
  const tick = { patches: [{ collection: "milestones" as const, id: "ms1", set: { status: 1 }, prev: {} }], creates: [] };
  const line = { patches: [], creates: [{ collection: "expenseLines" as const, record: { id: "new", expenseId: "e1", name: "Paint" } }] };
  const keyDate = { patches: [{ collection: "keyDates" as const, id: "k1", set: { name: "x" }, prev: {} }], creates: [] };
  assert.deepEqual([...projectsTouched(d, tick).projects], ["p3"]);
  assert.deepEqual([...projectsTouched(d, line).projects], ["p1"]);
  assert.ok(!mayApply("member", d, tick, avery, "member"), "Avery isn't on p3");
  assert.ok(mayApply("member", d, line, avery, "member"), "Avery is on p1");
  assert.ok(!mayApply("member", d, keyDate, avery, "member"), "museum-wide records aren't project work");
  assert.ok(!mayApply("member", d, line, avery, "admin"), "admin work stays admin work");
  assert.ok(!mayApply("admin", d, keyDate, {}, "admin"), "institutional setup is customizer-only");
  assert.ok(mayApply("customizer", d, keyDate, {}, "customizer"), "customizer can edit institutional setup");
  const forecast = { patches: [{ collection: "projects" as const, id: "p1", set: { budgetAllocations: "{}" }, prev: {} }], creates: [] };
  const renameProj = { patches: [{ collection: "projects" as const, id: "p1", set: { name: "Renamed" }, prev: {} }], creates: [] };
  const gateDecision = { patches: [{ collection: "gates" as const, id: "g1", set: { status: 2, decision: 1, decisionDate: "2026-12-12", decisionBy: "PM" }, prev: {} }], creates: [] };
  const gateMove = { patches: [{ collection: "gates" as const, id: "g1", set: { due: "2027-01-01" }, prev: {} }], creates: [] };
  assert.ok(mayApply("admin", d, forecast, {}, "admin"), "admin can update budgetAllocations forecast");
  assert.ok(!mayApply("admin", d, renameProj, {}, "admin"), "admin cannot mutate project schedule/metadata");
  assert.ok(mayApply("admin", d, gateDecision, {}, "admin"), "admin can record formal gate decisions");
  assert.ok(!mayApply("admin", d, gateMove, {}, "admin"), "admin cannot reschedule gates");
  assert.ok(!mayApply("admin", d, tick, {}, "customizer"), "customizer-gated actions reject admin");
  const ghost = { patches: [{ collection: "raidItems" as const, id: "missing", set: {}, prev: {} }], creates: [] };
  assert.ok(!mayApply("member", d, ghost, avery, "member"), "an untraceable record is refused");
  const move = { patches: [{ collection: "expenses" as const, id: "e1", set: { projectId: "p3" }, prev: { projectId: "p1" } }], creates: [] };
  assert.deepEqual([...projectsTouched(d, move).projects].sort(), ["p1", "p3"], "a re-parented record touches both projects");
  assert.ok(!mayApply("member", d, move, avery, "member"), "Avery can't move p1's request into p3");
});

test("members work Scope items on their projects — links, notes, status — and never retired requirement rows", async () => {
  const { mayApply } = await import("../src/domain/access.ts");
  const { normalizePortfolio } = await import("../src/domain/types.ts");
  const { DeliverableStatus } = await import("../src/domain/choices.ts");
  const d = normalizePortfolio({
    projects: data.projects, projectMembers: members,
    phases: [{ id: "ph1", name: "Ph", projectId: "p1" }],
    gates: [{ id: "g1", name: "G", phaseId: "ph1", projectId: "p1" }],
    gateCriteria: [
      { id: "r1", name: "R", gateId: "g1", status: 0 },
      { id: "d1", name: "D", gateId: "g1", status: 0, deliverableStatus: DeliverableStatus.Open }
    ],
    acceptanceCriteria: [{ id: "c1", name: "C", requirementId: "d1", sequence: 1, status: 0 }]
  } as never);
  const link = { patches: [{ collection: "gateCriteria" as const, id: "d1", set: { documentUrl: "https://x/y" }, prev: {} }], creates: [] };
  const legacyLink = { patches: [{ collection: "gateCriteria" as const, id: "r1", set: { documentUrl: "https://x/y" }, prev: {} }], creates: [] };
  const status = { patches: [{ collection: "gateCriteria" as const, id: "d1", set: { deliverableStatus: DeliverableStatus.InProgress, status: 0 }, prev: {} }], creates: [] };
  const mixed = { patches: [{ collection: "gateCriteria" as const, id: "d1", set: { documentUrl: "https://x/y", gateId: "g2" }, prev: {} }], creates: [] };
  const create = { patches: [], creates: [{ collection: "gateCriteria" as const, record: { id: "r2", gateId: "g1", name: "x", status: 0 } }] };
  const del = { patches: [], creates: [], removes: [{ collection: "gateCriteria" as const, id: "d1" }] };
  assert.ok(mayApply("member", d, link, avery, "member"), "link on a Scope item of my project");
  assert.ok(!mayApply("member", d, legacyLink, avery, "member"), "retired requirement rows are not member-editable");
  assert.ok(mayApply("member", d, status, avery, "member"), "Scope status is member work");
  assert.ok(!mayApply("member", d, mixed, avery, "member"), "a link patch carrying other fields is refused");
  assert.ok(!mayApply("member", d, create, avery, "member"), "members can't add Scope items");
  assert.ok(!mayApply("member", d, del, avery, "member"), "members can't remove Scope items");
  assert.ok(mayApply("admin", d, status, avery, "admin"), "admins can");
  assert.ok(!mayApply("member", d, link, { name: "Marcus Webb" }, "member"), "only on my own project");
});

test("deletes are admin-only: the member role has no Delete privilege, whatever the collection", async () => {
  const { mayApply } = await import("../src/domain/access.ts");
  const { normalizePortfolio } = await import("../src/domain/types.ts");
  const d = normalizePortfolio({
    projects: data.projects, projectMembers: members,
    expenses: [{ id: "e1", name: "E", projectId: "p1", amount: 10, status: 0 }],
    expenseLines: [{ id: "l1", name: "L", expenseId: "e1", amount: 5 }],
    raidItems: [{ id: "r1", name: "R", projectId: "p1", type: 0, priority: 0, status: 0 }]
  } as never);
  const delExpense = { patches: [], creates: [], removes: [{ collection: "expenses" as const, id: "e1" }] };
  const delLine = { patches: [], creates: [], removes: [{ collection: "expenseLines" as const, id: "l1" }] };
  const delRaid = { patches: [], creates: [], removes: [{ collection: "raidItems" as const, id: "r1" }] };
  assert.ok(!mayApply("member", d, delExpense, avery, "member"), "a member can't delete a request, even on their own project");
  assert.ok(!mayApply("member", d, delLine, avery, "member"), "nor a logged expense");
  assert.ok(!mayApply("member", d, delRaid, avery, "member"), "nor a RAID item");
  assert.ok(mayApply("admin", d, delExpense, avery, "admin"), "an admin can");
});

test("removing someone from a team is an explicit delete", () => {
  assert.deepEqual(unassign(members[0]).removes, [{ collection: "projectMembers", id: "m1" }]);
});

test("updateMemberRole clears role to undefined for local store deletion", () => {
  const m: ProjectMember = { ...members[0], role: "Registrar" };
  const out = updateMemberRole(m, "");
  assert.equal(out.patches[0].set.role, undefined);
  assert.equal(out.patches[0].prev.role, "Registrar");
});

test("teamUsers returns only the project's members resolved against the directory", () => {
  const dir = [
    { id: "u-priya", name: "Priya Raghavan", title: "Registrar", email: "priya@gov.ab.ca" },
    { id: "u-avery", name: "Avery Chen", title: "Curatorial", email: "avery@gov.ab.ca" },
    { id: "u-other", name: "Not On Team", title: "Director", email: "other@gov.ab.ca" }
  ];
  assert.deepEqual(teamUsers(data, dir, "p1").map((u) => u.name), ["Avery Chen", "Priya Raghavan"]);
  assert.equal(teamUsers(data, dir, "p1")[0].email, "avery@gov.ab.ca");
  assert.deepEqual(teamUsers(data, dir, "p3"), [{ id: "m4", name: "Marcus Webb" }], "falls back when a member has no directory row");
  assert.deepEqual(teamUsers(data, dir, "missing"), []);
});

test("members can update deliverable status on assigned projects, but never confirm gate requirements", async () => {
  const { mayApply } = await import("../src/domain/access.ts");
  const { normalizePortfolio } = await import("../src/domain/types.ts");
  const { DeliverableStatus } = await import("../src/domain/choices.ts");
  const { setDeliverableStatus } = await import("../src/domain/components.ts");
  const d = normalizePortfolio({
    projects: data.projects, projectMembers: members,
    phases: [{ id: "ph1", name: "Ph", projectId: "p1" }, { id: "ph3", name: "Ph3", projectId: "p3" }],
    gates: [{ id: "g1", name: "G1", phaseId: "ph1", projectId: "p1" }, { id: "g3", name: "G3", phaseId: "ph3", projectId: "p3" }],
    gateCriteria: [
      { id: "del1", name: "Crate build", gateId: "g1", status: 0, deliverableStatus: DeliverableStatus.Open },
      { id: "del3", name: "Other show", gateId: "g3", status: 0, deliverableStatus: DeliverableStatus.Open },
      { id: "req1", name: "Gate req", gateId: "g1", status: 0 }
    ]
  } as never);
  const okOut = setDeliverableStatus(d.gateCriteria[0], DeliverableStatus.InProgress, { by: "Avery Chen", today: "2026-12-16" });
  assert.ok(okOut.ok);
  assert.ok(mayApply("member", d, okOut, avery, "member"), "assigned member can update deliverable status");
  const otherOut = setDeliverableStatus(d.gateCriteria[1], DeliverableStatus.InProgress, { by: "Avery Chen", today: "2026-12-16" });
  assert.ok(otherOut.ok);
  assert.ok(!mayApply("member", d, otherOut, avery, "member"), "member cannot update deliverable on unassigned project");
  const reqPatch = { patches: [{ collection: "gateCriteria" as const, id: "req1", set: { status: 1 }, prev: {} }], creates: [] };
  assert.ok(!mayApply("member", d, reqPatch, avery, "member"), "member still cannot mark formal gate requirement Met");
});

test("members touch only their project work: no approval workflow, authorship forging or re-parenting", async () => {
  const { mayApply } = await import("../src/domain/access.ts");
  const { normalizePortfolio } = await import("../src/domain/types.ts");
  const { ExpenseStatus, CommentTarget } = await import("../src/domain/choices.ts");
  const d = normalizePortfolio({
    projects: data.projects, projectMembers: members,
    gates: [{ id: "g1", name: "G", projectId: "p1" }],
    gateCriteria: [{ id: "c1", name: "C", gateId: "g1", status: 0 }],
    acceptanceCriteria: [{ id: "s1", name: "S", requirementId: "c1", sequence: 1, status: 0 }],
    expenses: [
      { id: "e1", name: "E", projectId: "p1", amount: 10, status: ExpenseStatus.Submitted, step: 1 },
      { id: "e2", name: "R", projectId: "p1", amount: 10, status: ExpenseStatus.Returned, step: 0 }
    ],
    raidItems: [{ id: "r1", name: "R", projectId: "p1", type: 0, priority: 0, status: 0 }]
  } as never);
  const selfApprove = { patches: [{ collection: "expenses" as const, id: "e1", set: { status: ExpenseStatus.Approved, step: 2 }, prev: {} }], creates: [] };
  const approveCreate = { patches: [], creates: [{ collection: "expenses" as const, record: { id: "n", projectId: "p1", name: "N", amount: 5, status: ExpenseStatus.Approved, step: 2 } }] };
  const decisionFields = { patches: [{ collection: "expenses" as const, id: "e1", set: { decisionNote: "ok" }, prev: {} }], creates: [] };
  const resubmit = { patches: [{ collection: "expenses" as const, id: "e2", set: { status: ExpenseStatus.Submitted, step: 1 }, prev: {} }], creates: [] };
  const resubmitWrong = { patches: [{ collection: "expenses" as const, id: "e1", set: { status: ExpenseStatus.Submitted, step: 1 }, prev: {} }], creates: [] };
  const legitCreate = { patches: [], creates: [{ collection: "expenses" as const, record: { id: "n", projectId: "p1", name: "N", amount: 5, status: ExpenseStatus.Submitted, step: 1, requestedById: "u-avery" } }] };
  const forgeComment = { patches: [], creates: [{ collection: "comments" as const, record: { id: "cm", projectId: "p1", targetType: CommentTarget.Raid, targetId: "r1", body: "b", author: "Priya Raghavan", authorId: "u-priya" } }] };
  const ownComment = { patches: [], creates: [{ collection: "comments" as const, record: { id: "cm", name: "b", projectId: "p1", targetType: CommentTarget.Raid, targetId: "r1", body: "b", author: "Avery Chen", authorId: "u-avery", createdOn: "2026-11-18T00:00:00Z" } }] };
  const reparentSubtask = { patches: [{ collection: "acceptanceCriteria" as const, id: "s1", set: { requirementId: "c1" }, prev: {} }], creates: [] };
  assert.ok(!mayApply("member", d, selfApprove, avery, "member"), "a member can't approve their own request");
  assert.ok(!mayApply("member", d, approveCreate, avery, "member"), "nor create one pre-approved");
  assert.ok(!mayApply("member", d, decisionFields, avery, "member"), "nor write decision fields");
  assert.ok(mayApply("member", d, resubmit, avery, "member"), "resubmitting a Returned request is theirs");
  assert.ok(!mayApply("member", d, resubmitWrong, avery, "member"), "a status change only ever leaves Returned");
  assert.ok(mayApply("member", d, legitCreate, avery, "member"), "a Submitted step-1 request is fine");
  assert.ok(!mayApply("member", d, forgeComment, avery, "member"), "authorship is the signed-in person's, not a typed-in name");
  assert.ok(mayApply("member", d, ownComment, avery, "member"), "their own update is fine");
  assert.ok(!mayApply("member", d, reparentSubtask, avery, "member"), "subtasks stay under their Scope item");
});
