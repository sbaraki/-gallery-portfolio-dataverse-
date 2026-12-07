/** Pure Tabloid (11x17 in Landscape) vector PDF snapshot of the Exhibitions Roadmap.
 *  Zero React/DOM imports: layout/pagination is pure and Node-testable; pdf-lib renders crisp vector marks. */
import {
  LineCapStyle, PDFDocument, StandardFonts, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb,
  type PDFFont, type PDFPage, type RGB
} from "pdf-lib";
import type { Me } from "./access.ts";
import { BRAND } from "./brand.ts";
import { KeyDateType, PhaseType, ProjectType, RECORD_STATUS_LABEL, RecordStatus, keyDateKind } from "./choices.ts";
import { DAY_MS, addDays, daysBetween, fmtDay, toMs } from "./dates.ts";
import {
  buildAxis, buildModel, keyDateMarks, milestoneLabels, runEnd, splitGalleryName,
  type Axis, type KeyDateMark, type Model, type RoadmapFilter, type Row, type Scale, type SortOrder, type Zoom
} from "./roadmap.ts";
import { gateMarkDay, openingGap, programmeHealth, type GateState, type PhasePlan, type Programme } from "./stageGate.ts";
import type { ISODay, Portfolio } from "./types.ts";

/* --------------------------------------------------------------- geometry */

/** 11 x 17 in Tabloid Landscape (72 pt/in). */
export const TABLOID_W = 1224;
export const TABLOID_H = 792;

const MARGIN_X = 36;
const MARGIN_TOP = 30;
const MARGIN_BOTTOM = 26;
const CONTENT_W = TABLOID_W - MARGIN_X * 2; // 1152 pt

const HEADER_H = 44;
const FOOTER_H = 16;
const LEGEND_H = 38;

const OUTLINE_W = 300;
const COL_PROJ = 178;
const COL_OPEN = 58;
const COL_STAT = OUTLINE_W - COL_PROJ - COL_OPEN; // 64
const CHART_W = CONTENT_W - OUTLINE_W; // 852 pt

const AXIS_ROW_H = 14;
const AXIS_PAD = 3;

const ROW_H: Record<Row["kind"], number> = {
  location: 20,
  project: 30,
  phaseGroup: 18,
  phase: 24,
  run: 20,
  milestone: 18
};

/* ---------------------------------------------------------------- palette */

function hex(h: string): RGB {
  const s = h.replace("#", "");
  return rgb(parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255);
}

const C = {
  brandRed: hex(BRAND.red),
  ink: hex("#111827"),
  ink2: hex("#374151"),
  muted: hex("#64748b"),
  surface: hex("#ffffff"),
  canvas: hex("#f8f9fb"),
  band: hex("#eef1f5"),
  head: hex("#f5f7fa"),
  subtle: hex("#ebeff4"),
  line: hex("#d5dbe3"),
  lineSoft: hex("#e6eaf0"),
  link: hex("#94a3b8"),
  blue: hex("#0f6cbd"),
  blueWash: hex("#ebf3fc"),
  ok: hex("#0e6b2d"),
  okWash: hex("#ecf9f0"),
  warn: hex("#d39300"),
  warnInk: hex("#854d0e"),
  warnWash: hex("#fef9e7"),
  bad: hex("#b42318"),
  badWash: hex("#fef3f2"),
  run: hex("#6d4fc2"),
  runInk: hex("#52369c"),
  runVeil: hex("#eae4f7"),
  phaseContent: hex("#1b6f8a"),
  phaseContentPale: hex("#d4e8ef"),
  phaseDesign: hex("#107c10"),
  phaseDesignPale: hex("#d5ebd5"),
  phaseBuild: hex("#e8890c"),
  phaseBuildPale: hex("#fce8cc"),
  phaseBuildRing: hex("#a35a00"),
  phaseOther: hex("#64748b"),
  phaseOtherPale: hex("#e2e8f0"),
  kdHoliday: hex("#fde8e8"),
  kdHolidayHead: hex("#d97777"),
  kdEvent: hex("#e0f0fb"),
  kdEventHead: hex("#4a90c4"),
  kdOther: hex("#eceef2"),
  kdOtherHead: hex("#8c96a5")
} as const;

type StatusTone = "ok" | "bad" | "warn" | "info" | "neutral" | "run";

function pillColors(tone: StatusTone): { bg: RGB; fg: RGB } {
  switch (tone) {
    case "ok": return { bg: C.okWash, fg: C.ok };
    case "bad": return { bg: C.badWash, fg: C.bad };
    case "warn": return { bg: C.warnWash, fg: C.warnInk };
    case "info": return { bg: C.blueWash, fg: C.blue };
    case "run": return { bg: C.runVeil, fg: C.runInk };
    default: return { bg: C.subtle, fg: C.ink2 };
  }
}

function phaseColors(type: number | undefined): { solid: RGB; pale: RGB; ring?: RGB } {
  if (type === PhaseType.ContentDevelopment) return { solid: C.phaseContent, pale: C.phaseContentPale };
  if (type === PhaseType.DesignDevelopment) return { solid: C.phaseDesign, pale: C.phaseDesignPale };
  if (type === PhaseType.Implementation) return { solid: C.phaseBuild, pale: C.phaseBuildPale, ring: C.phaseBuildRing };
  return { solid: C.phaseOther, pale: C.phaseOtherPale };
}

function gateToneColor(state: GateState): RGB {
  if (state === "passed") return C.ok;
  if (state === "conditional") return C.warn;
  if (state === "hold" || state === "failed" || state === "overdue") return C.bad;
  return C.blue;
}

/* ---------------------------------------------------------------- options */

export type PdfDetail = "current" | "summary" | "expanded";

export interface RoadmapPdfModelInput {
  today: ISODay;
  filter?: RoadmapFilter;
  sort?: SortOrder;
  collapsed?: Set<string>;
  expanded?: Set<string>;
  me?: Me;
}

export interface RoadmapPdfOptions {
  detail: PdfDetail;
  /** Optional custom date window (inclusive ISO days); omitted fits the full visible range. */
  start?: ISODay;
  end?: ISODay;
  showKeyDates: boolean;
  showLegend: boolean;
  sortLabel?: string;
}

export interface PdfPagePlan {
  index: number;
  rows: Row[];
  includeLegend: boolean;
}

export interface RoadmapPdfPlan {
  model: Model;
  scale: Scale;
  zoom: Zoom;
  axis: Axis;
  keyDates: KeyDateMark[];
  pages: PdfPagePlan[];
  axisHeight: number;
  projectCount: number;
  atRiskCount: number;
  filterSummary?: string;
  sortLabel: string;
  today: ISODay;
  showLegend: boolean;
  showKeyDates: boolean;
}

/* --------------------------------------------------------------- helpers */

const SORT_LABELS: Record<SortOrder, string> = {
  opening: "Opening date",
  timeline: "Start date",
  gate: "Next gate",
  risk: "At risk first",
  name: "Name (A-Z)"
};

/** Sanitize arbitrary strings for PDF StandardFonts (WinAnsiEncoding) so drawText never throws. */
export function pdfText(raw: string | undefined | null): string {
  if (!raw) return "";
  let out = raw
    .replace(/[\u00A0\u202F\u2007]/g, " ")
    .replace(/\u2192/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u2264/g, "<=")
    .replace(/\u2265/g, ">=")
    .replace(/\u2010|\u2011|\u2012/g, "-")
    .replace(/\r?\n+/g, " ");
  // Keep ASCII printable + WinAnsi Latin-1 / Windows-1252 punctuation (en/em dash, middle dot, ellipsis, smart quotes).
  const WINANSI_EXTRA = new Set([
    0x20AC, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160,
    0x2039, 0x0152, 0x017D, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
    0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x017E, 0x0178
  ]);
  let safe = "";
  for (const ch of out) {
    const cp = ch.codePointAt(0)!;
    if ((cp >= 0x20 && cp <= 0x7E) || (cp >= 0xA0 && cp <= 0xFF) || WINANSI_EXTRA.has(cp)) safe += ch;
  }
  return safe;
}

