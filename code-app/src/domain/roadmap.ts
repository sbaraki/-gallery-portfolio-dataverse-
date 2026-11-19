/** Roadmap rows and time scale. Pure: the UI renders what these return. */
import { ProjectType, RaidStatus, Priority, ExpenseStatus } from "./choices.ts";
import { addDays, daysBetween, dow, toMs, fromMs, DAY_MS } from "./dates.ts";
import { indexPortfolio, planProject, programmeHealth, type PhasePlan, type Programme } from "./stageGate.ts";
import type { Gallery, ISODay, KeyDate, Location, Portfolio, Project } from "./types.ts";

export type Zoom = "day" | "month" | "quarter" | "year";
export const PX_PER_DAY: Record<Zoom, number> = { day: 20, month: 5, quarter: 1.8, year: 0.7 };

export interface Scale { start: ISODay; end: ISODay; pxPerDay: number; width: number; x(d: ISODay): number }

const monthStart = (d: ISODay) => d.slice(0, 7) + "-01";
const nextMonth = (d: ISODay) => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };

export function makeScale(dates: ISODay[], zoom: Zoom): Scale {
  const sorted = dates.filter(Boolean).sort();
  const start = monthStart(addDays(sorted[0], -14));
  let end = nextMonth(addDays(sorted[sorted.length - 1], 21));
  if (daysBetween(start, end) < 120) end = addDays(start, 120);
  const pxPerDay = PX_PER_DAY[zoom];
  return { start, end, pxPerDay, width: Math.round(daysBetween(start, end) * pxPerDay), x: (d) => Math.round((toMs(d) - toMs(start)) / DAY_MS * pxPerDay) };
}

export interface Tick { day: ISODay; label: string; major: boolean }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Header bands. The detail follows the zoom: a tick per day (day), months + weekly gridlines (month),
 *  every month with an explicit quarter mark (quarter), quarters + monthly gridlines (year). */
export function ticks(scale: Scale, zoom: Zoom): { top: Tick[]; bottom: Tick[] } {
  const top: Tick[] = [], bottom: Tick[] = [];
  const monthLabel = (d: ISODay) => { const m = +d.slice(5, 7); return m === 1 ? d.slice(0, 4) : MONTHS[m - 1]; };
  const years = (d: ISODay) => {
    const m = +d.slice(5, 7);
    if (m === 1 || d === scale.start) top.push({ day: d, label: d.slice(0, 4), major: true });
  };
  if (zoom === "day") {
    let lastMonth = "";
    for (let d = scale.start; d < scale.end; d = addDays(d, 1)) {
      if (d.slice(0, 7) !== lastMonth) { top.push({ day: d, label: monthLabel(d), major: +d.slice(8, 10) === 1 }); lastMonth = d.slice(0, 7); }
      bottom.push({ day: d, label: String(+d.slice(8, 10)), major: dow(d) === 1 });
    }
  } else if (zoom === "month") {
    for (let d = scale.start; d < scale.end; d = nextMonth(d)) {
      years(d);
      bottom.push({ day: d, label: MONTHS[+d.slice(5, 7) - 1], major: +d.slice(5, 7) === 1 });
    }
    for (let d = scale.start; d < scale.end; d = addDays(d, 1)) if (dow(d) === 1) bottom.push({ day: d, label: "", major: false });
  } else if (zoom === "quarter") {
    for (let d = scale.start; d < scale.end; d = nextMonth(d)) {
      years(d);
      const m = +d.slice(5, 7), quarterStart = (m - 1) % 3 === 0;
      bottom.push({ day: d, label: quarterStart ? `Q${(m + 2) / 3} · ${MONTHS[m - 1]}` : MONTHS[m - 1], major: quarterStart });
    }
  } else {
    for (let d = scale.start; d < scale.end; d = nextMonth(d)) {
      years(d);
      const m = +d.slice(5, 7), quarterStart = (m - 1) % 3 === 0;
      bottom.push(quarterStart
        ? { day: d, label: `Q${(m + 2) / 3}`, major: m === 1 }
        : { day: d, label: "", major: false });
    }
  }
  return { top, bottom };
}

export interface ProjectSummary { project: Project; openRaid: number; highRaid: number; approvedSpend: number; pendingSpend: number; spend: number }

export type Row =
  | { kind: "location"; key: string; location: Location; galleries: number }
  | { kind: "gallery"; key: string; gallery: Gallery; projects: number; start?: ISODay }
  | { kind: "project"; key: string; summary: ProjectSummary; programme: Programme; gallery: Gallery; expanded: boolean }
  | { kind: "phase"; key: string; plan: PhasePlan; programme: Programme }
  | { kind: "run"; key: string; programme: Programme }
  | { kind: "milestone"; key: string; programme: Programme };

