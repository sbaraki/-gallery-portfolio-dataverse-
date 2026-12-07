/** Roadmap rows and time scale. Pure: the UI renders what these return. */
import { PHASE_ORDER, PHASE_TYPE_LABEL, PhaseType, ProjectType, RaidStatus, Priority, ExpenseStatus, RECORD_STATUS_LABEL, RecordStatus } from "./choices.ts";
import { myProjectIds, type Me } from "./access.ts";
import { addDays, daysBetween, dow, toMs, fromMs, DAY_MS, FISCAL_START_MONTH, fiscalYearOf, fiscalLabel } from "./dates.ts";
import { budgetOf, isAwaiting, isRaidAlert, type Health } from "./project.ts";
import { indexPortfolio, openingGap, planProject, programmeHealth, type PhasePlan, type Programme } from "./stageGate.ts";
import type { Gallery, ISODay, KeyDate, Location, Portfolio, Project } from "./types.ts";

export type Zoom = "day" | "week" | "month" | "quarter" | "year";
export const PX_PER_DAY: Record<Zoom, number> = { day: 28, week: 10, month: 5, quarter: 1.8, year: 0.7 };

export interface Scale { start: ISODay; end: ISODay; pxPerDay: number; width: number; x(d: ISODay): number }

const monthStart = (d: ISODay) => d.slice(0, 7) + "-01";
const nextMonth = (d: ISODay) => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };

/** The time scale over `dates`, padded to whole months. `minWidth` (px) stretches the end so the chart fills the frame
 *  it is drawn in even when the work spans less than the window — at wide zooms, or when a filter leaves a few rows. */