/** Human-readable active filter summary for the PDF header. */
export function describeRoadmapFilter(data: Portfolio, f?: RoadmapFilter): string | undefined {
  if (!f) return undefined;
  const parts: string[] = [];
  if (f.site) {
    const site = data.locations.find((l) => l.id === f.site);
    if (site) parts.push(site.name);
  }
  if (f.gallery) {
    const gal = data.galleries.find((g) => g.id === f.gallery);
    if (gal) parts.push(splitGalleryName(gal.name).gallery);
  }
  if (f.project) {
    const pr = data.projects.find((p) => p.id === f.project);
    if (pr) parts.push(pr.name);
  }
  if (f.mine) parts.push("My projects");
  if (f.attention) parts.push("Needs attention");
  return parts.length ? parts.join(" \u00B7 ") : undefined;
}

/** Clean, deterministic filename for the exported PDF. */
export function roadmapPdfFileName(data: Portfolio, f: RoadmapFilter | undefined, today: ISODay): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 36);
  let scope = "";
  if (f?.project) scope = slug(data.projects.find((p) => p.id === f.project)?.name ?? "");
  else if (f?.gallery) scope = slug(splitGalleryName(data.galleries.find((g) => g.id === f.gallery)?.name ?? "").gallery);
  else if (f?.site) scope = slug(data.locations.find((l) => l.id === f.site)?.name ?? "");
  return scope ? `exhibitions-roadmap-${scope}-${today}.pdf` : `exhibitions-roadmap-${today}.pdf`;
}

const isHeld = (pl: PhasePlan) => !!pl.gate && !!pl.gateForecast && gateMarkDay(pl) !== pl.gateForecast;
const barEnd = (pl: PhasePlan) => (isHeld(pl) ? pl.workEnd ?? pl.forecastEnd : pl.forecastEnd);

function projectStatusBadge(status: number | undefined, programme: Programme): { label: string; tone: StatusTone } {
  if (status === RecordStatus.Complete) return { label: "Complete", tone: "ok" };
  if (status === RecordStatus.AtRisk || programme.opening?.atRisk) return { label: "At risk", tone: "bad" };
  if (status === RecordStatus.InProgress) return { label: "In progress", tone: "info" };
  if (status === RecordStatus.Upcoming) return { label: "Upcoming", tone: "neutral" };
  return { label: RECORD_STATUS_LABEL[status ?? RecordStatus.NotStarted] ?? "Not started", tone: "neutral" };
}

function phaseStatusBadge(pl: PhasePlan): { label: string; tone: StatusTone } {
  if (pl.phase.status === RecordStatus.Complete || pl.assessment?.open) return { label: "Complete", tone: "ok" };
  if (pl.locked) return { label: "Locked", tone: "neutral" };
  if (pl.assessment?.state === "hold") return { label: "On hold", tone: "bad" };
  if (pl.assessment?.state === "failed") return { label: "Failed", tone: "bad" };
  if (pl.phase.status === RecordStatus.AtRisk || pl.slip > 0) return { label: "At risk", tone: "bad" };
  if (pl.phase.status === RecordStatus.InProgress) return { label: "In progress", tone: "info" };
  if (pl.phase.status === RecordStatus.Upcoming) return { label: "Upcoming", tone: "neutral" };
  return { label: RECORD_STATUS_LABEL[pl.phase.status ?? RecordStatus.NotStarted] ?? "Not started", tone: "neutral" };
}

function phaseGroupStatusBadge(plans: PhasePlan[]): { label: string; tone: StatusTone } {
  if (plans.every((pl) => pl.phase.status === RecordStatus.Complete || pl.assessment?.open)) return { label: "Complete", tone: "ok" };
  if (plans.some((pl) => pl.assessment?.state === "hold")) return { label: "On hold", tone: "bad" };
  if (plans.some((pl) => pl.assessment?.state === "failed")) return { label: "Failed", tone: "bad" };
  if (plans.some((pl) => pl.phase.status === RecordStatus.AtRisk || pl.slip > 0)) return { label: "At risk", tone: "bad" };
  if (plans.some((pl) => pl.phase.status === RecordStatus.InProgress || pl.phase.status === RecordStatus.Complete || pl.assessment?.open)) return { label: "In progress", tone: "info" };
  if (plans.every((pl) => pl.locked)) return { label: "Locked", tone: "neutral" };
  if (plans.some((pl) => pl.phase.status === RecordStatus.Upcoming)) return { label: "Upcoming", tone: "neutral" };
  return { label: "Not started", tone: "neutral" };
}

function pickPdfZoom(pxPerDay: number): Zoom {
  if (pxPerDay >= 16) return "day";
  if (pxPerDay >= 6) return "week";
  if (pxPerDay >= 2.8) return "month";
  if (pxPerDay >= 1.1) return "quarter";
  return "year";
}

function makeFittedScale(start: ISODay, end: ISODay, width: number): Scale {
  const safeEnd = end > start ? end : addDays(start, 90);
  const spanDays = Math.max(30, daysBetween(start, safeEnd));
  const pxPerDay = width / spanDays;
  return {
    start,
    end: safeEnd,
    pxPerDay,
    width,
    x: (d: ISODay) => ((toMs(d) - toMs(start)) / DAY_MS) * pxPerDay
  };
}

/* ---------------------------------------------------------------- planner */

