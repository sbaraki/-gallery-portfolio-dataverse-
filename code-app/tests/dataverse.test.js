/* Dataverse loader: column mapping (checked against data/seed.json + schema/model.json), paging,
 * error/timeout handling, and the built dist/ layout. No network, no host: a fake SDK client. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { ADMIN_PROBE, DATA_SOURCES_INFO, QUERIES, WRITE_MAP, createDataverseAdapter, describeError, loadPortfolio, storedFileName, toDataverse, toPortfolio, withTimeout } from "../src/dataverse.ts";
import { normalizePortfolio } from "../src/domain/types.ts";

const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const seed = read("../../data/seed.json");
const model = read("../../schema/model.json");
const portfolio = read("../src/data/sample-portfolio.json");
/** Columns Dataverse keeps on every row; read for conflict checks, never written. */
const SYSTEM_COLUMNS = new Set(["modifiedon", "createdon"]);

/* Turn seed records into what the Web API returns: GUID primary keys, _x_value lookups. */
function seedAsDataverse() {
  const guid = new Map();
  const g = (tag) => {
    if (!guid.has(tag)) guid.set(tag, "00000000-0000-4000-8000-" + String(guid.size + 1).padStart(12, "0"));
    return guid.get(tag);
  };
  const out = Object.fromEntries(Object.keys(QUERIES).map((k) => [k, []]));
  const key = Object.fromEntries(Object.entries(QUERIES).map(([k, q]) => [q.table, k]));
  const pk = Object.fromEntries(Object.values(QUERIES).map((q) => [q.table, q.select[0]]));
  for (const r of seed) {
    if (!key[r.table]) continue;
    const row = { [pk[r.table]]: g(r.tag), statecode: 0 };
    for (const [k, v] of Object.entries(r.data)) {
      const m = /^(muse_\w+)@odata\.bind$/.exec(k);
      if (m) row["_" + m[1].toLowerCase() + "_value"] = g(/@([^@]+)@/.exec(v)[1]);
      else row[k] = v;
    }
    out[key[r.table]].push(row);
  }
  return { out, guid };
}

function fakeClient(tables, { pageSize = 1000, fail } = {}) {
  const calls = [];
  return {
    calls,
    async retrieveMultipleRecordsAsync(table, opts) {
      calls.push({ table, opts });
      if (fail && fail[table]) return fail[table]();
      const k = Object.keys(QUERIES).find((x) => QUERIES[x].table === table);
      const all = tables[k] ?? [];
      const start = opts.nextLink ? Number(opts.nextLink.split("=")[1]) : 0;
      const page = all.slice(start, start + pageSize);
      const next = start + pageSize < all.length ? "https://org/api/data/v9.2/" + table + "?skip=" + (start + pageSize) : undefined;
      return { success: true, data: page, nextLink: next };
    }
  };
}

test("every selected column exists in schema/model.json", () => {
  const cols = new Map(model.tables.map((t) => [t.entitySet, new Set([
    t.schemaName.toLowerCase() + "id", t.primaryName.schemaName.toLowerCase(),
    ...(t.attributes ?? []).map((a) => a.schemaName.toLowerCase())
  ])]));
  for (const r of model.relationships) cols.get(model.tables.find((t) => t.schemaName === r.referencing).entitySet).add("_" + r.lookupLogical + "_value");
  for (const q of Object.values(QUERIES)) {
    assert.ok(cols.has(q.table), "unknown entity set " + q.table);
    for (const c of q.select.filter((c) => !SYSTEM_COLUMNS.has(c))) assert.ok(cols.get(q.table).has(c), q.table + "." + c + " not in model.json");
    assert.ok(DATA_SOURCES_INFO[q.table], q.table + " missing from DATA_SOURCES_INFO");
  }
});

test("data sources match power.config.json databaseReferences", () => {
  const cfg = read("../power.config.json");
  const ds = cfg.databaseReferences["default.cds"].dataSources;
  for (const t of Object.keys(DATA_SOURCES_INFO)) assert.ok(ds[t], t + " not wired in power.config.json (npm run wire)");
  // Dataverse stays native: the shared_commondataservice connector here left the player's consent Allow button
  // disabled (2026-11-18). Only Office 365 Outlook (approval emails) and Office 365 Users (profile photos) are referenced.
  const apis = Object.values(cfg.connectionReferences ?? {}).map((r) => r.id).sort();
  assert.deepEqual(
    apis,
    [
      "/providers/Microsoft.PowerApps/apis/shared_office365",
      "/providers/Microsoft.PowerApps/apis/shared_office365users"
    ],
    "only the Outlook and Office 365 Users connectors are referenced"
  );
});

