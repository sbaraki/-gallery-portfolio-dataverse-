/** Pure Tabloid (11x17 in Landscape) vector PDF snapshot of the Exhibitions Roadmap.
 *  Designed for cubicle wall printing: scales row heights to fill the page and compresses down to fit on a
 *  single 11x17 printout whenever readable, with a dedicated Key Dates lane, OPEN/CLOSE tags, and crisp vector marks.
 *  Zero React/DOM imports: layout/pagination is pure and Node-testable. */
import {
  LineCapStyle, PDFDocument, StandardFonts, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb,
  type PDFFont, type PDFPage, type RGB
} from "pdf-lib";
import type { Me } from "./access.ts";
import { BRAND } from "./brand.ts";
import { KeyDateType, PhaseType, ProjectType, RecordStatus, keyDateKind } from "./choices.ts";
import { DAY_MS, addDays, addMonths, daysBetween, fmtDay, isISODay, toMs } from "./dates.ts";
import {
  buildAxis, buildModel, keyDateMarks, milestoneLabels, phaseGroupStatusBadge, phaseStatusBadge, projectStatusBadge, runEnd, splitGalleryName,
  type Axis, type KeyDateMark, type Model, type RoadmapFilter, type Row, type Scale, type SortOrder, type Zoom
} from "./roadmap.ts";
import { gateMarkDay, gateUnlocks, openingGap, type GateState, type PhasePlan, type Programme } from "./stageGate.ts";
import type { ISODay, Portfolio } from "./types.ts";

/* --------------------------------------------------------------- geometry */

/** 11 x 17 in Tabloid Landscape (72 pt/in). */
export const TABLOID_W = 1224;
export const TABLOID_H = 792;

const MARGIN_X = 24;
const MARGIN_TOP = 20;
const MARGIN_BOTTOM = 18;
const CONTENT_W = TABLOID_W - MARGIN_X * 2; // 1176 pt

const HEADER_H = 38;
const FOOTER_H = 15;

const OUTLINE_W = 258;
const COL_PROJ = 144;
const COL_OPEN = 58;
const COL_STAT = OUTLINE_W - COL_PROJ - COL_OPEN; // 56
const CHART_W = CONTENT_W - OUTLINE_W; // 918 pt

const AXIS_ROW_H = 13.5;
const AXIS_PAD = 3;

const BASE_ROW_H: Record<Row["kind"], number> = {
  location: 18,
  project: 28,
  phaseGroup: 17,
  phase: 21,
  run: 20,
  milestone: 17
};

/** Minimum readable scale factor to fit a full roadmap onto a single 11x17 printout. */
const MIN_SINGLE_PAGE_SCALE = 0.50;
/** Maximum scale factor when there are only a few rows so a filtered view stays crisp instead of looking stretched. */
const MAX_FILL_SCALE = 1.30;
/** Comfortable density when a roadmap is too large for 1 page even at MIN_SINGLE_PAGE_SCALE. */
const MULTI_PAGE_SCALE = 0.78;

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
  stripe: hex("#f3f6fa"),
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
  badBorder: hex("#e5a39e"),
  badWash: hex("#fef3f2"),
  run: hex("#6d4fc2"),
  runInk: hex("#52369c"),
  runVeil: hex("#eae4f7"),
  phaseContent: hex("#1b6f8a"),
  phaseContentPale: hex("#d4e8ef"),
  phaseContentEdge: hex("#99c3d1"),
  phaseDesign: hex("#107c10"),
  phaseDesignPale: hex("#d5ebd5"),
  phaseDesignEdge: hex("#8ec48e"),
  phaseBuild: hex("#e8890c"),
  phaseBuildPale: hex("#fce8cc"),
  phaseBuildEdge: hex("#e6b673"),
  phaseBuildRing: hex("#a35a00"),
  phaseOther: hex("#64748b"),
  phaseOtherPale: hex("#e2e8f0"),
  phaseOtherEdge: hex("#b7c2d0"),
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

function phaseColors(type: number | undefined): { solid: RGB; pale: RGB; edge: RGB; ring?: RGB } {
  if (type === PhaseType.ContentDevelopment) return { solid: C.phaseContent, pale: C.phaseContentPale, edge: C.phaseContentEdge };
  if (type === PhaseType.DesignDevelopment) return { solid: C.phaseDesign, pale: C.phaseDesignPale, edge: C.phaseDesignEdge };
  if (type === PhaseType.Implementation) return { solid: C.phaseBuild, pale: C.phaseBuildPale, edge: C.phaseBuildEdge, ring: C.phaseBuildRing };
  return { solid: C.phaseOther, pale: C.phaseOtherPale, edge: C.phaseOtherEdge };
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
  sortLabel?: string;
}

export interface PdfPagePlan {
  index: number;
  rows: Row[];
  rowScale: number;
}

export interface RoadmapPdfPlan {
  model: Model;
  scale: Scale;
  zoom: Zoom;
  axis: Axis;
  keyDates: KeyDateMark[];
  pages: PdfPagePlan[];
  axisHeight: number;
  rowScale: number;
  projectCount: number;
  atRiskCount: number;
  filterSummary?: string;
  sortLabel: string;
  today: ISODay;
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
  const out = raw
    .replace(/[\u00A0\u202F\u2007]/g, " ")
    .replace(/\u2192/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u2264/g, "<=")
    .replace(/\u2265/g, ">=")
    .replace(/\u2010|\u2011|\u2012/g, "-")
    .replace(/\r?\n+/g, " ");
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

function fmtDurationShort(start: ISODay, end: ISODay): string {
  const days = Math.max(1, daysBetween(start, end) + 1);
  if (days >= 45) return `${Math.round((days / 30.4) * 10) / 10}m`;
  if (days >= 14) return `${Math.round(days / 7)}w`;
  return `${days}d`;
}

const PDF_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Format a day for the PDF table/chart; appends `'YY` when the roadmap spans multiple calendar years. */
export function fmtPdfDay(d: ISODay, includeYear: boolean): string {
  return includeYear ? `${fmtDay(d, true)}, '${d.slice(2, 4)}` : fmtDay(d, true);
}

/** Compact month-year label ("Mar '28") or month-day ("Mar 30") when single-year. */
function fmtPdfMonth(d: ISODay, includeYear: boolean): string {
  return includeYear ? `${PDF_MONTHS[+d.slice(5, 7) - 1]} '${d.slice(2, 4)}` : fmtDay(d, true);
}

/** Date-only run labels (full + compact fallback) so collapsed bars never repeat the project name. */
export function fmtPdfRunRange(open: ISODay, close: ISODay | undefined, includeYear: boolean): { full: string; compact: string } {
  if (close) {
    return {
      full: pdfText(`${fmtPdfDay(open, includeYear)} \u2013 ${fmtPdfDay(close, includeYear)}`),
      compact: pdfText(`${fmtPdfMonth(open, includeYear)} \u2013 ${fmtPdfMonth(close, includeYear)}`)
    };
  }
  return {
    full: pdfText(`Opens ${fmtPdfDay(open, includeYear)}`),
    compact: pdfText(fmtPdfDay(open, includeYear))
  };
}

export type PdfRangePreset = "18m" | "24m";

/** Near-term date window starting at the 1st of `today`'s month. */
export function pdfRangePreset(today: ISODay, preset: PdfRangePreset): { start: ISODay; end: ISODay } {
  const start = `${today.slice(0, 7)}-01`;
  return { start, end: addMonths(start, preset === "18m" ? 18 : 24) };
}

/* ---------------------------------------------------------------- planner */

/** Pure layout & pagination plan for the PDF. Scales rows to fill the 11x17 page and fit on 1 printout whenever readable. */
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