/** Pure layout & pagination plan for the PDF. Safe to call synchronously in the dialog to preview page count. */
export function planRoadmapPdf(data: Portfolio, input: RoadmapPdfModelInput, opts: RoadmapPdfOptions): RoadmapPdfPlan {
  const collapsed = opts.detail === "current" ? (input.collapsed ?? new Set<string>()) : new Set<string>();
  const expanded =
    opts.detail === "summary" ? new Set<string>()
    : opts.detail === "expanded" ? new Set(data.projects.map((p) => p.id))
    : (input.expanded ?? new Set<string>());

  const model = buildModel(data, {
    today: input.today,
    zoom: "quarter",
    collapsed,
    expanded,
    filter: input.filter,
    sort: input.sort ?? "opening",
    me: input.me
  });

  // Compute the fitted time scale from the visible rows (or custom window if provided).
  let rangeStart = opts.start;
  let rangeEnd = opts.end;
  if (!rangeStart || !rangeEnd) {
    const visibleDates: ISODay[] = [input.today];
    for (const r of model.rows) {
      if (r.kind === "project") {
        const p = r.programme;
        if (p.start) visibleDates.push(p.start);
        if (p.end) visibleDates.push(p.end);
        if (p.project.opening) visibleDates.push(p.project.opening);
        if (p.project.closing && p.project.type !== ProjectType.Permanent) visibleDates.push(p.project.closing);
      } else if (r.kind === "phase") {
        if (r.plan.forecastStart) visibleDates.push(r.plan.forecastStart);
        const e = barEnd(r.plan);
        if (e) visibleDates.push(e);
        if (r.plan.gateForecast) visibleDates.push(r.plan.gateForecast);
      }
    }
    visibleDates.sort();
    const minD = visibleDates[0] ?? model.scale.start;
    const maxD = visibleDates[visibleDates.length - 1] ?? model.scale.end;
    const autoStart = addDays(minD, -14).slice(0, 7) + "-01";
    const endPlus = addDays(maxD, 21);
    const ey = +endPlus.slice(0, 4), em = +endPlus.slice(5, 7);
    const autoEnd = em === 12 ? `${ey + 1}-01-01` : `${ey}-${String(em + 1).padStart(2, "0")}-01`;
    if (!rangeStart) rangeStart = autoStart;
    if (!rangeEnd) rangeEnd = autoEnd > rangeStart ? autoEnd : addDays(rangeStart, 120);
  }

  const scale = makeFittedScale(rangeStart, rangeEnd, CHART_W);
  const zoom = pickPdfZoom(scale.pxPerDay);
  const axis = buildAxis(scale, zoom);
  const keyDates = opts.showKeyDates ? keyDateMarks(data.keyDates, scale) : [];
  const axisHeight = AXIS_PAD + axis.rows.length * AXIS_ROW_H + 3;

  const bodyBudget = TABLOID_H - MARGIN_TOP - MARGIN_BOTTOM - HEADER_H - axisHeight - FOOTER_H;
  const pages: PdfPagePlan[] = [];
  let current: Row[] = [];
  let used = 0;

  for (let i = 0; i < model.rows.length; i++) {
    const row = model.rows[i];
    const h = ROW_H[row.kind];
    // Orphan prevention: keep a site header row with at least the row immediately after it.
    const nextH = row.kind === "location" && i + 1 < model.rows.length ? ROW_H[model.rows[i + 1].kind] : 0;
    if (current.length > 0 && used + h + nextH > bodyBudget) {
      pages.push({ index: pages.length, rows: current, includeLegend: false });
      current = [];
      used = 0;
    }
    current.push(row);
    used += h;
  }

  if (current.length > 0 || pages.length === 0) {
    const legendFits = !opts.showLegend || used + LEGEND_H + 6 <= bodyBudget;
    pages.push({ index: pages.length, rows: current, includeLegend: opts.showLegend && legendFits });
    if (opts.showLegend && !legendFits) {
      pages.push({ index: pages.length, rows: [], includeLegend: true });
    }
  }

  // Count visible projects and how many are at risk.
  const visibleProjects = model.rows.filter((r): r is Extract<Row, { kind: "project" }> => r.kind === "project");
  const atRiskCount = visibleProjects.filter((r) => programmeHealth(r.programme) === "risk" || r.programme.opening?.atRisk).length;

  return {
    model,
    scale,
    zoom,
    axis,
    keyDates,
    pages,
    axisHeight,
    projectCount: model.shown,
    atRiskCount,
    filterSummary: describeRoadmapFilter(data, input.filter),
    sortLabel: opts.sortLabel ?? SORT_LABELS[input.sort ?? "opening"],
    today: input.today,
    showLegend: opts.showLegend,
    showKeyDates: opts.showKeyDates
  };
}

/* --------------------------------------------------------------- renderer */

