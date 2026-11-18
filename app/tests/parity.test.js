/* Guards against drift between app/src/timelineMath.js and the PCF's TypeScript original.
 * The .ts import needs Node's type stripping (22.18+ unflagged); on older Node this test skips. */

import test from "node:test";
import assert from "node:assert/strict";
import * as js from "../src/timelineMath.js";

test("timelineMath.js is in parity with pcf/GanttTimeline/timelineMath.ts", async (t) => {
  let ts;
  try {
    ts = await import("../../pcf/GanttTimeline/timelineMath.ts");
  } catch (e) {
    t.skip("TypeScript import unavailable on this Node version: " + String(e.message).split("\n")[0]);
    return;
  }
  assert.deepEqual(js.LEVELS, ts.LEVELS);
  assert.equal(js.DAY, ts.DAY);
  assert.equal(js.ROW_H, ts.ROW_H);
  assert.equal(js.LANE_H, ts.LANE_H);
  assert.equal(js.HEAD_H, ts.HEAD_H);
  assert.deepEqual(js.MONTHS, ts.MONTHS);

  for (const iso of ["2026-03-02", "2026-03-02T00:00:00Z", "2027-12-31", ""]) {
    assert.equal(js.dt(iso), ts.dt(iso));
    assert.equal(js.fmtD(iso), ts.fmtD(iso));
    assert.equal(js.fmtFull(iso), ts.fmtFull(iso));
  }
  assert.equal(js.dt(undefined), ts.dt(undefined));

  const start = Date.UTC(2026, 0, 1);
  const end = Date.UTC(2027, 6, 1);
  for (const dw of [2.6, 6, 16]) {
    for (const kind of ["year", "quarter", "month", "week"]) {
      assert.deepEqual(js.unitCells(kind, start, end, dw), ts.unitCells(kind, start, end, dw), kind + " dw=" + dw);
    }
    for (let i = 0; i <= 40; i++) {
      const x = start + i * 13 * js.DAY;
      assert.equal(js.xOf(x, start, dw), ts.xOf(x, start, dw));
      assert.equal(js.widthOf(start, x, dw), ts.widthOf(start, x, dw));
    }
  }
  assert.deepEqual(js.snapRange(Date.UTC(2026, 11, 17), Date.UTC(2027, 2, 3)), ts.snapRange(Date.UTC(2026, 11, 17), Date.UTC(2027, 2, 3)));
  assert.deepEqual(js.defaultRange(Date.UTC(2026, 10, 18)), ts.defaultRange(Date.UTC(2026, 10, 18)));
});
