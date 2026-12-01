/* Many users, one dataset: retries that are safe, conflict stamps, the admin probe, and the store's
 * refusal to overwrite a colleague's newer change. A fake SDK client; no network. */
import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN_PROBE, QUERIES, TABLES, createDataverseAdapter, isAccessDenied, loadPortfolio, probeRole, toDataverse, toPortfolio } from "../src/dataverse.ts";
import { pruneUndo, staleRows } from "../src/data/store.ts";

const noSleep = async () => {};
const ok = (data: unknown[] = []) => ({ success: true, data });
const fail = (status: number, message = "x") => ({ success: false, data: [], error: Object.assign(new Error(message), { status }) });

/** A client whose answers for a table come from a queue of responses (the last one repeats). */
function scripted(answers: Record<string, unknown[]>) {
  const calls: { table: string; opts: Record<string, unknown> }[] = [];
  const next = (table: string) => { const q = answers[table] ?? [ok()]; return q.length > 1 ? q.shift() : q[0]; };
  return {
    calls,
    async retrieveMultipleRecordsAsync(table: string, opts: Record<string, unknown>) { calls.push({ table, opts }); const a = next(table); if (a instanceof Error) throw a; return a; },
    async createRecordAsync(table: string) { calls.push({ table, opts: { op: "create" } }); return next("create:" + table); },
    async updateRecordAsync(table: string) { calls.push({ table, opts: { op: "update" } }); return next("update:" + table); },
    async deleteRecordAsync(table: string) { calls.push({ table, opts: { op: "delete" } }); return next("delete:" + table); }
  };
}

test("reads ride out throttling and gateway hiccups, then succeed", async () => {
  const c = scripted({ muse_locations: [fail(429), fail(503), ok([{ muse_locationid: "L1", muse_name: "Main" }])] });
  const data = await loadPortfolio(c, { sleep: noSleep });
  assert.equal(data.locations.length, 1);
  assert.equal(c.calls.filter((x) => x.table === "muse_locations").length, 3);
});

test("reads give up after a few tries and say why", async () => {
  const c = scripted({ muse_locations: [fail(503, "Service Unavailable")] });
  await assert.rejects(loadPortfolio(c, { sleep: noSleep }), /Reading muse_locations failed: HTTP 503/);
  assert.equal(c.calls.filter((x) => x.table === "muse_locations").length, 4, "1 try + 3 retries");
});

test("writes retry only when Dataverse refused before running them (429); anything else is not repeated", async () => {
  const c = scripted({ "update:muse_raiditems": [fail(429), ok()], "create:muse_raiditems": [fail(503)] });
  const a = createDataverseAdapter(c, { sleep: noSleep });
  await a.update("raidItems", "r1", { name: "R" });
  assert.equal(c.calls.filter((x) => x.opts.op === "update").length, 2);
  await assert.rejects(a.create("raidItems", { name: "R", projectId: "p1" }), /Creating the raid item failed: HTTP 503/);
  assert.equal(c.calls.filter((x) => x.opts.op === "create").length, 1, "a create that may have run is never sent twice");
});

test("access denied is recognized however the host words it", () => {
  assert.ok(isAccessDenied({ status: 403 }));
  assert.ok(isAccessDenied([{ message: "Principal user (Id=…) is missing prvReadmuse_plantemplate privilege" }]));
  assert.ok(isAccessDenied({ message: "0x80040220" }));
  assert.ok(!isAccessDenied({ status: 404, message: "Not found" }));
});

test("the role comes from Dataverse: admins can read the probe table, members are refused", async () => {
  const probeSet = TABLES[ADMIN_PROBE].set;
  assert.equal(await probeRole(scripted({ [probeSet]: [ok([])] }), { sleep: noSleep }), "admin");
  assert.equal(await probeRole(scripted({ [probeSet]: [fail(403, "missing prvReadmuse_plantemplate privilege")] }), { sleep: noSleep }), "member");
  await assert.rejects(probeRole(scripted({ [probeSet]: [fail(500, "boom")] }), { sleep: noSleep }), /boom/, "unknown failures don't guess a role");
  const c = scripted({ [probeSet]: [ok([])] });
  await probeRole(c);
  assert.equal(c.calls[0].opts.top, 1, "the probe reads one row at most");
});