test("the role-probe table is registered as a data source", () => {
  // The SDK resolves tables only from DATA_SOURCES_INFO (powerDataSourcesInfoProvider stores getClient's argument
  // verbatim). Unregistered, probeRole's read throws DataSourceNotFound — not an access denial — sources.ts falls
  // back to the member view, and every user gets a read-only app. Regression: ed725dd removed the probe from TABLES.
  const ds = DATA_SOURCES_INFO[ADMIN_PROBE.set];
  assert.ok(ds, ADMIN_PROBE.set + " missing from DATA_SOURCES_INFO");
  assert.equal(ds.primaryKey, ADMIN_PROBE.entity + "id");
});

test("seed rows shaped like Dataverse map to the same portfolio as src/data/sample-portfolio.json", async () => {
  const { out, guid } = seedAsDataverse();
  const client = fakeClient(out);
  const data = await loadPortfolio(client);
  assert.equal(data.dropped, 0);
  const valid = normalizePortfolio(data);
  for (const k of Object.keys(QUERIES)) assert.equal((valid[k] ?? data[k]).length, (portfolio[k] ?? []).length, k);
  const expRaid = portfolio.raidItems.find((r) => r.details);
  const gotRaid = valid.raidItems.find((r) => r.id === guid.get(expRaid.id));
  for (const f of ["name", "type", "priority", "status", "due", "details"]) assert.equal(gotRaid[f], expRaid[f], "raid." + f);
  assert.equal(gotRaid.projectId, guid.get(expRaid.projectId));
  const expExp = portfolio.expenses.find((e) => e.justification);
  const gotExp = valid.expenses.find((e) => e.id === guid.get(expExp.id));
  for (const f of ["name", "vendor", "budgetLine", "amount", "date", "status", "step", "justification", "decisionDate", "decisionBy"]) assert.equal(gotExp[f], expExp[f], "expense." + f);
  assert.equal(valid.expenseLines.filter((l) => l.expenseId === gotExp.id).length, portfolio.expenseLines.filter((l) => l.expenseId === expExp.id).length);
  // Same field values, modulo id -> GUID translation.
  const byTag = (tag) => guid.get(tag);
  const exp = portfolio.galleries.find((x) => x.id === "gal-408");
  const got = valid.galleries.find((x) => x.id === byTag("gal-408"));
  assert.equal(got.locationId, byTag(exp.locationId));
  assert.equal(got.baselineEnd, exp.baselineEnd);
  assert.equal(got.progress, exp.progress);
  const expGate = portfolio.gates[0];
  const gotGate = valid.gates.find((x) => x.id === byTag(expGate.id));
  for (const f of ["name", "label", "due", "status", "readiness", "decision", "forum"]) assert.equal(gotGate[f], expGate[f], "gate." + f);
  const expPrj = portfolio.projects.find((p) => p.budget !== undefined);
  assert.equal(valid.projects.find((x) => x.id === byTag(expPrj.id)).budget, expPrj.budget);
  // Stage-gate tables: phases belong to projects, gates carry their phase, criteria and the decision trail.
  const gate408 = data.gates.find((x) => x.id === byTag("gate-408-g3"));
  assert.ok(gate408, "gates now hang off the project");
  assert.equal(gate408.phaseId, byTag("ph-408-3"));
  const ph = data.phases.find((x) => x.id === byTag("ph-408-3"));
  const expPh = portfolio.phases.find((x) => x.id === "ph-408-3");
  for (const f of ["name", "type", "sequence", "start", "end", "status"]) assert.equal(ph[f], expPh[f], "phase." + f);
  assert.equal(data.projects.find((x) => x.id === byTag("prj-408")).opening, portfolio.projects.find((p) => p.id === "prj-408").opening, "the run belongs to the project now");
  assert.equal(data.gateCriteria.filter((c) => c.gateId === gate408.id).length, portfolio.gateCriteria.filter((c) => c.gateId === "gate-408-g3").length);
  const expLog = portfolio.gateDecisions.find((l) => l.rationale && l.rationale.startsWith("Hold"));
  const gotLog = data.gateDecisions.find((l) => l.id === byTag(expLog.id));
  for (const f of ["decision", "date", "by", "rationale"]) assert.equal(gotLog[f], expLog[f], "decision." + f);
  // Query shape: active rows only, explicit column list.
  for (const c of client.calls) {
    assert.equal(c.opts.filter, "statecode eq 0");
    assert.ok(c.opts.select.length > 0);
  }
});

