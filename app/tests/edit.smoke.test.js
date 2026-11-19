/* Editing flows through the real renderer and a recording adapter: create via the form, inline
 * updates, board moves, gate decisions, expense approvals, undo, delete with cascade, and
 * rollback when the save fails. DOM stub only — no browser. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { byKey, collect, makeEl, textOf } from "./dom-stub.js";

const raw = readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8");
const settle = () => new Promise((r) => setTimeout(r, 0));

/** In-memory adapter that records every write; `failNext` makes the next write reject. */
function recordingAdapter() {
  let n = 0;
  const a = {
    kind: "dataverse", calls: [], failNext: false,
    async load() { return JSON.parse(raw); },
    async create(collection, record) { a.calls.push(["create", collection, record]); return check({ id: "guid-" + ++n }); },
    async update(collection, id, patch) { a.calls.push(["update", collection, id, patch]); return check(); },
    async remove(collection, id) { a.calls.push(["delete", collection, id]); return check(); }
  };
  function check(v) {
    if (a.failNext) { a.failNext = false; throw new Error("HTTP 403: access denied"); }
    return v;
  }
  return a;
}

async function boot(adapter) {
  const root = makeEl("div");
  globalThis.document = { createElement: (t) => makeEl(t), addEventListener() {}, activeElement: null, getElementById: () => root };
  const { createApp } = await import("../src/app.js");
  const app = createApp(root, { adapter, source: { badge: { label: "Live · Dataverse", kind: "live" }, user: "Ada Curator" } });
  await app.load();
  return { app, root };
}

const typeInto = (el, value) => el.dispatch("input", { target: { value } });
const choose = (el, value) => el.dispatch("change", { target: { value: String(value) } });

test("create a project from the form: validation first, then saved with the adapter's id", async () => {
  const adapter = recordingAdapter();
  const { app, root } = await boot(adapter);
  assert.equal(collect(root, "gt-source")[0].textContent, "Live · Dataverse");
  assert.ok(byKey(root, "new"), "New menu in the app bar");

  app.navigate({ screen: "board" });
  byKey(root, "add-atrisk").dispatch("click");
  assert.equal(collect(root, "gt-dlg-title")[0].textContent, "New project");
  // submit empty -> errors, nothing saved
  await app.saveDialog(app.state.dialog);
  assert.deepEqual(Object.keys(app.state.dialog.errors).sort(), ["galleryId", "name"]);
  assert.match(textOf(root), /Check 2 fields below/);
  assert.equal(adapter.calls.length, 0);

  typeInto(byKey(root, "form-name"), "Loan courier logistics");
  choose(byKey(root, "form-galleryId"), "gal-vis");
  typeInto(byKey(root, "form-end"), "2027-02-12");
  typeInto(byKey(root, "form-budget"), "18,500");
  await app.saveDialog(app.state.dialog);
  await settle();
  assert.equal(app.state.dialog, null);
  const [kind, coll, rec] = adapter.calls[0];
  assert.deepEqual([kind, coll], ["create", "projects"]);
  assert.equal(rec.name, "Loan courier logistics");
  assert.equal(rec.status, 100000002, "the column's status is the default");
  assert.equal(rec.budget, 18500);
  assert.ok(!("id" in rec), "temporary ids never reach the server");
  const p = app.state.data.projects.find((x) => x.name === "Loan courier logistics");
  assert.equal(p.id, "guid-1", "temp id swapped for the saved id");
  assert.equal(collect(root, "gt-pcard").length, 11);
  assert.match(app.state.notice, /Project created/);
  assert.equal(app.state.noticeAction.label, "Undo");
});

test("inline edits, board moves, undo, and rollback on a failed save", async () => {
  const adapter = recordingAdapter();
  const { app, root } = await boot(adapter);
  app.navigate({ screen: "project", id: "prj-408-install" });
  choose(byKey(root, "proj-status"), 100000002);
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "projects", "prj-408-install", { status: 100000002 }]);
  assert.equal(app.state.data.projects.find((x) => x.id === "prj-408-install").status, 100000002);

  // undo restores the previous value through the adapter too
  await app.state.noticeAction.run();
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "projects", "prj-408-install", { status: 100000001 }]);

  // board: dropping a card on another column changes its status (Complete also sets 100%)
  app.navigate({ screen: "board" });
  const complete = collect(root, "gt-col").find((c) => c.attrs["aria-label"].startsWith("Complete"));
  complete.dispatch("drop", { preventDefault() {}, currentTarget: complete, dataTransfer: { getData: () => "prj-408-mockup" } });
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "projects", "prj-408-mockup", { status: 100000003, progress: 100 }]);

  // a failed save rolls the change back and says why
  adapter.failNext = true;
  const res = await app.update("projects", "prj-vis-mne", { progress: 5 });
  assert.equal(res, false);
  assert.equal(app.state.data.projects.find((x) => x.id === "prj-vis-mne").progress, 90, "rolled back");
  assert.equal(app.state.noticeError, true);
  assert.match(app.state.notice, /Couldn't save: HTTP 403: access denied/);
  assert.equal(app.state.saving, 0);
});

