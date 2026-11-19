/* Row-model logic (ported from the PCF test's component section) + integrity of the real portfolio.json. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DAY, LEVELS, dt, snapRange, widthOf, xOf } from "../src/timelineMath.js";
import { buildRows, computeRange, normalizeData, validateData } from "../src/model.js";

const sample = {
  locations: [{ id: "L1", name: "Main Building", color: "#3E85D6", start: "2026-01-05", end: "2027-06-11", progress: 62 }],
  galleries: [{ id: "G1", name: "Gallery 408", locationId: "L1", start: "2026-09-28", end: "2027-01-29", baselineEnd: "2026-12-18", status: 100000001, progress: 64 }],
  projects: [
    { id: "P1", name: "Install & AV", galleryId: "G1", start: "2026-09-28", end: "2026-11-27", status: 100000001, progress: 78 },
    { id: "P2", name: "Mock-up", galleryId: "G1", start: "2026-10-19", end: "2026-12-18", status: 100000002, progress: 55 }
  ],
  gates: [{ id: "K1", name: "Installation readiness gate", label: "G3", galleryId: "G1", due: "2027-01-29", status: 100000001, readiness: 68 }]
};

test("buildRows: hierarchy, depths, inclusive end dates, baseline", () => {
  const rows = buildRows(normalizeData(sample), new Set());
  assert.equal(rows.length, 4);
  assert.equal(rows.map((r) => r.depth).join(","), "0,1,2,2");
  assert.equal(rows[2].endMs, dt("2026-11-27") + DAY);
  assert.equal(rows[1].endMs, dt("2027-01-29") + DAY);
  assert.equal(rows[1].baselineEndMs, dt("2026-12-18") + DAY);
});

test("computeRange: snapped to months, driven by widest bar and gates", () => {
  const rows = buildRows(normalizeData(sample), new Set());
  const range = computeRange(rows, normalizeData(sample).gates, Date.now());
  assert.equal(range.start, Date.UTC(2026, 0, 1));
  assert.equal(range.end, Date.UTC(2027, 6, 1));
  const dw = LEVELS.quarters.dw;
  const totalW = (range.end - range.start) / DAY * dw;
  assert.ok(Math.abs(totalW - 546 * dw) < 1e-9);
  assert.equal(widthOf(rows[2].startMs, rows[2].endMs, dw), 61 * dw);
  const gateX = xOf(dt("2027-01-29"), range.start, dw);
  assert.ok(gateX > 0 && gateX < totalW);
});

test("buildRows: collapse hides children", () => {
  const data = normalizeData(sample);
  assert.equal(buildRows(data, new Set(["L1"])).length, 1);
  assert.equal(buildRows(data, new Set(["G1"])).length, 2);
});

const real = validateData(normalizeData(
  JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8"))
));

test("portfolio.json: seed counts and referential integrity", () => {
  assert.equal(real.locations.length, 3);
  assert.equal(real.galleries.length, 6);
  assert.equal(real.projects.length, 10);
  assert.equal(real.gates.length, 18);
  const rows = buildRows(real, new Set());
  assert.equal(rows.length, 19);
  assert.ok(rows.every((r) => r.startMs !== undefined && r.endMs !== undefined));
});

test("portfolio.json: timeline range Jan 2026 - Jul 2027", () => {
  const range = computeRange(buildRows(real, new Set()), real.gates, Date.now());
  assert.deepEqual(range, snapRange(dt("2026-01-05"), dt("2027-06-11") + DAY));
  assert.equal(range.start, Date.UTC(2026, 0, 1));
  assert.equal(range.end, Date.UTC(2027, 6, 1));
});

test("validateData rejects dangling references", () => {
  const bad = JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8"));
  bad.galleries[0].locationId = "loc-nope";
  assert.throws(() => validateData(normalizeData(bad)), /unknown location loc-nope/);
});
