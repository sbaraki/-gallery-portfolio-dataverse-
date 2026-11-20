/* Smoke test: runs the real renderer (src/app.js) against a minimal DOM stub and the real
 * data/portfolio.json, asserting the rendered structure. No browser or npm deps needed. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { byKey, collect, makeEl, textOf } from "./dom-stub.js";
import { budgetOf } from "../src/workspace.js";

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
  const app = createApp(root, { fetchImpl, storage: null });
  await app.load();

  assert.equal(app.state.error, undefined);
  assert.equal(app.state.loading, false);

  const rows = collect(root, "gt-row");
  assert.equal(rows.length, 16, "15 portfolio rows + 1 gate lane");
  assert.equal(collect(root, "gt-bar").length, 15);
  assert.equal(collect(root, "gt-chip").length, 24);
  assert.ok(collect(root, "gt-headcell").length >= 8, "year + quarter header cells at quarters zoom");
  assert.ok(collect(root, "gt-vline").length > 5);
  assert.equal(collect(root, "gt-gateline").length, 24);
  const fills = collect(root, "gt-fill");
  assert.equal(fills.length, 15);
  assert.ok(fills.every((f) => f.attrs["aria-hidden"] === "true" && f.attrs.role === undefined),
    "fills are decorative; progress is announced by the bar button's label (no nested interactive roles)");
  assert.match(textOf(collect(root, "gt-summary")[0]), /3 locations · 6 galleries · 6 projects · 24 gates/);

  // toolbar: search box, status filter chips, export buttons
  assert.equal(collect(root, "gt-search").length, 1);
  const chipLabels = collect(root, "gt-chiplabel").map((b) => b.textContent);
  assert.deepEqual(chipLabels, ["All", "In progress", "At risk", "Complete"], "lifecycle order");
  assert.deepEqual(collect(root, "gt-count").map((c) => c.textContent).slice(0, 1), ["15"], "All chip counts rows");

  // gate chips name their project's short code and run in date order
  assert.deepEqual(collect(root, "gt-chip-label").map((c) => c.textContent),
    ["Gate 1 · SCR", "Gate 1 · 205", "Gate 1 · NME", "Gate 2 · SCR", "Gate 2 · 205", "Gate 1 · 4SE", "Gate 2 · NME", "Gate 3 · 205", "Gate 1 · SGR",
     "Gate 2 · 4SE", "Gate 3 · SCR", "Gate 3 · NME", "Gate 2 · SGR", "Gate 1 · VSR", "Gate 3 · 4SE", "Gate 4 · SCR", "Gate 4 · 205", "Gate 3 · SGR",
     "Gate 2 · VSR", "Gate 4 · NME", "Gate 4 · SGR", "Gate 4 · 4SE", "Gate 3 · VSR", "Gate 4 · VSR"]);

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
  assert.equal(csv.trim().split("\n").length, 40, "header + 15 rows + 24 gates");
  assert.equal(JSON.parse(app.exportJSON()).projects.length, 6);

  // name search narrows rows (matches + ancestors) and gates
  // typing in the search box keeps focus on the (re-rendered) search box
  const search = collect(root, "gt-search")[0];
  search.focus();
  search.dispatch("input", { target: { value: "408" } });
  const search2 = collect(root, "gt-search")[0];
  assert.notEqual(search2, search, "renderer rebuilt the toolbar");
  assert.equal(search2.focused, true, "focus restored to the new search input");
  assert.equal(globalThis.document.activeElement, search2);
  assert.equal(collect(root, "gt-row").length, 4, "loc-main + gal-408 + the 408 project + gate lane");
  assert.match(textOf(collect(root, "gt-status")[0]), /Showing 3 of 15 rows/);
  assert.equal(collect(root, "context").length, 1, "loc-main is context only, de-emphasised");
  assert.equal(collect(root, "gt-chip").length, 4, "only the 408 project's gates");
  app.clearFilters();
  assert.equal(collect(root, "gt-row").length, 16);

  // status filter
  app.setStatusFilter(100000002);
  assert.equal(collect(root, "gt-row").length, 9, "8 at-risk rows (matches + subtrees + ancestors) + gate lane");
  app.setStatusFilter(100000002);
  assert.equal(collect(root, "gt-row").length, 16, "clicking the active chip clears it");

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
  assert.equal(collect(root, "gt-row").length, 16 - 4, "loc-main hides 2 galleries + 2 projects");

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
  const app = createApp(root, { storage: null, fetchImpl: async () => ({ ok: true, status: 200, json: async () => JSON.parse(realJson) }) });
  await app.load();

  // app bar view nav
  const nav = collect(root, "gt-view");
  assert.deepEqual(nav.map((a) => a.textContent), ["Timeline", "Board"]);
  assert.deepEqual(nav.map((a) => a.attrs.href), ["#/", "#/board"]);
  assert.equal(nav[0].attrs["aria-current"], "page");

  // drawer on a project bar links to its workspace; on a gallery to the next gate review of its projects
  const projBar = collect(root, "gt-bar").find((b) => b.attrs["data-key"] === "bar-prj-408");
  projBar.dispatch("click");
  const open = byKey(root, "drawer-open");
  assert.equal(open.attrs.href, "#/project/prj-408");
  assert.equal(open.textContent, "Open project workspace");
  app.closeDrawer();
  collect(root, "gt-bar").find((b) => b.attrs["data-key"] === "bar-gal-408").dispatch("click");
  assert.equal(byKey(root, "drawer-open").attrs.href, "#/gate/gate-408-g4");
  assert.ok(byKey(root, "drawer-edit"), "drawer offers Edit");
  assert.deepEqual(byKey(root, "drawer-x0").children[0], "Add project");
  app.closeDrawer();

  // board: four lifecycle columns holding all 6 projects, KPI row, filter + empty state
  app.navigate({ screen: "board" });
  assert.equal(collect(root, "gt-toolbar").length, 0, "timeline toolbar is timeline-only");
  assert.deepEqual(collect(root, "gt-col").map((c) => c.attrs["aria-label"]),
    ["Not started, 0 projects", "In progress, 4 projects", "At risk, 1 projects", "Complete, 1 projects"]);
  assert.equal(collect(root, "gt-pcard").length, 6);
  assert.equal(collect(root, "gt-kpi").length, 5);
  assert.equal(collect(root, "gt-pcard")[0].tagName, "A", "cards are links");
  app.setBoardQuery("zzz");
  assert.match(textOf(root), /No projects match/);
  app.setBoardQuery("408");
  assert.equal(collect(root, "gt-pcard").length, 1);
  app.setBoardQuery("");

  // project workspace: overview -> RAID -> budget
  app.navigate({ screen: "project", id: "prj-408" });
  assert.equal(app.state.lastTop, "board");
  assert.equal(collect(root, "gt-page-title")[0].textContent, "408 special exhibition");
  assert.match(textOf(collect(root, "gt-back")[0]), /Board/);
  assert.equal(collect(root, "gt-tab").length, 3);
  assert.equal(collect(root, "gt-tab")[0].attrs["aria-current"], "page");
  assert.match(textOf(collect(root, "gt-crumbs")[0]), /Main Building .*Gallery 408/);
  assert.equal(collect(root, "gt-kpi").length, 4);
  assert.ok(collect(root, "gt-attn-item").length >= 3, "overdue + high-priority RAID and awaiting expenses flagged");
  assert.equal(collect(root, "gt-link")[0].attrs.href, "#/gate/gate-408-g4");

  app.navigate({ screen: "project", id: "prj-408", tab: "raid" });
  const raidRows = () => collect(collect(root, "gt-raid")[0], "gt-cell-main");
  assert.equal(raidRows().length, 4);
  app.setRaidFilter(100000000);
  assert.equal(raidRows().length, 1, "Risks only");
  app.navigate({ screen: "project", id: "prj-e308", tab: "raid" });
  app.setRaidFilter(100000002);
  assert.match(textOf(root), /No items of this type/);
  app.setRaidFilter(undefined);

  app.navigate({ screen: "project", id: "prj-e214", tab: "budget" });
  assert.equal(app.state.raidFilter, undefined, "filter resets per project");
  app.navigate({ screen: "project", id: "prj-408", tab: "budget" });
  assert.equal(collect(root, "gt-step").length, 4);
  assert.equal(collect(root, "gt-ledger-item").length, 5);
  assert.equal(collect(root, "gt-lines").length, 3, "expenses with line items expand to a line table");
  assert.match(textOf(collect(root, "gt-ledger-total")[0]), /\$88,400/);
  // spent segment: approved commitments of prj-408 drawn against its budget
  const seed = JSON.parse(realJson);
  const p408 = seed.projects.find((p) => p.id === "prj-408");
  const b408 = budgetOf(p408, seed.expenses.filter((e) => e.projectId === "prj-408"));
  assert.equal(collect(collect(root, "gt-budgetbar")[0], "spent")[0].style.width, b408.pctSpent + "%");

  // gate review: readiness, criteria checklist, committee briefing, read-only decision panel
  app.navigate({ screen: "gate", id: "gate-408-g4" });
  assert.equal(collect(root, "gt-badge")[0].textContent, "Gate 4");
  assert.equal(collect(root, "gt-crit-item").length, 3);
  assert.deepEqual(collect(root, "gt-crit-item").map((c) => c.className.split(" ")[1]), ["pass", "pending", "fail"]);
  assert.equal(collect(root, "gt-brief-row").length, 1, "the gate's gallery has one project");
  assert.equal(collect(root, "gt-brief-row")[0].attrs.href, "#/project/prj-408");
  assert.equal(collect(root, "gt-opt").length, 4, "four decision outcomes to choose from");
  assert.ok(byKey(root, "gate-decide"), "decision can be recorded");

  app.navigate({ screen: "gate", id: "gate-408-g3" });
  assert.match(textOf(root), /Outcome[\s\S]*Conditional go/);
  assert.equal(collect(root, "gt-opt").length, 0);
  assert.ok(byKey(root, "gate-reopen"), "a decided gate can be reopened");

  // unknown ids render a not-found state, and returning to the timeline restores it
  app.navigate({ screen: "project", id: "ghost" });
  assert.match(textOf(root), /Project not found/);
  app.navigate({ screen: "timeline" });
  assert.equal(collect(root, "gt-bar").length, 15);
  assert.equal(app.state.lastTop, "timeline");
});