test("record actions: gate decision, criteria, expense approvals, RAID status, delete with cascade", async () => {
  const adapter = recordingAdapter();
  const { app, root } = await boot(adapter);

  app.navigate({ screen: "gate", id: "gate-408" });
  byKey(root, "dec-100000001").dispatch("change");
  collect(root, "gt-decide")[0].dispatch("submit", { preventDefault() {} });
  await settle();
  const [, , gid, patch] = adapter.calls.at(-1);
  assert.equal(gid, "gate-408");
  assert.equal(patch.decision, 100000001);
  assert.equal(patch.status, 100000002);
  assert.match(patch.decisionBy, /Ada Curator for the Exhibitions committee/);
  assert.ok(byKey(root, "gate-reopen"));

  byKey(root, "crit-2-pass").dispatch("click"); // O&M manual: fail -> met
  await settle();
  assert.match(adapter.calls.at(-1)[3].criteriaNote, /Operations & maintenance manual \(pass, 2 of 5 sections\)/);

  app.navigate({ screen: "project", id: "prj-408-mockup", tab: "budget" });
  byKey(root, "exp-approve-ex-408m-dehum").dispatch("click"); // $2,400: under the threshold, curator approval posts it
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "expenses", "ex-408m-dehum", { status: 100000002, step: 4 }]);
  byKey(root, "exp-approve-ex-408m-cons").dispatch("click"); // $8,900: waiting at the Director, approve and post
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "expenses", "ex-408m-cons", { status: 100000002, step: 4 }]);

  app.navigate({ screen: "project", id: "prj-vis-mne", tab: "budget" });
  byKey(root, "exp-approve-ex-vis-comm").dispatch("click"); // $14,200: over the threshold, goes on to the Director
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "expenses", "ex-vis-comm", { status: 100000001, step: 3 }]);

  app.navigate({ screen: "project", id: "prj-408-install", tab: "raid" });
  choose(byKey(root, "raid-st-rd-408i-av"), 100000002);
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "raidItems", "rd-408i-av", { status: 100000002 }]);

  // delete the project: confirm dialog names the cascade, then leaves the screen
  app.askDelete("projects", "prj-408-install");
  assert.match(textOf(collect(root, "gt-dialog")[0]), /This also deletes 4 RAID items, 9 expense lines, 5 expenses/);
  await app.confirmDelete(app.state.dialog);
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["delete", "projects", "prj-408-install"]);
  assert.equal(app.state.route.screen, "timeline");
  assert.ok(!app.state.data.expenses.some((e) => e.projectId === "prj-408-install"), "children removed locally like Dataverse's cascade");
});

test("timeline: drawer edit button and keyboard rescheduling of a bar", async () => {
  const adapter = recordingAdapter();
  const { app, root } = await boot(adapter);
  const bar = byKey(root, "bar-prj-408-install");
  bar.dispatch("keydown", { altKey: true, shiftKey: true, key: "ArrowRight", preventDefault() {} });
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "projects", "prj-408-install", { start: "2026-10-05", end: "2026-12-04" }]);
  byKey(root, "bar-prj-408-install").dispatch("keydown", { altKey: true, key: "]", preventDefault() {} });
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "projects", "prj-408-install", { end: "2026-12-05" }]);
  byKey(root, "gate-gate-408").dispatch("keydown", { altKey: true, key: "ArrowLeft", preventDefault() {} });
  await settle();
  assert.deepEqual(adapter.calls.at(-1), ["update", "gates", "gate-408", { due: "2027-01-28" }]);

  byKey(root, "bar-gal-408").dispatch("click");
  byKey(root, "drawer-edit").dispatch("click");
  assert.equal(app.state.dialog.collection, "galleries");
  assert.equal(app.state.dialog.values.name, "Gallery 408 · Special Exhibitions");
  app.closeDialog();
  assert.equal(app.state.dialog, null);
});

test("a read-only source shows no editing controls", async () => {
  const root = makeEl("div");
  globalThis.document = { createElement: (t) => makeEl(t), addEventListener() {}, activeElement: null, getElementById: () => root };
  const { createApp } = await import("../src/app.js");
  const app = createApp(root, { loadData: async () => JSON.parse(raw) });
  await app.load();
  assert.equal(byKey(root, "new"), null);
  app.navigate({ screen: "project", id: "prj-408-install", tab: "budget" });
  assert.equal(byKey(root, "exp-new"), null);
  assert.equal(byKey(root, "proj-edit"), null);
  assert.equal(await app.update("projects", "prj-408-install", { progress: 1 }), false);
});
