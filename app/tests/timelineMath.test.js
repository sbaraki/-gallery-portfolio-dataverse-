/* Assertions ported 1:1 from pcf/GanttTimeline/tests/timeline.test.ts (math section). */

import test from "node:test";
import assert from "node:assert/strict";
import { DAY, LEVELS, dt, fmtD, fmtFull, snapRange, defaultRange, unitCells, widthOf, xOf } from "../src/timelineMath.js";

test("dt parses date, datetime, empty", () => {
  assert.equal(dt("2026-03-02"), Date.UTC(2026, 2, 2));
  assert.equal(dt("2026-03-02T00:00:00Z"), Date.UTC(2026, 2, 2));
  assert.equal(dt(undefined), undefined);
  assert.equal(dt(""), undefined);
  assert.equal(dt(null), undefined);
});

test("xOf / widthOf geometry", () => {
  const start = Date.UTC(2026, 0, 1);
  assert.equal(xOf(start, start, 2.6), 0);
  assert.ok(Math.abs(xOf(start + 30 * DAY, start, 2.6) - 78) < 1e-9);
  assert.equal(widthOf(Date.UTC(2026, 2, 2), Date.UTC(2026, 2, 2) + 60 * DAY, 2.6), 156);
});

test("unitCells year/quarter/month/week", () => {
  const start = Date.UTC(2026, 0, 1);
  const end = Date.UTC(2027, 6, 1);
  const quarters = unitCells("quarter", start, end, 2.6);
  assert.equal(quarters.length, 6);
  assert.equal(quarters.map((c) => c.label).join(","), "Q1,Q2,Q3,Q4,Q1,Q2");
  assert.ok(Math.abs(quarters.reduce((s, c) => s + c.w, 0) - (end - start) / DAY * 2.6) < 1e-6);
  assert.equal(unitCells("month", start, end, 6).length, 18);
  assert.equal(unitCells("week", start, Date.UTC(2026, 3, 1), 16)[0].w, 112);
  assert.equal(unitCells("year", start, end, 2.6).length, 2);
});

test("snapRange pads to month boundaries", () => {
  const s = snapRange(Date.UTC(2026, 11, 17), Date.UTC(2027, 2, 3));
  assert.equal(s.start, Date.UTC(2026, 11, 1));
  assert.equal(s.end, Date.UTC(2027, 3, 1));
});

test("defaultRange spans ~15 months", () => {
  const dr = defaultRange(Date.UTC(2026, 10, 18));
  assert.ok((dr.end - dr.start) / DAY >= 450 && (dr.end - dr.start) / DAY <= 465);
});

test("formatting", () => {
  assert.equal(fmtD("2027-01-29"), "Jan 29 '27");
  assert.equal(fmtD("2026-11-18"), "Nov 18");
  assert.equal(fmtFull("2026-11-18"), "Nov 18, 2026");
});

test("zoom levels", () => {
  assert.equal(LEVELS.quarters.dw, 2.6);
  assert.equal(LEVELS.months.dw, 6);
  assert.equal(LEVELS.weeks.dw, 16);
});
