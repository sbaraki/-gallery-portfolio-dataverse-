/* Roadmap scale and axis: fiscal quarters, calendar months/years and the finest division the zoom can label,
 * and the outline model builds Location → project → phase/run/project rows without a search filter. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildAxis, buildModel, CHAR_PX, cleanFilter, filterOptions, filterPortfolio, galleryCollisions, isFiltered, fiscalLabel, fiscalQuarterOf, fiscalYearOf, fitLabel, keyDateMarks, makeScale, milestoneLabels, MS_CHAR_PX, needsAttention, occupancyWindow, phaseGroupStatusBadge, phaseStatusBadge, projectRowSignals, projectStatusBadge, PX_PER_DAY, runEnd, splitGalleryName, summarizeProjects, type Zoom } from "../src/domain/roadmap.ts";
import { indexPortfolio, planProject } from "../src/domain/stageGate.ts";
import { stepWorkdayRange, timelineKeyStep } from "../src/domain/dates.ts";
import { ExpenseStatus, PhaseType, Priority, ProjectType, RaidStatus, RaidType, RecordStatus } from "../src/domain/choices.ts";
import { normalizePortfolio } from "../src/domain/types.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));

// makeScale(["2026-11-01", "2026-12-15"]) pads into 2026-10-01 → 2027-02-01 (the 120-day floor is not hit).
const scale = (z: Zoom) => makeScale(["2026-11-01", "2026-12-15"], z);

test("scale: a wider zoom is a higher pxPerDay, day view is the widest", () => {
  assert.ok(PX_PER_DAY.day > PX_PER_DAY.week && PX_PER_DAY.week > PX_PER_DAY.month && PX_PER_DAY.month > PX_PER_DAY.quarter && PX_PER_DAY.quarter > PX_PER_DAY.year);
  const s = scale("day");
  assert.equal(s.start, "2026-10-01");
  assert.equal(s.x("2026-10-01"), 0);
  assert.equal(s.x("2026-10-02"), PX_PER_DAY.day);
});

test("fiscal year: April 1 – March 31, quarters counted from April", () => {
  assert.equal(fiscalYearOf("2026-04-01"), 2026);
  assert.equal(fiscalYearOf("2027-03-31"), 2026);
  assert.equal(fiscalYearOf("2026-03-31"), 2025);
  assert.deepEqual(["2026-04-15", "2026-07-01", "2026-12-31", "2027-01-01", "2027-03-31"].map(fiscalQuarterOf), [1, 2, 3, 4, 4]);
  assert.equal(fiscalLabel(2026), "FY 2026-27");
  assert.equal(fiscalLabel(2099, true), "FY99/00");
});

test("milestone labels: name and date when there is room, shorter as neighbours crowd in, none when packed", () => {
  const ms = (xs: number[]) => xs.map((x, i) => ({ x, name: "Loan agreement signed " + i, date: "Dec 8" }));
  const names = (xs: number[]) => milestoneLabels(ms(xs)).map((l) => l.name);
  assert.deepEqual(names([0, 1000]), ["Loan agreement signed 0", "Loan agreement signed 1"]);
  assert.equal(milestoneLabels(ms([0, 1000]))[1].date, undefined, "capped at MS_MAX_CHARS: the date gives way first");
  assert.deepEqual(milestoneLabels([{ x: 0, name: "Soak test", date: "Nov 27" }])[0], { name: "Soak test", date: "Nov 27", align: "start" });
  // Both start the row: the first has open space to its left, so it ends at its dot; the second reads rightwards.
  const pair = milestoneLabels(ms([300, 320]));
  assert.deepEqual(pair.map((l) => l.align), ["end", "start"]);
  assert.ok(pair.every((l) => l.name), "both labelled, back to back");
  // Squeezed between neighbours on both sides: shorter wording, then none.
  const mid = (gap: number) => milestoneLabels(ms([0, gap, 2 * gap]))[1].name;
  assert.match(mid(10 * MS_CHAR_PX + 10), /…$/);
  assert.equal(mid(20), "", "too close: no label, the hover still has it");
  assert.deepEqual(milestoneLabels([]), []);
});

test("fitLabel: the longest wording that fits, else nothing", () => {
  assert.equal(fitLabel(["November 2026", "Nov 2026", "Nov"], 1000), "November 2026");
  assert.equal(fitLabel(["November 2026", "Nov 2026", "Nov"], 40), "Nov");
  assert.equal(fitLabel(["Nov"], 5), "");
});

test("axis: every zoom shows fiscal quarters first, then its divisions; cells tile the scale", () => {
  for (const z of ["day", "week", "month", "quarter", "year"] as Zoom[]) {
    const s = scale(z), a = buildAxis(s, z);
    for (const row of a.rows) {
      assert.equal(row[0].x, 0, `${z}: first cell starts at the left edge`);
      assert.equal(row[row.length - 1].x + row[row.length - 1].width, s.width, `${z}: last cell ends at the right edge`);
      for (let i = 1; i < row.length; i++) assert.equal(row[i].x, row[i - 1].x + row[i - 1].width, `${z}: no gaps or overlaps`);
      for (const c of row) assert.ok(c.title.length > 0 && c.label.length * CHAR_PX + 6 <= c.width + 0.01, `${z}: "${c.label}" fits ${c.width}px`);
    }
    // 2026-10-01 → 2027-02-01: fiscal Q3 (Oct–Dec) and Q4 (Jan–Mar) of FY 2026-27.
    assert.deepEqual(a.rows[0].map((c) => c.start), ["2026-10-01", "2027-01-01"], z);
    assert.match(a.rows[0][0].title, /^Q3 of fiscal FY 2026-27 · Oct 1, 2026 – Dec 31, 2026$/);
    assert.equal(a.names[0], "Fiscal");
  }
});

test("axis: day zoom — fiscal quarter in full, month and year, each day; weekends shaded, Mondays major", () => {
  const a = buildAxis(scale("day"), "day");
  assert.equal(a.rows[0][0].label, "Q3 · FY 2026-27", "the quarter and its year: the months are in the row below");
  assert.equal(a.rows[2].find((c) => c.start === "2026-11-01")?.label, "November 2026");
  const day = a.rows[3].find((c) => c.start === "2026-11-18")!;
  assert.equal(day.label, "18");
  assert.equal(day.title, "Wed Nov 18, 2026");
  assert.equal(a.rows[3].length, 123, "one cell per day");
  assert.equal(a.lines.find((l) => l.day === "2026-11-16")?.kind, "major", "Monday");
  assert.equal(a.lines.find((l) => l.day === "2026-11-18")?.kind, "minor");
  assert.equal(a.lines.find((l) => l.day === "2027-01-01")?.kind, "year");
  assert.equal(a.weekends[0].width, 2 * PX_PER_DAY.day);
  assert.deepEqual(a.names, ["Fiscal", "Year", "Month", "Day"]);
});

test("axis: week zoom — months with their year, each week from Monday named by its date", () => {
  const a = buildAxis(scale("week"), "week");
  assert.equal(a.rows[2].find((c) => c.start === "2026-11-01")?.label, "November 2026");
  const wk = a.rows[3].find((c) => c.start === "2026-11-16")!;
  assert.equal(wk.label, "Wk Nov 16", "room for the date, unlike Months");
  assert.equal(wk.width, 7 * PX_PER_DAY.week);
  assert.equal(a.weekends[0].width, 2 * PX_PER_DAY.week);
  assert.deepEqual(a.names, ["Fiscal", "Year", "Month", "Week"]);
});

test("axis: month zoom — months with their year, weeks from Monday", () => {
  const a = buildAxis(scale("month"), "month");
  assert.equal(a.rows[2].find((c) => c.start === "2027-01-01")?.label, "January 2027");
  const wk = a.rows[3].find((c) => c.start === "2026-11-16")!;
  assert.equal(wk.title, "Week of Nov 16, 2026 (to Nov 22)");
  assert.equal(wk.label, "16");
  assert.equal(a.rows[3][0].start, "2026-09-28", "the first week starts on the Monday before the scale");
  assert.ok(a.weekends.length > 0);
  assert.deepEqual(a.names, ["Fiscal", "Year", "Month", "Week"]);
});

test("axis: quarter and year zoom — fiscal quarters over months; calendar years and a new fiscal year still draw lines", () => {
  const wide = makeScale(["2026-02-01", "2028-05-01"], "quarter");
  const q = buildAxis(wide, "quarter");
  assert.equal(q.rows.length, 3, "the calendar-year row sits under the fiscal row");
  assert.equal(q.rows[2].find((c) => c.start === "2026-11-01")?.label, "Nov");
  assert.equal(q.lines.find((l) => l.day === "2026-04-01")?.kind, "fiscal");
  assert.equal(q.lines.find((l) => l.day === "2027-01-01")?.kind, "year");
  assert.equal(q.lines.find((l) => l.day === "2026-07-01")?.kind, "major", "fiscal Q2 starts");
  assert.equal(q.weekends.length, 0);
  const y = buildAxis(makeScale(["2026-02-01", "2028-05-01"], "year"), "year");
  const q1 = y.rows[0].find((c) => c.start === "2027-04-01")!;
  assert.match(q1.label, /FY/, "a narrow Q1 still names its fiscal year");
  assert.equal(y.rows[0].find((c) => c.start === "2027-07-01")?.label, "Q2");
  assert.equal(y.rows[2].find((c) => c.start === "2027-05-01")?.label, "M");
  assert.deepEqual(y.names, ["Fiscal", "Year", "Month"]);
});

test("axis: the calendar year row below the fiscal row", () => {
  const a = buildAxis(makeScale(["2026-02-01", "2028-05-01"], "quarter"), "quarter");
  assert.equal(a.names.indexOf("Year"), 1, "the row is called Year, below Fiscal");
  assert.deepEqual(a.rows[1].map((c) => c.start), ["2026-01-01", "2027-01-01", "2028-01-01"]);
  assert.equal(a.rows[1].find((c) => c.start === "2027-01-01")?.label, "2027");
  assert.ok(a.rows[1].every((c) => c.major), "each year starts at its January boundary");
});

test("scale: a minimum width stretches the end so the chart fills its frame; never shrinks it", () => {
  const natural = makeScale(["2026-11-01", "2026-12-15"], "year");
  const filled = makeScale(["2026-11-01", "2026-12-15"], "year", 1200);
  assert.equal(filled.start, natural.start);
  assert.ok(filled.width >= 1200 && filled.width < 1202, `width ${filled.width}`);
  assert.ok(filled.end > natural.end);
  const wide = makeScale(["2026-02-01", "2028-05-01"], "day", 500);
  assert.deepEqual(wide, { ...makeScale(["2026-02-01", "2028-05-01"], "day"), x: wide.x });
});

test("gallery names split into room and project title", () => {
  assert.deepEqual(splitGalleryName("Gallery E2-14 · Sculpture Court"), { gallery: "Gallery E2-14", project: "Sculpture Court" });
  assert.deepEqual(splitGalleryName("Study Gallery A"), { gallery: "Study Gallery A", project: "Study Gallery A" });
});

test("runEnd: a closing day wins; a permanent run draws one year, faded", () => {
  assert.equal(runEnd("2026-10-03", "2027-04-25"), "2027-04-25");
  assert.equal(runEnd("2026-10-03"), "2027-10-03");
});

test("buildModel: sites → galleries → project programmes; the filters drill down", () => {
  const all = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set() });
  assert.equal(all.total, 6);
  assert.equal(all.shown, 6);
  assert.ok(all.rows.some((r) => r.kind === "location"), "the outline groups by site");
  assert.ok(all.rows.every((r) => r.kind !== "location" || r.projects > 0));
  assert.deepEqual([...new Set(all.rows.map((r) => r.kind))].sort(), ["location", "project"], "no gallery header rows: a project names its gallery");
  // Projects stay grouped by gallery: each gallery's projects sit together under their site.
  const galOrder = all.rows.flatMap((r) => r.kind === "project" ? [r.gallery.id] : []);
  assert.ok(galOrder.every((id, i) => galOrder.indexOf(id) === i || galOrder[i - 1] === id), "a gallery's projects are contiguous");

  // An exhibition expands to its canonical phases and the public run.
  const expanded = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(["prj-408"]) });
  const pi = expanded.rows.findIndex((r) => r.kind === "project" && (r as { key: string }).key === "prj:prj-408");
  assert.ok(pi >= 0, "the exhibition project is a row on the roadmap");
  assert.deepEqual(expanded.rows.slice(pi + 1, pi + 7).map((r) => r.kind), ["phase", "phase", "phase", "phase", "run", "phase"],
    "an expanded exhibition shows its four development phases, the public run, then deinstall (after the run closes)");
  const last = expanded.rows[pi + 6];
  assert.ok(last.kind === "phase" && last.plan.phase.type === PhaseType.Deinstall);

  // A missing phase leaves no empty row (phases are added from the project page), and nothing opens by itself.
  const ix = data.phases.findIndex((p) => p.projectId === "prj-408" && p.type === PhaseType.ContentDevelopment);
  const gap = { ...data, phases: data.phases.filter((_, i) => i !== ix) };
  const g = buildModel(gap, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(["prj-408"]) });
  const gi = g.rows.findIndex((r) => r.kind === "project" && r.key === "prj:prj-408");
  assert.deepEqual(g.rows.slice(gi + 1, gi + 6).map((r) => r.kind), ["phase", "phase", "phase", "run", "phase"]);
  const bare = { ...data, phases: data.phases.filter((p) => p.projectId !== "prj-e214") };
  const b = buildModel(bare, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set() });
  const bi = b.rows.findIndex((r) => r.key === "prj:prj-e214");
  assert.ok(b.rows[bi].kind === "project" && !b.rows[bi].expanded, "a project with no phases stays collapsed like the rest");
  const run = expanded.rows.find((r) => r.kind === "run")!;
  assert.ok(run.kind === "run" && run.programme.project.id === "prj-408", "run rows carry the project's public dates");

  // A permanent project has no run: a single opening milestone row instead.
  const perm = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(["prj-e214"]) });
  const mi = perm.rows.findIndex((r) => r.kind === "milestone");
  assert.ok(mi >= 0, "a permanent project draws its opening milestone");
  assert.ok(perm.rows.every((r) => r.kind !== "run"), "no public-run bar for a permanent");
  const ms = perm.rows[mi]!;
  assert.ok(ms.kind === "milestone" && ms.programme.project.opening === "2026-10-03", "the milestone sits on the opening date");

  // Filters drill down: site → gallery → project.
  const p0 = data.projects[0];
  const g0 = data.galleries.find((g) => g.id === p0.galleryId)!;
  const bySite = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), filter: { site: g0.locationId } });
  assert.equal(bySite.rows.filter((r) => r.kind === "location").length, 0, "a chosen site needs no header row");
  assert.ok(bySite.rows.filter((r) => r.kind === "project").every((r) => r.kind === "project" && r.gallery.locationId === g0.locationId), "a site filter shows that site only");
  const folded = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set([g0.locationId]), expanded: new Set(), filter: { site: g0.locationId } });
  assert.ok(folded.rows.some((r) => r.kind === "project"), "a folded site still shows when it is the one chosen");
  const byGallery = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), filter: { gallery: g0.id } });
  assert.ok(byGallery.rows.filter((r) => r.kind === "project").every((r) => r.kind === "project" && r.gallery.id === g0.id));
  const byProject = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), filter: { project: p0.id } });
  assert.equal(byProject.shown, 1);
  assert.equal(byProject.total, all.total, "the total still counts the whole portfolio");
});

test("sort: projects and their galleries follow the chosen order; the grouping never changes", () => {
  const ids = (m: ReturnType<typeof buildModel>) => m.rows.flatMap((r) => (r.kind === "project" ? [r.programme.project.id] : []));
  // The default is the opening sort: an explicit "opening" reads the same.
  const def = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set() });
  assert.deepEqual(ids(def), ids(buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), sort: "opening" })));
  assert.deepEqual(ids(def), ["prj-e214", "prj-e308", "prj-205", "prj-408", "prj-sga", "prj-vis"],
    "East Wing (Oct 3, Dec 12), Main Building (Oct 17, Feb 12), North Annex (Jan 23, Jun 12)");
  const tl = buildModel(data, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), sort: "timeline" });
  for (const m of [def, tl]) {
    const galOrder = m.rows.flatMap((r) => (r.kind === "project" ? [r.gallery.id] : []));
    assert.ok(galOrder.every((id, i) => galOrder.indexOf(id) === i || galOrder[i - 1] === id), "a gallery's projects stay together");
    assert.ok(m.rows.some((r) => r.kind === "location"), "the outline still groups by site");
  }
});

test("sort: within a gallery, opening follows the public date; a project without one sorts last", () => {
  const pf = normalizePortfolio({
    locations: [{ id: "L", name: "Main" }],
    galleries: [{ id: "G", name: "Gallery", locationId: "L" }],
    projects: [
      { id: "late", name: "Starts first, opens last", galleryId: "G", type: ProjectType.Traveller, start: "2026-01-01", opening: "2027-09-01" },
      { id: "early", name: "Starts last, opens first", galleryId: "G", type: ProjectType.Traveller, start: "2026-06-01", opening: "2026-07-01" },
      { id: "undated", name: "No opening yet", galleryId: "G", type: ProjectType.Traveller, start: "2026-03-01" }
    ],
    phases: [], gates: [], gateCriteria: [], gateDecisions: [], raidItems: [], expenses: [], expenseLines: []
  } as never);
  const ids = (sort?: "timeline" | "opening" | "gate" | "risk" | "name") => buildModel(pf, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), sort })
    .rows.flatMap((r) => (r.kind === "project" ? [r.programme.project.id] : []));
  assert.deepEqual(ids(), ["early", "late", "undated"], "default (opening): by public date, the undated project last");
  assert.deepEqual(ids("timeline"), ["late", "undated", "early"], "timeline: by planned start");
  assert.deepEqual(ids("name"), ["undated", "late", "early"], "name: alphabetical by project name");
});

test("sort: next gate and at-risk-first order projects by urgency", () => {
  const pf = normalizePortfolio({
    locations: [{ id: "L", name: "Main" }],
    galleries: [{ id: "G", name: "Gallery", locationId: "L" }],
    projects: [
      { id: "safe", name: "Alpha safe", galleryId: "G", type: ProjectType.Traveller, start: "2026-01-01", opening: "2026-06-01" },
      { id: "late", name: "Zeta at risk", galleryId: "G", type: ProjectType.Traveller, start: "2026-01-01", opening: "2026-08-01" }
    ],
    phases: [
      { id: "p-safe", projectId: "safe", name: "Content", start: "2026-01-01", end: "2026-05-01" },
      { id: "p-late", projectId: "late", name: "Content", start: "2026-01-01", end: "2026-09-01" }
    ],
    gates: [
      { id: "g-safe", projectId: "safe", phaseId: "p-safe", name: "G1", due: "2026-05-01" },
      { id: "g-late", projectId: "late", name: "G1", due: "2026-03-01" }
    ],
    gateCriteria: [], gateDecisions: [], raidItems: [], expenses: [], expenseLines: []
  } as never);
  const ids = (sort: "gate" | "risk") => buildModel(pf, { today: "2026-04-01", zoom: "quarter", collapsed: new Set(), expanded: new Set(), sort })
    .rows.flatMap((r) => (r.kind === "project" ? [r.programme.project.id] : []));
  assert.deepEqual(ids("gate"), ["late", "safe"], "gate: soonest open gate first");
  assert.deepEqual(ids("risk"), ["late", "safe"], "risk: at-risk project first");
});

test("sort: Royal Alberta Museum is always first, with Feature Gallery always first under it", () => {
  const pf = normalizePortfolio({
    locations: [
      { id: "alpha", name: "Alberta Wing", start: "2025-01-01" },
      { id: "ram", name: "Royal Alberta Museum", start: "2027-01-01" },
      { id: "other", name: "Reynolds Museum", start: "2026-01-01" }
    ],
    galleries: [
      { id: "g-alpha", name: "Feature Gallery", locationId: "alpha" },
      { id: "g-alpha-early", name: "Atrium", locationId: "alpha" },
      { id: "g-ram-early", name: "Bug Room", locationId: "ram" },
      { id: "g-ram-feat", name: "Feature Gallery · Dinosaurs", locationId: "ram" },
      { id: "g-other", name: "Main Hall", locationId: "other" }
    ],
    projects: [
      { id: "p-alpha-feat", name: "Alpha Feature", galleryId: "g-alpha", type: ProjectType.Traveller, start: "2026-08-01", opening: "2026-09-01" },
      { id: "p-alpha-early", name: "Alpha Atrium", galleryId: "g-alpha-early", type: ProjectType.Traveller, start: "2026-01-01", opening: "2026-02-01" },
      { id: "p-ram-early", name: "RAM Bug", galleryId: "g-ram-early", type: ProjectType.Traveller, start: "2026-01-01", opening: "2026-02-01" },
      { id: "p-ram-feat-late", name: "RAM Feature 2", galleryId: "g-ram-feat", type: ProjectType.Traveller, start: "2026-09-01", opening: "2026-10-01" },
      { id: "p-ram-feat-early", name: "RAM Feature 1", galleryId: "g-ram-feat", type: ProjectType.Traveller, start: "2026-07-01", opening: "2026-08-01" },
      { id: "p-other", name: "Reynolds Show", galleryId: "g-other", type: ProjectType.Traveller, start: "2026-01-01", opening: "2026-02-01" }
    ],
    phases: [], gates: [], gateCriteria: [], gateDecisions: [], raidItems: [], expenses: [], expenseLines: []
  } as never);
  for (const sort of [undefined, "opening", "timeline"] as const) {
    const m = buildModel(pf, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), sort });
    const locIds = m.rows.filter((r) => r.kind === "location").map((r) => r.location.id);
    assert.deepEqual(locIds, ["ram", "alpha", "other"], `${sort ?? "default"}: Royal Alberta Museum is always first`);
    const prjIds = m.rows.filter((r) => r.kind === "project").map((r) => r.programme.project.id);
    assert.deepEqual(prjIds, ["p-ram-feat-early", "p-ram-feat-late", "p-ram-early", "p-alpha-early", "p-alpha-feat", "p-other"],
      `${sort ?? "default"}: Feature Gallery is first under RAM only; projects within it still sort normally`);
  }
});

test("the project type, not its dates, decides run vs milestone", () => {
  const pf = normalizePortfolio({
    locations: [{ id: "L", name: "Main" }],
    galleries: [{ id: "G", name: "Gallery", locationId: "L" }],
    projects: [
      { id: "E", name: "Exhibition missing its closing", galleryId: "G", type: ProjectType.Traveller, opening: "2026-06-01" },
      { id: "P", name: "Permanent with a stray closing", galleryId: "G", type: ProjectType.Permanent, opening: "2026-06-01", closing: "2027-06-01" }
    ],
    phases: [], gates: [], gateCriteria: [], gateDecisions: [], raidItems: [], expenses: [], expenseLines: []
  } as never);
  const m = buildModel(pf, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(["E", "P"]) });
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
  const m = buildModel(data, { today: TODAY, zoom: "month", collapsed: new Set(), expanded: new Set() });
  const without = buildModel({ ...data, keyDates: [] }, { today: TODAY, zoom: "month", collapsed: new Set(), expanded: new Set() });
  assert.deepEqual(m.scale.start + m.scale.end, without.scale.start + without.scale.end);
  assert.ok(m.keyDates.length > 0 && m.keyDates.every((k) => k.end >= m.scale.start && k.start < m.scale.end));
});

test("filterOptions: each level is narrowed by the one above", () => {
  const all = filterOptions(data, {});
  assert.equal(all.projects.length, data.projects.length);
  const site = all.sites[0].id;
  const s = filterOptions(data, { site });
  assert.ok(s.galleries.every((g) => data.galleries.find((x) => x.id === g.id)!.locationId === site));
  const gallery = s.galleries[0].id;
  assert.ok(filterOptions(data, { site, gallery }).projects.every((p) => data.projects.find((x) => x.id === p.id)!.galleryId === gallery));
});

test("filterOptions: galleries carry their site while every site is listed", () => {
  assert.ok(filterOptions(data, {}).galleries.every((g) => !!g.hint));
  assert.ok(filterOptions(data, { site: data.locations[0].id }).galleries.every((g) => !g.hint));
});

test("cleanFilter: drops unknown ids and levels that no longer fit", () => {
  const p0 = data.projects[0];
  const g0 = data.galleries.find((g) => g.id === p0.galleryId)!;
  assert.deepEqual(cleanFilter(data, { site: g0.locationId, gallery: g0.id, project: p0.id }), { site: g0.locationId, gallery: g0.id, project: p0.id });
  assert.deepEqual(cleanFilter(data, { site: "nope", project: "gone" }), {});
  const otherSite = data.locations.find((l) => l.id !== g0.locationId && data.galleries.some((g) => g.locationId === l.id))!;
  assert.deepEqual(cleanFilter(data, { site: otherSite.id, gallery: g0.id, project: p0.id }), { site: otherSite.id }, "a gallery from another site is cleared, and its project with it");
  assert.equal(isFiltered({}), false);
  assert.equal(isFiltered({ gallery: g0.id }), true);
});

test("filterOptions: galleries and sites with no projects are not offered", () => {
  const extra = { ...data, locations: [...data.locations, { id: "L-empty", name: "Empty site" }],
    galleries: [...data.galleries, { id: "G-empty", name: "Empty gallery", locationId: data.locations[0].id }, { id: "G-lone", name: "Lone", locationId: "L-empty" }] };
  const o = filterOptions(extra, {});
  assert.ok(!o.galleries.some((g) => g.id === "G-empty" || g.id === "G-lone"));
  assert.ok(!o.sites.some((l) => l.id === "L-empty"));
  assert.deepEqual(cleanFilter(extra, { gallery: "G-empty" }), {}, "a filter on an empty gallery is dropped");
});

test("filterPortfolio: keeps the filter's projects and the places they sit in", () => {
  assert.equal(filterPortfolio(data, {}), data, "no filter, same data");
  const p0 = data.projects[0];
  const one = filterPortfolio(data, { project: p0.id });
  assert.deepEqual(one.projects.map((p) => p.id), [p0.id]);
  assert.deepEqual(one.galleries.map((g) => g.id), [p0.galleryId]);
  assert.equal(one.locations.length, 1);
  assert.equal(one.expenses, data.expenses, "child records are left for per-project readers");
});

test("projectRowSignals: quiet when healthy, capped at 2 signals, points to spending or raid", () => {
  const pf = normalizePortfolio({
    locations: [{ id: "L", name: "Main" }],
    galleries: [{ id: "G", name: "Gallery", locationId: "L" }],
    projects: [
      { id: "clean", name: "Quiet Show", galleryId: "G", type: ProjectType.Traveller, budget: 10000 },
      { id: "busy", name: "Busy Show", galleryId: "G", type: ProjectType.Traveller, budget: 1000 }
    ],
    phases: [], gates: [], gateCriteria: [], gateDecisions: [],
    raidItems: [
      { id: "r1", projectId: "busy", name: "High risk", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open },
      { id: "r2", projectId: "busy", name: "Overdue action", type: RaidType.Action, priority: Priority.Low, status: RaidStatus.Open, due: "2026-11-01" }
    ],
    expenses: [
      { id: "e1", projectId: "busy", name: "Over commit", amount: 1500, status: ExpenseStatus.Approved },
      { id: "e2", projectId: "busy", name: "Waiting", amount: 200, status: ExpenseStatus.Submitted }
    ],
    expenseLines: []
  } as never);
  const sums = summarizeProjects(pf, TODAY);
  assert.deepEqual(projectRowSignals(sums.get("clean")!), [], "healthy row has zero signals");
  const busy = sums.get("busy")!;
  assert.equal(busy.raidAlerts, 2);
  assert.equal(busy.awaitingApprovals, 1);
  assert.equal(busy.budgetHealth, "off");
  const sigs = projectRowSignals(busy);
  assert.equal(sigs.length, 2, "at most 2 signals per row");
  assert.deepEqual(sigs.map((s) => s.kind), ["budget", "approvals"]);
  assert.deepEqual(sigs.map((s) => s.focus), ["spending", "spending"]);
});

test("filterPortfolio and buildModel: mine and attention triage filters", () => {
  const me = { id: "u-sana", name: "Sana Iqbal" };
  const pf = {
    ...data,
    projectMembers: [{ id: "pm-1", projectId: "prj-408", userId: "u-sana", name: "Sana Iqbal" }]
  };
  assert.equal(isFiltered({ mine: true }), true);
  assert.equal(isFiltered({ attention: true }), true);
  assert.deepEqual(cleanFilter(pf, { mine: true, attention: true }), { mine: true, attention: true });

  const minePf = filterPortfolio(pf, { mine: true }, { me });
  assert.deepEqual(minePf.projects.map((p) => p.id), ["prj-408"]);

  const mineModel = buildModel(pf, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), filter: { mine: true }, me });
  assert.equal(mineModel.shown, 1);
  assert.deepEqual(mineModel.rows.filter((r) => r.kind === "project").map((r) => r.programme.project.id), ["prj-408"]);

  const attnPf = filterPortfolio(pf, { attention: true }, { today: TODAY });
  const attnModel = buildModel(pf, { today: TODAY, zoom: "quarter", collapsed: new Set(), expanded: new Set(), filter: { attention: true } });
  assert.ok(attnPf.projects.length > 0 && attnPf.projects.length < pf.projects.length, "attention narrows to at-risk or awaiting-approval projects");
  assert.deepEqual(attnPf.projects.map((p) => p.id).sort(), attnModel.rows.filter((r) => r.kind === "project").map((r) => r.programme.project.id).sort());
});

test("timelineKeyStep & stepWorkdayRange: keyboard nudge and resize math", () => {
  assert.equal(timelineKeyStep({ key: "ArrowRight", altKey: false }), undefined, "plain arrows stay roving navigation");
  assert.deepEqual(timelineKeyStep({ key: "ArrowRight", altKey: true }), { mode: "move", workdays: 1 });
  assert.deepEqual(timelineKeyStep({ key: "ArrowLeft", altKey: true, shiftKey: true }), { mode: "move", workdays: -5 });
  assert.deepEqual(timelineKeyStep({ key: "]", altKey: true }), { mode: "end", workdays: 1 });
  assert.deepEqual(timelineKeyStep({ key: "[", altKey: true, shiftKey: true }), { mode: "end", workdays: -5 });
  assert.deepEqual(timelineKeyStep({ key: "ArrowRight", altKey: true, ctrlKey: true }), { mode: "end", workdays: 1 });
  // 2026-11-20 is Friday; +1 workday lands on Monday 2026-11-23.
  assert.deepEqual(stepWorkdayRange("2026-11-16", "2026-11-20", { mode: "move", workdays: 1 }), { start: "2026-11-17", end: "2026-11-23" });
  assert.deepEqual(stepWorkdayRange("2026-11-16", "2026-11-20", { mode: "end", workdays: 1 }), { start: "2026-11-16", end: "2026-11-23" });
  assert.deepEqual(stepWorkdayRange("2026-11-16", "2026-11-16", { mode: "end", workdays: -5 }), { start: "2026-11-16", end: "2026-11-16" }, "end never precedes start");
});

test("galleryCollisions: detects Implementation-through-Deinstall room overlaps in the same gallery", () => {
  const pf = normalizePortfolio({
    locations: [{ id: "L", name: "RAM" }],
    galleries: [
      { id: "G1", name: "Feature Gallery", locationId: "L" },
      { id: "G2", name: "Other Gallery", locationId: "L" }
    ],
    projects: [
      { id: "pA", name: "Show A", galleryId: "G1", type: ProjectType.Traveller, opening: "2027-03-01", closing: "2027-06-01" },
      { id: "pB", name: "Show B", galleryId: "G1", type: ProjectType.Traveller, opening: "2027-06-20", closing: "2027-09-01" },
      { id: "pC", name: "Show C", galleryId: "G2", type: ProjectType.Traveller, opening: "2027-03-01", closing: "2027-06-01" },
      { id: "pDone", name: "Old Show", galleryId: "G1", type: ProjectType.Traveller, status: RecordStatus.Complete, opening: "2027-03-01", closing: "2027-06-01" }
    ],
    phases: [
      { id: "a-imp", name: "Implementation", projectId: "pA", type: PhaseType.Implementation, sequence: 1, start: "2027-02-01", end: "2027-02-26" },
      { id: "a-de", name: "Deinstall", projectId: "pA", type: PhaseType.Deinstall, sequence: 2, start: "2027-06-02", end: "2027-06-15" },
      { id: "b-imp", name: "Implementation", projectId: "pB", type: PhaseType.Implementation, sequence: 1, start: "2027-06-10", end: "2027-06-18" }
    ],
    gates: [], gateCriteria: [], gateDecisions: [], raidItems: [], expenses: [], expenseLines: []
  } as never);
  const ix = indexPortfolio(pf);
  const progs = pf.projects.map((p) => planProject(p, ix, "2027-01-01"));
  assert.deepEqual(occupancyWindow(progs[0]), { start: "2027-02-01", end: "2027-06-15" });
  assert.equal(occupancyWindow(progs[3]), undefined, "completed shows do not hold the room");
  const hits = galleryCollisions(progs);
  assert.equal(hits.size, 1, "only G1 collides; G2 is a separate room");
  const g1 = hits.get("G1")!;
  assert.equal(g1.length, 1);
  assert.equal(g1[0].a.id, "pA");
  assert.equal(g1[0].b.id, "pB");
  assert.equal(g1[0].start, "2027-06-10");
  assert.equal(g1[0].end, "2027-06-15");
  assert.equal(g1[0].days, 6, "Jun 10..Jun 15 inclusive = 6 days of room conflict during deinstall/install");
});

test("status badges: never auto-calculate At risk from opening risk or phase slip", () => {
  assert.deepEqual(projectStatusBadge(undefined), { label: "Not started", tone: "neutral" });
  assert.deepEqual(projectStatusBadge(RecordStatus.NotStarted), { label: "Not started", tone: "neutral" });
  assert.deepEqual(projectStatusBadge(RecordStatus.InProgress), { label: "In progress", tone: "info" });
  assert.deepEqual(projectStatusBadge(RecordStatus.AtRisk), { label: "At risk", tone: "bad" });
  assert.deepEqual(projectStatusBadge(RecordStatus.Complete), { label: "Complete", tone: "ok" });
  assert.deepEqual(projectStatusBadge(RecordStatus.Unconfirmed), { label: "Unconfirmed", tone: "neutral" });

  // A project whose last gate lands on opening day has opening.atRisk = true,
  // yet its status badge remains strictly what an admin set on the project.
  const pf = normalizePortfolio({
    locations: [{ id: "L", name: "RAM" }],
    galleries: [{ id: "G", name: "Permanent Galleries", locationId: "L" }],
    projects: [
      { id: "ns", name: "Nursing Sisters", galleryId: "G", type: ProjectType.Permanent, status: RecordStatus.NotStarted, opening: "2027-01-13" },
      { id: "man", name: "Manually At Risk", galleryId: "G", type: ProjectType.Permanent, status: RecordStatus.AtRisk, opening: "2027-06-01" }
    ],
    phases: [
      { id: "ph1", name: "Implementation", projectId: "ns", type: PhaseType.Implementation, sequence: 1, status: RecordStatus.NotStarted, start: "2026-12-01", end: "2027-01-13" }
    ],
    gates: [
      { id: "g1", name: "Implementation gate", projectId: "ns", phaseId: "ph1", due: "2027-01-13" }
    ],
    gateCriteria: [], gateDecisions: [], raidItems: [], expenses: [], expenseLines: []
  } as never);
  const ix = indexPortfolio(pf);
  const nsProg = planProject(pf.projects[0], ix, "2026-12-07");
  assert.equal(nsProg.opening?.atRisk, true, "schedule engine still flags opening overlap");
  assert.deepEqual(projectStatusBadge(nsProg.project.status), { label: "Not started", tone: "neutral" }, "project status badge stays manual");

  const slippedPlan = { ...nsProg.phases[0], slip: 5 };
  assert.deepEqual(phaseStatusBadge(slippedPlan), { label: "Not started", tone: "neutral" }, "slipped phase does not auto-calculate At risk");
  assert.deepEqual(phaseGroupStatusBadge([slippedPlan]), { label: "Not started", tone: "neutral" }, "slipped phase group does not auto-calculate At risk");

  const manualProg = planProject(pf.projects[1], ix, "2026-12-07");
  assert.equal(needsAttention(manualProg), true, "manually At risk project surfaces in Needs attention");
});
