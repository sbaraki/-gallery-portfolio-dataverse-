/** Portfolio rollups: per gallery and across the portfolio. Pure (tests/project.test.ts). */
import { ExpenseStatus } from "./choices.ts";
import { addDays } from "./dates.ts";
import { budgetOf, isAwaiting, isRaidAlert, projectView, type Budget, type Health, type ProjectView } from "./project.ts";
import { decisionsDue, indexPortfolio, isProgrammeOffTrack, planProject, programmeHealth, type GateAgendaItem, type Programme } from "./stageGate.ts";
import type { Expense, ISODay, Portfolio, RaidItem } from "./types.ts";

/** One room's programme: the projects (exhibitions, almost always) it hosts, each with its own stage-gate plan. */
export interface GalleryRollup {
  gallery: { id: string; name: string; siteName: string };
  projects: (ProjectView & { programme: Programme })[];
  budget: Budget;
  raidAlerts: number;
  openRaid: number;
  /** The phase in flight (first not passed), for the "stage" column. */
  stage?: string;
  health: Health;
}

/** A site: its galleries (each rolled up as above) and the same figures across all of them. */
export interface SiteRollup extends Omit<GalleryRollup, "gallery"> {
  site: { id: string; name: string };
  galleries: GalleryRollup[];
}

export interface PortfolioRollup {
  galleries: GalleryRollup[];
  /** Sites with projects in scope, each with its galleries. */
  sites: SiteRollup[];
  /** Each project with its plan, so a table can say which gate holds it. */
  projects: (ProjectView & { programme: Programme })[];
  totals: { budget: number; committed: number; unbudgetedCommitted: number; inApproval: number; remaining: number; spent: number; raidAlerts: number; openRaid: number; awaiting: number; awaitingAmount: number };
  decisions: GateAgendaItem[];
  /** Gates due within 30 days, or overdue / on hold. */
  decisionsSoon: number;
  openings: { programme: Programme; date: ISODay }[];
  approvals: { expense: Expense; project: ProjectView; gallery: string }[];
  raid: { item: RaidItem; project: ProjectView; gallery: string; alert: boolean }[];
}

const toHealth = (h: ReturnType<typeof programmeHealth>): Health => (h === "risk" ? "risk" : h === "watch" ? "risk" : h === "done" ? "done" : "ok");

/** A project's schedule health: the worse of its stage-gate programme and its own schedule (late + RAID alerts).
 *  An opening overrun or a held, failed, or overdue gate reads Off track; a slip or early start reads At risk.
 *  Every place that shows a project's schedule health uses this, so a gate on hold reads the same everywhere. */
export const scheduleHealth = (schedule: Health, programme: Programme): Health => healthOf({ schedule, programme });
const healthOf = (v: { programme: Programme; schedule: Health }): Health => {
  if (v.schedule === "off" || isProgrammeOffTrack(v.programme)) return "off";
  const ph = toHealth(programmeHealth(v.programme));
  if (ph === "risk" || v.schedule === "risk") return "risk";
  return ph === "done" && v.schedule === "done" ? "done" : "ok";
};

