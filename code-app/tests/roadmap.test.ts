/* Roadmap scale and ticks: the axis detail follows the zoom (day → week → month → quarter),
 * and the outline model builds Location → project → phase/run/project rows without a search filter. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel, keyDateMarks, makeScale, PX_PER_DAY, runEnd, splitGalleryName, ticks, type Zoom } from "../src/domain/roadmap.ts";
import { ProjectType } from "../src/domain/choices.ts";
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

test("buildModel: sites → galleries → project programmes; the focus filters what is shown", () => {
  const all = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), focus: "all" });
  assert.equal(all.total, 6);
  assert.equal(all.shown, 6);
  assert.ok(all.rows.some((r) => r.kind === "location"), "the outline groups by site");
  assert.ok(all.rows.every((r) => r.kind !== "location" || r.galleries > 0));
  assert.ok(all.rows.some((r) => r.kind === "gallery" && r.gallery.name.includes("Sculure") === false), "galleries head their project groups");

  // An exhibition expands to its canonical phases and the public run.
  const expanded = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(["prj-408"]), focus: "all" });
  const pi = expanded.rows.findIndex((r) => r.kind === "project" && (r as { key: string }).key === "prj:prj-408");
  assert.ok(pi >= 0, "the exhibition project is a row on the roadmap");
  assert.deepEqual(expanded.rows.slice(pi + 1, pi + 7).map((r) => r.kind), ["phase", "phase", "phase", "phase", "phase", "run"],
    "an expanded exhibition shows its four development phases, deinstall and the public run");
  const run = expanded.rows.find((r) => r.kind === "run")!;
  assert.ok(run.kind === "run" && run.programme.project.id === "prj-408", "run rows carry the project's public dates");

  // A permanent project has no run: a single opening milestone row instead.
  const perm = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(["prj-e214"]), focus: "all" });
  const mi = perm.rows.findIndex((r) => r.kind === "milestone");
  assert.ok(mi >= 0, "a permanent project draws its opening milestone");
  assert.ok(perm.rows.every((r) => r.kind !== "run"), "no public-run bar for a permanent");
  const ms = perm.rows[mi]!;
  assert.ok(ms.kind === "milestone" && ms.programme.project.opening === "2026-10-03", "the milestone sits on the opening date");

  const due = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), focus: "decisions" });
  assert.ok(due.shown < due.total, "the decisions focus filters projects");
});

test("the project type, not its dates, decides run vs milestone", () => {
  const pf = normalizePortfolio({
    locations: [{ id: "L", name: "Main" }],
    galleries: [{ id: "G", name: "Gallery", locationId: "L" }],
    projects: [
      { id: "E", name: "Exhibition missing its closing", galleryId: "G", type: ProjectType.Exhibition, opening: "2026-06-01" },
      { id: "P", name: "Permanent with a stray closing", galleryId: "G", type: ProjectType.Permanent, opening: "2026-06-01", closing: "2027-06-01" }
    ],
    phases: [], gates: [], gateCriteria: [], gateDecisions: [], raidItems: [], expenses: [], expenseLines: []
  } as never);
  const m = buildModel(pf, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(["E", "P"]), focus: "all" });
  const run = m.rows.find((r) => r.kind === "run" && r.programme.project.id === "E");
  const ms = m.rows.find((r) => r.kind === "milestone" && r.programme.project.id === "P");
  assert.ok(run, "an exhibition draws a run bar even while its closing is unscheduled (open-ended)");
  assert.equal(m.rows.find((r) => r.kind === "milestone" && (r as { programme: { project: { id: string } } }).programme.project.id === "E"), undefined);
  assert.ok(ms, "a permanent draws its milestone even if a closing date snuck in");
  assert.equal(m.rows.find((r) => r.kind === "run" && (r as { programme: { project: { id: string } } }).programme.project.id === "P"), undefined);
});

test("key dates: bands cover whole days, clip to the scale, and never widen it", () => {
  const s = scale("month"); // 2026-10-01 → 2027-02-01, 5 px/day
  const marks = keyDateMarks([
    { id: "a", name: "Winter closure", start: "2026-12-24", end: "2026-12-26" },
    { id: "b", name: "Day", start: "2026-11-11" },
    { id: "c", name: "Inverted", start: "2026-11-20", end: "2026-11-19" },
    { id: "d", name: "Too late", start: "2027-07-01" },
    { id: "e", name: "Straddles the start", start: "2026-09-25", end: "2026-10-02" },
    { id: "f", name: "Undated" }
  ], s);
  assert.deepEqual(marks.map((m) => m.keyDate.id), ["e", "b", "c", "a"]);
  const closure = marks.find((m) => m.keyDate.id === "a")!;
  assert.equal(closure.x, s.x("2026-12-24"));
  assert.equal(closure.width, 3 * s.pxPerDay);
  assert.equal(marks.find((m) => m.keyDate.id === "b")!.width, s.pxPerDay);
  assert.equal(marks.find((m) => m.keyDate.id === "c")!.end, "2026-11-20", "an end before the start is read as one day");
  const straddle = marks.find((m) => m.keyDate.id === "e")!;
  assert.equal(straddle.x, 0);
  assert.equal(straddle.width, 2 * s.pxPerDay);
  const m = buildModel(data, { today: TODAY, zoom: "month", collapsed: new Set(), expanded: new Set(), focus: "all" });
  const without = buildModel({ ...data, keyDates: [] }, { today: TODAY, zoom: "month", collapsed: new Set(), expanded: new Set(), focus: "all" });
  assert.deepEqual(m.scale.start + m.scale.end, without.scale.start + without.scale.end);
  assert.ok(m.keyDates.length > 0 && m.keyDates.every((k) => k.end >= m.scale.start && k.start < m.scale.end));
});
