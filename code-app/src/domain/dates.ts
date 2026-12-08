/** ISO-day arithmetic on UTC midnights. Working days are Monday–Friday minus configured non-working days. Pure. */
import { isNonWorkingKeyDate } from "./choices.ts";
import type { ISODay, KeyDate } from "./types.ts";

export type NonWorkingDays = ReadonlySet<ISODay>;
const MAX_NONWORKING_SPAN_DAYS = 400;

/** Expand Non-working day key dates into an inclusive set of ISO days (capped at 400 days per span). */
export function buildNonWorkingSet(keyDates: readonly KeyDate[]): NonWorkingDays {
  const out = new Set<ISODay>();
  for (const k of keyDates) {
    if (!isNonWorkingKeyDate(k) || !isISODay(k.start)) continue;
    const end = k.end && isISODay(k.end) && k.end >= k.start ? k.end : k.start;
    let d = k.start;
    for (let i = 0; i < MAX_NONWORKING_SPAN_DAYS && d <= end; i++) {
      out.add(d);
      d = addDays(d, 1);
    }
  }
  return out;
}

export const DAY_MS = 86_400_000;

export const toMs = (d: ISODay): number => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const fromMs = (ms: number): ISODay => new Date(ms).toISOString().slice(0, 10);
export const addDays = (d: ISODay, n: number): ISODay => fromMs(toMs(d) + n * DAY_MS);
/** Calendar days from a to b (b - a). */
/** The same day n calendar months later, clamped to the month's last day (Nov 30 + 3 → Feb 28). */
export function addMonths(d: ISODay, n: number): ISODay {
  const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n, day = +d.slice(8, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fromMs(Date.UTC(y, m, Math.min(day, last)));
}
/** A well-formed, real ISO day in 1900–2100 (a date field can hold "20270-02-05" or "0202-12-07" mid-typing). */
export const isISODay = (d: unknown): d is ISODay => {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const y = +d.slice(0, 4);
  return y >= 1900 && y <= 2100 && fromMs(toMsSafe(d)) === d;
};
const toMsSafe = (d: string): number => { const ms = toMs(d); return Number.isFinite(ms) ? ms : 0; };
export const daysBetween = (a: ISODay, b: ISODay): number => Math.round((toMs(b) - toMs(a)) / DAY_MS);
export const maxDay = (a: ISODay, b: ISODay): ISODay => (a >= b ? a : b);
export const minDay = (a: ISODay, b: ISODay): ISODay => (a <= b ? a : b);

/** Day of week on UTC midnights: 0 = Sunday … 6 = Saturday. */
export const dow = (d: ISODay): number => new Date(toMs(d)).getUTCDay();
const isWeekday = (d: ISODay): boolean => dow(d) !== 0 && dow(d) !== 6;
export const isWorkday = (d: ISODay, nonWorking?: NonWorkingDays): boolean =>
  isWeekday(d) && !(nonWorking?.has(d));

/** The day itself if it is a working day, else the next one. */
export function rollForward(d: ISODay, nonWorking?: NonWorkingDays): ISODay {
  let x = d;
  let skipped = 0;
  while (!isWorkday(x, nonWorking)) {
    if (++skipped > MAX_NONWORKING_SPAN_DAYS) {
      let fb = d;
      while (!isWeekday(fb)) fb = addDays(fb, 1);
      return fb;
    }
    x = addDays(x, 1);
  }
  return x;
}

/** n working days after d (n may be negative). */
export function addWorkdays(d: ISODay, n: number, nonWorking?: NonWorkingDays): ISODay {
  let x = d;
  const step = n < 0 ? -1 : 1;
  let skipped = 0;
  for (let left = Math.abs(n); left > 0;) {
    x = addDays(x, step);
    if (isWorkday(x, nonWorking)) {
      left--;
      skipped = 0;
    } else if (++skipped > MAX_NONWORKING_SPAN_DAYS) {
      return addWorkdays(d, n);
    }
  }
  return x;
}

/** The working day after d: when the next phase may start once d's gate has passed. */
export const nextWorkday = (d: ISODay, nonWorking?: NonWorkingDays): ISODay => addWorkdays(d, 1, nonWorking);

/** Working days from a to b, counting b but not a (0 when b <= a). */
export function workdaysBetween(a: ISODay, b: ISODay, nonWorking?: NonWorkingDays): number {
  if (b <= a) return 0;
  let n = 0;
  for (let x = addDays(a, 1); x <= b; x = addDays(x, 1)) if (isWorkday(x, nonWorking)) n++;
  return n;
}

/** Working days in [a, b] inclusive (0 when b < a or the range contains only weekend/non-working days). */
export function inclusiveWorkdays(a: ISODay, b: ISODay, nonWorking?: NonWorkingDays): number {
  if (b < a) return 0;
  return workdaysBetween(a, b, nonWorking) + (isWorkday(a, nonWorking) ? 1 : 0);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Nov 18, 2026" (en-CA style); "Nov 18" when `short`. */
export function fmtDay(d: ISODay | undefined, short = false): string {
  if (!d) return "—";
  const m = MONTHS[+d.slice(5, 7) - 1];
  const day = +d.slice(8, 10);
  return short ? `${m} ${day}` : `${m} ${day}, ${d.slice(0, 4)}`;
}
export const fmtRange = (a?: ISODay, b?: ISODay): string =>
  a && b && a.slice(0, 4) === b.slice(0, 4) ? `${fmtDay(a, true)} – ${fmtDay(b)}` : `${fmtDay(a)} – ${fmtDay(b)}`;

/** "in 5 days", "today", "3 days ago" / "overdue by 3 days". */
export function relDays(n: number, pastIsOverdue = true): string {
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n > 0) return `in ${n} days`;
  if (n === -1) return pastIsOverdue ? "overdue by 1 day" : "yesterday";
  return pastIsOverdue ? `overdue by ${-n} days` : `${-n} days ago`;
}

/** Today as an ISO day in the user's local calendar. */
export function todayISO(now = new Date()): ISODay {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/* ------------------------------------------------------------ fiscal year */

/** The museum's fiscal year runs April 1 – March 31: FY 2026-27 is 2026-04-01 → 2027-03-31; Q1 is April–June. */
export const FISCAL_START_MONTH = 4;
/** The calendar year a day's fiscal year starts in. */
export const fiscalYearOf = (d: ISODay): number => +d.slice(5, 7) >= FISCAL_START_MONTH ? +d.slice(0, 4) : +d.slice(0, 4) - 1;
/** "FY 2026-27", or "FY26/27" when short. */
export const fiscalLabel = (fy: number, short = false): string => {
  const yy = (n: number) => String(n % 100).padStart(2, "0");
  return short ? `FY${yy(fy)}/${yy(fy + 1)}` : `FY ${fy}-${yy(fy + 1)}`;
};
/** A fiscal year as recorded on a cost (the calendar year it starts), checked: a whole year this century. */
export const isFiscalYear = (fy: unknown): fy is number => Number.isInteger(fy) && (fy as number) >= 2000 && (fy as number) <= 2100;

/* ----------------------------------------------------- keyboard date steps */

export interface KeyboardStep {
  mode: "move" | "end";
  workdays: number;
}

/** Interpret a keyboard shortcut on a focused timeline mark:
 *  - Alt + ArrowLeft/ArrowRight: move by -1 / +1 workday
 *  - Shift + Alt + ArrowLeft/ArrowRight: move by -5 / +5 workdays (1 week)
 *  - Alt + [ / ] or Ctrl + Alt + ArrowLeft/ArrowRight: resize end date by ±1 workday (±5 with Shift) */
export function timelineKeyStep(e: { key: string; altKey: boolean; shiftKey?: boolean; ctrlKey?: boolean }): KeyboardStep | undefined {
  if (!e.altKey) return undefined;
  const mag = e.shiftKey ? 5 : 1;
  if (e.key === "[" || e.key === "{") return { mode: "end", workdays: -mag };
  if (e.key === "]" || e.key === "}") return { mode: "end", workdays: mag };
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const dir = e.key === "ArrowRight" ? 1 : -1;
    return { mode: e.ctrlKey ? "end" : "move", workdays: dir * mag };
  }
  return undefined;
}

/** Shift a date range by workdays (moving both start & end, or resizing end without inverting). */
export function stepWorkdayRange(start: ISODay, end: ISODay, step: KeyboardStep, nonWorking?: NonWorkingDays): { start: ISODay; end: ISODay } {
  if (step.mode === "move") return { start: addWorkdays(start, step.workdays, nonWorking), end: addWorkdays(end, step.workdays, nonWorking) };
  const nextEnd = addWorkdays(end, step.workdays, nonWorking);
  return { start, end: nextEnd < start ? start : nextEnd };
}