export function makeScale(dates: ISODay[], zoom: Zoom, minWidth = 0): Scale {
  const sorted = dates.filter(Boolean).sort();
  const start = monthStart(addDays(sorted[0], -14));
  let end = nextMonth(addDays(sorted[sorted.length - 1], 21));
  if (daysBetween(start, end) < 120) end = addDays(start, 120);
  const pxPerDay = PX_PER_DAY[zoom];
  if (daysBetween(start, end) * pxPerDay < minWidth) end = addDays(start, Math.ceil(minWidth / pxPerDay));
  return { start, end, pxPerDay, width: Math.round(daysBetween(start, end) * pxPerDay), x: (d) => Math.round((toMs(d) - toMs(start)) / DAY_MS * pxPerDay) };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/* ------------------------------------------------------------ fiscal year */

export { FISCAL_START_MONTH, fiscalYearOf, fiscalLabel } from "./dates.ts";
/** 1–4, counted from the fiscal year's first month. */
export const fiscalQuarterOf = (d: ISODay): number => Math.floor(((+d.slice(5, 7) - FISCAL_START_MONTH + 12) % 12) / 3) + 1;

/* ------------------------------------------------------------------- axis */

/** One labelled span of a header row: [start, end) clipped to the scale. `label` is the longest wording that fits;
 *  `title` always says it in full. */
export interface AxisCell { start: ISODay; end: ISODay; x: number; width: number; label: string; title: string; major: boolean }
/** A gridline down the chart. Strongest first: fiscal-year start, calendar-year start, a header boundary, a fine division. */
export interface AxisLine { day: ISODay; x: number; kind: "fiscal" | "year" | "major" | "minor" }
export interface Axis {
  /** Fiscal quarters, then what the zoom needs under them: month and day/week up close, months further out. */
  rows: AxisCell[][];
  /** What each row counts, for the corner. */
  names: string[];
  lines: AxisLine[];
  /** Saturday–Sunday spans, when the zoom is close enough to show them. */
  weekends: { x: number; width: number }[];
}

/** Approximate width of a 12px label: average glyph plus the cell's padding. Errs wide so labels never collide. */
export const CHAR_PX = 6.8, PAD_PX = 6;
export const fitLabel = (candidates: string[], width: number): string =>
  candidates.find((c) => c.length * CHAR_PX + PAD_PX <= width) ?? "";

/** Milestone labels: 11px, the name semibold (errs wide), plus padding. */
export const MS_CHAR_PX = 6.3, MS_PAD_PX = 6, MS_MAX_CHARS = 28;

export interface MilestoneLabel {
  /** The name as it fits (cut short with "…" when it must be); empty when nothing fits. */
  name: string;
  /** The short date, when it fits after the name. */
  date?: string;
  /** "start": a label reading rightwards from the dot; "end": a label ending at the dot. */
  align: "start" | "end";
}

/** Little labels in the lane above a phase bar's milestones, each beginning (or ending) over its dot. Each gets the longest wording that
 *  fits: name and date, then the name, then the name cut short with "…", then nothing (the hover still says it all).
 *  A label reads rightwards from its dot, up to the next milestone; when there is more room on the left (back to the
 *  previous label), it ends at its dot instead. At most MS_MAX_CHARS either way. `items` must be sorted by x. */
export function milestoneLabels(items: { x: number; name: string; date: string }[]): MilestoneLabel[] {
  const max = MS_MAX_CHARS * MS_CHAR_PX + MS_PAD_PX;
  const word = (m: { name: string; date: string }, room: number): Omit<MilestoneLabel, "align"> => {
    const chars = Math.floor((room - MS_PAD_PX) / MS_CHAR_PX);
    if (m.name.length + 3 + m.date.length <= chars) return { name: m.name, date: m.date };
    if (m.name.length <= chars) return { name: m.name };
    return { name: chars >= 6 ? m.name.slice(0, chars - 1).trimEnd() + "…" : "" };
  };
  const width = (l: Omit<MilestoneLabel, "align">) => (l.name.length + (l.date ? 3 + l.date.length : 0)) * MS_CHAR_PX + MS_PAD_PX;
  let used = -Infinity; // right edge of the label before
  return items.map((m, i) => {
    const right = Math.min(max, i + 1 < items.length ? items[i + 1].x - m.x - 4 : max);
    const left = Math.min(max, m.x - used - 4);
    const align = left > right ? "end" : "start";
    const l = word(m, Math.max(left, right));
    if (l.name) used = align === "end" ? m.x : m.x + width(l);
    return { ...l, align };
  });
}

const pad4 = (n: number): string => String(n).padStart(4, "0");
const addMonths = (d: ISODay, n: number): ISODay => {
  const i = +d.slice(0, 4) * 12 + (+d.slice(5, 7) - 1) + n;
  return `${pad4(Math.floor(i / 12))}-${String((i % 12) + 1).padStart(2, "0")}-01`;
};
const fiscalQuarterStart = (d: ISODay): ISODay => addMonths(monthStart(d), -((+d.slice(5, 7) - FISCAL_START_MONTH + 12) % 3));
const mondayOnOrBefore = (d: ISODay): ISODay => addDays(d, -((dow(d) + 6) % 7));
const fmtShort = (d: ISODay) => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;
const fmtFull = (d: ISODay) => `${fmtShort(d)}, ${d.slice(0, 4)}`;

/** Spans from `first` (on or before the scale start), stepping with `next`, until the scale end.
 *  One wording per row: every whole cell uses the same level of detail — the fullest that fits them all — so a
 *  31-day month doesn't say "December" beside a 30-day "Nov". Cells cut by the scale's edges just fit themselves. */
function spans(scale: Scale, first: ISODay, next: (d: ISODay) => ISODay,
  describe: (start: ISODay, end: ISODay) => { labels: string[]; title: string; major?: boolean }): AxisCell[] {
  const raw: { cell: AxisCell; labels: string[]; whole: boolean }[] = [];
  for (let s = first; s < scale.end; s = next(s)) {
    const e = next(s);
    if (e <= scale.start) continue;
    const x = Math.max(0, scale.x(s)), x2 = Math.min(scale.width, scale.x(e));
    const { labels, title, major = false } = describe(s, e);
    raw.push({ cell: { start: s, end: e, x, width: x2 - x, label: "", title, major }, labels, whole: s >= scale.start && e <= scale.end });
  }
  const fits = (labels: string[], w: number) => { const i = labels.findIndex((c) => c.length * CHAR_PX + PAD_PX <= w); return i < 0 ? labels.length : i; };
  const level = Math.max(0, ...raw.filter((r) => r.whole).map((r) => fits(r.labels, r.cell.width)));
  for (const r of raw) {
    const own = fits(r.labels, r.cell.width);
    r.cell.label = r.labels[r.whole ? Math.max(level, own) : own] ?? "";
  }
  return raw.map((r) => r.cell);
}

/**
 * The header: rows whose detail follows the zoom, and the gridlines they imply. The calendar year sits under the
 * fiscal row ("Year" in the corner), so both year systems read side by side. Otherwise nothing is said twice: the
 * fiscal row names the quarter and its year, and the rows under it divide it.
 *   day      fiscal quarter · calendar year · month and year · day (weekends shaded)
 *   week     fiscal quarter · calendar year · month and year · week from Monday, with its date (weekends shaded)
 *   month    fiscal quarter · calendar year · month and year · week from Monday (weekends shaded)
 *   quarter  fiscal quarter · calendar year · month
 *   year     fiscal quarter · calendar year · month (initial)
 * Fiscal quarters label themselves as fully as their width allows ("Q3 · FY 2026-27" down to "Q3"); a Q1 too
 * narrow for both shows its fiscal year instead, so every fiscal year stays named. Calendar years still draw lines.
 */
export function buildAxis(scale: Scale, zoom: Zoom): Axis {
  const last = (e: ISODay) => addDays(e, -1);
  const range = (s: ISODay, e: ISODay) => `${fmtFull(s)} – ${fmtFull(last(e))}`;

  const fiscal = spans(scale, fiscalQuarterStart(scale.start), (d) => addMonths(d, 3), (s, e) => {
    const fy = fiscalYearOf(s), q = fiscalQuarterOf(s);
    // Same levels for every quarter; at the narrowest, Q1 names its fiscal year rather than "Q1".
    const labels = [`Q${q} · ${fiscalLabel(fy)}`, `Q${q} ${fiscalLabel(fy, true)}`,
      q === 1 ? fiscalLabel(fy, true) : `Q${q}`, `Q${q}`];
    return { labels, title: `Q${q} of fiscal ${fiscalLabel(fy)} · ${range(s, e)}`, major: q === 1 };
  });

  const nextYear = (d: ISODay): ISODay => `${pad4(+d.slice(0, 4) + 1)}-01-01`;
  const close = zoom === "day" || zoom === "week" || zoom === "month";
  const calendar = close
    ? spans(scale, monthStart(scale.start), nextMonth, (s) => {
      const m = +s.slice(5, 7) - 1, y = s.slice(0, 4);
      return { labels: [`${MONTHS_LONG[m]} ${y}`, `${MONTHS[m]} ${y}`, MONTHS[m], MONTHS[m][0]], title: `${MONTHS_LONG[m]} ${y}`, major: m === 0 };
    })
    : spans(scale, scale.start.slice(0, 4) + "-01-01", nextYear, (s, e) => ({
      labels: [s.slice(0, 4), "'" + s.slice(2, 4)], title: `${s.slice(0, 4)} · ${range(s, e)}`, major: true
    }));

  // The calendar year, named "Year" under the fiscal row: where the museum's fiscal year (April) and the calendar
  // year differ, the row shows it at a glance.
  const year = spans(scale, scale.start.slice(0, 4) + "-01-01", nextYear, (s, e) => ({
    labels: [s.slice(0, 4)], title: `Calendar year ${s.slice(0, 4)} · ${range(s, e)}`, major: true
  }));

  const fine =
    zoom === "day" ? spans(scale, scale.start, (d) => addDays(d, 1), (s) => ({
      labels: [`${WEEKDAYS[dow(s)][0]} ${+s.slice(8, 10)}`, String(+s.slice(8, 10))], title: `${WEEKDAYS[dow(s)]} ${fmtFull(s)}`, major: dow(s) === 1
    }))
    : zoom === "week" || zoom === "month" ? spans(scale, mondayOnOrBefore(scale.start), (d) => addDays(d, 7), (s, e) => ({
      labels: [`Wk ${fmtShort(s)}`, fmtShort(s), String(+s.slice(8, 10))], title: `Week of ${fmtFull(s)} (to ${fmtShort(last(e))})`
    }))
    : spans(scale, monthStart(scale.start), nextMonth, (s) => {
      const m = +s.slice(5, 7) - 1;
      return { labels: [MONTHS_LONG[m], MONTHS[m], MONTHS[m][0]], title: `${MONTHS_LONG[m]} ${s.slice(0, 4)}`, major: m === 0 };
    });

  // One gridline per day; the strongest kind wins.
  const rank = { fiscal: 4, year: 3, major: 2, minor: 1 } as const;
  const lines = new Map<ISODay, AxisLine>();
  const add = (day: ISODay, kind: AxisLine["kind"]) => {
    if (day <= scale.start || day >= scale.end) return;
    const cur = lines.get(day);
    if (!cur || rank[kind] > rank[cur.kind]) lines.set(day, { day, x: scale.x(day), kind });
  };
  for (const c of fine) add(c.start, c.major ? "major" : "minor");
  for (const c of calendar) add(c.start, c.start.endsWith("-01-01") ? "year" : "major");
  for (const c of fiscal) add(c.start, fiscalQuarterOf(c.start) === 1 ? "fiscal" : "major");

  const weekends: Axis["weekends"] = [];
  if (close) {
    const firstSat = addDays(scale.start, (6 - dow(scale.start) + 7) % 7 - 7);
    for (let d = firstSat; d < scale.end; d = addDays(d, 7)) {
      const x = Math.max(0, scale.x(d)), x2 = Math.min(scale.width, scale.x(addDays(d, 2)));
      if (x2 > x) weekends.push({ x, width: x2 - x });
    }
  }

  return {
    rows: close ? [fiscal, year, calendar, fine] : [fiscal, year, fine],
    names: close ? ["Fiscal", "Year", "Month", zoom === "day" ? "Day" : "Week"] : ["Fiscal", "Year", "Month"],
    lines: [...lines.values()].sort((a, b) => a.day.localeCompare(b.day)),
    weekends
  };
}

export interface ProjectSummary {
  project: Project;
  openRaid: number;
  highRaid: number;
  raidAlerts: number;
  awaitingApprovals: number;
  approvedSpend: number;
  pendingSpend: number;
  spend: number;
  budgetHealth: Health;
}

/** A quiet attention signal shown on a roadmap project row only when action is needed (at most 2 per row). */
export interface RowSignal {
  kind: "budget" | "approvals" | "raid";
  label: string;
  ariaLabel: string;
  tone: "bad" | "warn";
  focus: "spending" | "raid";
}

export function projectRowSignals(s: ProjectSummary): RowSignal[] {
  const out: RowSignal[] = [];
  if (s.budgetHealth === "off") {
    out.push({ kind: "budget", label: "Over budget", ariaLabel: `${s.project.name}: over budget`, tone: "bad", focus: "spending" });
  }
  if (s.awaitingApprovals > 0) {
    out.push({
      kind: "approvals",
      label: `${s.awaitingApprovals} awaiting`,
      ariaLabel: `${s.project.name}: ${s.awaitingApprovals} spending ${s.awaitingApprovals === 1 ? "request" : "requests"} awaiting approval`,
      tone: "warn",
      focus: "spending"
    });
  }
  if (s.raidAlerts > 0) {
    out.push({
      kind: "raid",
      label: `${s.raidAlerts} ${s.raidAlerts === 1 ? "alert" : "alerts"}`,
      ariaLabel: `${s.project.name}: ${s.raidAlerts} log ${s.raidAlerts === 1 ? "alert" : "alerts"}`,
      tone: "bad",
      focus: "raid"
    });
  }
  return out.slice(0, 2);
}

/** Two active projects occupying the same physical gallery concurrently (Implementation through Deinstall). */
export interface GalleryCollision {
  galleryId: string;
  a: Project;
  b: Project;
  start: ISODay;
  end: ISODay;
  days: number;
}

/** The physical room occupancy window of a project: Implementation through Public Run through Deinstall.
 *  Finished projects and projects with no physical-room dates yet return undefined. */
export function occupancyWindow(p: Programme): { start: ISODay; end: ISODay } | undefined {
  if (p.project.status === RecordStatus.Complete) return undefined;
  const starts: ISODay[] = [];
  const ends: ISODay[] = [];
  for (const pl of p.phases) {
    if (pl.phase.type !== PhaseType.Implementation && pl.phase.type !== PhaseType.Deinstall) continue;
    const s = pl.forecastStart ?? pl.phase.start;
    const e = pl.forecastEnd ?? pl.phase.end;
    if (s) starts.push(s);
    if (e) ends.push(e);
  }
  if (p.project.opening) {
    starts.push(p.project.opening);
    if (p.project.type !== ProjectType.Permanent && p.project.closing && p.project.closing >= p.project.opening) {
      ends.push(p.project.closing);
    } else {
      ends.push(p.project.opening);
    }
  }
  if (!starts.length || !ends.length) return undefined;
  starts.sort();
  ends.sort();
  const start = starts[0];
  const end = ends[ends.length - 1] < start ? start : ends[ends.length - 1];
  return { start, end };
}

/** Non-blocking gallery occupancy collisions across all active projects in the same gallery. */
export function galleryCollisions(programmes: Programme[]): Map<string, GalleryCollision[]> {
  const byGallery = new Map<string, { p: Programme; win: { start: ISODay; end: ISODay } }[]>();
  for (const p of programmes) {
    const gid = p.project.galleryId;
    if (!gid) continue;
    const win = occupancyWindow(p);
    if (!win) continue;
    const list = byGallery.get(gid);
    if (list) list.push({ p, win });
    else byGallery.set(gid, [{ p, win }]);
  }
  const out = new Map<string, GalleryCollision[]>();
  for (const [galleryId, items] of byGallery) {
    if (items.length < 2) continue;
    const hits: GalleryCollision[] = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const A = items[i], B = items[j];
        if (A.win.start <= B.win.end && B.win.start <= A.win.end) {
          const start = A.win.start > B.win.start ? A.win.start : B.win.start;
          const end = A.win.end < B.win.end ? A.win.end : B.win.end;
          hits.push({ galleryId, a: A.p.project, b: B.p.project, start, end, days: daysBetween(start, end) + 1 });
        }
      }
    }
    if (hits.length) out.set(galleryId, hits);
  }
  return out;
}