export function rollup(data: Portfolio, today: ISODay): PortfolioRollup {
  const ix = indexPortfolio(data);
  const siteName = new Map(data.locations.map((l) => [l.id, l.name]));
  const galleryName = new Map(data.galleries.map((g) => [g.id, g.name]));
  // Each project's schedule health includes its gates (on hold, overdue, slipping, opening at risk), not only RAID.
  const all = data.projects.map((p) => {
    const programme = planProject(p, ix, today);
    const v = projectView(data, p, today, programme.end);
    return { ...v, programme, schedule: healthOf({ programme, schedule: v.schedule }) };
  });
  type Rolled = GalleryRollup["projects"];
  // The same figures for any group of projects: a gallery, or a whole site.
  const roll = (list: Rolled): Omit<GalleryRollup, "gallery"> => {
    const projects = [...list].sort((a, b) => (a.project.start ?? "").localeCompare(b.project.start ?? ""));
    const exp = projects.flatMap((p) => p.expenses);
    const budgetTotal = projects.reduce((s, p) => s + (p.project.budget ?? 0), 0);
    const expIds = new Set(exp.map((e) => e.id));
    const budget = budgetOf(budgetTotal, exp, false, data.expenseLines.filter((l) => expIds.has(l.expenseId)));
    const healths = projects.map((p) => healthOf(p));
    const combined: Health[] = [budget.health, ...healths];
    const worst: Health = combined.includes("off") ? "off" : combined.includes("risk") ? "risk" : healths.length && healths.every((h) => h === "done") ? "done" : "ok";
    const gated = (p: { gate?: unknown; assessment?: { open?: boolean } }) => !!p.gate && !p.assessment?.open;
    const stagePlans = projects.flatMap((p) => p.programme.phases).filter(gated);
    return {
      projects, budget,
      raidAlerts: projects.reduce((s, p) => s + p.counts.alerts, 0),
      openRaid: projects.reduce((s, p) => s + p.counts.open, 0),
      // The phase of the group's NEXT gate to decide — not just the first project's.
      stage: [...stagePlans].sort((a, b) => String(a.gate!.due ?? "9999").localeCompare(String(b.gate!.due ?? "9999")))[0]?.phase.name
        ?? projects[0]?.programme.phases.find((p) => !p.assessment?.open)?.phase.name,
      health: healths.length ? worst : "ok"
    };
  };
  const galleries = data.galleries
    .map((g): GalleryRollup => ({ gallery: { id: g.id, name: g.name, siteName: siteName.get(g.locationId) ?? "" }, ...roll(all.filter((v) => v.project.galleryId === g.id)) }))
    .filter((g) => g.projects.length > 0);
  const sites = data.locations
    .map((l): SiteRollup => {
      const own = galleries.filter((g) => data.galleries.find((x) => x.id === g.gallery.id)?.locationId === l.id);
      return { site: { id: l.id, name: l.name }, galleries: own, ...roll(own.flatMap((g) => g.projects)) };
    })
    .filter((x) => x.projects.length > 0);
  const allExp = all.flatMap((v) => v.expenses);
  const sum = (pred: (e: Expense) => boolean) => allExp.filter(pred).reduce((s, e) => s + (e.amount ?? 0), 0);
  const budget = all.reduce((s, v) => s + (v.project.budget ?? 0), 0);
  const committed = sum((e) => e.status === ExpenseStatus.Approved);
  const unbudgetedCommitted = all.filter((v) => !v.project.budget).reduce((s, v) => s + v.budget.committed, 0);
  const budgetedCommitted = committed - unbudgetedCommitted;
  const decisions = decisionsDue(all.map((v) => v.programme));
  const soon = addDays(today, 30);
  const approvals = all.flatMap((v) => v.expenses.filter(isAwaiting).map((expense) => ({ expense, project: v, gallery: galleryName.get(v.project.galleryId) ?? "" })))
    .sort((a, b) => (a.expense.submittedOn ?? a.expense.date ?? "").localeCompare(b.expense.submittedOn ?? b.expense.date ?? ""));
  const raid = all.flatMap((v) => v.raid.filter((r) => r.status !== 100000002).map((item) => ({ item, project: v, gallery: galleryName.get(v.project.galleryId) ?? "", alert: isRaidAlert(item, today) })))
    .sort((a, b) => Number(b.alert) - Number(a.alert) || (a.item.due ?? "9999").localeCompare(b.item.due ?? "9999"));
  return {
    galleries,
    sites,
    projects: all,
    totals: {
      budget, committed, unbudgetedCommitted, inApproval: sum(isAwaiting), remaining: budget - budgetedCommitted,
      spent: all.reduce((s, v) => s + v.budget.spent, 0),
      raidAlerts: all.reduce((s, v) => s + v.counts.alerts, 0), openRaid: all.reduce((s, v) => s + v.counts.open, 0),
      awaiting: approvals.length, awaitingAmount: approvals.reduce((s, a) => s + (a.expense.amount ?? 0), 0)
    },
    decisions,
    decisionsSoon: decisions.filter((d) => ["overdue", "hold"].includes(d.plan.assessment!.state) || (d.plan.gate!.due ?? "9999") <= soon).length,
    openings: all.map((v) => v.programme).filter((p) => p.project.opening && p.project.opening >= today).map((p) => ({ programme: p, date: p.project.opening! })).sort((a, b) => a.date.localeCompare(b.date)),
    approvals,
    raid
  };
}

export interface GateSummaryCounts {
  blocked: number;
  overdue: number;
  upcoming: number;
  allPassed: number;
  /** Blocked (hold/failed) plus overdue gates needing immediate attention. */
  attention: number;
}

/** Portfolio-wide budget health, mirroring budgetOf (project.ts): considers both aggregate totals and any single project in trouble. */
export function portfolioBudgetHealth(
  totals: Pick<PortfolioRollup["totals"], "budget" | "committed" | "unbudgetedCommitted" | "inApproval" | "remaining">,
  projects: Pick<ProjectView, "budget">[]
): Health {
  if (totals.budget <= 0) return "none";
  if (totals.remaining < 0 || projects.some((p) => p.budget.health === "off")) return "off";
  const budgetedCommitted = totals.committed - totals.unbudgetedCommitted;
  if (
    budgetedCommitted >= 0.9 * totals.budget ||
    budgetedCommitted + totals.inApproval > totals.budget ||
    projects.some((p) => p.budget.health === "risk")
  ) {
    return "risk";
  }
  return "ok";
}

/** Categorise each project's current gate into blocked (hold/failed), overdue, upcoming, or allPassed. */
export function portfolioGateCounts(projects: { programme: Programme }[]): GateSummaryCounts {
  let blocked = 0;
  let overdue = 0;
  let upcoming = 0;
  let allPassed = 0;
  for (const p of projects) {
    const state = p.programme.currentGate?.assessment?.state;
    if (!state) {
      allPassed++;
    } else if (state === "hold" || state === "failed") {
      blocked++;
    } else if (state === "overdue") {
      overdue++;
    } else {
      upcoming++;
    }
  }
  return { blocked, overdue, upcoming, allPassed, attention: blocked + overdue };
}
