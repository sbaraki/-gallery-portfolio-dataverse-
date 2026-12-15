/* The security roles (schema/security.json, resolved by scripts/security-plan.mjs) match what the app does:
 * every table is covered, members do only member work and never delete, and the admin probe holds. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planRoles } from "../../scripts/security-plan.mjs";
import { ADMIN_PROBE, TABLES } from "../src/dataverse.ts";

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const model = read("../../schema/model.json");
const security = read("../../schema/security.json");
const roles = planRoles(model, security);
const role = (k) => roles.find((r) => r.key === k);

test("both roles cover every table in the model", () => {
  for (const r of roles) assert.deepEqual(Object.keys(r.byTable).sort(), model.tables.map((t) => t.schemaName).sort(), r.name);
});

test("members change only project work: RAID, spending requests, expenses, milestones, requirement and checklist links, own presence, and private personal tasks", () => {
  const writable = Object.entries(role("member").byTable).filter(([, a]) => a.includes("Create") || a.includes("Write")).map(([t]) => t).sort();
  assert.deepEqual(writable, ["muse_comment", "muse_expense", "muse_expenseline", "muse_gatecriterion", "muse_milestone", "muse_personaltask", "muse_presence", "muse_raiditem", "muse_requirementcriterion"]);
  // Presence is Org-Read, User-Create/Write/Delete for both roles so every user only manages their own row.
  // Personal tasks are strictly User-level (Basic) on every action including Read so every user sees only their own tasks.
  for (const r of roles) {
    assert.equal(r.depthsByTable.muse_presence.Read, "Global", r.name);
    for (const a of ["Create", "Write", "Delete"]) assert.equal(r.depthsByTable.muse_presence[a], "Basic", `${r.name} ${a}`);
    for (const a of ["Read", "Create", "Write", "Delete"]) assert.equal(r.depthsByTable.muse_personaltask[a], "Basic", `${r.name} personaltask ${a}`);
  }
  // Reference links & success criteria update the requirement rows; AppendTo lets members link RAID items to requirements.
  assert.deepEqual(role("member").byTable.muse_gatecriterion.sort(), ["AppendTo", "Read", "Write"]);
  assert.deepEqual(role("member").byTable.muse_requirementcriterion.sort(), ["Append", "Create", "Read", "Write"]);
  for (const t of ["muse_project", "muse_phase", "muse_gate", "muse_gatedecisionlog", "muse_projectmember", "muse_location", "muse_gallery", "muse_keydate"]) {
    assert.deepEqual(role("member").byTable[t].filter((a) => a !== "Read" && a !== "AppendTo"), [], t + " is admin-only to change");
  }
});

test("a member's creates can attach to their parents (Append on the child, AppendTo on the parent)", () => {
  const m = role("member").byTable;
  for (const [child, parent] of [["muse_raiditem", "muse_project"], ["muse_raiditem", "muse_gatecriterion"], ["muse_expense", "muse_project"], ["muse_expenseline", "muse_expense"]]) {
    assert.ok(m[child].includes("Append"), child + " Append");
    assert.ok(m[parent].includes("AppendTo"), parent + " AppendTo");
  }
});

test("the app's admin probe is the table only admins can read", () => {
  assert.equal(TABLES[ADMIN_PROBE].entity, security.adminProbeTable);
  assert.deepEqual(role("member").byTable[security.adminProbeTable], []);
  assert.ok(role("admin").byTable[security.adminProbeTable].includes("Read"));
});

test("privilege names follow Dataverse's prv<Action><table> and both roles can read people", () => {
  for (const r of roles) {
    assert.ok(r.privileges.every((p) => /^prv(Create|Read|Write|Delete|Append|AppendTo|Assign|Share)muse_\w+$|^prv(Read|AppendTo)User$/.test(p.name)), r.name);
    assert.ok(r.privileges.some((p) => p.name === "prvReadUser"));
    assert.ok(r.privileges.some((p) => p.name === "prvAppendToUser"));
    assert.ok(r.privileges.every((p) => {
      if (p.name.endsWith("muse_personaltask")) return p.depth === "Basic";
      if (p.name.endsWith("muse_presence") && !p.name.startsWith("prvRead")) return p.depth === "Basic";
      return p.depth === "Global";
    }), r.name);
  }
});

test("admin role is read-only on institutional setup tables and cannot Create/Delete master schedule tables", () => {
  const a = role("admin").byTable;
  for (const t of ["muse_location", "muse_gallery", "muse_keydate", "muse_plantemplate", "muse_setting"]) {
    assert.deepEqual(a[t], ["Read"], `${t} is System Customizer-only to edit`);
  }
  assert.deepEqual(a.muse_phase.sort(), ["AppendTo", "Read"]);
  for (const t of ["muse_project", "muse_gate"]) {
    assert.ok(!a[t].includes("Create") && !a[t].includes("Delete"), `${t} cannot be created or deleted by Admin`);
    assert.ok(a[t].includes("Write"), `${t} retains Write for forecasts/decisions`);
  }
});

test("an unsound plan is refused before it reaches Dataverse", () => {
  const bad = structuredClone(security);
  bad.roles.member.grants.muse_raiditem = ["Read", "Delete"];
  assert.throws(() => planRoles(model, bad), /never delete/);
  const probe = structuredClone(security);
  probe.roles.member.grants.muse_plantemplate = ["Read"];
  assert.throws(() => planRoles(model, probe), /admin probe/);
  const typo = structuredClone(security);
  typo.roles.member.grants.muse_raidtiem = ["Read"];
  assert.throws(() => planRoles(model, typo), /not in model.json/);
  const badAdmin = structuredClone(security);
  badAdmin.roles.admin.grants.muse_phase = ["Read", "Write"];
  assert.throws(() => planRoles(model, badAdmin), /muse_phase/);
});
