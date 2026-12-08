import test from "node:test";
import assert from "node:assert/strict";
import { KeyDateType } from "../src/domain/choices.ts";
import {
  addWorkdays, buildNonWorkingSet, inclusiveWorkdays, isWorkday,
  nextWorkday, rollForward, stepWorkdayRange, workdaysBetween
} from "../src/domain/dates.ts";
import type { KeyDate } from "../src/domain/types.ts";

test("buildNonWorkingSet expands only Non-working day key dates (Holiday + legacy Closure)", () => {
  const keyDates: KeyDate[] = [
    { id: "k1", name: "Winter break", type: KeyDateType.Closure, start: "2026-12-24", end: "2026-12-26" },
    { id: "k2", name: "New Year", type: KeyDateType.Holiday, start: "2027-01-01" },
    { id: "k3", name: "Gala", type: KeyDateType.SpecialEvent, start: "2027-01-05", end: "2027-01-06" },
    { id: "k4", name: "Press preview", type: KeyDateType.Other, start: "2027-01-07" }
  ];
  const nw = buildNonWorkingSet(keyDates);
  assert.equal(nw.has("2026-12-24"), true);
  assert.equal(nw.has("2026-12-25"), true);
  assert.equal(nw.has("2026-12-26"), true);
  assert.equal(nw.has("2027-01-01"), true);
  assert.equal(nw.has("2027-01-05"), false);
  assert.equal(nw.has("2027-01-07"), false);
});

test("working-day math skips Non-working days while Key dates do not affect schedule", () => {
  // 2027-01-01 is Friday; 2027-01-02 Sat, 2027-01-03 Sun, 2027-01-04 Mon
  const nw = buildNonWorkingSet([
    { id: "h", name: "New Year", type: KeyDateType.Holiday, start: "2027-01-01" },
    { id: "e", name: "Event", type: KeyDateType.SpecialEvent, start: "2027-01-04" }
  ]);
  assert.equal(isWorkday("2027-01-01", nw), false);
  assert.equal(isWorkday("2027-01-04", nw), true);
  assert.equal(rollForward("2027-01-01", nw), "2027-01-04");
  assert.equal(nextWorkday("2026-12-31", nw), "2027-01-04");
  assert.equal(addWorkdays("2026-12-31", 1, nw), "2027-01-04");
  assert.equal(workdaysBetween("2026-12-31", "2027-01-04", nw), 1);
  assert.equal(inclusiveWorkdays("2026-12-31", "2027-01-04", nw), 2);
  assert.deepEqual(stepWorkdayRange("2026-12-31", "2026-12-31", { mode: "move", workdays: 1 }, nw), {
    start: "2027-01-04",
    end: "2027-01-04"
  });
});

test("non-working loop safety guard falls back to Mon-Fri if >400 days are blocked", () => {
  const huge = buildNonWorkingSet([
    { id: "huge", name: "Long closure", type: KeyDateType.Holiday, start: "2027-01-01", end: "2028-12-31" }
  ]);
  assert.equal(huge.size, 400);
  // 2027-01-01 is Friday; 400+ days blocked triggers fallback to Mon-Fri -> returns 2027-01-01
  assert.equal(rollForward("2027-01-01", huge), "2027-01-01");
});
