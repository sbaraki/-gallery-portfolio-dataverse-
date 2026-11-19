/* Data layer: ops (apply / cascade / undo / id swap), validation, the local adapter's journal,
 * form parsing, and the pure record actions (gate decisions, expense approvals, criteria). */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeData, validateData } from "../src/model.js";
import {
  addDays, applyOp, createLocalAdapter, descendants, diff, inverseOp, isTempId, noun, replaceId, tempId, todayIso, validateRecord
} from "../src/store.js";
import { cascadeSummary, formState, parseValue, readForm } from "../src/forms.js";
import {
  criteriaReadiness, decisionPatch, expenseActions, parseCriteria, reopenPatch, serializeCriteria
} from "../src/workspace.js";

const raw = JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8"));
const data = () => validateData(normalizeData(raw));

test("applyOp: create, update (null clears a field), cascading delete", () => {
  let d = data();
  d = applyOp(d, { type: "create", collection: "raidItems", record: { id: "r1", name: "New", projectId: "prj-408", type: 100000000 } });
  assert.ok(d.raidItems.some((r) => r.id === "r1"));
  d = applyOp(d, { type: "update", collection: "projects", id: "prj-408", patch: { progress: 90, baselineEnd: null } });
  const p = d.projects.find((x) => x.id === "prj-408");
  assert.equal(p.progress, 90);
  assert.ok(!("baselineEnd" in p), "cleared field removed, not left as null");

  const gone = descendants(d, "galleries", "gal-408").map((x) => x.collection);
  assert.ok(gone.includes("projects") && gone.includes("gates") && gone.includes("raidItems") && gone.includes("expenseLines"), "gates cascade through their project now");
  const before = data();
  const after = applyOp(d, { type: "delete", collection: "galleries", id: "gal-408" });
  assert.equal(after.galleries.length, before.galleries.length - 1);
  assert.ok(!after.projects.some((x) => x.galleryId === "gal-408"));
  assert.ok(!after.gates.some((x) => x.projectId === "prj-408"));
  assert.ok(!after.raidItems.some((x) => x.projectId === "prj-408"));
  assert.ok(!after.expenseLines.some((x) => x.expenseId === "ex-408i-av"));
  validateData(after); // still referentially intact
  assert.equal(before.projects.length, data().projects.length, "inputs are not mutated");
});

test("inverseOp undoes updates and creates; replaceId swaps a temp id in children too", () => {
  const d = data();
  const op = { type: "update", collection: "projects", id: "prj-408", patch: { progress: 10, baselineEnd: "2027-01-01" } };
  const inv = inverseOp(d, op);
  assert.deepEqual(inv.patch, { progress: 64, baselineEnd: "2027-01-15" });
  const back = applyOp(applyOp(d, op), inv);
  const plain = (o) => JSON.parse(JSON.stringify(o)); // normalized records carry explicit undefined keys
  assert.deepEqual(plain(back.projects.find((x) => x.id === "prj-408")), plain(d.projects.find((x) => x.id === "prj-408")));
  assert.deepEqual(inverseOp(d, { type: "create", collection: "gates", record: { id: "g9" } }), { type: "delete", collection: "gates", id: "g9" });
  assert.equal(inverseOp(d, { type: "delete", collection: "gates", id: "gate-408-g3" }), null, "deletes are confirmed, not undone");

  const t = tempId("projects");
  assert.ok(isTempId(t));
  let x = applyOp(d, { type: "create", collection: "projects", record: { id: t, name: "P", galleryId: "gal-408" } });
  x = applyOp(x, { type: "create", collection: "raidItems", record: { id: "r", name: "R", projectId: t } });
  x = replaceId(x, "projects", t, "guid-1");
  assert.ok(x.projects.some((p) => p.id === "guid-1"));
  assert.equal(x.raidItems.find((r) => r.id === "r").projectId, "guid-1");
});

test("validateRecord: required, ranges, lengths, dates in order, lookups exist", () => {
  const d = data();
  assert.deepEqual(validateRecord("projects", { name: "", galleryId: "gal-408" }, d), { name: "Required" });
  assert.deepEqual(Object.keys(validateRecord("projects", {}, d)).sort(), ["galleryId", "name"]);
  const e = validateRecord("projects", { name: "x", galleryId: "nope", progress: 140, budget: -1, start: "2026-05-01", end: "2026-04-01" }, d);
  assert.equal(e.galleryId, "Pick an existing gallery");
  assert.equal(e.progress, "Enter 0 to 100");
  assert.equal(e.budget, "Enter an amount of 0 or more");
  assert.equal(e.end, "Finish can't be before the start");
  assert.deepEqual(Object.keys(validateRecord("gates", {}, d)).sort(), ["due", "name", "projectId"], "gates hang off projects now");
  assert.equal(validateRecord("gates", { name: "G", projectId: "nope", due: "2026-01-01" }, d).projectId, "Pick an existing project");
  assert.equal(validateRecord("gates", { name: "G", projectId: "prj-408", due: "2026-1-1", label: "G12345678901" }, d).due, "Use a valid date");
  assert.match(validateRecord("gates", { name: "G", projectId: "prj-408", due: "2026-01-01", label: "G12345678901" }, d).label, /under 10/);
  assert.equal(validateRecord("locations", { name: "L", color: "blue" }, d).color, "Use a colour like #3E85D6");
  assert.deepEqual(validateRecord("raidItems", { name: "R", projectId: "prj-408", type: 100000000 }, d), {});
  assert.equal(noun("raidItems", 2), "RAID items");
  assert.equal(noun("galleries", 2), "galleries");
});