export type Row =
  | { kind: "location"; key: string; location: Location; projects: number }
  | { kind: "project"; key: string; summary: ProjectSummary; programme: Programme; gallery: Gallery; expanded: boolean; sharedGallery?: "start" | "cont"; roomConflicts?: GalleryCollision[] }
  | { kind: "phaseGroup"; key: string; label: string; phaseType: number; plans: PhasePlan[]; programme: Programme }
  | { kind: "phase"; key: string; plan: PhasePlan; programme: Programme }
  /** A phase the project doesn't have yet: an empty row an admin draws it on. */
  | { kind: "run"; key: string; programme: Programme }
  | { kind: "milestone"; key: string; programme: Programme };

/** Drill-down filter: a site, a gallery, a project, plus quick triage toggles (`mine`, `attention`). */
export interface RoadmapFilter { site?: string; gallery?: string; project?: string; mine?: boolean; attention?: boolean }

export type StatusTone = "ok" | "bad" | "warn" | "info" | "neutral";

/** Project status badge: strictly reflects the project's manual status (set by admins), never auto-calculated. */
export function projectStatusBadge(status: number | undefined): { label: string; tone: StatusTone } {
  if (status === RecordStatus.Complete) return { label: "Complete", tone: "ok" };
  if (status === RecordStatus.AtRisk) return { label: "At risk", tone: "bad" };
  if (status === RecordStatus.InProgress) return { label: "In progress", tone: "info" };
  if (status === RecordStatus.Unconfirmed) return { label: "Unconfirmed", tone: "neutral" };
  return { label: RECORD_STATUS_LABEL[status ?? RecordStatus.NotStarted] ?? "Not started", tone: "neutral" };
}