test("a member's load skips the admin-only table quietly instead of failing", async () => {
  const warn = console.warn; const warned: string[] = [];
  console.warn = (m: string) => warned.push(m);
  try {
    const c = scripted({ [TABLES[ADMIN_PROBE].set]: [fail(403, "missing prvReadmuse_plantemplate privilege")] });
    const data = await loadPortfolio(c, { sleep: noSleep });
    assert.deepEqual(data.templates, []);
    assert.deepEqual(warned, []);
  } finally { console.warn = warn; }
});

test("every row carries its change stamp; assignments keep their user even though users aren't loaded", () => {
  const data = toPortfolio({
    locations: [{ muse_locationid: "L1", muse_name: "Main", modifiedon: "2026-11-20T10:00:00Z" }],
    galleries: [{ muse_galleryid: "G1", muse_name: "G", _muse_locationid_value: "l1", modifiedon: "2026-11-20T10:01:00Z" }],
    projects: [{ muse_projectid: "P1", muse_name: "P", _muse_galleryid_value: "g1", muse_budgetapproved: 1250.5 }],
    projectMembers: [
      { muse_projectmemberid: "M1", muse_name: "Avery Chen", ram2_role: 877640001, _muse_projectid_value: "p1", _muse_userid_value: "U-1" },
      { muse_projectmemberid: "M2", muse_name: "Ghost", _muse_projectid_value: "gone" }
    ]
  });
  assert.equal(data.versions.locations?.l1, "2026-11-20T10:00:00Z");
  assert.equal(data.versions.galleries?.g1, "2026-11-20T10:01:00Z");
  assert.equal(data.projects[0].budget, 1250.5, "money keeps its cents");
  assert.deepEqual(data.projectMembers, [{ id: "m1", name: "Avery Chen", role: "Lead Curator", projectId: "p1", userId: "u-1" }]);
  assert.deepEqual(toDataverse("projectMembers", { role: "Lead Curator" }), { ram2_role: 877640001 });
  assert.deepEqual(toDataverse("projectMembers", { role: "" }), { ram2_role: null });
  assert.equal(data.dropped, 1, "the assignment on a missing project is an orphan");
  assert.ok(QUERIES.projectMembers.select.includes("_muse_userid_value"));
});

test("adapter.versions reads stamps for exactly the rows asked, in small batches", async () => {
  const ids = Array.from({ length: 20 }, (_, i) => "id" + i);
  const c = scripted({ muse_raiditems: [ok(ids.slice(0, 15).map((x) => ({ muse_raiditemid: x.toUpperCase(), modifiedon: "t1" }))), ok([{ muse_raiditemid: "ID15", modifiedon: "t2" }])] });
  const a = createDataverseAdapter(c, { sleep: noSleep });
  const v = await a.versions!("raidItems", ids);
  assert.equal(v.id0, "t1");
  assert.equal(v.id15, "t2");
  assert.equal(v.id19, undefined, "missing rows read as deleted");
  assert.equal(c.calls.length, 2);
  assert.match(String(c.calls[0].opts.filter), /^muse_raiditemid eq id0 or /);
});

test("a change is refused when someone else changed or deleted its rows since we read them", () => {
  const known = { raidItems: { r1: "t1", r2: "t1" } };
  assert.deepEqual(staleRows(known, { raidItems: { r1: "t1", r2: "t1" } }, [{ collection: "raidItems", id: "r1" }]), []);
  assert.deepEqual(staleRows(known, { raidItems: { r1: "t9", r2: "t1" } }, [{ collection: "raidItems", id: "r1" }, { collection: "raidItems", id: "r2" }]),
    [{ collection: "raidItems", id: "r1", deleted: false }]);
  assert.deepEqual(staleRows(known, { raidItems: { r2: "t1" } }, [{ collection: "raidItems", id: "r1" }]), [{ collection: "raidItems", id: "r1", deleted: true }]);
  assert.deepEqual(staleRows(known, {}, [{ collection: "raidItems", id: "new-row" }]), [], "rows we hold no stamp for can't be checked");
});

test("a refresh drops only the undo steps a colleague has since overtaken", () => {
  const stack = [
    { label: "mine, untouched", patches: [{ collection: "raidItems" as const, id: "r1" }] },
    { label: "overtaken", patches: [{ collection: "raidItems" as const, id: "r2" }] }
  ];
  const kept = pruneUndo(stack, { raidItems: { r1: "a", r2: "a" } }, { raidItems: { r1: "a", r2: "b" } }, (x) => x);
  assert.deepEqual(kept.map((s) => s.label), ["mine, untouched"]);
});