  // Compute the fitted time scale from the visible rows (or custom window if provided and valid).
  let rangeStart = isISODay(opts.start) ? opts.start : undefined;
  let rangeEnd = isISODay(opts.end) ? opts.end : undefined;
  if (rangeStart && rangeEnd && rangeEnd <= rangeStart) {
    rangeStart = undefined;
    rangeEnd = undefined;
  }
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

  const naturalH = model.rows.reduce((sum, r) => sum + BASE_ROW_H[r.kind], 0);

  // Auto-scale rows to fit onto 1 single printout whenever possible, or expand to fill the sheet cleanly.
  let rowScale = 1;
  if (naturalH > 0) {
    if (naturalH <= bodyBudget) {
      rowScale = Math.min(MAX_FILL_SCALE, bodyBudget / naturalH);
    } else if (bodyBudget / naturalH >= MIN_SINGLE_PAGE_SCALE) {
      rowScale = bodyBudget / naturalH;
    } else {
      rowScale = MULTI_PAGE_SCALE;
    }
  }

  const scaledRowH = (r: Row) => BASE_ROW_H[r.kind] * rowScale;

  const pages: PdfPagePlan[] = [];
  if (naturalH > 0 && naturalH * rowScale <= bodyBudget + 0.5) {
    // Guaranteed single-page fit
    pages.push({ index: 0, rows: model.rows, rowScale });
  } else {
    let current: Row[] = [];
    let used = 0;
    const projectBlockHeight = (idx: number): number => {
      let bh = scaledRowH(model.rows[idx]);
      for (let j = idx + 1; j < model.rows.length; j++) {
        const k = model.rows[j].kind;
        if (k === "location" || k === "project") break;
        bh += scaledRowH(model.rows[j]);
      }
      return bh;
    };
    for (let i = 0; i < model.rows.length; i++) {
      const row = model.rows[i];
      const h = scaledRowH(row);
      // Keep a site header with the project after it, and keep a project block together when it fits on one page.
      let needed = h;
      if (row.kind === "location" && i + 1 < model.rows.length) {
        needed += model.rows[i + 1].kind === "project" ? projectBlockHeight(i + 1) : scaledRowH(model.rows[i + 1]);
      } else if (row.kind === "project") {
        needed = projectBlockHeight(i);
      }
      const fitsFresh = needed <= bodyBudget;
      if (current.length > 0 && ((fitsFresh && used + needed > bodyBudget) || used + h > bodyBudget)) {
        pages.push({ index: pages.length, rows: current, rowScale });
        current = [];
        used = 0;
      }
      current.push(row);
      used += h;
    }
    if (current.length > 0 || pages.length === 0) {
      pages.push({ index: pages.length, rows: current, rowScale });
    }
  }

  const visibleProjects = model.rows.filter((r): r is Extract<Row, { kind: "project" }> => r.kind === "project");
  const atRiskCount = visibleProjects.filter((r) => r.programme.project.status === RecordStatus.AtRisk).length;

  return {
    model,
    scale,
    zoom,
    axis,
    keyDates,
    pages,
    axisHeight,
    rowScale,
    projectCount: model.shown,
    atRiskCount,
    filterSummary: describeRoadmapFilter(data, input.filter),
    sortLabel: opts.sortLabel ?? SORT_LABELS[input.sort ?? "opening"],
    today: input.today,
    showKeyDates: opts.showKeyDates
  };
}

/* --------------------------------------------------------------- renderer */

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** 1D horizontal interval tracker for a single row band: guarantees two labels/tags in the same band never overlap. */
class BandTrack {
  private spans: [number, number][] = [];
  reserve(x1: number, x2: number): void {
    this.spans.push([x1, x2]);
  }
  tryPlace(x1: number, x2: number, pad = 3): boolean {
    for (const [a, b] of this.spans) {
      if (x1 - pad < b && x2 + pad > a) return false;
    }
    this.spans.push([x1, x2]);
    return true;
  }
}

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

/** Draw a rounded rectangle using PDF bottom-left (x, y) and width/height/radius. */
function drawRoundedRect(
  page: PDFPage,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  opts: { color?: RGB; opacity?: number; borderColor?: RGB; borderWidth?: number; borderDashArray?: number[] }
): void {
  if (w <= 0 || h <= 0) return;
  const r = Math.min(radius, w / 2, h / 2);
  if (r <= 0.35) {
    page.drawRectangle({ x, y, width: w, height: h, ...opts });
    return;
  }
  const d = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
  page.drawSvgPath(d, { x, y: y + h, ...opts });
}

function drawPill(page: PDFPage, x: number, yCenter: number, label: string, tone: StatusTone, font: PDFFont, maxW: number, scale = 1, dashed = false, quietNeutral = false): void {
  const size = clamp(6.3 * scale, 5.2, 7.6);
  const text = fitText(label, font, size, maxW - (quietNeutral && tone === "neutral" && !dashed ? 2 : 7));
  if (!text) return;
  if (quietNeutral && tone === "neutral" && !dashed) {
    page.drawText(text, { x: x + 1, y: yCenter - size * 0.34, size, font, color: C.muted });
    return;
  }
  const tw = font.widthOfTextAtSize(text, size);
  const pw = Math.min(maxW, tw + 7);
  const ph = clamp(10.5 * scale, 8.5, 13.5);
  const { bg, fg } = pillColors(tone);
  drawRoundedRect(page, x, yCenter - ph / 2, pw, ph, 2.8, {
    color: dashed ? C.surface : bg,
    borderColor: dashed ? C.line : tone === "bad" ? C.badBorder : undefined,
    borderWidth: dashed ? 0.6 : tone === "bad" ? 0.55 : 0,
    borderDashArray: dashed ? [2, 1.5] : undefined
  });
  page.drawText(text, { x: x + (pw - tw) / 2, y: yCenter - size * 0.34, size, font, color: fg });
}