test("follows nextLink paging", async () => {
  const { out } = seedAsDataverse();
  const client = fakeClient(out, { pageSize: 2 });
  const data = await loadPortfolio(client);
  assert.equal(data.projects.length, portfolio.projects.length);
  const prjCalls = client.calls.filter((c) => c.table === "muse_projects");
  assert.equal(prjCalls.length, Math.ceil(portfolio.projects.length / 2));
  assert.ok(prjCalls.slice(1).every((c) => c.opts.nextLink && !c.opts.filter));
});

test("drops orphans, not undated gates: a dateless gate on a live project is kept", () => {
  const data = toPortfolio({
    locations: [{ muse_locationid: "L1", muse_name: "Loc" }],
    galleries: [{ muse_galleryid: "g1", muse_name: "Gal", _muse_locationid_value: "l1" },
      { muse_galleryid: "g2", muse_name: "Orphan", _muse_locationid_value: "missing" }],
    projects: [{ muse_projectid: "p1", muse_name: "P", _muse_galleryid_value: "g1" }],
    gates: [
      { muse_gateid: "x1", muse_name: "No date yet", _muse_projectid_value: "p1" },
      { muse_gateid: "x2", muse_name: "Orphan gate", _muse_projectid_value: "missing" },
      { muse_gateid: "x3", muse_name: "Dated", _muse_projectid_value: "p1", muse_scheduledate: "2026-12-04" }
    ]
  });
  assert.deepEqual(data.galleries.map((g) => g.id), ["g1"]);
  assert.equal(data.projects.length, 1);
  assert.deepEqual(data.gates.map((g) => g.id), ["x1", "x3"]);
  assert.equal(data.gates[0].due, undefined);
  assert.equal(data.dropped, 2); // the orphan gallery and the orphan gate
  assert.equal(data.locations[0].id, "l1", "GUIDs are lower-cased so lookups match");
  // The adapter keeps the undated row: it is a decision waiting for its date, and the app asks for one.
  const norm = normalizePortfolio(data);
  assert.ok(norm.gates.some((g) => g.id === "x1" && g.due === undefined));
});

test("errors name the table and explain access problems", async () => {
  const client = fakeClient({}, {
    fail: { muse_gates: () => ({ success: false, data: [], error: Object.assign(new Error("Forbidden"), { status: 403 }) }) }
  });
  await assert.rejects(loadPortfolio(client), /Reading muse_gates failed: access denied \(403\)/);
  const thrower = fakeClient({}, { fail: { muse_locations: () => { throw [{ message: "plugin rejected" }]; } } });
  await assert.rejects(loadPortfolio(thrower), /muse_locations failed: plugin rejected/);
  assert.equal(describeError(undefined), "unknown error");
});

test("an environment without the key-dates table still loads (schema not yet deployed)", async () => {
  const { out } = seedAsDataverse();
  const warn = console.warn; const warned = [];
  console.warn = (m) => warned.push(m);
  try {
    const client = fakeClient(out, { fail: { muse_keydates: () => ({ success: false, data: [], error: Object.assign(new Error("Not found"), { status: 404 }) }) } });
    const data = await loadPortfolio(client);
    assert.deepEqual(data.keyDates, []);
    assert.ok(data.projects.length > 0);
    assert.match(warned.join(" "), /muse_keydates/);
  } finally { console.warn = warn; }
  assert.deepEqual(toDataverse("keyDates", { name: "Gala", type: 100000002, start: "2027-04-24", end: null }),
    { muse_name: "Gala", muse_keydatetype: 100000002, muse_start: "2027-04-24", muse_end: null });
  assert.deepEqual(toDataverse("raidItems", { name: "Loan", waitingOnExternal: true }),
    { muse_name: "Loan", muse_waitingonexternal: true });
});

test("a host that never answers times out instead of hanging", async () => {
  const never = { retrieveMultipleRecordsAsync: () => new Promise(() => {}) };
  await assert.rejects(loadPortfolio(never, { timeoutMs: 30, sleep: async () => {} }), /timed out/);
  assert.equal(await withTimeout(Promise.resolve(7), 1000, "x"), 7);
});

