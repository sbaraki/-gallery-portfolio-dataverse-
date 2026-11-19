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
  if (typeof el === "string") return out;
  if (typeof el.className === "string" && el.className.split(" ").includes(cls)) out.push(el);
  for (const c of el.children || []) collect(c, cls, out);
  return out;
}

function textOf(el) {
  if (typeof el === "string") return el; // text nodes appended as plain strings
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
  assert.ok(fills.every((f) => f.attrs["aria-hidden"] === "true" && f.attrs.role === undefined),
    "fills are decorative; progress is announced by the bar button's label (no nested interactive roles)");
  assert.match(textOf(collect(root, "gt-summary")[0]), /3 locations · 6 galleries · 10 projects · 6 gates/);

  // toolbar: search box, status filter chips, export buttons
  assert.equal(collect(root, "gt-search").length, 1);
  const chipLabels = collect(root, "gt-chiplabel").map((b) => b.textContent);
  assert.deepEqual(chipLabels, ["All", "Upcoming", "In progress", "At risk", "Complete"], "lifecycle order");
  assert.deepEqual(collect(root, "gt-count").map((c) => c.textContent).slice(0, 1), ["19"], "All chip counts rows");

  // gate chips name their gallery and run in date order
  assert.deepEqual(collect(root, "gt-chip-label").map((c) => c.textContent),
    ["G1 · 205", "G1 · SGA", "G2 · E2-14", "G3 · E3-08", "G3 · 408", "G2 · VSG"]);

  // legend explains the encodings
  assert.equal(collect(root, "gt-legend").length, 1);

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
  // typing in the search box keeps focus on the (re-rendered) search box
  const search = collect(root, "gt-search")[0];
  search.focus();
  search.dispatch("input", { target: { value: "408" } });
  const search2 = collect(root, "gt-search")[0];
  assert.notEqual(search2, search, "renderer rebuilt the toolbar");
  assert.equal(search2.focused, true, "focus restored to the new search input");
  assert.equal(globalThis.document.activeElement, search2);
  assert.equal(collect(root, "gt-row").length, 5, "loc-main + gal-408 + 2 projects + gate lane");
  assert.match(textOf(collect(root, "gt-status")[0]), /Showing 4 of 19 rows/);
  assert.equal(collect(root, "context").length, 1, "loc-main is context only, de-emphasised");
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
  const drawerText = textOf(collect(root, "gt-drawer")[0]);
  assert.ok(!drawerText.includes("__progress"), "progress renders as a meter, not a raw key");
  assert.equal(collect(collect(root, "gt-drawer")[0], "gt-progress").length, 1);
  assert.ok(!/npm|portfolio\.json/.test(drawerText), "no developer instructions in the UI");
  assert.equal(collect(root, "gt-root")[0].attrs.inert, "", "background is inert while the dialog is open");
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

test("drill-down screens: board, project workspace tabs, gate review, drawer links", async () => {
  const root = makeEl("div");
  const realJson = readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8");
  globalThis.document = { createElement: (t) => makeEl(t), addEventListener() {}, activeElement: null, getElementById: () => root };
  const { createApp } = await import("../src/app.js");
  const app = createApp(root, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => JSON.parse(realJson) }) });
  await app.load();

  // app bar view nav
  const nav = collect(root, "gt-view");
  assert.deepEqual(nav.map((a) => a.textContent), ["Timeline", "Board"]);
  assert.deepEqual(nav.map((a) => a.attrs.href), ["#/", "#/board"]);
  assert.equal(nav[0].attrs["aria-current"], "page");

  // drawer on a project bar links to its workspace; on a gallery to its gate review
  const projBar = collect(root, "gt-bar").find((b) => b.attrs["data-key"] === "bar-prj-408-install");
  projBar.dispatch("click");
  const open = collect(root, "gt-drawer-foot")[0].children[0];
  assert.equal(open.attrs.href, "#/project/prj-408-install");
  assert.equal(open.textContent, "Open project workspace");
  app.closeDrawer();
  collect(root, "gt-bar").find((b) => b.attrs["data-key"] === "bar-gal-408").dispatch("click");
  assert.equal(collect(root, "gt-drawer-foot")[0].children[0].attrs.href, "#/gate/gate-408");
  app.closeDrawer();

  // board: four lifecycle columns holding all 10 projects, KPI row, filter + empty state
  app.navigate({ screen: "board" });
  assert.equal(collect(root, "gt-toolbar").length, 0, "timeline toolbar is timeline-only");
  assert.deepEqual(collect(root, "gt-col").map((c) => c.attrs["aria-label"]),
    ["Not started, 1 projects", "In progress, 5 projects", "At risk, 2 projects", "Complete, 2 projects"]);
  assert.equal(collect(root, "gt-pcard").length, 10);
  assert.equal(collect(root, "gt-kpi").length, 5);
  assert.equal(collect(root, "gt-pcard")[0].tagName, "A", "cards are links");
  app.setBoardQuery("zzz");
  assert.match(textOf(root), /No projects match/);
  app.setBoardQuery("408");
  assert.equal(collect(root, "gt-pcard").length, 2);
  app.setBoardQuery("");

  // project workspace: overview -> RAID -> budget
  app.navigate({ screen: "project", id: "prj-408-mockup" });
  assert.equal(app.state.lastTop, "board");
  assert.equal(collect(root, "gt-page-title")[0].textContent, "Mock-up & lighting pilot");
  assert.match(textOf(collect(root, "gt-back")[0]), /Board/);
  assert.equal(collect(root, "gt-tab").length, 3);
  assert.equal(collect(root, "gt-tab")[0].attrs["aria-current"], "page");
  assert.match(textOf(collect(root, "gt-crumbs")[0]), /Main Building .*Gallery 408/);
  assert.equal(collect(root, "gt-kpi").length, 4);
  assert.ok(collect(root, "gt-attn-item").length >= 3, "overdue + high-priority RAID and awaiting expenses flagged");
  assert.equal(collect(root, "gt-link")[0].attrs.href, "#/gate/gate-408");

  app.navigate({ screen: "project", id: "prj-408-mockup", tab: "raid" });
  const raidRows = () => collect(collect(root, "gt-raid")[0], "gt-cell-main");
  assert.equal(raidRows().length, 3);
  app.setRaidFilter(100000000);
  assert.equal(raidRows().length, 1, "Risks only");
  app.setRaidFilter(100000003);
  assert.match(textOf(root), /No items of this type/);
  app.setRaidFilter(undefined);

  app.navigate({ screen: "project", id: "prj-408-install", tab: "budget" });
  assert.equal(app.state.raidFilter, undefined, "filter resets per project");
  assert.equal(collect(root, "gt-step").length, 4);
  assert.equal(collect(root, "gt-ledger-item").length, 5);
  assert.equal(collect(root, "gt-lines").length, 4, "expenses with line items expand to a line table");
  assert.match(textOf(collect(root, "gt-ledger-total")[0]), /\$86,750/);
  assert.equal(collect(collect(root, "gt-budgetbar")[0], "spent")[0].style.width, "50%");

  // gate review: readiness, criteria checklist, committee briefing, read-only decision panel
  app.navigate({ screen: "gate", id: "gate-408" });
  assert.equal(collect(root, "gt-badge")[0].textContent, "G3");
  assert.equal(collect(root, "gt-crit-item").length, 5);
  assert.deepEqual(collect(root, "gt-crit-item").map((c) => c.className.split(" ")[1]), ["pass", "pending", "fail", "pass", "pending"]);
  assert.equal(collect(root, "gt-brief-row").length, 2);
  assert.equal(collect(root, "gt-brief-row")[0].attrs.href, "#/project/prj-408-install");
  assert.equal(collect(root, "gt-options")[0].children.length, 4);
  assert.equal(collect(root, "gt-form").length, 0, "still read-only");

  app.navigate({ screen: "gate", id: "gate-205" });
  assert.match(textOf(root), /Recorded decision[\s\S]*Approved/);
  assert.equal(collect(root, "gt-options").length, 0);

  // unknown ids render a not-found state, and returning to the timeline restores it
  app.navigate({ screen: "project", id: "ghost" });
  assert.match(textOf(root), /Project not found/);
  app.navigate({ screen: "timeline" });
  assert.equal(collect(root, "gt-bar").length, 19);
  assert.equal(app.state.lastTop, "timeline");
});
