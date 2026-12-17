/**
 * Portfolio-wide data health: collects stage-gate integrity warnings across projects alongside
 * Dataverse load diagnostics (orphan rows dropped, optional schema tables/columns missing).
 * Pure, unit-tested (tests/dataHealth.test.ts).
 */
import { isDeliverableComplete } from "./choices.ts";
import { isSubtaskDone } from "./components.ts";
import { daysBetween } from "./dates.ts";
import { isFinished } from "./list.ts";
import { isOpenRaid } from "./project.ts";
import type { Programme } from "./stageGate.ts";
import type { Collection, ISODay, Portfolio, Project } from "./types.ts";

export interface LoadDiagnostics {
  /** Rows skipped at load because their parent record was inactive or unreadable. */
  dropped: number;
  /** Optional fields missing from the environment's schema, keyed by collection. */
  missingFields: Partial<Record<Collection, string[]>>;
  /** Optional tables that failed to load (not due to member permissions). */
  skippedTables: Collection[];
}

export interface ProjectHealthIssue {
  project: Project;
  warnings: string[];
}

export interface DataHealthReport {
  projectIssues: ProjectHealthIssue[];
  /** Total project-level warnings across the portfolio. */
  warningCount: number;
  dropped: number;
  missingFields: Partial<Record<Collection, string[]>>;
  skippedTables: Collection[];
  /** True when there is any warning, dropped row, missing column, or skipped table. */
  hasIssues: boolean;
}

const COLLECTION_LABEL: Partial<Record<Collection, string>> = {
  locations: "Sites",
  galleries: "Galleries",
  projects: "Projects",
  phases: "Phases",
  milestones: "Milestones",
  gates: "Gates",
  gateCriteria: "Gate requirements",
  acceptanceCriteria: "Requirement checklists",
  gateDecisions: "Gate decisions",
  raidItems: "Log items",
  expenses: "Spending requests",
  expenseLines: "Logged expenses",
  keyDates: "Key dates",
  projectMembers: "Project teams",
  settings: "Settings"
};

export const collectionLabel = (c: Collection): string => COLLECTION_LABEL[c] ?? c;

/** Build one summary of schedule/model warnings and Dataverse schema/orphan diagnostics. */
export function assessDataHealth(programmes: Programme[], load?: LoadDiagnostics): DataHealthReport {
  const projectIssues = programmes
    .filter((p) => p.warnings.length > 0)
    .map((p) => ({ project: p.project, warnings: [...p.warnings] }))
    .sort((a, b) => b.warnings.length - a.warnings.length || a.project.name.localeCompare(b.project.name));
  const warningCount = projectIssues.reduce((s, x) => s + x.warnings.length, 0);
  const dropped = load?.dropped ?? 0;
  const missingFields = load?.missingFields ?? {};
  const skippedTables = load?.skippedTables ?? [];
  const hasSchemaGaps = Object.values(missingFields).some((fs) => fs && fs.length > 0) || skippedTables.length > 0;
  return {
    projectIssues,
    warningCount,
    dropped,
    missingFields,
    skippedTables,
    hasIssues: warningCount > 0 || dropped > 0 || hasSchemaGaps
  };
}

export const STALE_PROJECT_DAYS = 14;

export type HygieneKind = "overdue-gate" | "missing-opening" | "unassigned" | "stale";

export interface HygieneItem {
  kind: HygieneKind;
  projectId: string;
  projectName: string;
  label: string;
  detail: string;
  target: { type: "project" | "gate"; id: string };
}

export interface WeeklyHygieneReport {
  overdueGates: HygieneItem[];
  missingOpenings: HygieneItem[];
  unassignedItems: HygieneItem[];
  staleProjects: HygieneItem[];
  total: number;
}