test("built dist/ is a relative-path Vite bundle the Power Apps player can host", { skip: !existsSync(new URL("../dist/index.html", import.meta.url)) && "run npm run build" }, () => {
  const html = readFileSync(new URL("../dist/index.html", import.meta.url), "utf8");
  assert.match(html, /<div id="app">/);
  const scripts = [...html.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0, "index.html loads the bundle");
  for (const s of scripts) {
    assert.ok(s.startsWith("./"), s + " must be relative (the player serves the app from a nested path)");
    assert.ok(existsSync(new URL("../dist/" + s.slice(2), import.meta.url)), "dist/" + s + " missing");
  }
  for (const f of ["tests", "scripts", "package.json", "src"]) assert.ok(!existsSync(new URL("../dist/" + f, import.meta.url)), "dist/" + f + " should not ship");
});

test("WRITE_MAP columns and lookup navigation properties exist in schema/model.json", () => {
  for (const [collection, m] of Object.entries(WRITE_MAP)) {
    const t = model.tables.find((x) => x.entitySet === m.table);
    assert.ok(t, collection + ": unknown table " + m.table);
    assert.equal(m.pk, t.schemaName.toLowerCase() + "id");
    const cols = new Set([t.primaryName.schemaName.toLowerCase(), ...(t.attributes ?? []).map((a) => a.schemaName.toLowerCase())]);
    for (const c of Object.values(m.fields)) assert.ok(cols.has(c), m.table + "." + c + " not in model.json");
    for (const [nav, set] of Object.values(m.lookups ?? {})) {
      const rel = model.relationships.find((r) => r.referencing === t.schemaName && r.lookupSchemaName === nav);
      assert.ok(rel, m.table + ": no relationship with lookup " + nav);
      assert.equal(rel.referenced === "systemuser" ? "systemusers" : model.tables.find((x) => x.schemaName === rel.referenced).entitySet, set);
    }
    // every read column is written back (round-trip) except the key and lookups
    const read = new Set(QUERIES[collection].select.filter((c) => c !== m.pk && !c.startsWith("_") && !SYSTEM_COLUMNS.has(c)));
    assert.deepEqual([...read].sort(), Object.values(m.fields).sort(), collection + ": read and write columns differ");
  }
});

test("toDataverse maps fields, binds lookups and clears with null", () => {
  assert.deepEqual(toDataverse("projects", { name: "P", galleryId: "abc", progress: 10, baselineEnd: null, id: "ignored", bogus: 1 }),
    { muse_name: "P", "muse_GalleryId@odata.bind": "/muse_galleries(abc)", muse_progress: 10, muse_baselineend: null });
  assert.deepEqual(toDataverse("expenseLines", { expenseId: "e1", amount: 5 }), { "muse_ExpenseId@odata.bind": "/muse_expenses(e1)", muse_lineamount: 5 });
  assert.deepEqual(toDataverse("gates", { decision: null, decisionDate: null }), { muse_gatedecision: null, muse_decisiondate: null });
  assert.throws(() => toDataverse("nope", {}), /Unknown collection/);
});

