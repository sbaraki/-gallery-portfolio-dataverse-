/* Smoke test: runs the real renderer (src/app.js) against a minimal DOM stub and the real
 * data/portfolio.json, asserting the rendered structure. No browser or npm deps needed. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeData, validateData } from "../src/model.js";

function makeEl(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    className: "",
    textContent: "",
    value: "",
    style: {},
    attrs: {},
    children: [],
    listeners: {},
    scrollLeft: 0,
    scrollTop: 0,
    clientWidth: 1200,
    focused: false,
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    append(...kids) { for (const k of kids) this.children.push(k); },
    replaceChildren(...kids) { this.children = kids; },
    focus() { this.focused = true; if (globalThis.document) globalThis.document.activeElement = this; },
    dispatch(type, ev = {}) { for (const fn of this.listeners[type] ?? []) fn({ target: this, ...ev }); }
  };
}

function collect(el, cls, out = []) {
  if (typeof el.className === "string" && el.className.split(" ").includes(cls)) out.push(el);
  for (const c of el.children || []) collect(c, cls, out);
  return out;
}

function textOf(el) {
  return (el.textContent || "") + el.children.map(textOf).join(" ");
}

test("app renders the seeded portfolio, filters, exports and edits via the agent API", async () => {
  const root = makeEl("div");
  const realJson = readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8");
  let stored = JSON.parse(realJson);
  let lastPut = null;
  globalThis.document = {
    createElement: (t) => makeEl(t),
    addEventListener() {},
    activeElement: null,
    getElementById: () => root
  };
  const { createApp } = await import("../src/app.js");
  const fetchImpl = async (url, opts) => {
    if (url.endsWith("/api/health")) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (url.endsWith("/api/portfolio") && opts && opts.method === "PUT") {
      lastPut = JSON.parse(opts.body);
      try {
        stored = validateData(normalizeData(lastPut));
        return { ok: true, status: 200, json: async () => ({ ok: true, counts: { locations: 3, galleries: 6, projects: 7, gates: 6 } }) };
      } catch (e) {
        return { ok: false, status: 422, json: async () => ({ ok: false, problems: [e.message] }) };
      }
    }
    if (url.endsWith("/api/portfolio")) return { ok: true, status: 200, json: async () => stored };
    return { ok: true, status: 200, json: async () => JSON.parse(realJson) };
  };
  const app = createApp(root, { fetchImpl });
  await app.load();

  assert.equal(app.state.error, undefined);
  assert.equal(app.state.loading, false);
  assert.equal(app.state.api, true, "agent API detected");

  const rows = collect(root, "gt-row");
  assert.equal(rows.length, 17, "16 portfolio rows + 1 gate lane");
  assert.equal(collect(root, "gt-bar").length, 16);
  assert.equal(collect(root, "gt-chip").length, 6);
  assert.ok(collect(root, "gt-headcell").length >= 8, "year + quarter header cells at quarters zoom");
  assert.ok(collect(root, "gt-vline").length > 5);
  assert.equal(collect(root, "gt-gateline").length, 6);
  const fills = collect(root, "gt-fill");
  assert.equal(fills.length, 16);
  assert.ok(fills.every((f) => f.attrs.role === "progressbar" && f.attrs["aria-valuenow"] !== undefined),
    "progress fills exposed to assistive tech");
  assert.match(textOf(collect(root, "gt-status")[0]), /3 locations · 6 galleries · 7 projects · 6 gates/);

  // toolbar: search box, status filter chips, export buttons
  assert.equal(collect(root, "gt-search").length, 1);
  const chipLabels = collect(root, "gt-chipbtn").map((b) => b.textContent);
  assert.deepEqual(chipLabels, ["All", "In progress", "Complete", "At risk"]);

  // bars and chips are buttons with aria labels
  const bar = collect(root, "gt-bar")[0];
  assert.equal(bar.tagName, "BUTTON");
  assert.ok(bar.attrs["aria-label"].includes("percent complete"));
  const chip = collect(root, "gt-chip")[0];
  assert.equal(chip.tagName, "BUTTON");
  assert.ok(chip.attrs["aria-label"].includes("decision due"));

  // exports
  const csv = app.exportCSV();
  assert.equal(csv.trim().split("\n").length, 23, "header + 16 rows + 6 gates");
  assert.deepEqual(JSON.parse(app.exportJSON()).locations.length, 3);

  // name search narrows rows (matches + ancestors) and gates
  app.setQuery("408");
  assert.equal(collect(root, "gt-row").length, 5, "loc-main + gal-408 + 2 projects + gate lane");
  assert.equal(collect(root, "gt-chip").length, 1, "only the Gallery 408 gate");
  app.clearFilters();
  assert.equal(collect(root, "gt-row").length, 17);

  // status filter
  app.setStatusFilter(100000002);
  assert.equal(collect(root, "gt-row").length, 9, "8 at-risk rows (matches + subtrees + ancestors) + gate lane");
  app.setStatusFilter(100000002);
  assert.equal(collect(root, "gt-row").length, 17, "clicking the active chip clears it");

  // clicking a bar opens the details drawer with an edit form (API mode on)
  bar.dispatch("click");
  assert.equal(collect(root, "gt-drawer").length, 1);
  assert.ok(collect(root, "gt-drawer")[0].attrs["aria-modal"] === "true");
  assert.equal(collect(root, "gt-form").length, 1, "edit form visible in agent API mode");

  // save an edit through the API path (select a project row explicitly)
  app.select({ type: "row", id: "prj-408-install" });
  const selId = app.state.selected.id;
  const res = await app.saveEdit({ progress: 80 });
  assert.equal(res.ok, true);
  assert.equal(lastPut.projects.find((p) => p.id === selId).progress, 80, "PUT body carries the change");
  assert.equal(app.state.data.projects.find((p) => p.id === selId).progress, 80, "local state updated");

  // invalid edit is rejected client-side before any PUT
  const before = lastPut;
  const bad = await app.saveEdit({ galleryId: "gal-nope" });
  assert.equal(bad.ok, false);
  assert.equal(lastPut, before, "no PUT issued for an invalid payload");

  // gate drawer + gate edit
  app.closeDrawer();
  assert.equal(collect(root, "gt-drawer").length, 0);
  collect(root, "gt-chip")[0].dispatch("click");
  assert.equal(app.state.selected.type, "gate");
  const gateRes = await app.saveEdit({ readiness: 90 });
  assert.equal(gateRes.ok, true);
  assert.equal(lastPut.gates.find((g) => g.id === app.state.selected.id).readiness, 90);

  // collapse a location: its galleries and projects disappear
  app.closeDrawer();
  const chev = collect(root, "gt-chev")[0];
  assert.equal(chev.attrs["aria-label"], "Collapse Main Building");
  chev.dispatch("click");
  assert.equal(collect(root, "gt-row").length, 17 - 5, "loc-main hides 2 galleries + 3 projects");

  // zoom switch re-renders at a different pixels-per-day
  const inner = () => collect(root, "gt-inner")[0].style.width;
  const wQuarters = inner();
  app.state.zoom = "weeks";
  app.render();
  assert.ok(parseFloat(inner()) > parseFloat(wQuarters));

  // error state renders when the data file is missing and API mode is off
  const app2 = createApp(makeEl("div"), {
    fetchImpl: async (url) => url.includes("/api/")
      ? { ok: false, status: 404, json: async () => ({}) }
      : { ok: false, status: 404, json: async () => ({}) }
  });
  await app2.load();
  assert.match(app2.state.error, /HTTP 404/);
  assert.equal(app2.state.api, false);
});
