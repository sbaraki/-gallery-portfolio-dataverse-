/** What the Portfolio's totals and tables count: the current projects (default), the projects running in a fiscal year,
 *  or every project. Budgets aren't split by year, so a fiscal year counts each project that runs in it, whole.
 *  Pure (tests/scope.test.ts). */
import { ProjectType } from "./choices.ts";
import { isFinished } from "./list.ts";
import { fiscalLabel, fiscalYearOf, FISCAL_START_MONTH } from "./roadmap.ts";
import type { ISODay, Portfolio, Project } from "./types.ts";
import { ExpenseStatus } from "./choices.ts";
import { isAwaiting, lineYear, requestYear } from "./project.ts";

export type PortfolioScope = { kind: "current" } | { kind: "all" } | { kind: "fy"; year: number };

const pad = (n: number) => String(n).padStart(2, "0");
/** The first and last day of a fiscal year (April 1 – March 31). */
export const fiscalSpan = (fy: number): [ISODay, ISODay] =>
  [`${fy}-${pad(FISCAL_START_MONTH)}-01`, `${fy + 1}-${pad(FISCAL_START_MONTH - 1)}-31`];

/** The days a project occupies, from its earliest to its latest known date. A permanent project that isn't finished
 *  has no end. Undefined when it has no dates at all. */
export function projectSpan(p: Project): { from: ISODay; to: ISODay | undefined } | undefined {
  const starts = [p.start, p.opening].filter((d): d is ISODay => !!d).sort();
  const ends = [p.end, p.closing, p.opening, p.start].filter((d): d is ISODay => !!d).sort();
  if (!starts.length) return undefined;
  const openEnded = p.type === ProjectType.Permanent && !p.closing && !isFinished(p);
  return { from: starts[0], to: openEnded ? undefined : ends[ends.length - 1] };
}

/** Does a project count under this scope? */
export function inScope(p: Project, scope: PortfolioScope): boolean {
  if (scope.kind === "all") return true;
  if (scope.kind === "current") return !isFinished(p);
  const span = projectSpan(p);
  if (!span) return false;
  const [first, last] = fiscalSpan(scope.year);
  return span.from <= last && (span.to === undefined || span.to >= first);
}

/** The portfolio narrowed to a scope: only the projects that count, and the galleries and sites they're in. */
export function scopePortfolio(data: Portfolio, scope: PortfolioScope): Portfolio {
  if (scope.kind === "all") return data;
  const projects = data.projects.filter((p) => inScope(p, scope));
  const galIds = new Set(projects.map((p) => p.galleryId));
  const galleries = data.galleries.filter((g) => galIds.has(g.id));
  const siteIds = new Set(galleries.map((g) => g.locationId));
  return { ...data, projects, galleries, locations: data.locations.filter((l) => siteIds.has(l.id)) };
}

/** Money recorded in a fiscal year across the given projects: requests approved or awaiting that count in it, and
 *  expenses that count in it (each cost's own fiscal year, else the year of its date). */
export function fiscalYearMoney(data: Pick<Portfolio, "projects" | "expenses" | "expenseLines">, fy: number, today: ISODay) {
  const ids = new Set(data.projects.map((p) => p.id));
  const requests = data.expenses.filter((e) => ids.has(e.projectId));
  const inYear = requests.filter((e) => requestYear(e, today) === fy);
  const sum = (xs: { amount?: number }[]) => xs.reduce((s, x) => s + (x.amount ?? 0), 0);
  const reqIds = new Set(requests.map((e) => e.id));
  return {
    committed: sum(inYear.filter((e) => e.status === ExpenseStatus.Approved)),
    inApproval: sum(inYear.filter(isAwaiting)),
    spent: sum(data.expenseLines.filter((l) => reqIds.has(l.expenseId) && lineYear(l, today) === fy))
  };
}

/** The fiscal years worth offering, latest first: every year some project runs in, plus this one (open-ended
 *  projects reach to next year, no further). */
export function scopeYears(projects: Project[], today: ISODay): number[] {
  const now = fiscalYearOf(today);
  let lo = now, hi = now;
  for (const p of projects) {
    const span = projectSpan(p);
    if (!span) continue;
    lo = Math.min(lo, fiscalYearOf(span.from));
    hi = Math.max(hi, span.to ? fiscalYearOf(span.to) : now + 1);
  }
  return Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
}

/** How a scope reads in the picker and on the totals. */
export function scopeLabel(scope: PortfolioScope): string {
  return scope.kind === "all" ? "All projects" : scope.kind === "current" ? "Current projects" : fiscalLabel(scope.year);
}

/** A scope to and from the page address (`?scope=all`, `?scope=fy2026`); anything else is the default. */
export const scopeParam = (s: PortfolioScope): string | undefined => s.kind === "all" ? "all" : s.kind === "fy" ? `fy${s.year}` : undefined;
export function readScope(v: string | null | undefined): PortfolioScope {
  if (v === "all") return { kind: "all" };
  const m = /^fy(\d{4})$/.exec(v ?? "");
  return m ? { kind: "fy", year: +m[1] } : { kind: "current" };
}
