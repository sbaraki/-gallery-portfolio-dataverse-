/* Tests for the pure view helpers: filtering, CSV export, URL state, record patching. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildRows, normalizeData, validateData } from "../src/model.js";
import { agenda, applyFilters, decodeState, encodeState, galleryCode, matchingIds, relDays, stackTiers, statusesInUse, toCSV } from "../src/view.js";

const real = validateData(normalizeData(
  JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8"))
));
const allRows = buildRows(real, new Set());

test("applyFilters: no filter returns everything", () => {
  assert.equal(applyFilters(allRows, {}).length, 19);
  assert.equal(applyFilters(allRows, { q: "", status: undefined }).length, 19);
});

test("applyFilters: name search keeps matches plus ancestors", () => {
  const rows = applyFilters(allRows, { q: "408" });
  assert.deepEqual(rows.map((r) => r.id).sort(),
    ["gal-408", "loc-main", "prj-408-install", "prj-408-mockup"]);
});

test("applyFilters: status filter keeps at-risk matches, their subtrees and ancestors", () => {
  const rows = applyFilters(allRows, { status: 100000002 });
  assert.deepEqual(rows.map((r) => r.id).sort(),
    ["gal-408", "gal-sga", "gal-vis", "loc-annex", "loc-main", "prj-408-mockup", "prj-sga-lighting", "prj-vis-fitout", "prj-vis-mne"]);
});

test("applyFilters: combined search + status", () => {
  const rows = applyFilters(allRows, { q: "gallery", status: 100000003 });
  assert.deepEqual(rows.map((r) => r.id).sort(),
    ["gal-205", "gal-e214", "gal-sga", "loc-annex", "loc-east", "loc-main",
     "prj-205-casebuild", "prj-205-graphics", "prj-e214-court", "prj-sga-lighting"]);
});

test("statusesInUse reflects the data in lifecycle order, with counts", () => {
  const s = statusesInUse(allRows);
  assert.deepEqual(s.map((x) => x.label), ["Upcoming", "In progress", "At risk", "Complete"]);
  assert.equal(s.reduce((n, x) => n + x.count, 0), allRows.length);
});

test("matchingIds: only direct matches, not kept context", () => {
  const ids = matchingIds(allRows, { q: "408" });
  assert.ok(ids.has("gal-408"));
  assert.ok(ids.has("prj-408-install") || [...ids].some((id) => id.startsWith("prj-408")), "descendants of a name match match too");
  assert.ok(!ids.has("loc-main"), "ancestors are context only");
  const done = matchingIds(allRows, { status: 100000003 });
  assert.ok([...done].every((id) => allRows.find((r) => r.id === id).status === 100000003));
});

test("galleryCode: number from 'Gallery N', else initials, else explicit code", () => {
  assert.equal(galleryCode({ name: "Gallery 205 · Modern & Contemporary" }), "205");
  assert.equal(galleryCode({ name: "Gallery E2-14 · Sculpture Court" }), "E2-14");
  assert.equal(galleryCode({ name: "Study Gallery A" }), "SGA");
  assert.equal(galleryCode({ name: "Anything", code: "X1" }), "X1");
  assert.equal(galleryCode(undefined), "");
});

test("stackTiers: overlapping chips move to the next tier", () => {
  const t = stackTiers([{ id: "a", x: 100, w: 60 }, { id: "b", x: 130, w: 60 }, { id: "c", x: 300, w: 60 }]);
  assert.deepEqual([t.get("a"), t.get("b"), t.get("c")], [0, 1, 0]);
});

test("agenda: open gates soonest first, decided latest first, at-risk rows", () => {
  const today = Date.UTC(2026, 10, 18);
  const a = agenda(real, real.gates, allRows, today);
  assert.deepEqual(a.next.map((x) => x.gate.id), ["gate-sga-g2", "gate-e308", "gate-sga-g3", "gate-408", "gate-vis", "gate-vis-g3"]);
  assert.equal(a.next[0].days, -19, "an overdue gate comes first");
  assert.equal(a.next[1].days, 20);
  assert.deepEqual(a.decided.map((x) => x.gate.id).slice(0, 4), ["gate-vis-g1", "gate-205-g3", "gate-408-g2", "gate-e214-g3"]);
  assert.ok(a.atRisk.length > 0 && a.atRisk.every((r) => r.status === 100000002));
});

test("relDays wording", () => {
  assert.equal(relDays(0), "due today");
  assert.equal(relDays(1), "in 1 day");
  assert.equal(relDays(12), "in 12 days");
  assert.equal(relDays(-3), "overdue by 3 days");
  assert.equal(relDays(-3, true), "3 days ago");
});

test("toCSV: header + one line per row and per gate, with escaping", () => {
  const csv = toCSV(real);
  const lines = csv.trim().split("\n");
  assert.equal(lines.length, 1 + 19 + 18);
  assert.equal(lines[0], "type,name,parent,status,start,end,baseline_start,baseline_end,progress,budget,due,readiness,label");
  assert.ok(lines.some((l) => l.startsWith("gate,Installation readiness gate,Gallery 408")));
  const data = JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8"));
  data.projects[0].name = 'Install, "special" & AV';
  const csv2 = toCSV(validateData(normalizeData(data)));
  assert.ok(csv2.includes('"Install, ""special"" & AV"'), "commas and quotes are escaped");
});

test("URL state roundtrip", () => {
  const state = { zoom: "weeks", q: "408", status: 100000002, collapsed: new Set(["loc-main", "gal-408"]) };
  const qs = encodeState(state);
  const back = decodeState(qs);
  assert.equal(back.zoom, "weeks");
  assert.equal(back.q, "408");
  assert.equal(back.status, 100000002);
  assert.deepEqual([...back.collapsed].sort(), ["gal-408", "loc-main"]);
  assert.equal(encodeState({ zoom: "quarters", q: "", status: undefined, collapsed: new Set() }), "");
  assert.deepEqual(decodeState("?zoom=bogus&status=abc"), {});
});

test("encodeState keeps query params the app doesn't own", () => {
  assert.equal(encodeState({ zoom: "months", q: "", collapsed: new Set() }, "?source=sample&zoom=weeks&q=old"), "?source=sample&zoom=months");
  assert.equal(encodeState({ zoom: "quarters", collapsed: new Set() }, "?zoom=weeks"), "");
});