/** Compute weekly-review hygiene signals for active (non-finished) projects so leads can triage from the Roadmap. */
export function weeklyHygiene(data: Portfolio, programmes: Programme[], today: ISODay): WeeklyHygieneReport {
  const activeProjects = new Map(data.projects.filter((p) => !isFinished(p)).map((p) => [p.id, p]));
  const overdueGates: HygieneItem[] = [];
  const missingOpenings: HygieneItem[] = [];
  const unassignedItems: HygieneItem[] = [];
  const staleProjects: HygieneItem[] = [];

  for (const prog of programmes) {
    const pr = activeProjects.get(prog.project.id);
    if (!pr) continue;
    const g = prog.currentGate?.gate;
    const a = prog.currentGate?.assessment;
    if (g && a && (a.state === "overdue" || a.state === "hold")) {
      overdueGates.push({
        kind: "overdue-gate",
        projectId: pr.id,
        projectName: pr.name,
        label: g.name?.trim() || "Gate",
        detail: a.state === "hold" ? "On hold" : `Overdue (${Math.abs(a.daysToDecision ?? 0)}d)`,
        target: { type: "gate", id: g.id }
      });
    }
    if (!pr.opening && prog.phases.length > 0) {
      missingOpenings.push({
        kind: "missing-opening",
        projectId: pr.id,
        projectName: pr.name,
        label: pr.name,
        detail: "Missing opening date",
        target: { type: "project", id: pr.id }
      });
    }
  }

  // Unassigned active items (deliverables, open gate requirements, subtasks, open RAID)
  const gateById = new Map(data.gates.map((g) => [g.id, g]));
  const critById = new Map(data.gateCriteria.map((c) => [c.id, c]));
  const unassignedByProject = new Map<string, number>();
  const bumpUnassigned = (projectId: string) => {
    if (!activeProjects.has(projectId)) return;
    unassignedByProject.set(projectId, (unassignedByProject.get(projectId) ?? 0) + 1);
  };
  for (const c of data.gateCriteria) {
    const g = gateById.get(c.gateId);
    if (!g) continue;
    // Scope items only: retired requirement rows (no Scope status) are not counted.
    const open = c.deliverableStatus !== undefined && !isDeliverableComplete(c);
    if (open && !c.assignee?.trim()) bumpUnassigned(g.projectId);
  }
  for (const s of data.acceptanceCriteria) {
    const parent = critById.get(s.requirementId);
    // Subtasks of retired requirement rows are not counted, matching assignments().
    if (!parent || parent.deliverableStatus === undefined) continue;
    const g = gateById.get(parent.gateId);
    if (g && !isSubtaskDone(s) && !s.assignee?.trim()) bumpUnassigned(g.projectId);
  }
  for (const r of data.raidItems) {
    if (isOpenRaid(r) && !r.assignee?.trim()) bumpUnassigned(r.projectId);
  }
  for (const [projectId, count] of unassignedByProject) {
    const pr = activeProjects.get(projectId)!;
    unassignedItems.push({
      kind: "unassigned",
      projectId,
      projectName: pr.name,
      label: pr.name,
      detail: `${count} unassigned item${count === 1 ? "" : "s"}`,
      target: { type: "project", id: projectId }
    });
  }

  // Stale active projects: projects with updates older than STALE_PROJECT_DAYS (or no updates while active/started)
  const latestUpdateByProject = new Map<string, ISODay>();
  for (const c of data.comments) {
    const day = c.createdOn?.slice(0, 10);
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const prev = latestUpdateByProject.get(c.projectId);
    if (!prev || day > prev) latestUpdateByProject.set(c.projectId, day);
  }
  for (const prog of programmes) {
    const pr = activeProjects.get(prog.project.id);
    if (!pr) continue;
    const hasStarted = prog.phases.some((pl) => pl.phase.start && pl.phase.start <= today);
    if (!hasStarted) continue;
    const last = latestUpdateByProject.get(pr.id);
    if (!last) {
      staleProjects.push({
        kind: "stale",
        projectId: pr.id,
        projectName: pr.name,
        label: pr.name,
        detail: "No updates logged yet",
        target: { type: "project", id: pr.id }
      });
    } else {
      const age = daysBetween(last, today);
      if (age >= STALE_PROJECT_DAYS) {
        staleProjects.push({
          kind: "stale",
          projectId: pr.id,
          projectName: pr.name,
          label: pr.name,
          detail: `Last update ${age}d ago`,
          target: { type: "project", id: pr.id }
        });
      }
    }
  }

  const total = overdueGates.length + missingOpenings.length + unassignedItems.length + staleProjects.length;
  return { overdueGates, missingOpenings, unassignedItems, staleProjects, total };
}
