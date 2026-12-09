#!/usr/bin/env node
/**
 * security-plan.mjs — turns schema/security.json + schema/model.json into the exact privilege list of each
 * Exhibitions Roadmap security role, and checks the plan's invariants (tests: code-app/tests/security.test.js).
 *
 *   node scripts/security-plan.mjs     writes schema/generated/security.json for scripts/ensure-security.ps1
 *
 * Privilege names follow Dataverse: prv<Action><table logical name>, e.g. prvWritemuse_raiditem.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ACTIONS = ['Create', 'Read', 'Write', 'Delete', 'Append', 'AppendTo', 'Assign', 'Share'];
const DEPTHS = ['Basic', 'Local', 'Deep', 'Global'];

function parseGrant(entry) {
  const [action, depth = 'Global'] = String(entry).split(':');
  return { action, depth };
}

/** Resolve each role to [{ name, depth }] over every table in the model. Throws when the plan is unsound. */
export function planRoles(model, security) {
  const tables = model.tables.map((t) => t.schemaName);
  const known = new Set(tables);
  const roles = [];
  for (const [key, role] of Object.entries(security.roles)) {
    for (const t of Object.keys(role.grants)) {
      if (t !== '*' && !known.has(t)) throw new Error(`${role.name}: grants name a table that is not in model.json: ${t}`);
    }
    const privileges = [];
    const byTable = {};
    const depthsByTable = {};
    for (const t of tables) {
      const entries = role.grants[t] ?? role.grants['*'] ?? [];
      const actions = [];
      depthsByTable[t] = {};
      for (const entry of entries) {
        const { action, depth } = parseGrant(entry);
        if (!ACTIONS.includes(action)) throw new Error(`${role.name}: unknown action ${action} on ${t}`);
        if (!DEPTHS.includes(depth)) throw new Error(`${role.name}: unknown depth ${depth} on ${t}`);
        actions.push(action);
        depthsByTable[t][action] = depth;
        privileges.push({ name: `prv${action}${t}`, depth });
      }
      byTable[t] = actions;
    }
    for (const p of role.extra ?? []) privileges.push({ name: p, depth: 'Global' });
    roles.push({ key, name: role.name, description: role.description, byTable, depthsByTable, privileges });
  }
  check(roles, security, known);
  return roles;
}

/** The invariants the app relies on. */
function check(roles, security, known) {
  const admin = roles.find((r) => r.key === 'admin');
  const member = roles.find((r) => r.key === 'member');
  if (!admin || !member) throw new Error('security.json needs an admin and a member role');
  const probe = security.adminProbeTable;
  if (!known.has(probe)) throw new Error(`adminProbeTable ${probe} is not in model.json`);
  // The app decides "admin" by whether this table can be read: only admins may read it.
  if (!admin.byTable[probe].includes('Read')) throw new Error(`admins must read ${probe}`);
  if (member.byTable[probe].length) throw new Error(`members must have no access to ${probe} (the admin probe)`);
  for (const [t, acts] of Object.entries(admin.byTable)) {
    for (const a of ACTIONS) if (!acts.includes(a)) throw new Error(`admin lacks ${a} on ${t}`);
  }
  for (const [t, acts] of Object.entries(member.byTable)) {
    if (t !== probe && !acts.includes('Read')) throw new Error(`members must read ${t}`);
    if (acts.includes('Delete') && !((t === 'muse_presence' || t === 'muse_personaltask') && member.depthsByTable[t].Delete === 'Basic')) {
      throw new Error(`members never delete (${t})`);
    }
    if ((acts.includes('Create') || acts.includes('Write')) && !acts.includes('Read')) throw new Error(`member can write ${t} without reading it`);
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const model = JSON.parse(readFileSync(join(root, 'schema', 'model.json'), 'utf8'));
  const security = JSON.parse(readFileSync(join(root, 'schema', 'security.json'), 'utf8'));
  const roles = planRoles(model, security);
  mkdirSync(join(root, 'schema', 'generated'), { recursive: true });
  const out = join(root, 'schema', 'generated', 'security.json');
  writeFileSync(out, JSON.stringify({ baseRole: security.baseRole, roles }, null, 2) + '\n');
  for (const r of roles) console.log(`${r.name}: ${r.privileges.length} privileges`);
  console.log(`-> ${out}`);
}