/** Phase status badge: reflects recorded status and gate state; never auto-calculates "At risk" from schedule slip. */
export function phaseStatusBadge(pl: PhasePlan): { label: string; tone: StatusTone } {
  if (pl.phase.status === RecordStatus.Complete || pl.assessment?.open) return { label: "Complete", tone: "ok" };
  if (pl.locked) return { label: "Locked", tone: "neutral" };
  if (pl.assessment?.state === "hold") return { label: "On hold", tone: "bad" };
  if (pl.assessment?.state === "failed") return { label: "Failed", tone: "bad" };
  if (pl.phase.status === RecordStatus.AtRisk) return { label: "At risk", tone: "bad" };
  if (pl.phase.status === RecordStatus.InProgress) return { label: "In progress", tone: "info" };
  if (pl.phase.status === RecordStatus.Unconfirmed) return { label: "Unconfirmed", tone: "neutral" };
  return { label: RECORD_STATUS_LABEL[pl.phase.status ?? RecordStatus.NotStarted] ?? "Not started", tone: "neutral" };
}

/** Roll-up status badge for a grouped phase (sub-phases of the same type); never auto-calculates "At risk". */
export function phaseGroupStatusBadge(plans: PhasePlan[]): { label: string; tone: StatusTone } {
  if (plans.every((pl) => pl.phase.status === RecordStatus.Complete || pl.assessment?.open)) return { label: "Complete", tone: "ok" };
  if (plans.some((pl) => pl.assessment?.state === "hold")) return { label: "On hold", tone: "bad" };
  if (plans.some((pl) => pl.assessment?.state === "failed")) return { label: "Failed", tone: "bad" };
  if (plans.some((pl) => pl.phase.status === RecordStatus.AtRisk)) return { label: "At risk", tone: "bad" };
  if (plans.some((pl) => pl.phase.status === RecordStatus.InProgress || pl.phase.status === RecordStatus.Complete || pl.assessment?.open)) return { label: "In progress", tone: "info" };
  if (plans.every((pl) => pl.locked)) return { label: "Locked", tone: "neutral" };
  if (plans.some((pl) => pl.phase.status === RecordStatus.Unconfirmed)) return { label: "Unconfirmed", tone: "neutral" };
  return { label: "Not started", tone: "neutral" };
}

