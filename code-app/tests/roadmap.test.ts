/* Roadmap scale and ticks: the axis detail follows the zoom (day → week → month → quarter),
 * and the outline model builds Location → project → phase/run/project rows without a search filter. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, makeScale, PX_PER_DAY, runEnd, splitGalleryName, ticks, type Zoom } from "../src/domain/roadmap.ts";
import { normalizePortfolio } from "../src/domain/types.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../../app/data/portfolio.json", import.meta.url), "utf8")));

// makeScale(["2026-11-01", "2026-12-15"]) pads into 2026-10-01 → 2027-02-01 (the 120-day floor is not hit).
const scale = (z: Zoom) => makeScale(["2026-11-01", "2026-12-15"], z);

test("scale: a wider zoom is a higher pxPerDay, day view is the widest", () => {
  assert.ok(PX_PER_DAY.day > PX_PER_DAY.month && PX_PER_DAY.month > PX_PER_DAY.quarter && PX_PER_DAY.quarter > PX_PER_DAY.year);
  const s = scale("day");
  assert.equal(s.start, "2026-10-01");
  assert.equal(s.x("2026-10-01"), 0);
  assert.equal(s.x("2026-10-02"), PX_PER_DAY.day);
});

test("ticks: day zoom labels every day, Mondays major, months on top", () => {
  const t = ticks(scale("day"), "day");
  const label = (d: string) => t.bottom.find((k) => k.day === d)?.label;
  const major = (d: string) => t.bottom.find((k) => k.day === d)?.major;
  assert.equal(t.bottom.length, 123, "one tick per day, 2026-10-01 → 2027-02-01");
  assert.equal(label("2026-11-18"), "18");
  assert.equal(label("2026-11-01"), "1", "day numbers have no leading zero");
  assert.equal(major("2026-11-16"), true, "Monday 2026-11-16 is major");
  assert.equal(major("2026-11-18"), false, "Wednesday is not");
  const nov = t.top.find((k) => k.day === "2026-11-01");
  assert.equal(nov?.label, "Nov");
  assert.equal(t.top.find((k) => k.day === "2027-01-01")?.label, "2027", "January switches to a year label");
});

test("ticks: month zoom keeps months and adds unlabeled weekly gridlines", () => {
  const t = ticks(scale("month"), "month");
  assert.equal(t.bottom.find((k) => k.day === "2026-11-01")?.label, "Nov");
  assert.equal(t.bottom.find((k) => k.day === "2027-01-01")?.major, true);
  const monday = t.bottom.find((k) => k.day === "2026-11-16");
  assert.deepEqual(monday, { day: "2026-11-16", label: "", major: false }, "Mondays become ticks without labels");
  assert.equal(t.top.find((k) => k.day === "2026-10-01")?.label, "2026");
});

test("ticks: quarter zoom labels every month and marks the quarter start", () => {
  const t = ticks(scale("quarter"), "quarter");
  const q4 = t.bottom.find((k) => k.day === "2026-10-01");
  assert.deepEqual(q4, { day: "2026-10-01", label: "Q4 · Oct", major: true });
  assert.equal(t.bottom.find((k) => k.day === "2026-11-01")?.label, "Nov");
  assert.equal(t.bottom.find((k) => k.day === "2026-11-01")?.major, false);
  assert.equal(t.bottom.find((k) => k.day === "2027-01-01")?.label, "Q1 · Jan");
});

test("ticks: year zoom keeps quarter labels and adds monthly gridlines", () => {
  const t = ticks(scale("year"), "year");
  assert.equal(t.bottom.find((k) => k.day === "2026-10-01")?.label, "Q4");
  assert.equal(t.bottom.find((k) => k.day === "2027-01-01")?.major, true);
  assert.equal(t.bottom.find((k) => k.day === "2026-11-01")?.label, "", "in-quarter months are bare gridlines");
});

test("gallery names split into room and project title", () => {
  assert.deepEqual(splitGalleryName("Gallery E2-14 · Sculpture Court"), { gallery: "Gallery E2-14", project: "Sculpture Court" });
  assert.deepEqual(splitGalleryName("Study Gallery A"), { gallery: "Study Gallery A", project: "Study Gallery A" });
});

test("runEnd: a closing day wins; a permanent run draws one year, faded", () => {
  assert.equal(runEnd("2026-10-03", "2027-04-25"), "2027-04-25");
  assert.equal(runEnd("2026-10-03"), "2027-10-03");
});

test("buildModel: locations group project rows; the focus filters what is shown", () => {
  const all = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), focus: "all" });
  assert.equal(all.total, 6);
  assert.equal(all.shown, 6);
  assert.ok(all.rows.some((r) => r.kind === "location"), "the outline groups by location");
  assert.ok(all.rows.every((r) => r.kind !== "location" || r.galleries > 0));

  const expanded = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(["gal-e214"]), focus: "all" });
  const gi = expanded.rows.findIndex((r) => r.kind === "gallery" && r.programme.gallery.id === "gal-e214");
  assert.ok(gi >= 0, "gal-e214 is a project row on the roadmap");
  assert.deepEqual(expanded.rows.slice(gi + 1, gi + 6).map((r) => r.kind), ["phase", "phase", "phase", "run", "project"],
    "an expanded gallery shows phases, the public run and its projects");
  const run = expanded.rows.find((r) => r.kind === "run")!;
  assert.ok(run.kind === "run" && run.programme.gallery.id === "gal-e214", "run rows carry the gallery");

  const due = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), focus: "decisions" });
  assert.ok(due.shown < due.total, "the decisions focus filters galleries");
});