function fitText(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const clean = pdfText(text);
  if (!clean || maxWidth <= 4) return "";
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
  const ell = "\u2026";
  const ellW = font.widthOfTextAtSize(ell, size);
  if (ellW > maxWidth) return "";
  let lo = 0, hi = clean.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (font.widthOfTextAtSize(clean.slice(0, mid), size) + ellW <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? clean.slice(0, lo).trimEnd() + ell : "";
}

function drawPill(page: PDFPage, x: number, yCenter: number, label: string, tone: StatusTone, font: PDFFont, maxW: number): void {
  const size = 6.5;
  const text = fitText(label, font, size, maxW - 8);
  if (!text) return;
  const tw = font.widthOfTextAtSize(text, size);
  const pw = Math.min(maxW, tw + 8);
  const ph = 11;
  const { bg, fg } = pillColors(tone);
  page.drawRectangle({ x, y: yCenter - ph / 2, width: pw, height: ph, color: bg });
  page.drawText(text, { x: x + (pw - tw) / 2, y: yCenter - size * 0.34, size, font, color: fg });
}

/** Draw diagonal hatching inside a rectangle (for locked phases or opening overruns). */
function drawHatch(page: PDFPage, x: number, y: number, w: number, h: number, color: RGB, step = 4.5, thickness = 0.7, opacity = 0.45): void {
  if (w <= 1 || h <= 1) return;
  page.pushOperators(pushGraphicsState(), rectangle(x, y, w, h), clip(), endPath());
  for (let dx = -h; dx < w + h; dx += step) {
    page.drawLine({
      start: { x: x + dx, y },
      end: { x: x + dx + h, y: y + h },
      color,
      thickness,
      opacity
    });
  }
  page.pushOperators(popGraphicsState());
}

/** Draw the canonical GateMark diamond + vector glyph matching GateMark.tsx. */
function drawGateMark(page: PDFPage, cx: number, cy: number, state: GateState, readiness: number, size: number, locked: boolean): void {
  const r = size / 2;
  const c = gateToneColor(state);
  const solid = state === "passed" || state === "conditional" || state === "hold" || state === "failed";

  // 1.1pt white halo ring so the diamond separates cleanly from bars beneath it.
  const hr = r + 1.1;
  const haloPath = `M 0 ${-hr} L ${hr} 0 L 0 ${hr} L ${-hr} 0 Z`;
  page.drawSvgPath(haloPath, { x: cx, y: cy, color: C.surface });

  // Diamond body centered at (cx, cy).
  const dPath = `M 0 ${-r} L ${r} 0 L 0 ${r} L ${-r} 0 Z`;
  page.drawSvgPath(dPath, {
    x: cx,
    y: cy,
    color: solid ? c : C.surface,
    borderColor: solid ? undefined : c,
    borderWidth: solid ? 0 : 1.1,
    borderDashArray: !solid && locked ? [2, 1.5] : undefined
  });

  // Undecided readiness fill from bottom of diamond.
  if (!solid && readiness > 0) {
    const frac = Math.max(0, Math.min(100, readiness)) / 100;
    const fillH = frac * size;
    page.pushOperators(pushGraphicsState(), rectangle(cx - r, cy - r, size, fillH), clip(), endPath());
    page.drawSvgPath(dPath, { x: cx, y: cy, color: c, opacity: 0.32 });
    page.pushOperators(popGraphicsState());
  }

  // Vector glyph inside the diamond.
  const k = r * 0.48;
  if (state === "passed" || state === "conditional") {
    page.drawLine({ start: { x: cx - k, y: cy - k * 0.05 }, end: { x: cx - k * 0.2, y: cy - k * 0.8 }, color: C.surface, thickness: 1.1, lineCap: LineCapStyle.Round });
    page.drawLine({ start: { x: cx - k * 0.2, y: cy - k * 0.8 }, end: { x: cx + k, y: cy + k * 0.65 }, color: C.surface, thickness: 1.1, lineCap: LineCapStyle.Round });
  } else if (state === "hold") {
    page.drawLine({ start: { x: cx - k * 0.45, y: cy - k * 0.7 }, end: { x: cx - k * 0.45, y: cy + k * 0.7 }, color: C.surface, thickness: 1.1, lineCap: LineCapStyle.Round });
    page.drawLine({ start: { x: cx + k * 0.45, y: cy - k * 0.7 }, end: { x: cx + k * 0.45, y: cy + k * 0.7 }, color: C.surface, thickness: 1.1, lineCap: LineCapStyle.Round });
  } else if (state === "failed") {
    page.drawLine({ start: { x: cx - k * 0.6, y: cy - k * 0.6 }, end: { x: cx + k * 0.6, y: cy + k * 0.6 }, color: C.surface, thickness: 1.1, lineCap: LineCapStyle.Round });
    page.drawLine({ start: { x: cx - k * 0.6, y: cy + k * 0.6 }, end: { x: cx + k * 0.6, y: cy - k * 0.6 }, color: C.surface, thickness: 1.1, lineCap: LineCapStyle.Round });
  } else if (state === "overdue") {
    page.drawLine({ start: { x: cx, y: cy + k * 0.85 }, end: { x: cx, y: cy - k * 0.15 }, color: c, thickness: 1.2, lineCap: LineCapStyle.Round });
    page.drawCircle({ x: cx, y: cy - k * 0.75, size: 0.75, color: c });
  }
}

/** Draw a Gallery Amethyst opening/closing diamond. */
function drawOpeningDiamond(page: PDFPage, cx: number, cy: number, hollow = false): void {
  const r = 4.2;
  const halo = `M 0 ${-(r + 1)} L ${r + 1} 0 L 0 ${r + 1} L ${-(r + 1)} 0 Z`;
  page.drawSvgPath(halo, { x: cx, y: cy, color: C.surface });
  const d = `M 0 ${-r} L ${r} 0 L 0 ${r} L ${-r} 0 Z`;
  page.drawSvgPath(d, {
    x: cx,
    y: cy,
    color: hollow ? C.surface : C.run,
    borderColor: C.run,
    borderWidth: hollow ? 1.2 : 0
  });
}

function drawKeyDateColors(type: number | undefined): { band: RGB; head: RGB } {
  const k = keyDateKind(type);
  if (k === KeyDateType.Holiday) return { band: C.kdHoliday, head: C.kdHolidayHead };
  if (k === KeyDateType.SpecialEvent) return { band: C.kdEvent, head: C.kdEventHead };
  return { band: C.kdOther, head: C.kdOtherHead };
}

/** Render a RoadmapPdfPlan into a Tabloid Landscape vector PDF. */
export async function renderRoadmapPdf(plan: RoadmapPdfPlan): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Exhibitions Roadmap");
  doc.setSubject(plan.filterSummary ? `Exhibitions Roadmap — ${plan.filterSummary}` : "Exhibitions Roadmap Snapshot");
  doc.setCreator("Exhibitions Roadmap");

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const totalPages = plan.pages.length;
  const chartX0 = MARGIN_X + OUTLINE_W;
  const todayX = plan.scale.x(plan.today);

  for (const pPlan of plan.pages) {
    const page = doc.addPage([TABLOID_W, TABLOID_H]);
    const topY = TABLOID_H - MARGIN_TOP;

    // 1. Page header
    page.drawRectangle({ x: MARGIN_X, y: topY - 2.5, width: CONTENT_W, height: 2.5, color: C.brandRed });

    const titleText = "Exhibitions Roadmap";
    page.drawText(titleText, { x: MARGIN_X, y: topY - 20, size: 14, font: bold, color: C.ink });
    if (plan.filterSummary) {
      const titleW = bold.widthOfTextAtSize(titleText, 14);
      const sub = fitText(`  \u00B7  ${plan.filterSummary}`, regular, 10, CONTENT_W - titleW - 220);
      if (sub) page.drawText(sub, { x: MARGIN_X + titleW, y: topY - 19, size: 10, font: regular, color: C.ink2 });
    }

    const rightMeta = pdfText(`As of ${fmtDay(plan.today)}   \u00B7   Page ${pPlan.index + 1} of ${totalPages}`);
    const rmW = regular.widthOfTextAtSize(rightMeta, 8.5);
    page.drawText(rightMeta, { x: MARGIN_X + CONTENT_W - rmW, y: topY - 18, size: 8.5, font: regular, color: C.muted });

    const summaryParts = [
      `${plan.projectCount} ${plan.projectCount === 1 ? "project" : "projects"}`,
      ...(plan.atRiskCount > 0 ? [`${plan.atRiskCount} at risk`] : []),
      `Sorted by ${plan.sortLabel}`,
      `${fmtDay(plan.scale.start)} \u2013 ${fmtDay(plan.scale.end)}`
    ];
    page.drawText(pdfText(summaryParts.join("  \u00B7  ")), {
      x: MARGIN_X,
      y: topY - 34,
      size: 8,
      font: regular,
      color: C.muted
    });

    // 2. Table & Axis Header
    const headTop = topY - HEADER_H;
    const headBottom = headTop - plan.axisHeight;

    page.drawRectangle({ x: MARGIN_X, y: headBottom, width: CONTENT_W, height: plan.axisHeight, color: C.head });
    page.drawRectangle({ x: MARGIN_X, y: headBottom, width: CONTENT_W, height: plan.axisHeight, borderColor: C.line, borderWidth: 0.7 });

    // Left table column headers
    const colLabelY = headBottom + 6;
    page.drawText("Project", { x: MARGIN_X + 8, y: colLabelY, size: 8, font: bold, color: C.ink2 });
    page.drawText("Opening", { x: MARGIN_X + COL_PROJ + 6, y: colLabelY, size: 8, font: bold, color: C.ink2 });
    page.drawText("Status", { x: MARGIN_X + COL_PROJ + COL_OPEN + 6, y: colLabelY, size: 8, font: bold, color: C.ink2 });

    // Vertical column dividers in header
    page.drawLine({ start: { x: MARGIN_X + COL_PROJ, y: headBottom }, end: { x: MARGIN_X + COL_PROJ, y: headTop }, color: C.lineSoft, thickness: 0.5 });
    page.drawLine({ start: { x: MARGIN_X + COL_PROJ + COL_OPEN, y: headBottom }, end: { x: MARGIN_X + COL_PROJ + COL_OPEN, y: headTop }, color: C.lineSoft, thickness: 0.5 });
    page.drawLine({ start: { x: chartX0, y: headBottom }, end: { x: chartX0, y: headTop }, color: C.line, thickness: 0.8 });

    // Axis rows
    const todayInView = todayX >= 0 && todayX <= CHART_W;
    const todayFw = 24;
    const todayFx = todayInView ? Math.max(chartX0 + 1, Math.min(chartX0 + CHART_W - todayFw - 1, chartX0 + todayX - todayFw / 2)) : -999;

    page.pushOperators(pushGraphicsState(), rectangle(chartX0, headBottom, CHART_W, plan.axisHeight), clip(), endPath());
    for (let r = 0; r < plan.axis.rows.length; r++) {
      const rowTop = headTop - AXIS_PAD - r * AXIS_ROW_H;
      const rowBot = rowTop - AXIS_ROW_H;
      const isFiscal = r === 0;
      const isLast = r === plan.axis.rows.length - 1;
      if (r > 0) {
        page.drawLine({ start: { x: chartX0, y: rowTop }, end: { x: chartX0 + CHART_W, y: rowTop }, color: C.lineSoft, thickness: 0.4 });
      }
      for (const cell of plan.axis.rows[r]) {
        const cx = chartX0 + cell.x;
        if (cell.x > 0) {
          page.drawLine({
            start: { x: cx, y: rowBot },
            end: { x: cx, y: rowTop },
            color: cell.major ? C.line : C.lineSoft,
            thickness: cell.major ? 0.6 : 0.4
          });
        }
        const font = isFiscal || cell.major ? bold : regular;
        const size = isFiscal ? 7.2 : 6.8;
        const label = fitText(cell.label, font, size, cell.width - 5);
        if (label) {
          const lx = cx + 3;
          const lw = font.widthOfTextAtSize(label, size);
          // Avoid overlapping the Today badge on the bottom axis row.
          if (isLast && todayInView && lx < todayFx + todayFw + 2 && lx + lw > todayFx - 2) continue;
          page.drawText(label, {
            x: lx,
            y: rowBot + (isLast ? 3.5 : 3.8),
            size,
            font,
            color: isFiscal ? C.ink : C.muted
          });
        }
      }
    }
    // Key date ticks in header
    for (const kd of plan.keyDates) {
      const { head } = drawKeyDateColors(kd.keyDate.type);
      page.drawRectangle({ x: chartX0 + kd.x, y: headBottom, width: Math.max(1.5, kd.width), height: 2.5, color: head });
    }
    // Today flag in axis header
    if (todayInView) {
      const tx = chartX0 + todayX;
      page.drawLine({ start: { x: tx, y: headBottom }, end: { x: tx, y: headTop }, color: C.brandRed, thickness: 1 });
      const fh = 10;
      page.drawRectangle({ x: todayFx, y: headBottom + 1.5, width: todayFw, height: fh, color: C.brandRed });
      page.drawText("Today", { x: todayFx + 3.2, y: headBottom + 4, size: 6.5, font: bold, color: C.surface });
    }
    page.pushOperators(popGraphicsState());

    // 3. Body grid + rows
    const bodyHeight = pPlan.rows.reduce((sum, r) => sum + ROW_H[r.kind], 0);
    const bodyBottom = headBottom - bodyHeight;

    if (pPlan.rows.length > 0) {
      // Background fill for body
      page.drawRectangle({ x: MARGIN_X, y: bodyBottom, width: CONTENT_W, height: bodyHeight, color: C.surface });

      // Vertical gridlines, key date bands, and today line behind rows
      page.pushOperators(pushGraphicsState(), rectangle(chartX0, bodyBottom, CHART_W, bodyHeight), clip(), endPath());
      for (const kd of plan.keyDates) {
        const { band } = drawKeyDateColors(kd.keyDate.type);
        page.drawRectangle({ x: chartX0 + kd.x, y: bodyBottom, width: Math.max(1.5, kd.width), height: bodyHeight, color: band, opacity: 0.65 });
      }
      for (const line of plan.axis.lines) {
        const lx = chartX0 + line.x;
        const strong = line.kind === "fiscal" || line.kind === "year";
        page.drawLine({
          start: { x: lx, y: bodyBottom },
          end: { x: lx, y: headBottom },
          color: strong ? C.line : C.lineSoft,
          thickness: line.kind === "fiscal" ? 0.8 : line.kind === "year" ? 0.65 : 0.4,
          dashArray: line.kind === "minor" ? [2, 2] : undefined
        });
      }
      if (todayX >= 0 && todayX <= CHART_W) {
        page.drawLine({ start: { x: chartX0 + todayX, y: bodyBottom }, end: { x: chartX0 + todayX, y: headBottom }, color: C.brandRed, thickness: 0.9, opacity: 0.85 });
      }
      page.pushOperators(popGraphicsState());

      // Draw each row top-to-bottom
      let cursorY = headBottom;
      for (const row of pPlan.rows) {
        const rh = ROW_H[row.kind];
        const rowTop = cursorY;
        const rowBot = cursorY - rh;
        const cy = rowBot + rh / 2;

        if (row.kind === "location") {
          page.drawRectangle({ x: MARGIN_X, y: rowBot, width: CONTENT_W, height: rh, color: C.band });
          const locText = fitText(`${row.location.name} (${row.projects})`, bold, 8, OUTLINE_W - 16);
          if (locText) page.drawText(locText, { x: MARGIN_X + 8, y: cy - 2.8, size: 8, font: bold, color: C.ink });
        } else {
          // Row bottom hairline
          page.drawLine({ start: { x: MARGIN_X, y: rowBot }, end: { x: MARGIN_X + CONTENT_W, y: rowBot }, color: C.lineSoft, thickness: 0.45 });

          if (row.kind === "project") {
            const p = row.programme;
            const pr = p.project;
            const gal = splitGalleryName(row.gallery.name).gallery;
            const st = projectStatusBadge(pr.status, p);
            const hasConflict = !!(row.roomConflicts && row.roomConflicts.length > 0);

            const nameMaxW = COL_PROJ - 14 - (hasConflict ? 34 : 0);
            const nameText = fitText(pr.name, bold, 8, nameMaxW);
            if (nameText) page.drawText(nameText, { x: MARGIN_X + 8, y: rowTop - 11.5, size: 8, font: bold, color: C.ink });
            if (hasConflict) {
              const nw = bold.widthOfTextAtSize(nameText, 8);
              drawPill(page, MARGIN_X + 10 + nw, rowTop - 9, "Conflict", "warn", bold, 32);
            }
            const galText = fitText(gal, regular, 6.8, COL_PROJ - 14);
            if (galText) page.drawText(galText, { x: MARGIN_X + 8, y: rowBot + 5.5, size: 6.8, font: regular, color: C.muted });

            if (pr.opening) {
              const openStr = pdfText(fmtDay(pr.opening, true));
              const openCol = p.opening?.atRisk ? C.bad : C.runInk;
              page.drawText(openStr, { x: MARGIN_X + COL_PROJ + 6, y: cy - 2.5, size: 7.2, font: p.opening?.atRisk ? bold : regular, color: openCol });
            } else {
              page.drawText("\u2014", { x: MARGIN_X + COL_PROJ + 6, y: cy - 2.5, size: 7.2, font: regular, color: C.muted });
            }
            drawPill(page, MARGIN_X + COL_PROJ + COL_OPEN + 5, cy, st.label, st.tone, regular, COL_STAT - 10);

            // Collapsed project summary lane
            if (!row.expanded) {
              page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
              drawProjectLane(page, p, plan.scale, chartX0, rowBot, rh, bold);
              page.pushOperators(popGraphicsState());
            }
          } else if (row.kind === "phaseGroup") {
            const st = phaseGroupStatusBadge(row.plans);
            const lbl = fitText(row.label, bold, 7.2, COL_PROJ - 22);
            if (lbl) page.drawText(lbl, { x: MARGIN_X + 16, y: cy - 2.5, size: 7.2, font: bold, color: C.ink2 });
            const ends = row.plans.map((pl) => pl.forecastEnd).filter((d): d is ISODay => !!d).sort();
            if (ends.length) {
              page.drawText(pdfText(fmtDay(ends[ends.length - 1], true)), { x: MARGIN_X + COL_PROJ + 6, y: cy - 2.4, size: 6.8, font: regular, color: C.muted });
            }
            drawPill(page, MARGIN_X + COL_PROJ + COL_OPEN + 5, cy, st.label, st.tone, regular, COL_STAT - 10);

            const starts = row.plans.map((pl) => pl.forecastStart).filter((d): d is ISODay => !!d).sort();
            const barEnds = row.plans.map((pl) => barEnd(pl)).filter((d): d is ISODay => !!d).sort();
            if (starts.length && barEnds.length) {
              const x1 = chartX0 + plan.scale.x(starts[0]);
              const x2 = chartX0 + plan.scale.x(barEnds[barEnds.length - 1]);
              const { solid } = phaseColors(row.phaseType);
              page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
              page.drawRectangle({ x: x1, y: cy - 2, width: Math.max(4, x2 - x1), height: 4, color: solid, opacity: 0.45 });
              page.pushOperators(popGraphicsState());
            }
          } else if (row.kind === "phase") {
            const pl = row.plan;
            const st = phaseStatusBadge(pl);
            const prefix = pl.locked ? "[L] " : "";
            const lbl = fitText(prefix + pl.phase.name, regular, 7.4, COL_PROJ - 24);
            if (lbl) page.drawText(lbl, { x: MARGIN_X + 18, y: cy - 2.5, size: 7.4, font: regular, color: pl.locked ? C.muted : C.ink });
            if (pl.forecastEnd) {
              page.drawText(pdfText(fmtDay(pl.forecastEnd, true)), { x: MARGIN_X + COL_PROJ + 6, y: cy - 2.4, size: 6.8, font: regular, color: C.muted });
            }
            drawPill(page, MARGIN_X + COL_PROJ + COL_OPEN + 5, cy, st.label, st.tone, regular, COL_STAT - 10);

            page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
            drawPhaseBar(page, pl, plan.scale, chartX0, rowBot, rh, regular, bold);
            page.pushOperators(popGraphicsState());
          } else if (row.kind === "run") {
            const pr = row.programme.project;
            const closed = !!pr.closing && pr.closing >= pr.opening!;
            const runStatus =
              plan.today >= pr.opening! && (!closed || plan.today <= pr.closing!) ? { label: "Open", tone: "run" as StatusTone }
              : closed && plan.today > pr.closing! ? { label: "Closed", tone: "neutral" as StatusTone }
              : { label: "Scheduled", tone: "neutral" as StatusTone };
            page.drawText("Public run", { x: MARGIN_X + 18, y: cy - 2.5, size: 7.4, font: regular, color: C.runInk });
            page.drawText(pdfText(fmtDay(pr.opening!, true)), { x: MARGIN_X + COL_PROJ + 6, y: cy - 2.4, size: 7, font: regular, color: C.runInk });
            drawPill(page, MARGIN_X + COL_PROJ + COL_OPEN + 5, cy, runStatus.label, runStatus.tone, regular, COL_STAT - 10);

            page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
            const endDay = runEnd(pr.opening!, pr.closing);
            const x1 = chartX0 + plan.scale.x(pr.opening!);
            const x2 = chartX0 + plan.scale.x(endDay);
            const barH = 11;
            const barY = cy - barH / 2;
            const bw = Math.max(4, x2 - x1);
            page.drawRectangle({ x: x1, y: barY, width: bw, height: barH, color: C.runVeil, borderColor: C.run, borderWidth: 0.6 });

            const gap = openingGap(row.programme);
            let labelX = x1 + 4;
            if (gap.days > 0 && gap.ready) {
              const gx2 = Math.min(chartX0 + plan.scale.x(gap.ready), x2);
              const gw = Math.max(4, gx2 - x1);
              page.drawRectangle({ x: x1, y: barY, width: gw, height: barH, color: C.badWash, borderColor: C.bad, borderWidth: 0.7 });
              drawHatch(page, x1, barY, gw, barH, C.bad, 4, 0.7, 0.55);
              labelX = gx2 + 4;
            }
            const barText = pr.closing
              ? `${pr.name} \u00B7 ${fmtDay(pr.opening!, true)} \u2013 ${fmtDay(pr.closing, true)}`
              : `${pr.name} \u00B7 Opens ${fmtDay(pr.opening!, true)}`;
            const avail = x2 - labelX - 4;
            const fitted = fitText(barText, bold, 6.5, avail);
            if (fitted) page.drawText(fitted, { x: labelX, y: cy - 2.2, size: 6.5, font: bold, color: C.runInk });
            page.pushOperators(popGraphicsState());
          } else if (row.kind === "milestone") {
            const pr = row.programme.project;
            page.drawText("Opening", { x: MARGIN_X + 18, y: cy - 2.5, size: 7.4, font: regular, color: C.runInk });
            page.drawText(pdfText(fmtDay(pr.opening!, true)), { x: MARGIN_X + COL_PROJ + 6, y: cy - 2.4, size: 7, font: regular, color: C.runInk });
            page.drawText("Permanent", { x: MARGIN_X + COL_PROJ + COL_OPEN + 6, y: cy - 2.4, size: 6.8, font: regular, color: C.muted });

            page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
            drawOpeningDiamond(page, chartX0 + plan.scale.x(pr.opening!), cy, false);
            page.pushOperators(popGraphicsState());
          }
        }
        cursorY = rowBot;
      }

      // Outer border & column vertical hairlines over body
      page.drawRectangle({ x: MARGIN_X, y: bodyBottom, width: CONTENT_W, height: bodyHeight, borderColor: C.line, borderWidth: 0.7 });
      page.drawLine({ start: { x: MARGIN_X + COL_PROJ, y: bodyBottom }, end: { x: MARGIN_X + COL_PROJ, y: headBottom }, color: C.lineSoft, thickness: 0.45 });
      page.drawLine({ start: { x: MARGIN_X + COL_PROJ + COL_OPEN, y: bodyBottom }, end: { x: MARGIN_X + COL_PROJ + COL_OPEN, y: headBottom }, color: C.lineSoft, thickness: 0.45 });
      page.drawLine({ start: { x: chartX0, y: bodyBottom }, end: { x: chartX0, y: headBottom }, color: C.line, thickness: 0.8 });
    } else if (pPlan.index === 0) {
      // Empty roadmap state
      const emptyH = 44;
      page.drawRectangle({ x: MARGIN_X, y: headBottom - emptyH, width: CONTENT_W, height: emptyH, color: C.surface, borderColor: C.line, borderWidth: 0.7 });
      page.drawText("No projects match the current filter.", { x: MARGIN_X + 16, y: headBottom - 26, size: 9, font: regular, color: C.muted });
    }

    // 4. Legend (on the final page when enabled)
    if (pPlan.includeLegend) {
      const legY = MARGIN_BOTTOM + FOOTER_H + 4;
      drawLegend(page, MARGIN_X, legY, CONTENT_W, LEGEND_H, plan.showKeyDates, regular, bold);
    }

    // 5. Footer
    const footY = MARGIN_BOTTOM + 4;
    page.drawLine({ start: { x: MARGIN_X, y: footY + 9 }, end: { x: MARGIN_X + CONTENT_W, y: footY + 9 }, color: C.lineSoft, thickness: 0.5 });
    page.drawText("Exhibitions Roadmap  \u00B7  11\u00D717 Tabloid Snapshot", { x: MARGIN_X, y: footY, size: 7, font: regular, color: C.muted });
    const pageStr = `Page ${pPlan.index + 1} of ${totalPages}`;
    page.drawText(pageStr, { x: MARGIN_X + CONTENT_W - regular.widthOfTextAtSize(pageStr, 7), y: footY, size: 7, font: regular, color: C.muted });
  }

  return doc.save();
}