/** True when a project needs immediate attention: manually marked at risk, schedule/gate issue, or pending spending approvals. */
export function needsAttention(p: Programme, summary?: ProjectSummary): boolean {
  const state = p.currentGate?.assessment?.state;
  return p.project.status === RecordStatus.AtRisk || programmeHealth(p) === "risk" || state === "overdue" || state === "hold" || (summary?.awaitingApprovals ?? 0) > 0;
}

/** How the roadmap orders projects inside their gallery — and the galleries, by their first project. The
 *  site → gallery grouping is the roadmap's shape either way; only the order within it follows the viewer.
 *  `opening` (the default) follows the public opening, undated last; `timeline` follows the planned start. */
export type SortOrder = "opening" | "timeline" | "gate" | "risk" | "name";

/** `hint` tells look-alike options apart: a gallery's site while every site is listed. */
export interface FilterOption { id: string; name: string; hint?: string }

/** The choices each filter offers, narrowed by the levels above it (a gallery list for the chosen site, and so on). */
export function filterOptions(data: Portfolio, f: RoadmapFilter): { sites: FilterOption[]; galleries: FilterOption[]; projects: FilterOption[] } {
  const byName = (a: FilterOption, b: FilterOption) => a.name.localeCompare(b.name) || (a.hint ?? "").localeCompare(b.hint ?? "");
  const siteName = new Map(data.locations.map((l) => [l.id, l.name]));
  // Only places with projects: an empty choice would leave a blank roadmap.
  const used = new Set(data.projects.map((p) => p.galleryId));
  const withWork = data.galleries.filter((g) => used.has(g.id));
  const sites = data.locations.filter((l) => withWork.some((g) => g.locationId === l.id)).map((l) => ({ id: l.id, name: l.name })).sort(byName);
  const gals = withWork.filter((g) => !f.site || g.locationId === f.site);
  const galleries = gals.map((g) => ({ id: g.id, name: g.name, hint: f.site ? undefined : siteName.get(g.locationId) })).sort(byName);
  const galIds = new Set(gals.map((g) => g.id));
  const projects = data.projects.filter((p) => (f.gallery ? p.galleryId === f.gallery : galIds.has(p.galleryId)))
    .map((p) => ({ id: p.id, name: p.name })).sort(byName);
  return { sites, galleries, projects };
}