/** Draw a tiny OPEN / CLOSE callout tag above a run bar edge when it fits strictly within bounds and doesn't collide. */
function drawRunEdgeTag(
  page: PDFPage, cx: number, yBot: number, label: string, font: PDFFont,
  minX: number, maxX: number, rowTop: number, track: BandTrack
): void {
  const size = 5.2;
  const ph = 8.5;
  if (yBot + ph > rowTop - 1.5) return;
  const tw = font.widthOfTextAtSize(label, size);
  const pw = tw + 6;
  if (pw > maxX - minX) return;
  const x = clamp(cx - pw / 2, minX, maxX - pw);
  if (!track.tryPlace(x, x + pw, 4)) return;
  drawRoundedRect(page, x, yBot, pw, ph, 2.2, { color: C.runVeil, borderColor: C.run, borderWidth: 0.45 });
  page.drawText(label, { x: x + 3, y: yBot + 2.3, size, font, color: C.runInk });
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

  const hr = r + 1.1;
  const haloPath = `M 0 ${-hr} L ${hr} 0 L 0 ${hr} L ${-hr} 0 Z`;
  page.drawSvgPath(haloPath, { x: cx, y: cy, color: C.surface });

  const dPath = `M 0 ${-r} L ${r} 0 L 0 ${r} L ${-r} 0 Z`;
  page.drawSvgPath(dPath, {
    x: cx,
    y: cy,
    color: solid ? c : C.surface,
    borderColor: solid ? undefined : c,
    borderWidth: solid ? 0 : 1.1,
    borderDashArray: !solid && locked ? [2, 1.5] : undefined
  });

  if (!solid && readiness > 0) {
    const frac = Math.max(0, Math.min(100, readiness)) / 100;
    const fillH = frac * size;
    page.pushOperators(pushGraphicsState(), rectangle(cx - r, cy - r, size, fillH), clip(), endPath());
    page.drawSvgPath(dPath, { x: cx, y: cy, color: c, opacity: 0.32 });
    page.pushOperators(popGraphicsState());
  }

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
function drawOpeningDiamond(page: PDFPage, cx: number, cy: number, hollow = false, r = 4.2): void {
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
    const rs = pPlan.rowScale;
    const textScale = clamp(rs, 0.72, 1.22);

    // 1. Page header (wall-poster style)
    page.drawRectangle({ x: MARGIN_X, y: topY - 2.5, width: CONTENT_W, height: 2.5, color: C.brandRed });

    const titleText = "EXHIBITIONS ROADMAP";
    page.drawText(titleText, { x: MARGIN_X, y: topY - 17, size: 13, font: bold, color: C.ink });

    const rightMeta = pdfText(totalPages > 1 ? `Issued ${fmtDay(plan.today)}   \u00B7   Page ${pPlan.index + 1} of ${totalPages}` : `Issued ${fmtDay(plan.today)}`);
    const rmW = regular.widthOfTextAtSize(rightMeta, 8.5);
    page.drawText(rightMeta, { x: MARGIN_X + CONTENT_W - rmW, y: topY - 16, size: 8.5, font: regular, color: C.muted });

    if (plan.filterSummary) {
      const titleW = bold.widthOfTextAtSize(titleText, 13);
      const sub = fitText(`  \u00B7  ${plan.filterSummary}`, regular, 9.5, CONTENT_W - titleW - rmW - 20);
      if (sub) page.drawText(sub, { x: MARGIN_X + titleW, y: topY - 16.5, size: 9.5, font: regular, color: C.ink2 });
    }

    const projSummary = `${plan.projectCount} ${plan.projectCount === 1 ? "project" : "projects"}${plan.atRiskCount > 0 ? ` (${plan.atRiskCount} at risk)` : ""}`;
    const summaryText = `${fmtDay(plan.scale.start)} \u2013 ${fmtDay(plan.scale.end)}   \u00B7   ${projSummary}   \u00B7   Sorted by ${plan.sortLabel}`;
    const summaryLine = fitText(summaryText, regular, 8, CONTENT_W);
    if (summaryLine) {
      page.drawText(summaryLine, {
        x: MARGIN_X,
        y: topY - 30,
        size: 8,
        font: regular,
        color: C.muted
      });
    }

    // 2. Table & Axis Header
    const headTop = topY - HEADER_H;
    const headBottom = headTop - plan.axisHeight;

    page.drawRectangle({ x: MARGIN_X, y: headBottom, width: CONTENT_W, height: plan.axisHeight, color: C.head });
    page.drawRectangle({ x: MARGIN_X, y: headBottom, width: CONTENT_W, height: plan.axisHeight, borderColor: C.line, borderWidth: 0.7 });

    const colLabelY = headBottom + 6;
    page.drawText("Project", { x: MARGIN_X + 7, y: colLabelY, size: 8, font: bold, color: C.ink2 });
    page.drawText("Opening", { x: MARGIN_X + COL_PROJ + 5, y: colLabelY, size: 8, font: bold, color: C.ink2 });
    page.drawText("Status", { x: MARGIN_X + COL_PROJ + COL_OPEN + 5, y: colLabelY, size: 8, font: bold, color: C.ink2 });

    page.drawLine({ start: { x: MARGIN_X + COL_PROJ, y: headBottom }, end: { x: MARGIN_X + COL_PROJ, y: headTop }, color: C.lineSoft, thickness: 0.5 });
    page.drawLine({ start: { x: MARGIN_X + COL_PROJ + COL_OPEN, y: headBottom }, end: { x: MARGIN_X + COL_PROJ + COL_OPEN, y: headTop }, color: C.lineSoft, thickness: 0.5 });
    page.drawLine({ start: { x: chartX0, y: headBottom }, end: { x: chartX0, y: headTop }, color: C.line, thickness: 0.8 });

    const todayInView = todayX >= 0 && todayX <= CHART_W;
    const todayFw = 24;
    const todayFx = todayInView ? clamp(chartX0 + todayX - todayFw / 2, chartX0 + 1, chartX0 + CHART_W - todayFw - 1) : -999;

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
          if (isLast && todayInView && lx < todayFx + todayFw + 2 && lx + lw > todayFx - 2) continue;
          page.drawText(label, {
            x: lx,
            y: rowBot + (isLast ? 3.2 : 3.5),
            size,
            font,
            color: isFiscal ? C.ink : C.muted
          });
        }
      }
    }
    for (const kd of plan.keyDates) {
      const { head } = drawKeyDateColors(kd.keyDate.type);
      page.drawRectangle({ x: chartX0 + kd.x, y: headBottom, width: Math.max(1.5, kd.width), height: 2.5, color: head });
    }
    if (todayInView) {
      const tx = chartX0 + todayX;
      page.drawLine({ start: { x: tx, y: headBottom }, end: { x: tx, y: headTop }, color: C.blue, thickness: 1 });
      drawRoundedRect(page, todayFx, headBottom + 1.5, todayFw, 10, 2.5, { color: C.blue, borderColor: C.surface, borderWidth: 0.9 });
      page.drawText("Today", { x: todayFx + 3.2, y: headBottom + 4, size: 6.5, font: bold, color: C.surface });
    }
    page.pushOperators(popGraphicsState());

    // 3. Body grid + rows (key dates render as subtle vertical coloured bands down the chart)
    const multiYear = plan.scale.start.slice(0, 4) !== plan.scale.end.slice(0, 4);
    const bodyTop = headBottom;
    const rowH = (r: Row) => BASE_ROW_H[r.kind] * rs;
    const bodyHeight = pPlan.rows.reduce((sum, r) => sum + rowH(r), 0);
    const bodyBottom = bodyTop - bodyHeight;

    if (pPlan.rows.length > 0) {
      page.drawRectangle({ x: MARGIN_X, y: bodyBottom, width: CONTENT_W, height: bodyHeight, color: C.surface });

      // Subtle alternating row tint across project rows (painted beneath gridlines and key-date bands)
      let stripeY = bodyTop;
      let projStripeIdx = 0;
      for (const row of pPlan.rows) {
        const rh = rowH(row);
        const rowBot = stripeY - rh;
        if (row.kind === "location") {
          projStripeIdx = 0;
        } else if (row.kind === "project") {
          if (projStripeIdx % 2 === 1) {
            page.drawRectangle({ x: MARGIN_X, y: rowBot, width: CONTENT_W, height: rh, color: C.stripe });
          }
          projStripeIdx++;
        }
        stripeY = rowBot;
      }

      page.pushOperators(pushGraphicsState(), rectangle(chartX0, bodyBottom, CHART_W, bodyHeight), clip(), endPath());
      for (const kd of plan.keyDates) {
        const { band } = drawKeyDateColors(kd.keyDate.type);
        page.drawRectangle({ x: chartX0 + kd.x, y: bodyBottom, width: Math.max(1.5, kd.width), height: bodyHeight, color: band, opacity: 0.5 });
      }
      for (const line of plan.axis.lines) {
        const lx = chartX0 + line.x;
        const strong = line.kind === "fiscal" || line.kind === "year";
        page.drawLine({
          start: { x: lx, y: bodyBottom },
          end: { x: lx, y: bodyTop },
          color: strong ? C.line : C.lineSoft,
          thickness: line.kind === "fiscal" ? 0.85 : line.kind === "year" ? 0.7 : 0.45,
          dashArray: line.kind === "minor" ? [2, 2] : undefined
        });
      }
      if (todayInView) {
        page.drawLine({ start: { x: chartX0 + todayX, y: bodyBottom }, end: { x: chartX0 + todayX, y: bodyTop }, color: C.blue, thickness: 0.9, opacity: 0.85 });
      }
      page.pushOperators(popGraphicsState());

      let cursorY = bodyTop;
      let prevPhaseInfo: { projectId: string; plan: PhasePlan; gateX: number; barY: number } | undefined;
      for (let ri = 0; ri < pPlan.rows.length; ri++) {
        const row = pPlan.rows[ri];
        const rh = rowH(row);
        const rowBot = cursorY - rh;
        const cy = rowBot + rh / 2;

        if (row.kind === "location") {
          prevPhaseInfo = undefined;
          page.drawRectangle({ x: MARGIN_X, y: rowBot, width: CONTENT_W, height: rh, color: C.band });
          const locSize = clamp(8 * textScale, 6.6, 9.6);
          const locText = fitText(row.location.name, bold, locSize, OUTLINE_W - 14);
          if (locText) page.drawText(locText, { x: MARGIN_X + 7, y: cy - locSize * 0.34, size: locSize, font: bold, color: C.ink });
        } else {
          page.drawLine({ start: { x: MARGIN_X, y: rowBot }, end: { x: MARGIN_X + CONTENT_W, y: rowBot }, color: C.lineSoft, thickness: 0.45 });
          page.drawLine({ start: { x: MARGIN_X + COL_PROJ, y: rowBot }, end: { x: MARGIN_X + COL_PROJ, y: cursorY }, color: C.lineSoft, thickness: 0.45 });
          page.drawLine({ start: { x: MARGIN_X + COL_PROJ + COL_OPEN, y: rowBot }, end: { x: MARGIN_X + COL_PROJ + COL_OPEN, y: cursorY }, color: C.lineSoft, thickness: 0.45 });

          if (row.kind === "project") {
            prevPhaseInfo = undefined;
            const p = row.programme;
            const pr = p.project;
            const unconfirmed = pr.status === RecordStatus.Unconfirmed;
            if (unconfirmed) {
              page.drawRectangle({ x: MARGIN_X, y: rowBot, width: CONTENT_W, height: rh, color: C.canvas });
              page.drawRectangle({ x: MARGIN_X, y: rowBot, width: 2.5, height: rh, color: C.line });
            }
            const gal = splitGalleryName(row.gallery.name).gallery;
            const st = projectStatusBadge(pr.status);

            const nameSize = clamp(7.8 * textScale, 6.4, 9.5);
            const subSize = clamp(6.6 * textScale, 5.5, 7.8);
            const nameMaxW = COL_PROJ - 12;
            const nameText = fitText(pr.name, bold, nameSize, nameMaxW);
            const textBlockOffset = clamp(rh * 0.17, 3.2, 6.2);
            if (nameText) page.drawText(nameText, { x: MARGIN_X + 7, y: cy + textBlockOffset - nameSize * 0.15, size: nameSize, font: bold, color: unconfirmed ? C.ink2 : C.ink });
            const galText = fitText(gal, regular, subSize, COL_PROJ - 12);
            if (galText) page.drawText(galText, { x: MARGIN_X + 7, y: cy - textBlockOffset - subSize * 0.45, size: subSize, font: regular, color: C.muted });

            const openSize = clamp(7 * textScale, 5.8, 8.2);
            if (pr.opening) {
              const openStr = pdfText(fmtPdfDay(pr.opening, multiYear));
              page.drawText(openStr, { x: MARGIN_X + COL_PROJ + 5, y: cy - openSize * 0.34, size: openSize, font: regular, color: unconfirmed ? C.ink2 : C.runInk });
            } else {
              page.drawText("\u2014", { x: MARGIN_X + COL_PROJ + 5, y: cy - openSize * 0.34, size: openSize, font: regular, color: C.muted });
            }
            drawPill(page, MARGIN_X + COL_PROJ + COL_OPEN + 4, cy, st.label, st.tone, st.tone === "bad" ? bold : regular, COL_STAT - 8, textScale, unconfirmed, true);

            if (!row.expanded) {
              page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
              drawProjectLane(page, p, plan.scale, chartX0, rowBot, rh, textScale, multiYear, plan.today, regular, bold);
              page.pushOperators(popGraphicsState());
            }
          } else if (row.kind === "phaseGroup") {
            const st = phaseGroupStatusBadge(row.plans);
            const sz = clamp(7 * textScale, 5.8, 8.2);
            const lbl = fitText(row.label, bold, sz, COL_PROJ - 20);
            if (lbl) page.drawText(lbl, { x: MARGIN_X + 14, y: cy - sz * 0.34, size: sz, font: bold, color: C.ink2 });
            const ends = row.plans.map((pl) => pl.forecastEnd).filter((d): d is ISODay => !!d).sort();
            if (ends.length) {
              page.drawText(pdfText(fmtPdfDay(ends[ends.length - 1], multiYear)), { x: MARGIN_X + COL_PROJ + 5, y: cy - sz * 0.34, size: sz * 0.94, font: regular, color: C.muted });
            }
            drawPill(page, MARGIN_X + COL_PROJ + COL_OPEN + 4, cy, st.label, st.tone, st.tone === "bad" ? bold : regular, COL_STAT - 8, textScale, false, true);

            const starts = row.plans.map((pl) => pl.forecastStart).filter((d): d is ISODay => !!d).sort();
            const barEnds = row.plans.map((pl) => barEnd(pl)).filter((d): d is ISODay => !!d).sort();
            if (starts.length && barEnds.length) {
              const x1 = chartX0 + plan.scale.x(starts[0]);
              const x2 = chartX0 + plan.scale.x(barEnds[barEnds.length - 1]);
              const bw = Math.max(4, x2 - x1);
              const { solid } = phaseColors(row.phaseType);
              page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
              drawRoundedRect(page, x1, cy - 1.5, bw, 3, 1.5, { color: solid, opacity: 0.48 });
              // Bracket end ticks matching .gp-phasegroup-bar::before / ::after
              page.drawRectangle({ x: x1, y: cy - 4.5, width: 1.5, height: 6, color: solid, opacity: 0.65 });
              page.drawRectangle({ x: x1 + bw - 1.5, y: cy - 4.5, width: 1.5, height: 6, color: solid, opacity: 0.65 });
              page.pushOperators(popGraphicsState());
            }
          } else if (row.kind === "phase") {
            const pl = row.plan;
            const st = phaseStatusBadge(pl);
            const sz = clamp(7.2 * textScale, 5.8, 8.4);
            const lbl = fitText(pl.phase.name, regular, sz, COL_PROJ - 22);
            if (lbl) page.drawText(lbl, { x: MARGIN_X + 16, y: cy - sz * 0.34, size: sz, font: regular, color: pl.locked ? C.muted : C.ink });
            if (pl.forecastEnd) {
              page.drawText(pdfText(fmtPdfDay(pl.forecastEnd, multiYear)), { x: MARGIN_X + COL_PROJ + 5, y: cy - sz * 0.34, size: sz * 0.92, font: regular, color: C.muted });
            }
            drawPill(page, MARGIN_X + COL_PROJ + COL_OPEN + 4, cy, st.label, st.tone, st.tone === "bad" ? bold : regular, COL_STAT - 8, textScale, false, true);

            // Dashed L-shaped dependency connector from previous phase's gate (matches .gp-link in styles.css)
            const curBarY = rowBot + rh * 0.34;
            if (prevPhaseInfo && prevPhaseInfo.projectId === row.programme.project.id && pl.forecastStart) {
              const linkAcrossRun = gateUnlocks(prevPhaseInfo.plan, row.programme)?.kind === "opening";
              const targetX = chartX0 + plan.scale.x(pl.forecastStart);
              if (!linkAcrossRun && targetX > prevPhaseInfo.gateX + 3) {
                page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, bodyTop - rowBot), clip(), endPath());
                const lc = pl.locked ? C.muted : C.link;
                const gxPrev = prevPhaseInfo.gateX;
                const gyPrev = prevPhaseInfo.barY - 4;
                page.drawLine({ start: { x: gxPrev, y: gyPrev }, end: { x: gxPrev, y: curBarY }, color: lc, thickness: 0.9, dashArray: [2.2, 1.8] });
                page.drawLine({ start: { x: gxPrev, y: curBarY }, end: { x: targetX - 3, y: curBarY }, color: lc, thickness: 0.9, dashArray: [2.2, 1.8] });
                // Tiny right-pointing arrowhead at targetX
                page.drawSvgPath("M -3.5 -2.2 L 0 0 L -3.5 2.2 Z", { x: targetX, y: curBarY, color: lc });
                page.pushOperators(popGraphicsState());
              }
            }

            page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
            drawPhaseBar(page, pl, plan.scale, chartX0, rowBot, rh, textScale, regular, bold);
            page.pushOperators(popGraphicsState());

            if (pl.gateForecast) {
              prevPhaseInfo = { projectId: row.programme.project.id, plan: pl, gateX: chartX0 + plan.scale.x(pl.gateForecast), barY: curBarY };
            } else {
              prevPhaseInfo = undefined;
            }
          } else if (row.kind === "run") {
            prevPhaseInfo = undefined;
            const pr = row.programme.project;
            const unconfirmed = pr.status === RecordStatus.Unconfirmed;
            const closed = !!pr.closing && pr.closing >= pr.opening!;
            const runStatus =
              plan.today >= pr.opening! && (!closed || plan.today <= pr.closing!) ? { label: "Open", tone: "run" as StatusTone }
              : closed && plan.today > pr.closing! ? { label: "Closed", tone: "neutral" as StatusTone }
              : { label: "Scheduled", tone: "neutral" as StatusTone };
            const sz = clamp(7.2 * textScale, 5.8, 8.4);
            page.drawText("Public run", { x: MARGIN_X + 16, y: cy - sz * 0.34, size: sz, font: bold, color: C.runInk });
            page.drawText(pdfText(fmtPdfDay(pr.opening!, multiYear)), { x: MARGIN_X + COL_PROJ + 5, y: cy - sz * 0.34, size: sz * 0.94, font: regular, color: C.runInk });
            drawPill(page, MARGIN_X + COL_PROJ + COL_OPEN + 4, cy, runStatus.label, runStatus.tone, regular, COL_STAT - 8, textScale, false, true);

            page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
            const endDay = runEnd(pr.opening!, pr.closing);
            const x1 = chartX0 + plan.scale.x(pr.opening!);
            const x2 = chartX0 + plan.scale.x(endDay);
            const showEdgeTags = rh >= 24;
            const barH = showEdgeTags ? clamp(rh - 13, 8.5, 14) : clamp(11.5 * rs, 8, 14.5);
            const barY = showEdgeTags ? rowBot + 2.5 : cy - barH / 2;
            const bw = Math.max(4, x2 - x1);
            drawRoundedRect(page, x1, barY, bw, barH, 3.2, {
              color: unconfirmed ? C.runVeil : C.run,
              borderColor: unconfirmed ? C.run : undefined,
              borderWidth: unconfirmed ? 0.85 : 0,
              borderDashArray: unconfirmed ? [3, 2] : undefined
            });

            const gap = openingGap(row.programme);
            let labelX = x1 + 5;
            if (gap.days > 0 && gap.ready) {
              const gx2 = Math.min(chartX0 + plan.scale.x(gap.ready), x2);
              const gw = Math.max(4, gx2 - x1);
              drawRoundedRect(page, x1, barY, gw, barH, 3.2, { color: C.surface });
              drawHatch(page, x1, barY, gw, barH, C.bad, 4, 0.75, 0.55);
              drawRoundedRect(page, x1, barY, gw, barH, 3.2, { borderColor: C.bad, borderWidth: 1.0 });
              labelX = gx2 + 5;
            }
            const { full: runFull, compact: runCompact } = fmtPdfRunRange(pr.opening!, pr.closing, multiYear);
            const lblSz = clamp(6.4 * textScale, 5.4, 7.6);
            const visLeft = Math.max(labelX, chartX0 + 5);
            const visRight = Math.min(x2, chartX0 + CHART_W) - 4;
            const availRunW = visRight - visLeft;
            const fitted = bold.widthOfTextAtSize(runFull, lblSz) <= availRunW ? runFull
              : bold.widthOfTextAtSize(runCompact, lblSz) <= availRunW ? runCompact
              : fitText(runCompact, bold, lblSz, availRunW);
            if (fitted) page.drawText(fitted, { x: visLeft, y: barY + barH / 2 - lblSz * 0.34, size: lblSz, font: bold, color: unconfirmed ? C.runInk : C.surface });

            // OPEN / CLOSE edge callouts above run bar only when strict vertical + horizontal clearance holds
            if (showEdgeTags) {
              const tagY = barY + barH + 1.5;
              const rowTop = rowBot + rh;
              const tagTrack = new BandTrack();
              drawRunEdgeTag(page, x1, tagY, pdfText(`OPEN ${fmtPdfDay(pr.opening!, multiYear).toUpperCase()}`), bold, chartX0 + 2, chartX0 + CHART_W - 2, rowTop, tagTrack);
              if (closed) {
                drawRunEdgeTag(page, x2, tagY, pdfText(`CLOSE ${fmtPdfDay(pr.closing!, multiYear).toUpperCase()}`), bold, chartX0 + 2, chartX0 + CHART_W - 2, rowTop, tagTrack);
              }
            }
            page.pushOperators(popGraphicsState());
          } else if (row.kind === "milestone") {
            prevPhaseInfo = undefined;
            const pr = row.programme.project;
            const sz = clamp(7.2 * textScale, 5.8, 8.4);
            page.drawText("Opening", { x: MARGIN_X + 16, y: cy - sz * 0.34, size: sz, font: regular, color: C.runInk });
            page.drawText(pdfText(fmtPdfDay(pr.opening!, multiYear)), { x: MARGIN_X + COL_PROJ + 5, y: cy - sz * 0.34, size: sz * 0.94, font: regular, color: C.runInk });
            page.drawText("Permanent", { x: MARGIN_X + COL_PROJ + COL_OPEN + 5, y: cy - sz * 0.34, size: sz * 0.9, font: regular, color: C.muted });

            page.pushOperators(pushGraphicsState(), rectangle(chartX0, rowBot, CHART_W, rh), clip(), endPath());
            drawOpeningDiamond(page, chartX0 + plan.scale.x(pr.opening!), cy, false, clamp(4.2 * textScale, 3.2, 5.2));
            page.pushOperators(popGraphicsState());
          }
        }
        cursorY = rowBot;
      }

      page.drawRectangle({ x: MARGIN_X, y: bodyBottom, width: CONTENT_W, height: bodyHeight, borderColor: C.line, borderWidth: 0.7 });
      page.drawLine({ start: { x: chartX0, y: bodyBottom }, end: { x: chartX0, y: bodyTop }, color: C.line, thickness: 0.8 });
    } else if (pPlan.index === 0) {
      const emptyH = 44;
      page.drawRectangle({ x: MARGIN_X, y: bodyTop - emptyH, width: CONTENT_W, height: emptyH, color: C.surface, borderColor: C.line, borderWidth: 0.7 });
      page.drawText("No projects match the current filter.", { x: MARGIN_X + 16, y: bodyTop - 26, size: 9, font: regular, color: C.muted });
    }

    // 4. Print Legend Footer (self-explanatory on real paper without hover tooltips)
    drawPrintLegend(page, regular, bold, plan.showKeyDates && plan.keyDates.length > 0);
  }

  return doc.save();
}