/** Draw a collapsed project's summary lane (phase segments, gate diamonds, milestones, public run / opening). */
function drawProjectLane(page: PDFPage, p: Programme, scale: Scale, chartX0: number, rowBot: number, rh: number, bold: PDFFont): void {
  const pr = p.project;
  const permanent = pr.type === ProjectType.Permanent;
  const laneY = rowBot + rh * 0.38;
  const segH = 8.5;

  // Phase segments
  for (const pl of p.phases) {
    const end = barEnd(pl);
    if (!pl.forecastStart || !end) continue;
    const x1 = chartX0 + scale.x(pl.forecastStart);
    const x2 = chartX0 + scale.x(end);
    const w = Math.max(2.5, x2 - x1);
    const { solid, pale, ring } = phaseColors(pl.phase.type);
    const done = !!pl.assessment?.open;
    const late = !done && !pl.locked && (pl.slip > 0 || pl.phase.status === RecordStatus.AtRisk);
    const by = laneY - segH / 2;

    if (pl.locked) {
      page.drawRectangle({ x: x1, y: by, width: w, height: segH, color: C.surface, borderColor: solid, borderWidth: 0.6 });
      drawHatch(page, x1, by, w, segH, solid, 4, 0.6, 0.4);
    } else if (done) {
      page.drawRectangle({ x: x1, y: by, width: w, height: segH, color: pale });
    } else {
      page.drawRectangle({
        x: x1, y: by, width: w, height: segH,
        color: solid,
        borderColor: late ? C.bad : ring,
        borderWidth: late ? 1.1 : ring ? 0.6 : 0
      });
    }

    // Overrun line for held/overdue gates
    if (isHeld(pl)) {
      const ox1 = chartX0 + scale.x(gateMarkDay(pl)!);
      const ox2 = chartX0 + scale.x(pl.gateForecast!);
      if (ox2 > ox1) {
        page.drawLine({ start: { x: ox1, y: laneY }, end: { x: ox2, y: laneY }, color: C.bad, thickness: 1.6 });
      }
    }
  }

  // Public run bar (non-permanent exhibitions)
  const runEndDay = pr.opening && !permanent ? runEnd(pr.opening, pr.closing) : undefined;
  if (pr.opening && runEndDay) {
    const rx1 = chartX0 + scale.x(pr.opening);
    const rx2 = chartX0 + scale.x(runEndDay);
    const rw = Math.max(3, rx2 - rx1);
    const by = laneY - segH / 2;
    page.drawRectangle({ x: rx1, y: by, width: rw, height: segH, color: C.runVeil, borderColor: C.run, borderWidth: 0.5 });

    const gap = openingGap(p);
    let textStart = rx1 + 7;
    if (gap.days > 0 && gap.ready) {
      const gx2 = Math.min(chartX0 + scale.x(gap.ready), rx2);
      const gw = Math.max(3, gx2 - rx1);
      page.drawRectangle({ x: rx1, y: by, width: gw, height: segH, color: C.badWash, borderColor: C.bad, borderWidth: 0.6 });
      drawHatch(page, rx1, by, gw, segH, C.bad, 3.5, 0.6, 0.55);
      textStart = gx2 + 3;
    }
    const runLbl = fitText(pr.name, bold, 6, rx2 - textStart - 3);
    if (runLbl) page.drawText(runLbl, { x: textStart, y: laneY - 2.1, size: 6, font: bold, color: C.runInk });
  }

  // Milestones on the lane
  const laneMs = p.phases
    .flatMap((pl) => pl.milestones.filter((m) => m.forecast).map((m) => ({ ...m, x: scale.x(m.forecast!) })))
    .sort((a, b) => a.x - b.x);
  for (const m of laneMs) {
    const mx = chartX0 + m.x;
    page.drawCircle({ x: mx, y: laneY, size: 2.3, color: m.done ? C.surface : C.ink2, borderColor: C.surface, borderWidth: 0.8 });
    if (m.done) page.drawCircle({ x: mx, y: laneY, size: 2, color: C.surface, borderColor: C.muted, borderWidth: 0.7 });
  }

  // Gate diamonds + current gate callout above the lane
  for (const pl of p.phases) {
    const day = pl.gate ? gateMarkDay(pl) : undefined;
    if (!pl.gate || !pl.assessment || !day) continue;
    const gx = chartX0 + scale.x(day);
    drawGateMark(page, gx, laneY, pl.assessment.state, pl.assessment.readiness, 9.5, pl.locked);
    if (pl === p.currentGate) {
      const a = pl.assessment;
      const detail = a.state === "passed" ? "" : a.open ? (a.state === "conditional" ? "Cond." : a.state === "hold" ? "Hold" : "Sent back")
        : a.total ? `${a.met + a.waived}/${a.total}` : `${a.readiness}%`;
      const callout = pdfText([detail, fmtDay(day, true)].filter(Boolean).join(" \u00B7 "));
      if (callout) {
        page.drawText(callout, { x: gx + 6, y: rowBot + rh - 8.5, size: 6.2, font: bold, color: gateToneColor(a.state) });
      }
    }
  }

  // Opening / Closing diamonds
  if (pr.opening) drawOpeningDiamond(page, chartX0 + scale.x(pr.opening), laneY, false);
  if (pr.closing && !permanent && pr.closing >= pr.opening!) {
    drawOpeningDiamond(page, chartX0 + scale.x(pr.closing), laneY, true);
  }
}