/** A filter that fits the data: unknown ids are dropped (a deleted project, a stale link), and a lower level that
 *  no longer sits under the level above it is cleared. Order matters — site, then gallery, then project. */
export function cleanFilter(data: Portfolio, f: RoadmapFilter): RoadmapFilter {
  const site = f.site && data.locations.some((l) => l.id === f.site) ? f.site : undefined;
  const gallery = f.gallery && filterOptions(data, { site }).galleries.some((g) => g.id === f.gallery) ? f.gallery : undefined;
  const project = f.project && filterOptions(data, { site, gallery }).projects.some((p) => p.id === f.project) ? f.project : undefined;
  return {
    ...(site && { site }),
    ...(gallery && { gallery }),
    ...(project && { project }),
    ...(f.mine && { mine: true }),
    ...(f.attention && { attention: true })
  };
}

export const isFiltered = (f: RoadmapFilter) => !!(f.site || f.gallery || f.project || f.mine || f.attention);

/** The portfolio narrowed to the filter's projects (and the galleries and sites they sit in). Child records key off
 *  their project, so screens that read them per project need nothing else filtered. */
export function filterPortfolio(data: Portfolio, f: RoadmapFilter, opts?: { me?: Me; today?: ISODay }): Portfolio {
  if (!isFiltered(f)) return data;
  let keep = new Set(f.project ? [f.project] : filterOptions(data, f).projects.map((p) => p.id));
  if (f.mine && opts?.me) {
    const mine = myProjectIds(data, opts.me);
    keep = new Set([...keep].filter((id) => mine.has(id)));
  }
  if (f.attention && opts?.today) {
    const ix = indexPortfolio(data);
    const sums = summarizeProjects(data, opts.today);
    keep = new Set([...keep].filter((id) => {
      const p = data.projects.find((x) => x.id === id);
      return !!p && needsAttention(planProject(p, ix, opts.today!), sums.get(id));
    }));
  }
  const projects = data.projects.filter((p) => keep.has(p.id));
  const galIds = new Set(projects.map((p) => p.galleryId));
  const galleries = data.galleries.filter((g) => galIds.has(g.id));
  const siteIds = new Set(galleries.map((g) => g.locationId));
  return { ...data, projects, galleries, locations: data.locations.filter((l) => siteIds.has(l.id)) };
}

/** A key date placed on the time scale: a band covering its whole day(s). */
export interface KeyDateMark { keyDate: KeyDate; start: ISODay; end: ISODay; x: number; width: number }

/** Key dates that fall within the scale, earliest first. A day is a band one day wide; a span covers start..end inclusive.
 *  Key dates never widen the scale: they annotate the work, they don't set its range. */
export function keyDateMarks(keyDates: KeyDate[], scale: Scale): KeyDateMark[] {
  return keyDates
    .filter((k): k is KeyDate & { start: ISODay } => !!k.start)
    .map((k) => ({ k, start: k.start, end: k.end && k.end > k.start ? k.end : k.start }))
    .filter(({ start, end }) => end >= scale.start && start < scale.end)
    .sort((a, b) => a.start.localeCompare(b.start) || a.k.name.localeCompare(b.k.name))
    .map(({ k, start, end }) => {
      const x = Math.max(0, scale.x(start));
      const x2 = Math.min(scale.width, scale.x(addDays(end, 1)));
      return { keyDate: k, start, end, x, width: Math.max(2, x2 - x) };
    });
}

export interface Model {
  keyDates: KeyDateMark[];
  rows: Row[];
  programmes: Programme[];
  collisionsByGallery: Map<string, GalleryCollision[]>;
  scale: Scale;
  total: number;
  shown: number;
}