/** Compact single-line print legend anchored in the bottom margin. */
function drawPrintLegend(page: PDFPage, regular: PDFFont, bold: PDFFont, hasKeyDates: boolean): void {
  const yBase = MARGIN_BOTTOM;
  const lineY = yBase + FOOTER_H - 2;
  page.drawLine({ start: { x: MARGIN_X, y: lineY }, end: { x: MARGIN_X + CONTENT_W, y: lineY }, color: C.lineSoft, thickness: 0.5 });

  const cy = yBase + 5;
  const sz = 6.5;
  const textY = cy - sz * 0.34;
  let x = MARGIN_X;

  const drawLabel = (txt: string, font = regular, color: RGB = C.muted) => {
    page.drawText(txt, { x, y: textY, size: sz, font, color });
    x += font.widthOfTextAtSize(txt, sz);
  };
  const drawSwatch = (color: RGB, label: string, hatched = false) => {
    const w = 9, h = 5.5, sy = cy - h / 2;
    if (hatched) {
      drawRoundedRect(page, x, sy, w, h, 1.5, { color: C.surface });
      drawHatch(page, x, sy, w, h, color, 2.5, 0.5, 0.45);
      drawRoundedRect(page, x, sy, w, h, 1.5, { borderColor: color, borderWidth: 0.6 });
    } else {
      drawRoundedRect(page, x, sy, w, h, 1.5, { color });
    }
    x += w + 3;
    drawLabel(label);
    x += 10;
  };

  drawLabel("LEGEND", bold, C.ink2);
  x += 10;
  drawSwatch(C.phaseContent, "Content");
  drawSwatch(C.phaseDesign, "Design");
  drawSwatch(C.phaseBuild, "Build");
  drawSwatch(C.phaseOther, "Other");
  drawSwatch(C.phaseContentEdge, "Locked", true);
  drawSwatch(C.run, "Public run");

  // Gate diamond samples
  drawGateMark(page, x + 3.5, cy, "upcoming", 0, 7, false);
  x += 10;
  drawLabel("Gate");
  x += 10;

  drawGateMark(page, x + 3.5, cy, "passed", 100, 7, false);
  x += 10;
  drawLabel("Passed");
  x += 10;

  drawGateMark(page, x + 3.5, cy, "failed", 0, 7, false);
  x += 10;
  drawLabel("Hold / Overdue");
  x += 10;

  // Today line sample
  page.drawLine({ start: { x: x + 1, y: cy - 3.5 }, end: { x: x + 1, y: cy + 3.5 }, color: C.blue, thickness: 1.1 });
  x += 5;
  drawLabel("Today");

  if (hasKeyDates) {
    x += 10;
    drawRoundedRect(page, x, cy - 3, 7, 6, 1, { color: C.kdHoliday, borderColor: C.kdHolidayHead, borderWidth: 0.5 });
    x += 10;
    drawLabel("Key dates");
  }
}