/** Draw an expanded phase row's bar, slip ghost, overrun, milestones, and gate diamond. */
function drawPhaseBar(page: PDFPage, pl: PhasePlan, scale: Scale, chartX0: number, rowBot: number, rh: number, regular: PDFFont, bold: PDFFont): void {
  const end = barEnd(pl);
  if (!pl.forecastStart || !end) return;
  const barYCenter = rowBot + rh * 0.4;
  const barH = 9.5;
  const by = barYCenter - barH / 2;

  const x1 = chartX0 + scale.x(pl.forecastStart);
  const x2 = chartX0 + scale.x(end);
  const w = Math.max(4, x2 - x1);

  // Original dates ghost when slipped
  if (pl.slip > 0 && pl.phase.start && pl.phase.end) {
    const px1 = chartX0 + scale.x(pl.phase.start);
    const px2 = chartX0 + scale.x(pl.phase.end);
    page.drawRectangle({
      x: px1, y: by, width: Math.max(3, px2 - px1), height: barH,
      color: C.subtle, borderColor: C.muted, borderWidth: 0.6, borderDashArray: [2, 1.5]
    });
  }

  const { solid, pale, ring } = phaseColors(pl.phase.type);
  const done = !!pl.assessment?.open;
  const late = !done && !pl.locked && (pl.slip > 0 || pl.phase.status === RecordStatus.AtRisk);
  if (pl.locked) {
    page.drawRectangle({ x: x1, y: by, width: w, height: barH, color: C.surface, borderColor: solid, borderWidth: 0.7 });
    drawHatch(page, x1, by, w, barH, solid, 4, 0.65, 0.4);
  } else if (done) {
    page.drawRectangle({ x: x1, y: by, width: w, height: barH, color: pale, borderColor: solid, borderWidth: 0.4 });
  } else {
    page.drawRectangle({
      x: x1, y: by, width: w, height: barH,
      color: solid,
      borderColor: late ? C.bad : ring,
      borderWidth: late ? 1.2 : ring ? 0.6 : 0
    });
  }

  // Overrun line for held/overdue gates
  if (isHeld(pl)) {
    const ox1 = chartX0 + scale.x(gateMarkDay(pl)!);
    const ox2 = chartX0 + scale.x(pl.gateForecast!);
    if (ox2 > ox1) {
      page.drawLine({ start: { x: ox1, y: barYCenter }, end: { x: ox2, y: barYCenter }, color: C.bad, thickness: 1.6 });
    }
  }

  // Milestones + collision-free labels above bar
  const msMarks = pl.milestones.filter((m) => m.forecast)
    .map((m) => ({ ...m, x: scale.x(m.forecast!) }))
    .sort((a, b) => a.x - b.x);
  const labels = milestoneLabels(msMarks.map((m) => ({ x: m.x, name: m.milestone.name, date: fmtDay(m.forecast!, true) })));
  for (let i = 0; i < msMarks.length; i++) {
    const m = msMarks[i];
    const mx = chartX0 + m.x;
    page.drawCircle({ x: mx, y: barYCenter, size: 2.3, color: m.done ? C.surface : C.ink, borderColor: C.surface, borderWidth: 0.8 });
    if (m.done) page.drawCircle({ x: mx, y: barYCenter, size: 2, color: C.surface, borderColor: C.muted, borderWidth: 0.7 });
    const l = labels[i];
    if (l.name) {
      const txt = pdfText(l.date ? `${l.name} \u00B7 ${l.date}` : l.name);
      const tw = regular.widthOfTextAtSize(txt, 5.8);
      const lx = l.align === "end" ? mx - tw - 2 : mx + 2;
      page.drawText(txt, { x: lx, y: rowBot + rh - 7.5, size: 5.8, font: regular, color: m.done ? C.muted : C.ink2 });
    }
  }

  // Gate diamond + date label
  const gDay = pl.gate ? gateMarkDay(pl) : undefined;
  if (pl.gate && pl.assessment && gDay) {
    const gx = chartX0 + scale.x(gDay);
    drawGateMark(page, gx, barYCenter, pl.assessment.state, pl.assessment.readiness, 11, pl.locked);
    const gTxt = pdfText(fmtDay(gDay, true));
    page.drawText(gTxt, { x: gx + 7.5, y: barYCenter - 2.3, size: 6.2, font: bold, color: gateToneColor(pl.assessment.state) });
  }
}