export function summarizeProjects(data: Portfolio, today: ISODay = ""): Map<string, ProjectSummary> {
  const out = new Map<string, ProjectSummary>();
  const expensesByProject = new Map<string, typeof data.expenses>();
  for (const p of data.projects) {
    out.set(p.id, { project: p, openRaid: 0, highRaid: 0, raidAlerts: 0, awaitingApprovals: 0, approvedSpend: 0, pendingSpend: 0, spend: 0, budgetHealth: "none" });
    expensesByProject.set(p.id, []);
  }
  for (const r of data.raidItems) {
    const s = out.get(r.projectId);
    if (!s || r.status === RaidStatus.Closed) continue;
    s.openRaid++;
    if (r.priority === Priority.High) s.highRaid++;
    if (isRaidAlert(r, today)) s.raidAlerts++;
  }
  const spentByExpense = new Map<string, number>();
  for (const l of data.expenseLines) spentByExpense.set(l.expenseId, (spentByExpense.get(l.expenseId) ?? 0) + (l.amount ?? 0));
  for (const e of data.expenses) {
    const s = out.get(e.projectId);
    if (!s) continue;
    expensesByProject.get(e.projectId)!.push(e);
    if (isAwaiting(e)) s.awaitingApprovals++;
    if (e.status === ExpenseStatus.Approved) {
      s.approvedSpend += e.amount ?? 0;
      s.spend += spentByExpense.get(e.id) ?? 0; // spent lives inside approved commitments
    } else if (e.status !== ExpenseStatus.Returned) s.pendingSpend += e.amount ?? 0;
  }
  for (const p of data.projects) {
    const s = out.get(p.id)!;
    s.budgetHealth = budgetOf(p.budget, expensesByProject.get(p.id) ?? [], p.status === RecordStatus.Complete, data.expenseLines).health;
  }
  return out;
}

/**
 * The roadmap's rows. An expanded project lists its phases in order, then its public run (or opening), then
 * Deinstall — which follows the run. Phases are added from the project page, not here.
 */
