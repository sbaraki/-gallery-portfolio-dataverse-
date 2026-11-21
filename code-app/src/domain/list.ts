/** Long lists stay readable as the portfolio grows: the same search, "show more" and finished-project rules everywhere
 *  (pure, tested in tests/list.test.ts). */
import { RecordStatus } from "./choices.ts";
import type { Project } from "./types.ts";

/** Past this many rows a list gets a search box. */
export const SEARCH_FROM = 8;
/** A table shows this many rows before "Show all". */
export const TABLE_PAGE = 25;
/** A summary list (a queue on the Portfolio, Needs attention) shows this many before "Show all". */
export const QUEUE_PAGE = 6;

/** Every word typed must appear in one of the fields (any order, any case). */
export function matchesSearch(search: string, fields: (string | undefined)[]): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The rows to draw: all of them once "Show all" is on, else the first `page`. `more` is how many are held back. */
export function pageOf<T>(rows: T[], showAll: boolean, page: number): { shown: T[]; more: number } {
  const shown = showAll || rows.length <= page ? rows : rows.slice(0, page);
  return { shown, more: rows.length - shown.length };
}

/** A finished project: marked Complete. It drops out of working lists unless asked for. */
export const isFinished = (p: Pick<Project, "status">) => p.status === RecordStatus.Complete;