/** Compact Legend strip at the bottom of the final page. */
function drawLegend(page: PDFPage, x: number, y: number, w: number, h: number, showKeyDates: boolean, regular: PDFFont, bold: PDFFont): void {
  page.drawRectangle({ x, y, width: w, height: h, color: C.canvas, borderColor: C.line, borderWidth: 0.6 });

  const row1Y = y + h - 13;
  const row2Y = y + 10;
  let cx = x + 10;

  // Row 1: Phase hues & public run
  page.drawText("PHASES", { x: cx, y: row1Y - 2, size: 6.5, font: bold, color: C.muted });
  cx += 42;
  const hues: [string, RGB, RGB?][] = [
    ["Content", C.phaseContent],
    ["Design", C.phaseDesign],
    ["Implementation", C.phaseBuild, C.phaseBuildRing],
    ["Other", C.phaseOther]
  ];
  for (const [label, col, ring] of hues) {
    page.drawRectangle({ x: cx, y: row1Y - 3, width: 14, height: 6.5, color: col, borderColor: ring, borderWidth: ring ? 0.6 : 0 });
    cx += 18;
    page.drawText(label, { x: cx, y: row1Y - 2, size: 7, font: regular, color: C.ink2 });
    cx += regular.widthOfTextAtSize(label, 7) + 14;
  }
  // Public run
  page.drawRectangle({ x: cx, y: row1Y - 3, width: 14, height: 6.5, color: C.runVeil, borderColor: C.run, borderWidth: 0.6 });
  cx += 18;
  page.drawText("Public run", { x: cx, y: row1Y - 2, size: 7, font: regular, color: C.runInk });
  cx += regular.widthOfTextAtSize("Public run", 7) + 14;

  // Opening diamond
  drawOpeningDiamond(page, cx + 4, row1Y + 0.5, false);
  cx += 12;
  page.drawText("Opening", { x: cx, y: row1Y - 2, size: 7, font: regular, color: C.ink2 });
  cx += regular.widthOfTextAtSize("Opening", 7) + 22;

  // Phase states
  page.drawText("STATE", { x: cx, y: row1Y - 2, size: 6.5, font: bold, color: C.muted });
  cx += 34;

  // Done
  page.drawRectangle({ x: cx, y: row1Y - 3, width: 14, height: 6.5, color: C.phaseContentPale });
  cx += 18;
  page.drawText("Done", { x: cx, y: row1Y - 2, size: 7, font: regular, color: C.ink2 });
  cx += regular.widthOfTextAtSize("Done", 7) + 12;

  // Locked
  page.drawRectangle({ x: cx, y: row1Y - 3, width: 14, height: 6.5, color: C.surface, borderColor: C.phaseContent, borderWidth: 0.6 });
  drawHatch(page, cx, row1Y - 3, 14, 6.5, C.phaseContent, 3.5, 0.6, 0.45);
  cx += 18;
  page.drawText("Locked", { x: cx, y: row1Y - 2, size: 7, font: regular, color: C.ink2 });
  cx += regular.widthOfTextAtSize("Locked", 7) + 12;

  // Running late
  page.drawRectangle({ x: cx, y: row1Y - 3, width: 14, height: 6.5, color: C.phaseContent, borderColor: C.bad, borderWidth: 1.1 });
  cx += 18;
  page.drawText("Running late", { x: cx, y: row1Y - 2, size: 7, font: regular, color: C.ink2 });
  cx += regular.widthOfTextAtSize("Running late", 7) + 12;

  // Opening overrun
  page.drawRectangle({ x: cx, y: row1Y - 3, width: 14, height: 6.5, color: C.badWash, borderColor: C.bad, borderWidth: 0.6 });
  drawHatch(page, cx, row1Y - 3, 14, 6.5, C.bad, 3.5, 0.6, 0.55);
  cx += 18;
  page.drawText("Past opening", { x: cx, y: row1Y - 2, size: 7, font: regular, color: C.ink2 });

  // Row 2: Gates + optional Key dates
  let cx2 = x + 10;
  page.drawText("GATES", { x: cx2, y: row2Y - 2, size: 6.5, font: bold, color: C.muted });
  cx2 += 42;
  const gates: [string, GateState, number][] = [
    ["Passed", "passed", 100],
    ["With conditions", "conditional", 100],
    ["Upcoming", "upcoming", 45],
    ["Overdue", "overdue", 0],
    ["On hold", "hold", 0]
  ];
  for (const [label, st, r] of gates) {
    drawGateMark(page, cx2 + 4.5, row2Y + 0.5, st, r, 8.5, false);
    cx2 += 13;
    page.drawText(label, { x: cx2, y: row2Y - 2, size: 7, font: regular, color: C.ink2 });
    cx2 += regular.widthOfTextAtSize(label, 7) + 14;
  }

  if (showKeyDates) {
    cx2 += 12;
    page.drawText("KEY DATES", { x: cx2, y: row2Y - 2, size: 6.5, font: bold, color: C.muted });
    cx2 += 50;
    const kds: [string, RGB, RGB][] = [
      ["Holiday", C.kdHoliday, C.kdHolidayHead],
      ["Event", C.kdEvent, C.kdEventHead],
      ["Other", C.kdOther, C.kdOtherHead]
    ];
    for (const [label, bg, bd] of kds) {
      page.drawRectangle({ x: cx2, y: row2Y - 3, width: 10, height: 6.5, color: bg, borderColor: bd, borderWidth: 0.5 });
      cx2 += 14;
      page.drawText(label, { x: cx2, y: row2Y - 2, size: 7, font: regular, color: C.ink2 });
      cx2 += regular.widthOfTextAtSize(label, 7) + 12;
    }
  }
}

/** Convenience entry point: plan + render in one call. */
export async function buildRoadmapPdf(data: Portfolio, input: RoadmapPdfModelInput, opts: RoadmapPdfOptions): Promise<{ bytes: Uint8Array; plan: RoadmapPdfPlan; fileName: string }> {
  const plan = planRoadmapPdf(data, input, opts);
  const bytes = await renderRoadmapPdf(plan);
  return { bytes, plan, fileName: roadmapPdfFileName(data, input.filter, input.today) };
}
