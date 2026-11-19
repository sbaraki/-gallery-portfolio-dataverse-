/** Portfolio rollups: per gallery and across the portfolio. Pure (tests/project.test.ts). */
import { ExpenseStatus } from "./choices.ts";
import { addDays } from "./dates.ts";
import { budgetOf, isAwaiting, isRaidAlert, projectView, stageOf, type Budget, type Health, type ProjectView } from "./project.ts";
import { decisionsDue, indexPortfolio, planGallery, programmeHealth, type GateAgendaItem, type Programme } from "./stageGate.ts";
import type { Expense, ISODay, Portfolio, RaidItem } from "./types.ts";

export interface GalleryRollup {
  programme: Programme;
  projects: ProjectView[];
  budget: Budget;
  raidAlerts: number;
  openRaid: number;
  /** The phase in flight (first not passed), for the "stage" column. */
  stage?: string;
  health: Health;
}

export interface PortfolioRollup {
  galleries: GalleryRollup[];
  projects: ProjectView[];
  totals: { budget: number; committed: number; inApproval: number; remaining: number; raidAlerts: number; openRaid: number; awaiting: number; awaitingAmount: number };
  decisions: GateAgendaItem[];
  /** Gates due within 30 days, or overdue / on hold. */
  decisionsSoon: number;
  openings: { programme: Programme; date: ISODay }[];
  approvals: { expense: Expense; project: ProjectView; gallery: string }[];
  raid: { item: RaidItem; project: ProjectView; gallery: string; alert: boolean }[];
}

const toHealth = (h: ReturnType<typeof programmeHealth>): Health => (h === "risk" ? "risk" : h === "watch" ? "risk" : h === "done" ? "done" : "ok");

export function rollup(data: Portfolio, today: ISODay): PortfolioRollup {
  const ix = indexPortfolio(data);
  const views = data.projects.map((p) => projectView(data, p, today));
  const byGallery = new Map<string, ProjectView[]>();
  for (const v of views) byGallery.set(v.project.galleryId, [...(byGallery.get(v.project.galleryId) ?? []), v]);
  const programmes = data.galleries.map((g) => planGallery(g, ix, today));
  const galleries = programmes.map((programme): GalleryRollup => {
    const projects = byGallery.get(programme.gallery.id) ?? [];
    const exp = projects.flatMap((p) => p.expenses);
    const budgetTotal = projects.reduce((s, p) => s + (p.project.budget ?? 0), 0);
    const budget = budgetOf(budgetTotal, exp);
    const raidAlerts = projects.reduce((s, p) => s + p.counts.alerts, 0);
    const stage = programme.phases.find((p) => !p.assessment?.open)?.phase.name;
    const ph = toHealth(programmeHealth(programme));
    const worst = [ph, budget.health, ...projects.map((p) => p.schedule)];
    const health: Health = worst.includes("off") ? "off" : worst.includes("risk") ? "risk" : ph === "done" && projects.every((p) => p.schedule === "done") ? "done" : "ok";
    return { programme, projects, budget, raidAlerts, openRaid: projects.reduce((s, p) => s + p.counts.open, 0), stage, health };
  });
  const allExp = views.flatMap((v) => v.expenses);
  const sum = (pred: (e: Expense) => boolean) => allExp.filter(pred).reduce((s, e) => s + (e.amount ?? 0), 0);
  const budget = views.reduce((s, v) => s + (v.project.budget ?? 0), 0);
  const committed = sum((e) => e.status === ExpenseStatus.Approved);
  const galleryName = new Map(data.galleries.map((g) => [g.id, g.name]));
  const decisions = decisionsDue(programmes);
  const soon = addDays(today, 30);
  const approvals = views.flatMap((v) => v.expenses.filter(isAwaiting).map((expense) => ({ expense, project: v, gallery: galleryName.get(v.project.galleryId) ?? "" })))
    .sort((a, b) => stageRank(a.expense) - stageRank(b.expense) || (a.expense.date ?? "").localeCompare(b.expense.date ?? ""));
  const raid = views.flatMap((v) => v.raid.filter((r) => r.status !== 100000002).map((item) => ({ item, project: v, gallery: galleryName.get(v.project.galleryId) ?? "", alert: isRaidAlert(item, today) })))
    .sort((a, b) => Number(b.alert) - Number(a.alert) || (a.item.due ?? "9999").localeCompare(b.item.due ?? "9999"));
  return {
    galleries,
    projects: views,
    totals: {
      budget, committed, inApproval: sum(isAwaiting), remaining: budget - committed,
      raidAlerts: views.reduce((s, v) => s + v.counts.alerts, 0), openRaid: views.reduce((s, v) => s + v.counts.open, 0),
      awaiting: approvals.length, awaitingAmount: approvals.reduce((s, a) => s + (a.expense.amount ?? 0), 0)
    },
    decisions,
    decisionsSoon: decisions.filter((d) => ["overdue", "hold"].includes(d.plan.assessment!.state) || (d.plan.gate!.due ?? "9999") <= soon).length,
    openings: programmes.filter((p) => p.gallery.opening && p.gallery.opening >= today).map((p) => ({ programme: p, date: p.gallery.opening! })).sort((a, b) => a.date.localeCompare(b.date)),
    approvals,
    raid
  };
}

/** Director approvals first (the bigger money), then curator, then newly submitted. */
const stageRank = (e: Expense) => ({ director: 0, curator: 1, submitted: 2, approved: 3, returned: 4 })[stageOf(e)];