test("a link that isn't a record id is refused before it reaches Dataverse (the 'New item' click-event bug)", async () => {
  const click = { type: "click", target: {}, nativeEvent: {} };
  assert.throws(() => toDataverse("raidItems", { name: "R", projectId: "p1", criterionId: click }), /criterionId link isn't a record id/);
  assert.throws(() => toDataverse("raidItems", { name: "R", projectId: "p1", criterionId: "x) or (y" }), /isn't a record id/);
  assert.throws(() => toDataverse("raidItems", { name: { bad: 1 } }), /name field isn't a plain value/);
  // A cleared link nulls the FK column on an update so the disassociation persists; a create leaves it absent.
  assert.deepEqual(toDataverse("raidItems", { name: "R", projectId: "p1", criterionId: null }),
    { muse_name: "R", "muse_ProjectId@odata.bind": "/muse_projects(p1)", _muse_criterionid_value: null });
  assert.deepEqual(toDataverse("raidItems", { name: "R", projectId: "p1", criterionId: null }, undefined, true),
    { muse_name: "R", "muse_ProjectId@odata.bind": "/muse_projects(p1)" }, "creating: a cleared link is simply absent");
  assert.deepEqual(toDataverse("raidItems", { name: "R", projectId: "p1", criterionId: "" }),
    { muse_name: "R", "muse_ProjectId@odata.bind": "/muse_projects(p1)", _muse_criterionid_value: null }, "an empty link clears too");
  const calls = [];
  const a = createDataverseAdapter({ async createRecordAsync(t, body) { calls.push(body); return { success: true, data: { muse_raiditemid: "R-1" } }; } });
  await assert.rejects(a.create("raidItems", { name: "R", projectId: "p1", criterionId: click }), /Creating the raid item failed: .*criterionId/);
  assert.equal(calls.length, 0, "nothing is sent");
});

test("adapter writes through the SDK client and reports failures readably", async () => {
  const calls = [];
  const client = {
    async createRecordAsync(t, body) { calls.push(["create", t, body]); return { success: true, data: { muse_raiditemid: "ABC-1" } }; },
    async updateRecordAsync(t, id, body) { calls.push(["update", t, id, body]); return { success: true }; },
    async deleteRecordAsync(t, id) { calls.push(["delete", t, id]); return { success: false, error: { status: 403, message: "nope" } }; }
  };
  let ready = 0;
  const a = createDataverseAdapter(client, { before: async () => { ready++; } });
  assert.deepEqual(await a.create("raidItems", { name: "R", projectId: "p1", type: 100000000 }), { id: "abc-1" });
  assert.deepEqual(calls[0], ["create", "muse_raiditems", { muse_name: "R", "muse_ProjectId@odata.bind": "/muse_projects(p1)", muse_raidtype: 100000000 }]);
  await a.update("gates", "g1", { readiness: 70 });
  assert.deepEqual(calls[1], ["update", "muse_gates", "g1", { muse_readiness: 70 }]);
  await a.update("gates", "g1", { notAField: 1 });
  assert.equal(calls.length, 2, "empty bodies are not sent");
  await assert.rejects(a.remove("projects", "p1"), /Deleting the project failed: access denied \(403\)/);
  assert.equal(ready, 4, "every call waits for the host first");
  const noId = createDataverseAdapter({ createRecordAsync: async () => ({ success: true, data: undefined }) });
  assert.equal(await noId.create("locations", { name: "L" }), null, "unknown id -> the app re-reads");
});

test("a cleared link reaches Dataverse as a nulled FK column, and restore re-creates under the original id", async () => {
  const calls = [];
  const client = {
    async createRecordAsync(t, body) { calls.push(["create", t, body]); return { success: true, data: { muse_raiditemid: body.muse_raiditemid ?? "NEW-1" } }; },
    async updateRecordAsync(t, id, body) { calls.push(["update", t, id, body]); return { success: true }; },
    async deleteRecordAsync(t, id) { calls.push(["delete", t, id]); return { success: true }; }
  };
  const a = createDataverseAdapter(client);
  // Unlinking a RAID item from its Scope item persists: the FK column goes out as null.
  await a.update("raidItems", "r1", { criterionId: null });
  assert.deepEqual(calls[0], ["update", "muse_raiditems", "r1", { _muse_criterionid_value: null }]);
  // Restoring a deleted row re-creates it under its original id, references intact.
  const restored = await a.restore("raidItems", { id: "R-9", name: "R", projectId: "p1", criterionId: "c1" });
  assert.deepEqual(restored, { id: "r-9" });
  assert.deepEqual(calls[1], ["create", "muse_raiditems", {
    muse_name: "R", "muse_ProjectId@odata.bind": "/muse_projects(p1)",
    "muse_CriterionId@odata.bind": "/muse_gatecriterions(c1)", muse_raiditemid: "R-9"
  }]);
  // A host that issues its own key fails loudly and removes the mis-keyed stray.
  const stray = createDataverseAdapter({
    async createRecordAsync(t, body) { return { success: true, data: { muse_raiditemid: "HOST-1" } }; },
    async deleteRecordAsync(t, id) { calls.push(["delete", t, id]); return { success: true }; }
  });
  await assert.rejects(stray.restore("raidItems", { id: "R-9", name: "R" }), /would not reuse its record id/);
  assert.deepEqual(calls[calls.length - 1], ["delete", "muse_raiditems", "host-1"], "the stray row is cleaned up");
});

test("retired schema stays retired: not in the model's relationships, not read or written by the app", () => {
  for (const r of model.retired?.relationships ?? []) {
    assert.ok(!model.relationships.some((x) => x.schemaName === r.schemaName || (x.referencing === r.referencing && x.lookupLogical === r.lookupLogical)), r.schemaName + " is back in the model");
    for (const q of Object.values(QUERIES)) assert.ok(!q.select.includes("_" + r.lookupLogical + "_value") || q.table !== r.referencing + "s", r.lookupLogical + " is still read");
    for (const m of Object.values(WRITE_MAP)) for (const [nav] of Object.values(m.lookups ?? {})) assert.notEqual(nav.toLowerCase(), r.lookupLogical, r.lookupLogical + " is still written");
  }
});

test("an environment without the approval-template columns still loads, and writes leave those columns out", async () => {
  const { out } = seedAsDataverse();
  const base = fakeClient(out);
  // Dataverse answers 400 when a query names a column the table doesn't have.
  const client = {
    ...base,
    async retrieveMultipleRecordsAsync(table, opts) {
      if (table === "muse_expenses" && opts.select?.includes("muse_paymentmethod")) return { success: false, error: { status: 400, message: "Could not find a property named 'muse_paymentmethod'" } };
      return base.retrieveMultipleRecordsAsync(table, opts);
    },
    writes: [],
    async createRecordAsync(t, body) { this.writes.push(body); return { success: true, data: { muse_expenseid: "E-1" } }; },
    async updateRecordAsync(t, id, body) { this.writes.push(body); return { success: true }; }
  };
  const warn = console.warn; console.warn = () => {};
  try {
    const adapter = createDataverseAdapter(client, { sleep: async () => {} });
    const data = await adapter.load();
    assert.ok(data.expenses.length > 0, "expenses still load");
    assert.ok(data.missing.expenses.has("paymentMethod"));
    await adapter.create("expenses", { name: "x", projectId: "p1", amount: 5, paymentMethod: 100000000, sourceOfFunds: "1" });
    assert.deepEqual(Object.keys(client.writes[0]).sort(), ["muse_ProjectId@odata.bind", "muse_amount", "muse_name"].sort());
    await adapter.update("expenses", "E-1", { approvedOn: "2026-11-20T18:00:00Z" });
    assert.equal(client.writes.length, 1, "a patch of only missing columns sends nothing");
  } finally { console.warn = warn; }
});

test("expenses read the template columns, the people as lookups, and the day the request was raised", () => {
  const q = QUERIES.expenses.select;
  for (const c of ["muse_paymentmethod", "muse_sourceoffunds", "muse_approvedon", "_muse_spendowner_value", "_muse_requestedby_value", "_muse_approvedby_value", "createdon"]) assert.ok(q.includes(c), c);
  const p = toPortfolio({ ...Object.fromEntries(Object.keys(QUERIES).map((k) => [k, []])),
    locations: [{ muse_locationid: "L1", muse_name: "L" }], galleries: [{ muse_galleryid: "G1", muse_name: "G", _muse_locationid_value: "L1" }],
    projects: [{ muse_projectid: "P1", muse_name: "P", _muse_galleryid_value: "G1" }],
    expenses: [{ muse_expenseid: "E1", muse_name: "x", _muse_projectid_value: "P1", _muse_approvedby_value: "U-9", muse_approvedon: "2026-11-20T18:00:00Z", createdon: "2026-11-18T15:00:00Z" }] });
  assert.equal(p.expenses[0].approvedById, "u-9");
  assert.equal(p.expenses[0].approvedOn, "2026-11-20T18:00:00Z");
  assert.equal(p.expenses[0].submittedOn, "2026-11-18");
  assert.deepEqual(toDataverse("expenses", { approvedById: "u-9" }), { "muse_ApprovedBy@odata.bind": "/systemusers(u-9)" });
});

test("saved files get a plain name: Dataverse takes it in a header that refuses '–' and '·'", async () => {
  const name = "Approval – 408 special exhibition – Conservation treatment · three works – 2026-11-21.pdf";
  const plain = storedFileName(name);
  assert.equal(plain, "Approval - 408 special exhibition - Conservation treatment - three works - 2026-11-21.pdf");
  assert.match(plain, /^[\x20-\x7e]+$/);
  assert.equal(storedFileName("Musée façade.pdf"), "Musee facade.pdf");
  let uploaded;
  const client = { uploadFileToRecord: async (...a) => { uploaded = a; return { success: true }; } };
  await createDataverseAdapter(client).saveFile("expenses", "e1", "muse_approvalrecord", name, new Uint8Array([1]));
  assert.equal(uploaded[3], plain);
});
