/* Who can change what: admins everywhere, members on the projects they're assigned to; assigning people. */
import test from "node:test";
import assert from "node:assert/strict";
import { ProjectRole, assignPerson, canWorkOn, isMe, myProjectIds, setMemberRole, teamOf, unassign } from "../src/domain/access.ts";
import type { ProjectMember } from "../src/domain/types.ts";

const members: ProjectMember[] = [
  { id: "m1", name: "Avery Chen", projectId: "p1", userId: "u-avery", role: ProjectRole.Team },
  { id: "m2", name: "Priya Raghavan", projectId: "p1", userId: "u-priya", role: ProjectRole.Lead },
  { id: "m3", name: "Avery Chen", projectId: "p2", userId: "u-avery", role: ProjectRole.Lead },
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
  assert.ok(!isMe(members[0], { id: "u-other", name: "Avery Chen" }), "same name, different person");
  assert.ok(isMe(members[0], { id: "U-AVERY" }), "ids compare case-insensitively");
  assert.ok(isMe(members[3], { name: "marcus webb" }), "a row with no user matches by name");
  assert.ok(!isMe(members[3], {}), "nobody matches an unknown me");
});

test("a team lists leads first", () => {
  assert.deepEqual(teamOf(data, "p1").map((m) => m.name), ["Priya Raghavan", "Avery Chen"]);
});

test("assigning: one row per person per project, with a role", () => {
  let n = 0;
  const newId = () => "pm-" + n++;
  const out = assignPerson(data, "p3", { id: "u-jules", name: "Jules Moreau" }, ProjectRole.Team, newId);
  assert.ok(out.ok);
  assert.deepEqual(out.creates[0], { collection: "projectMembers", record: { id: "pm-0", projectId: "p3", userId: "u-jules", name: "Jules Moreau", role: ProjectRole.Team } });
  const again = assignPerson(data, "p1", { id: "u-avery", name: "Avery Chen" }, ProjectRole.Lead, newId);
  assert.ok(!again.ok && /already on this project/.test(again.reason));
  const namesake = assignPerson(data, "p3", { id: "u-marcus", name: "Marcus Webb" }, ProjectRole.Team, newId);
  assert.ok(!namesake.ok, "a name-only row for the same person counts as already assigned");
  assert.ok(!assignPerson(data, "p1", undefined, ProjectRole.Team, newId).ok);
  assert.ok(!assignPerson(data, "gone", avery, ProjectRole.Team, newId).ok);
  assert.ok(!assignPerson(data, "p3", { id: "u-x", name: "X" }, 42, newId).ok);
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
  assert.ok(mayApply("admin", d, keyDate, {}, "admin"));
  const ghost = { patches: [{ collection: "raidItems" as const, id: "missing", set: {}, prev: {} }], creates: [] };
  assert.ok(!mayApply("member", d, ghost, avery, "member"), "an untraceable record is refused");
});

test("changing a role patches it reversibly; removing someone is an explicit delete", () => {
  const out = setMemberRole(members[0], ProjectRole.Lead);
  assert.ok(out.ok);
  assert.deepEqual(out.patches[0], { collection: "projectMembers", id: "m1", set: { role: ProjectRole.Lead }, prev: { role: ProjectRole.Team } });
  const same = setMemberRole(members[0], ProjectRole.Team);
  assert.ok(same.ok && same.patches.length === 0);
  assert.deepEqual(unassign(members[0]).removes, [{ collection: "projectMembers", id: "m1" }]);
});