/** Draw a collapsed project's summary lane (phase segments, gate diamonds, milestones, public run / opening). */
function drawProjectLane(
  page: PDFPage, p: Programme, scale: Scale, chartX0: number, rowBot: number, rh: number,
  textScale: number, multiYear: boolean, today: ISODay, regular: PDFFont, bold: PDFFont
): void {
  const pr = p.project;
  const unconfirmed = pr.status === RecordStatus.Unconfirmed;
  const permanent = pr.type === ProjectType.Permanent;
  const rowTop = rowBot + rh;
  const laneY = rowBot + rh * 0.38;
  // Match the real app: slender rounded phase segments (7px) vs taller solid violet public run bar (19px).
  const segH = clamp(7.2 * (rh / BASE_ROW_H.project), 5.5, 9.5);
  const runH = clamp(12.5 * (rh / BASE_ROW_H.project), 9.5, 16.5);
  const diaR = clamp(4.2 * textScale, 3.2, 5.2);
  const runSz = clamp(6.4 * textScale, 5.2, 7.8);
  const aboveTrack = new BandTrack();

  for (const pl of p.phases) {
    const end = barEnd(pl);
    if (!pl.forecastStart || !end) continue;
    const x1 = chartX0 + scale.x(pl.forecastStart);
    const x2 = chartX0 + scale.x(end);
    const w = Math.max(2.5, x2 - x1);
    const { solid, pale, edge, ring } = phaseColors(pl.phase.type);
    const done = !!pl.assessment?.open;
    const late = !done && !pl.locked && (pl.slip > 0 || pl.phase.status === RecordStatus.AtRisk);
    const by = laneY - segH / 2;
    const segR = segH / 2;

    if (pl.locked) {
      drawRoundedRect(page, x1, by, w, segH, segR, { color: C.surface });
      drawHatch(page, x1, by, w, segH, solid, 4, 0.6, 0.35);
      drawRoundedRect(page, x1, by, w, segH, segR, { borderColor: edge, borderWidth: 0.7 });
    } else if (done) {
      drawRoundedRect(page, x1, by, w, segH, segR, { color: pale, borderColor: edge, borderWidth: 0.6, opacity: unconfirmed ? 0.65 : 1 });
    } else {
      drawRoundedRect(page, x1, by, w, segH, segR, {
        color: unconfirmed ? pale : solid,
        borderColor: late ? C.bad : unconfirmed ? solid : ring,
        borderWidth: late ? 1.15 : unconfirmed ? 0.7 : ring ? 0.6 : 0,
        borderDashArray: unconfirmed ? [2.5, 1.5] : undefined
      });
    }

    if (isHeld(pl)) {
      const ox1 = chartX0 + scale.x(gateMarkDay(pl)!);
      const ox2 = chartX0 + scale.x(pl.gateForecast!);
      if (ox2 > ox1) {
        page.drawLine({ start: { x: ox1, y: laneY }, end: { x: ox2, y: laneY }, color: C.bad, thickness: 1.6 });
        // Overrun end-cap tick matching .gp-overrun::after
        page.drawLine({ start: { x: ox2, y: laneY - 3 }, end: { x: ox2, y: laneY + 3 }, color: C.bad, thickness: 1.4 });
      }
    }
  }

  const runEndDay = pr.opening && !permanent ? runEnd(pr.opening, pr.closing) : undefined;
  let outsideRunLabel: { x: number; text: string } | undefined;
  if (pr.opening && runEndDay) {
    const rx1 = chartX0 + scale.x(pr.opening);
    const rx2 = chartX0 + scale.x(runEndDay);
    const rw = Math.max(4, rx2 - rx1);
    const by = laneY - runH / 2;
    drawRoundedRect(page, rx1, by, rw, runH, 3.5, {
      color: unconfirmed ? C.runVeil : C.run,
      borderColor: unconfirmed ? C.run : undefined,
      borderWidth: unconfirmed ? 0.85 : 0,
      borderDashArray: unconfirmed ? [3, 2] : undefined
    });

    const gap = openingGap(p);
    let textStart = rx1 + diaR + 4;
    if (gap.days > 0 && gap.ready) {
      const gx2 = Math.min(chartX0 + scale.x(gap.ready), rx2);
      const gw = Math.max(4, gx2 - rx1);
      drawRoundedRect(page, rx1, by, gw, runH, 3.5, { color: C.surface });
      drawHatch(page, rx1, by, gw, runH, C.bad, 3.5, 0.7, 0.55);
      drawRoundedRect(page, rx1, by, gw, runH, 3.5, { borderColor: C.bad, borderWidth: 1.0 });
      textStart = Math.max(textStart, gx2 + 4);
    }
    const hasCloseDia = !!(pr.closing && pr.closing >= pr.opening);
    const rightPad = hasCloseDia ? diaR + 4 : 5;
    const visStart = Math.max(textStart, chartX0 + 5);
    const visEnd = Math.min(rx2 - rightPad, chartX0 + CHART_W - 4);
    const availW = visEnd - visStart;
    const runTextColor = unconfirmed ? C.runInk : C.surface;
    const { full, compact } = fmtPdfRunRange(pr.opening, pr.closing, multiYear);
    if (bold.widthOfTextAtSize(full, runSz) <= availW) {
      page.drawText(full, { x: visStart, y: laneY - runSz * 0.34, size: runSz, font: bold, color: runTextColor });
    } else if (bold.widthOfTextAtSize(compact, runSz) <= availW) {
      page.drawText(compact, { x: visStart, y: laneY - runSz * 0.34, size: runSz, font: bold, color: runTextColor });
    } else {
      outsideRunLabel = { x: rx2 + rightPad, text: compact };
    }
  }

  const laneMs = p.phases
    .flatMap((pl) => pl.milestones.filter((m) => m.forecast).map((m) => ({ ...m, x: scale.x(m.forecast!) })))
    .sort((a, b) => a.x - b.x);
  for (const m of laneMs) {
    const mx = chartX0 + m.x;
    page.drawCircle({ x: mx, y: laneY, size: 2.3, color: m.done ? C.surface : C.ink2, borderColor: C.surface, borderWidth: 0.8 });
    if (m.done) page.drawCircle({ x: mx, y: laneY, size: 2, color: C.surface, borderColor: C.muted, borderWidth: 0.7 });
  }

  // Gate diamonds + current gate callout above the lane (registered in aboveTrack first so nothing collides with it)
  const gateSz = clamp(9.5 * textScale, 7.5, 11.5);
  for (const pl of p.phases) {
    const day = pl.gate ? gateMarkDay(pl) : undefined;
    if (!pl.gate || !pl.assessment || !day) continue;
    const gx = chartX0 + scale.x(day);
    drawGateMark(page, gx, laneY, pl.assessment.state, pl.assessment.readiness, gateSz, pl.locked);
    if (pl === p.currentGate && gx >= chartX0 - 1 && gx <= chartX0 + CHART_W + 1) {
      const a = pl.assessment;
      const detail = a.state === "passed" ? "" : a.open ? (a.state === "conditional" ? "Cond." : a.state === "hold" ? "Hold" : "Sent back")
        : a.total ? `${a.met + a.waived}/${a.total}` : `${a.readiness}%`;
      const showGateYear = multiYear && day.slice(0, 4) !== today.slice(0, 4);
      const callout = pdfText([detail, fmtPdfDay(day, showGateYear)].filter(Boolean).join(" \u00B7 "));
      if (callout) {
        const cSz = clamp(6.2 * textScale, 5.2, 7.4);
        const calloutY = laneY + Math.max(segH, runH) / 2 + 2.5;
        if (calloutY + cSz <= rowTop - 1.5) {
          const cw = bold.widthOfTextAtSize(callout, cSz);
          const cx = clamp(gx + gateSz * 0.5 + 2, chartX0 + 2, chartX0 + CHART_W - cw - 2);
          if (aboveTrack.tryPlace(cx, cx + cw, 4)) {
            page.drawText(callout, { x: cx, y: calloutY, size: cSz, font: bold, color: gateToneColor(a.state) });
          }
        }
      }
    }
  }

  if (pr.opening) drawOpeningDiamond(page, chartX0 + scale.x(pr.opening), laneY, false, diaR);
  if (pr.closing && !permanent && pr.closing >= pr.opening!) {
    drawOpeningDiamond(page, chartX0 + scale.x(pr.closing), laneY, true, diaR);
  }

  // Right-of-bar compact label for short public runs, or "Open ..." callout for permanent exhibitions
  if (outsideRunLabel) {
    const fitted = fitText(outsideRunLabel.text, bold, runSz, chartX0 + CHART_W - outsideRunLabel.x - 2);
    if (fitted) page.drawText(fitted, { x: outsideRunLabel.x, y: laneY - runSz * 0.34, size: runSz, font: bold, color: C.runInk });
  } else if (permanent && pr.opening) {
    const ox = chartX0 + scale.x(pr.opening);
    const labelX = ox + diaR + 4;
    const permText = pdfText(`Open ${fmtPdfDay(pr.opening, multiYear)}`);
    const fitted = fitText(permText, bold, runSz, chartX0 + CHART_W - labelX - 2);
    if (fitted) page.drawText(fitted, { x: labelX, y: laneY - runSz * 0.34, size: runSz, font: bold, color: C.runInk });
  }

  // Keep unused `regular` parameter referenced for potential milestone labels if needed later
  void regular;
}