export function buildModel(data: Portfolio, opts: { today: ISODay; zoom: Zoom; collapsed: Set<string>; expanded: Set<string>; filter?: RoadmapFilter; sort?: SortOrder; minWidth?: number; me?: Me }): Model {
  const ix = indexPortfolio(data);
  // A programme per project: the project — almost always an exhibition — carries the phases and gates.
  const programmes = data.projects.map((p) => planProject(p, ix, opts.today));
  const collisionsByGallery = galleryCollisions(programmes);
  const byProject = new Map(programmes.map((p) => [p.project.id, p]));
  const summaries = summarizeProjects(data, opts.today);
  const f = opts.filter ?? {};
  const mineIds = f.mine && opts.me ? myProjectIds(data, opts.me) : undefined;
  const galleryById = new Map(data.galleries.map((g) => [g.id, g]));
  const matches = (p: Programme) => {
    if (f.project && p.project.id !== f.project) return false;
    if (f.gallery && p.project.galleryId !== f.gallery) return false;
    if (f.site && galleryById.get(p.project.galleryId ?? "")?.locationId !== f.site) return false;
    if (mineIds && !mineIds.has(p.project.id)) return false;
    if (f.attention && !needsAttention(p, summaries.get(p.project.id))) return false;
    return true;
  };

  const rows: Row[] = [];
  const dates: ISODay[] = [opts.today];
  let shown = 0;
  // The order the viewer chose: "9999" sorts after every ISO day, so undated items sit last.
  const sort = opts.sort ?? "opening";
  const byOpening = (a: Programme, b: Programme) =>
    (a.project.opening ?? "9999").localeCompare(b.project.opening ?? "9999") || a.project.name.localeCompare(b.project.name);
  const byKey = (a: Programme, b: Programme): number => {
    if (sort === "timeline") return (a.start ?? "").localeCompare(b.start ?? "") || a.project.name.localeCompare(b.project.name);
    if (sort === "gate") {
      const ga = a.currentGate?.gateForecast ?? a.currentGate?.gate?.due ?? "9999";
      const gb = b.currentGate?.gateForecast ?? b.currentGate?.gate?.due ?? "9999";
      return ga.localeCompare(gb) || byOpening(a, b);
    }
    if (sort === "risk") {
      const ra = Number(needsAttention(a, summaries.get(a.project.id)));
      const rb = Number(needsAttention(b, summaries.get(b.project.id)));
      if (ra !== rb) return rb - ra;
      const ga = openingGap(a).days;
      const gb = openingGap(b).days;
      if (ga !== gb) return gb - ga;
      return byOpening(a, b);
    }
    if (sort === "name") return a.project.name.localeCompare(b.project.name);
    return byOpening(a, b);
  };
  const sites = [...data.locations].sort((a, b) =>
    Number(isRoyalAlbertaMuseum(b.name)) - Number(isRoyalAlbertaMuseum(a.name))
    || (a.start ?? "").localeCompare(b.start ?? "")
    || a.name.localeCompare(b.name));
  for (const site of sites) {
    const galleries = data.galleries.filter((g) => g.locationId === site.id)
      .map((g) => ({ gallery: g, projects: data.projects.filter((x) => x.galleryId === g.id).map((x) => byProject.get(x.id)!).filter(Boolean).filter(matches) }))
      .filter((entry) => entry.projects.length > 0);
    // Projects in the chosen order, then the galleries by their first project (Feature Gallery always first at RAM).
    for (const entry of galleries) entry.projects.sort(byKey);
    const ram = isRoyalAlbertaMuseum(site.name);
    galleries.sort((a, b) =>
      (ram ? Number(isFeatureGallery(b.gallery.name)) - Number(isFeatureGallery(a.gallery.name)) : 0)
      || byKey(a.projects[0], b.projects[0])
      || a.gallery.name.localeCompare(b.gallery.name));
    if (!galleries.length) continue;
    // With a site chosen the filter already names it: no header row, and nothing to fold.
    if (!f.site) rows.push({ kind: "location", key: "loc:" + site.id, location: site, projects: galleries.reduce((s, g) => s + g.projects.length, 0) });
    if (!f.site && opts.collapsed.has(site.id)) { shown += galleries.reduce((s, g) => s + g.projects.length, 0); continue; }
    for (const entry of galleries) {
      const g = entry.gallery;
      // No row of its own: projects stay grouped by gallery, and shared-gallery projects carry a group marker.
      for (let pi = 0; pi < entry.projects.length; pi++) {
        const programme = entry.projects[pi];
        shown++;
        const project = programme.project;
        const expanded = opts.expanded.has(project.id);
        const sharedGallery = entry.projects.length > 1 ? (pi === 0 ? "start" : "cont") : undefined;
        const galHits = collisionsByGallery.get(g.id)?.filter((c) => c.a.id === project.id || c.b.id === project.id);
        rows.push({ kind: "project", key: "prj:" + project.id, summary: summaries.get(project.id)!, programme, gallery: g, expanded, sharedGallery, ...(galHits?.length ? { roomConflicts: galHits } : {}) });
        for (const d of [project.start, project.end]) if (d) dates.push(d);
        if (!expanded) continue;
        const permanent = project.type === ProjectType.Permanent;
        const phaseRows = (types: number[]) => {
          for (const t of types) {
            // Any number of phases of a type (Content or Design development split into sub-phases), in order.
            const plans = programme.phases.filter((pl) => pl.phase.type === t);
            if (plans.length > 1 && PHASE_TYPE_LABEL[t]) {
              rows.push({ kind: "phaseGroup", key: `pg:${project.id}:${t}`, label: PHASE_TYPE_LABEL[t], phaseType: t, plans, programme });
            }
            for (const plan of plans) {
              rows.push({ kind: "phase", key: "ph:" + plan.phase.id, plan, programme });
              for (const d of [plan.phase.start, plan.phase.end, plan.gateForecast]) if (d) dates.push(d);
            }
          }
        };
        // Phases outside the canonical set (legacy rows) keep their place before the run.
        for (const plan of programme.phases.filter((pl) => !PHASE_ORDER.includes(pl.phase.type ?? -1))) {
          rows.push({ kind: "phase", key: "ph:" + plan.phase.id, plan, programme });
        }
        phaseRows(PHASE_ORDER.filter((t) => t !== PhaseType.Deinstall));
        // The type decides the row, not the dates: an exhibition runs (closing missing -> open-ended via runEnd);
        // a permanent project has only its opening milestone.
        if (project.opening && permanent) rows.push({ kind: "milestone", key: "ms:" + project.id, programme });
        else if (project.opening) rows.push({ kind: "run", key: "run:" + project.id, programme });
        phaseRows([PhaseType.Deinstall]);
        if (project.opening) dates.push(project.opening);
        if (project.closing) dates.push(project.closing);
      }
    }
  }
  for (const p of programmes) for (const d of [p.start, p.end]) if (d) dates.push(d);
  const scale = makeScale(dates, opts.zoom, opts.minWidth);
  return { rows, programmes, collisionsByGallery, scale, keyDates: keyDateMarks(data.keyDates, scale), total: programmes.length, shown };
}

/** The run bar's end: the exhibition's closing day — unless it is missing or inverted (before the
 *  opening), in which case the bar draws a provisional year rather than a negative sliver. */
export const runEnd = (opening: ISODay, closing?: ISODay): ISODay => closing && closing >= opening ? closing : fromMs(toMs(opening) + 365 * DAY_MS);

/** Gallery names follow "Gallery E2-14 · Sculpture Court": room first, project title second.
 *  The roadmap shows the project as the row's primary title and the gallery as its secondary line. */
export const splitGalleryName = (n: string): { gallery: string; project: string } => {
  const [gallery, ...rest] = n.split(" · ");
  return rest.length ? { gallery, project: rest.join(" · ") } : { gallery: n, project: n };
};

const isRoyalAlbertaMuseum = (name: string) => name.trim().toLowerCase() === "royal alberta museum";
const isFeatureGallery = (name: string) => splitGalleryName(name).gallery.trim().toLowerCase() === "feature gallery";