test("diff keeps only changed fields and marks cleared ones null", () => {
  assert.deepEqual(diff({ id: "a", name: "A", progress: 5, end: "2026-01-01" }, { id: "a", name: "A", progress: 6, end: "" }), { progress: 6, end: null });
  assert.deepEqual(diff({ name: "A" }, { name: "A", forum: undefined }), {});
});

test("dates: todayIso is the local calendar date; addDays crosses months and years", () => {
  assert.equal(todayIso(new Date(2026, 10, 18, 23, 30)), "2026-11-18");
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
});

test("local adapter replays its journal from storage on load and reset() forgets it", async () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const fetchImpl = async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(raw)) });
  const a = createLocalAdapter({ fetchImpl, storage });
  const { id } = await a.create("raidItems", { name: "Journalled", projectId: "prj-408", type: 100000001 });
  assert.ok(id.startsWith("local-"));
  await a.update("projects", "prj-408", { progress: 99 });
  await a.remove("gates", "gate-205-g1");
  assert.equal(a.pendingChanges, 3);

  const b = createLocalAdapter({ fetchImpl, storage }); // a fresh page load
  const d = validateData(normalizeData(await b.load()));
  assert.ok(d.raidItems.some((r) => r.id === id && r.name === "Journalled"));
  assert.equal(d.projects.find((p) => p.id === "prj-408").progress, 99);
  assert.ok(!d.gates.some((g) => g.id === "gate-205-g1"));
  b.reset();
  const c = validateData(normalizeData(await createLocalAdapter({ fetchImpl, storage }).load()));
  assert.equal(c.gates.length, raw.gates.length);

  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() {} };
  const e = createLocalAdapter({ fetchImpl, storage: blocked });
  await e.update("projects", "prj-408", { progress: 1 }); // degrades to memory, no throw
  assert.equal((await e.load()).projects.length, raw.projects.length);
});

test("forms: parse typed values, expenses total their lines, cascade summary", () => {
  assert.equal(parseValue("money", "$4,200"), 4200);
  assert.ok(Number.isNaN(parseValue("percent", "abc")));
  assert.equal(parseValue("date", ""), undefined);
  const d = data();
  const dlg = formState(d, "expenses", { defaults: { projectId: "prj-408", status: 100000000, step: 1 } });
  dlg.values.name = "Crates";
  dlg.lines.push({ name: "Crate A", amount: 1200 }, { name: "Crate B", amount: 800 });
  const r = readForm(d, dlg);
  assert.deepEqual(r.errors, {});
  assert.equal(r.record.amount, 2000);
  assert.equal(r.record.status, 100000000, "fields the form doesn't show are kept");
  dlg.lines.push({ name: "", amount: -5 });
  assert.deepEqual(readForm(d, dlg).lineErrors[2], { name: "Required", amount: "Amount" });
  const edit = formState(d, "expenses", { id: "ex-408i-av" });
  assert.equal(edit.lines.length, 3, "editing an expense loads its lines");
  assert.equal(cascadeSummary(d, "projects", "prj-408"), "This also deletes 7 RAID items, 14 expense lines, 9 expenses, 4 gates.");
  assert.equal(cascadeSummary(d, "gates", "gate-408-g3"), "");
});

test("gate decision and criteria round-trip", () => {
  assert.deepEqual(decisionPatch(100000001, { today: "2026-11-18", by: "Nov 18 · committee" }),
    { decision: 100000001, status: 100000002, decisionDate: "2026-11-18", decisionBy: "Nov 18 · committee" });
  assert.equal(decisionPatch(100000002, {}).status, 100000001, "Hold stays in review");
  assert.equal(decisionPatch(100000003, {}).status, 100000003, "Recycle fails the gate");
  assert.deepEqual(reopenPatch(), { decision: null, decisionDate: null, decisionBy: null, status: 100000001 });

  const g = data().gates.find((x) => x.id === "gate-408-g4");
  const items = parseCriteria(g.criteriaNote, g.status);
  assert.deepEqual(parseCriteria(serializeCriteria(items), g.status), items, "serialize is the inverse of parse");
  const edited = serializeCriteria([{ text: "Signage (final) · installed", state: "pass" }, { text: "  ", state: "pending" }]);
  assert.equal(edited, "Signage final - installed (pass)", "separators and parens in text can't corrupt the memo");
  assert.equal(criteriaReadiness(items), 40, "2 of 5 criteria met");
});

test("expense approval actions follow the $5,000 threshold", () => {
  const small = { amount: 3000, status: 100000000, step: 1 };
  assert.deepEqual(expenseActions(small).map((a) => [a.key, a.patch]),
    [["approve", { status: 100000002, step: 4 }], ["return", { status: 100000003, step: 0 }]]);
  const big = { amount: 8000, status: 100000001, step: 2 };
  assert.deepEqual(expenseActions(big)[0].patch, { status: 100000001, step: 3 }, "curator sends big spend to the Director");
  assert.deepEqual(expenseActions({ ...big, step: 3 })[0], { key: "approve", label: "Director approve and post", patch: { status: 100000002, step: 4 } });
  assert.deepEqual(expenseActions({ amount: 1, status: 100000003, step: 0 }).map((a) => a.key), ["resubmit"]);
  assert.deepEqual(expenseActions({ amount: 1, status: 100000002, step: 4 }), []);
});
