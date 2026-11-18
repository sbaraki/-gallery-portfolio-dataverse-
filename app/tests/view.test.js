/* Tests for the pure view helpers: filtering, CSV export, URL state, record patching. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildRows, normalizeData, validateData } from "../src/model.js";
import { applyFilters, decodeState, encodeState, patchRecord, statusesInUse, toCSV } from "../src/view.js";

const real = validateData(normalizeData(
  JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8"))
));
const allRows = buildRows(real, new Set());

test("applyFilters: no filter returns everything", () => {
  assert.equal(applyFilters(allRows, {}).length, 16);
  assert.equal(applyFilters(allRows, { q: "", status: undefined }).length, 16);
});

test("applyFilters: name search keeps matches plus ancestors", () => {
  const rows = applyFilters(allRows, { q: "408" });
  assert.deepEqual(rows.map((r) => r.id).sort(),
    ["gal-408", "loc-main", "prj-408-install", "prj-408-mockup"]);
});

test("applyFilters: status filter keeps at-risk matches, their subtrees and ancestors", () => {
  const rows = applyFilters(allRows, { status: 100000002 });
  assert.deepEqual(rows.map((r) => r.id).sort(),
    ["gal-408", "gal-sga", "gal-vis", "loc-annex", "loc-main", "prj-408-mockup", "prj-vis-fitout", "prj-vis-mne"]);
});

test("applyFilters: combined search + status", () => {
  const rows = applyFilters(allRows, { q: "gallery", status: 100000003 });
  assert.deepEqual(rows.map((r) => r.id).sort(),
    ["gal-205", "gal-e214", "gal-sga", "loc-annex", "loc-east", "loc-main", "prj-205-casebuild"]);
});

test("statusesInUse reflects the data", () => {
  const labels = statusesInUse(allRows).map((s) => s.label);
  assert.ok(labels.includes("In progress") && labels.includes("At risk") && labels.includes("Complete"));
});

test("toCSV: header + one line per row and per gate, with escaping", () => {
  const csv = toCSV(real);
  const lines = csv.trim().split("\n");
  assert.equal(lines.length, 1 + 16 + 6);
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

test("patchRecord updates a row and a gate, and validates", () => {
  const next = validateData(patchRecord(real, { type: "row", id: "prj-408-install" }, { progress: 80, status: 100000003 }));
  assert.equal(next.projects.find((p) => p.id === "prj-408-install").progress, 80);
  assert.equal(real.projects.find((p) => p.id === "prj-408-install").progress, 78, "original untouched");
  const next2 = validateData(patchRecord(real, { type: "gate", id: "gate-408" }, { readiness: 90, due: "2027-02-01" }));
  assert.equal(next2.gates.find((g) => g.id === "gate-408").readiness, 90);
  assert.throws(() => patchRecord(real, { type: "row", id: "nope" }, {}), /record not found/);
});
