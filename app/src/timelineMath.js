/* Timeline geometry ported 1:1 from pcf/GanttTimeline/timelineMath.ts (itself ported from
 * design/concept.html). Plain JS so the same file runs in the browser and in Node tests;
 * a parity test keeps it in sync with the TS original. */

export const DAY = 86400000;

export const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
];

/** @typedef {"quarters" | "months" | "weeks"} ZoomKind */

/** Pixels per day per zoom level; bands = [primary, secondary] header bands. */
export const LEVELS = {
  quarters: { dw: 2.6, bands: ["year", "quarter"] },
  months: { dw: 6, bands: ["quarter", "month"] },
  weeks: { dw: 16, bands: ["month", "week"] }
};

export const ROW_H = 40;
export const LANE_H = 56;
export const HEAD_H = 28;

/** "2026-03-02" or "2026-03-02T00:00:00Z" -> UTC ms, or undefined for empty. */
export function dt(iso) {
  if (!iso) return undefined;
  const p = iso.slice(0, 10).split("-");
  return Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

export function fmtD(iso) {
  const t = dt(iso);
  if (t === undefined) return "";
  const d = new Date(t);
  const s = MONTHS[d.getUTCMonth()] + " " + d.getUTCDate();
  return d.getUTCFullYear() === 2027 ? s + " '27" : s;
}

export function fmtFull(iso) {
  const t = dt(iso);
  if (t === undefined) return "";
  const d = new Date(t);
  return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear();
}

/** UTC ms -> x pixels. */
export function xOf(t, start, dw) {
  return ((t - start) / DAY) * dw;
}

/** start/end UTC ms (end exclusive) -> width pixels. */
export function widthOf(s, e, dw) {
  return ((e - s) / DAY) * dw;
}

/**
 * @typedef {{ label: string, x: number, w: number }} Cell
 */

/** Calendar cells (year/quarter/month/week) between start and end, like concept's unitCells(). */
export function unitCells(kind, start, end, dw) {
  const out = [];
  let t = start;
  while (t < end) {
    const d = new Date(t);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    let next;
    let label;
    if (kind === "year") {
      next = Date.UTC(y + 1, 0, 1);
      label = String(y);
    } else if (kind === "quarter") {
      const q = Math.floor(m / 3);
      next = Date.UTC(y, q * 3 + 3, 1);
      label = "Q" + (q + 1);
    } else if (kind === "month") {
      next = Date.UTC(y, m + 1, 1);
      label = MONTHS[m];
    } else {
      next = Math.min(t + 7 * DAY, end);
      label = MONTHS[m] + " " + d.getUTCDate();
    }
    const w = Math.min(next, end) - t;
    out.push({ label, x: ((t - start) / DAY) * dw, w: (w / DAY) * dw });
    t = next;
  }
  return out;
}

/** Pad [min, max] UTC ms out to whole month boundaries. */
export function snapRange(min, max) {
  const a = new Date(min);
  const b = new Date(max);
  return {
    start: Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1),
    end: Date.UTC(b.getUTCFullYear(), b.getUTCMonth() + 1, 1)
  };
}

/** Fallback window when no dated records exist: today -6m .. +9m. */
export function defaultRange(now) {
  const n = new Date(now);
  return {
    start: Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 6, 1),
    end: Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 9, 1)
  };
}