export type Focus = "all" | "decisions" | "risk";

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
  scale: Scale;
  total: number;
  shown: number;
}

export function summarizeProjects(data: Portfolio): Map<string, ProjectSummary> {
  const out = new Map<string, ProjectSummary>();
  for (const p of data.projects) out.set(p.id, { project: p, openRaid: 0, highRaid: 0, approvedSpend: 0, pendingSpend: 0, spend: 0 });
  for (const r of data.raidItems) {
    const s = out.get(r.projectId);
    if (!s || r.status === RaidStatus.Closed) continue;
    s.openRaid++;
    if (r.priority === Priority.High) s.highRaid++;
  }
  const spentByExpense = new Map<string, number>();
  for (const l of data.expenseLines) spentByExpense.set(l.expenseId, (spentByExpense.get(l.expenseId) ?? 0) + (l.amount ?? 0));
  for (const e of data.expenses) {
    const s = out.get(e.projectId);
    if (!s) continue;
    if (e.status === ExpenseStatus.Approved) {
      s.approvedSpend += e.amount ?? 0;
      s.spend += spentByExpense.get(e.id) ?? 0; // spent lives inside approved commitments
    } else if (e.status !== ExpenseStatus.Returned) s.pendingSpend += e.amount ?? 0;
  }
  return out;
}

export function buildModel(data: Portfolio, opts: { today: ISODay; zoom: Zoom; collapsed: Set<string>; expanded: Set<string>; focus: Focus }): Model {
  const ix = indexPortfolio(data);
  // A programme per project: the project — almost always an exhibition — carries the phases and gates.
  const programmes = data.projects.map((p) => planProject(p, ix, opts.today));
  const byProject = new Map(programmes.map((p) => [p.project.id, p]));
  const summaries = summarizeProjects(data);
  const matches = (p: Programme) => {
    if (opts.focus === "decisions") {
      const a = p.currentGate?.assessment;
      // Undated in-review gates are awaiting a decision too — don't hide them behind the 45-day window.
      if (!a || !(a.state === "overdue" || a.state === "hold" || a.state === "due-soon" || a.state === "in-review" || (a.daysToDecision ?? 99) <= 45)) return false;
    }
    if (opts.focus === "risk" && !["risk", "watch"].includes(programmeHealth(p))) return false;
    return true;
  };

  const rows: Row[] = [];
  const dates: ISODay[] = [opts.today];
  let shown = 0;
  const sites = [...data.locations].sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.name.localeCompare(b.name));
  for (const site of sites) {
    const galleries = data.galleries.filter((g) => g.locationId === site.id)
      .map((g) => ({ gallery: g, projects: data.projects.filter((x) => x.galleryId === g.id).map((x) => byProject.get(x.id)!).filter(Boolean).filter(matches) }))
      .filter((entry) => entry.projects.length > 0)
      .sort((a, b) => (a.projects[0]?.start ?? "").localeCompare(b.projects[0]?.start ?? ""));
    if (!galleries.length) continue;
    rows.push({ kind: "location", key: "loc:" + site.id, location: site, galleries: galleries.length });
    if (opts.collapsed.has(site.id)) { shown += galleries.reduce((s, g) => s + g.projects.length, 0); continue; }
    for (const entry of galleries) {
      const g = entry.gallery;
      entry.projects.sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.project.name.localeCompare(b.project.name));
      rows.push({ kind: "gallery", key: "gal:" + g.id, gallery: g, projects: entry.projects.length, start: entry.projects[0]?.start });
      for (const programme of entry.projects) {
        shown++;
        const project = programme.project;
        const expanded = opts.expanded.has(project.id);
        rows.push({ kind: "project", key: "prj:" + project.id, summary: summaries.get(project.id)!, programme, gallery: g, expanded });
        for (const d of [project.start, project.end]) if (d) dates.push(d);
        if (!expanded) continue;
        for (const plan of programme.phases) {
          rows.push({ kind: "phase", key: "ph:" + plan.phase.id, plan, programme });
          for (const d of [plan.phase.start, plan.phase.end, plan.gateForecast]) if (d) dates.push(d);
        }
        // The type decides the row, not the dates: an exhibition runs (closing missing -> open-ended via runEnd);
        // a permanent project has only its opening milestone.
        if (project.opening && project.type === ProjectType.Permanent) rows.push({ kind: "milestone", key: "ms:" + project.id, programme });
        else if (project.opening) rows.push({ kind: "run", key: "run:" + project.id, programme });
        if (project.opening) dates.push(project.opening);
        if (project.closing) dates.push(project.closing);
      }
    }
  }
  for (const p of programmes) for (const d of [p.start, p.end]) if (d) dates.push(d);
  const scale = makeScale(dates, opts.zoom);
  return { rows, programmes, scale, keyDates: keyDateMarks(data.keyDates, scale), total: programmes.length, shown };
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