/** Draw an expanded phase row's bar, slip ghost, overrun, milestones, and gate diamond. */
function drawPhaseBar(page: PDFPage, pl: PhasePlan, scale: Scale, chartX0: number, rowBot: number, rh: number, textScale: number, regular: PDFFont, bold: PDFFont): void {
  const end = barEnd(pl);
  if (!pl.forecastStart || !end) return;
  const barYCenter = rowBot + rh * 0.34;
  const barH = clamp(8.5 * (rh / BASE_ROW_H.phase), 6, 11.5);
  const by = barYCenter - barH / 2;

  const x1 = chartX0 + scale.x(pl.forecastStart);
  const x2 = chartX0 + scale.x(end);
  const w = Math.max(4, x2 - x1);

  if (pl.slip > 0 && pl.phase.start && pl.phase.end) {
    const px1 = chartX0 + scale.x(pl.phase.start);
    const px2 = chartX0 + scale.x(pl.phase.end);
    drawRoundedRect(page, px1, by, Math.max(3, px2 - px1), barH, 2.2, {
      color: C.subtle, borderColor: C.muted, borderWidth: 0.6, borderDashArray: [2, 1.5]
    });
  }

  const { solid, pale, edge, ring } = phaseColors(pl.phase.type);
  const done = !!pl.assessment?.open;
  const late = !done && !pl.locked && (pl.slip > 0 || pl.phase.status === RecordStatus.AtRisk);
  if (pl.locked) {
    drawRoundedRect(page, x1, by, w, barH, 2.6, { color: C.surface });
    drawHatch(page, x1, by, w, barH, solid, 4, 0.65, 0.35);
    drawRoundedRect(page, x1, by, w, barH, 2.6, { borderColor: edge, borderWidth: 0.75 });
  } else if (done) {
    drawRoundedRect(page, x1, by, w, barH, 2.6, { color: pale, borderColor: edge, borderWidth: 0.6 });
  } else {
    drawRoundedRect(page, x1, by, w, barH, 2.6, {
      color: solid,
      borderColor: late ? C.bad : ring,
      borderWidth: late ? 1.2 : ring ? 0.6 : 0
    });
  }

  // Internal bar label: only draw when the full label (or duration alone) fits cleanly without truncation, and skip on hatched locked bars.
  const dur = fmtDurationShort(pl.forecastStart, end);
  if (!pl.locked && pl.milestones.length === 0) {
    const inSz = clamp(5.8 * textScale, 5.2, 6.8);
    const fullLbl = pdfText(`${pl.phase.name} \u00B7 ${dur}`);
    const fullW = bold.widthOfTextAtSize(fullLbl, inSz);
    const durW = bold.widthOfTextAtSize(dur, inSz);
    const inCol = done || pl.phase.type === PhaseType.Implementation ? C.ink : C.surface;
    const visX1 = Math.max(x1, chartX0);
    const visX2 = Math.min(x2, chartX0 + CHART_W);
    const visW = visX2 - visX1;
    if (fullW <= visW - 10) {
      page.drawText(fullLbl, { x: visX1 + 4, y: barYCenter - inSz * 0.34, size: inSz, font: bold, color: inCol });
    } else if (durW <= visW - 8) {
      page.drawText(dur, { x: visX1 + (visW - durW) / 2, y: barYCenter - inSz * 0.34, size: inSz, font: bold, color: inCol });
    }
  }

  const held = isHeld(pl);
  const ox2 = held ? chartX0 + scale.x(pl.gateForecast!) : 0;
  if (held) {
    const ox1 = chartX0 + scale.x(gateMarkDay(pl)!);
    if (ox2 > ox1) {
      page.drawLine({ start: { x: ox1, y: barYCenter }, end: { x: ox2, y: barYCenter }, color: C.bad, thickness: 1.6 });
      // Overrun end-cap tick matching .gp-overrun::after
      page.drawLine({ start: { x: ox2, y: barYCenter - 3 }, end: { x: ox2, y: barYCenter + 3 }, color: C.bad, thickness: 1.4 });
    }
  }

  const gDay = pl.gate ? gateMarkDay(pl) : undefined;
  const gSz = clamp(10 * textScale, 7.6, 11.5);
  const gx = pl.gate && gDay ? chartX0 + scale.x(gDay) : undefined;
  const msTrack = new BandTrack();
  if (gx !== undefined) {
    msTrack.reserve(gx - gSz * 0.6 - 2, Math.max(gx + gSz * 0.6 + 26, ox2 + 2));
  }

  const rowTop = rowBot + rh;
  const msMarks = pl.milestones.filter((m) => m.forecast)
    .map((m) => ({ ...m, x: scale.x(m.forecast!) }))
    .sort((a, b) => a.x - b.x);
  const labels = milestoneLabels(msMarks.map((m) => ({ x: m.x, name: m.milestone.name, date: fmtDay(m.forecast!, true) })));
  const msSz = clamp(5.6 * textScale, 5.1, 6.5);
  const msY = by + barH + 1.4;
  const msFitsVertically = msY + msSz <= rowTop - 1;
  for (let i = 0; i < msMarks.length; i++) {
    const m = msMarks[i];
    const mx = chartX0 + m.x;
    page.drawCircle({ x: mx, y: barYCenter, size: 2.0, color: m.done ? C.surface : C.ink, borderColor: C.surface, borderWidth: 0.7 });
    if (m.done) page.drawCircle({ x: mx, y: barYCenter, size: 1.7, color: C.surface, borderColor: C.muted, borderWidth: 0.6 });
    const l = labels[i];
    if (l.name && msFitsVertically) {
      const txt = pdfText(l.date ? `${l.name} \u00B7 ${l.date}` : l.name);
      const tw = regular.widthOfTextAtSize(txt, msSz);
      const lx = l.align === "end" ? mx - tw - 2 : mx + 2;
      const inBounds = lx >= chartX0 + 2 && lx + tw <= chartX0 + CHART_W - 2;
      if (inBounds && msTrack.tryPlace(lx, lx + tw, 3)) {
        page.drawText(txt, { x: lx, y: msY, size: msSz, font: regular, color: m.done ? C.muted : C.ink2 });
      }
    }
  }

  if (pl.gate && pl.assessment && gDay && gx !== undefined && gx >= chartX0 - 1 && gx <= chartX0 + CHART_W + 1) {
    drawGateMark(page, gx, barYCenter, pl.assessment.state, pl.assessment.readiness, gSz, pl.locked);
    const gTxt = pdfText(fmtDay(gDay, true));
    const gTxtSz = clamp(6 * textScale, 5.2, 7);
    const gTw = bold.widthOfTextAtSize(gTxt, gTxtSz);
    const labelStart = held && ox2 > gx ? ox2 + 3 : gx + gSz * 0.6 + 2;
    const gLx = clamp(labelStart, chartX0 + 2, chartX0 + CHART_W - gTw - 2);
    page.drawText(gTxt, { x: gLx, y: barYCenter - gTxtSz * 0.34, size: gTxtSz, font: bold, color: gateToneColor(pl.assessment.state) });
  }
}

/** Convenience entry point: plan + render in one call. */
export async function buildRoadmapPdf(data: Portfolio, input: RoadmapPdfModelInput, opts: RoadmapPdfOptions): Promise<{ bytes: Uint8Array; plan: RoadmapPdfPlan; fileName: string }> {
  const plan = planRoadmapPdf(data, input, opts);
  const bytes = await renderRoadmapPdf(plan);
  return { bytes, plan, fileName: roadmapPdfFileName(data, input.filter, input.today) };
}
