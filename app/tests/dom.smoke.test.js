/* Smoke test: runs the real renderer (src/app.js) against a minimal DOM stub and the real
 * data/portfolio.json, asserting the rendered structure. No browser or npm deps needed. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

test("app renders the seeded portfolio, filters and exports", async () => {
  const root = makeEl("div");
  const realJson = readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8");
  globalThis.document = {
    createElement: (t) => makeEl(t),
    addEventListener() {},
    activeElement: null,
    getElementById: () => root
  };
  const { createApp } = await import("../src/app.js");
  const fetchImpl = async (url) =>
    url.endsWith("data/portfolio.json")
      ? { ok: true, status: 200, json: async () => JSON.parse(realJson) }
      : { ok: false, status: 404, json: async () => ({}) };
  const app = createApp(root, { fetchImpl });
  await app.load();

  assert.equal(app.state.error, undefined);
  assert.equal(app.state.loading, false);

  const rows = collect(root, "gt-row");
  assert.equal(rows.length, 20, "19 portfolio rows + 1 gate lane");
  assert.equal(collect(root, "gt-bar").length, 19);
  assert.equal(collect(root, "gt-chip").length, 6);
  assert.ok(collect(root, "gt-headcell").length >= 8, "year + quarter header cells at quarters zoom");
  assert.ok(collect(root, "gt-vline").length > 5);
  assert.equal(collect(root, "gt-gateline").length, 6);
  const fills = collect(root, "gt-fill");
  assert.equal(fills.length, 19);
  assert.ok(fills.every((f) => f.attrs.role === "progressbar" && f.attrs["aria-valuenow"] !== undefined),
    "progress fills exposed to assistive tech");
  assert.match(textOf(collect(root, "gt-status")[0]), /3 locations · 6 galleries · 10 projects · 6 gates/);

  // toolbar: search box, status filter chips, export buttons
  assert.equal(collect(root, "gt-search").length, 1);
  const chipLabels = collect(root, "gt-chipbtn").map((b) => b.textContent);
  assert.deepEqual(chipLabels, ["All", "In progress", "Complete", "At risk", "Upcoming"]);

  // bars and chips are buttons with aria labels
  const bar = collect(root, "gt-bar")[0];
  assert.equal(bar.tagName, "BUTTON");
  assert.ok(bar.attrs["aria-label"].includes("percent complete"));
  const chip = collect(root, "gt-chip")[0];
  assert.equal(chip.tagName, "BUTTON");
  assert.ok(chip.attrs["aria-label"].includes("decision due"));

  // exports
  const csv = app.exportCSV();
  assert.equal(csv.trim().split("\n").length, 26, "header + 19 rows + 6 gates");
  assert.equal(JSON.parse(app.exportJSON()).projects.length, 10);

  // name search narrows rows (matches + ancestors) and gates
  app.setQuery("408");
  assert.equal(collect(root, "gt-row").length, 5, "loc-main + gal-408 + 2 projects + gate lane");
  assert.equal(collect(root, "gt-chip").length, 1, "only the Gallery 408 gate");
  app.clearFilters();
  assert.equal(collect(root, "gt-row").length, 20);

  // status filter
  app.setStatusFilter(100000002);
  assert.equal(collect(root, "gt-row").length, 10, "9 at-risk rows (matches + subtrees + ancestors) + gate lane");
  app.setStatusFilter(100000002);
  assert.equal(collect(root, "gt-row").length, 20, "clicking the active chip clears it");

  // clicking a bar opens the read-only details drawer; Escape path via closeDrawer removes it
  bar.dispatch("click");
  assert.equal(collect(root, "gt-drawer").length, 1);
  assert.ok(collect(root, "gt-drawer")[0].attrs["aria-modal"] === "true");
  assert.equal(collect(root, "gt-form").length, 0, "no edit form — the app is read-only");
  app.closeDrawer();
  assert.equal(collect(root, "gt-drawer").length, 0);

  // gate chip opens gate details
  collect(root, "gt-chip")[0].dispatch("click");
  assert.equal(app.state.selected.type, "gate");
  assert.equal(collect(root, "gt-drawer").length, 1);
  app.closeDrawer();

  // collapse a location: its galleries and projects disappear
  const chev = collect(root, "gt-chev")[0];
  assert.equal(chev.attrs["aria-label"], "Collapse Main Building");
  chev.dispatch("click");
  assert.equal(collect(root, "gt-row").length, 20 - 6, "loc-main hides 2 galleries + 4 projects");

  // zoom switch re-renders at a different pixels-per-day
  const inner = () => collect(root, "gt-inner")[0].style.width;
  const wQuarters = inner();
  app.state.zoom = "weeks";
  app.render();
  assert.ok(parseFloat(inner()) > parseFloat(wQuarters));

  // error state renders when the data file is missing
  const app2 = createApp(makeEl("div"), { fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
  await app2.load();
  assert.match(app2.state.error, /HTTP 404/);
});

test("pluggable loadData + source copy (the code app's Dataverse path)", async () => {
  const root = makeEl("div");
  globalThis.document = { createElement: (t) => makeEl(t), addEventListener() {}, activeElement: null, getElementById: () => root };
  const { createApp } = await import("../src/app.js");
  const realJson = readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8");
  let calls = 0;
  const app = createApp(root, {
    loadData: async () => { calls++; return JSON.parse(realJson); },
    source: { badge: { label: "Live · Dataverse", kind: "live" }, user: "Test User", editHint: "Edit in Dataverse." }
  });
  await app.load();
  assert.equal(calls, 1);
  assert.equal(app.state.error, undefined);
  assert.equal(textOf(collect(root, "gt-source")[0]), "Live · Dataverse");
  assert.equal(textOf(collect(root, "gt-user")[0]), "Test User");
  assert.match(textOf(collect(root, "gt-status")[0]), /3 locations .* · updated /);

  const failing = createApp(makeEl("div"), {
    loadData: async () => { throw new Error("Dataverse unreachable"); },
    source: { errorHint: "check the ram2_dataverse connection." }
  });
  await failing.load();
  assert.match(failing.state.error, /Dataverse unreachable/);
});
