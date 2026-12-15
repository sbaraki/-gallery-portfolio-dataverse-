/**
 * Portfolio-wide data health: collects stage-gate integrity warnings across projects alongside
 * Dataverse load diagnostics (orphan rows dropped, optional schema tables/columns missing).
 * Pure, unit-tested (tests/dataHealth.test.ts).
 */
import type { Programme } from "./stageGate.ts";
import type { Collection, Project } from "./types.ts";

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
  templates: "Plan templates",
  projectMembers: "Project teams",
  settings: "Settings",
  componentGroups: "Component groups",
  budgetCategories: "Budget categories",
  components: "Components"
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
