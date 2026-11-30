/** Pure RFC 4180 CSV builders for committee packs and budget reviews.
 *  Neutralizes spreadsheet formula-injection prefixes (=, +, -, @, tab, CR) on string cells and prepends UTF-8 BOM
 *  for clean Excel opening. Zero React/DOM imports. */
import { BUDGET_LINE_LABEL, PROJECT_TYPE_LABEL, ProjectType } from "./choices.ts";
import { requestRef } from "./emailApproval.ts";
import type { PortfolioRollup } from "./portfolio.ts";
import { fiscalLabel, requestYear, spentOf, stageOf, STAGE_LABEL, type ProjectView } from "./project.ts";
import { gateName } from "./stageGate.ts";
import type { Expense, ExpenseLine, ISODay } from "./types.ts";

const UTF8_BOM = "\uFEFF";
const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/** Escape one CSV cell per RFC 4180, neutralizing formula-injection prefixes on string values. */
export function csvCell(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const safe = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

/** Build a UTF-8 BOM + CRLF RFC 4180 CSV document from header + data rows. */
export function buildCsv(headers: string[], rows: (string | number | undefined | null)[][]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) lines.push(row.map(csvCell).join(","));
  return UTF8_BOM + lines.join("\r\n") + "\r\n";
}

/** Export the currently filtered & scoped Portfolio projects table. */
export function portfolioProjectsCsv(
  projects: PortfolioRollup["projects"],
  lookups: { galleryOf(galleryId: string): string; siteOf(galleryId: string): string },
  _today: ISODay
): string {
  const headers = [
    "Project", "Site", "Gallery", "Type", "Next Gate", "Gate Due",
    "Opening Date", "Budget", "Committed", "Spent", "Remaining"
  ];
  const rows = projects.map((v) => {
    const p = v.project;
    const b = v.budget;
    const cg = v.programme.currentGate;
    return [
      p.name,
      lookups.siteOf(p.galleryId),
      lookups.galleryOf(p.galleryId),
      PROJECT_TYPE_LABEL[p.type ?? ProjectType.Traveller] ?? "Project",
      cg?.gate ? gateName(cg.gate) : "All passed",
      cg?.gate?.due ?? "",
      p.opening ?? "",
      b.budget,
      b.committed,
      b.spent,
      b.remaining
    ];
  });
  return buildCsv(headers, rows);
}

/** Export a project's filtered spending requests with commitment and spent totals. */
export function projectSpendingCsv(
  _view: ProjectView,
  expenses: Expense[],
  lines: ExpenseLine[],
  today: ISODay
): string {
  const headers = [
    "Reference", "Request", "Stage", "Category", "Owner", "Vendor",
    "Fiscal Year", "Amount", "Spent", "Remaining", "Submitted", "Decision Date"
  ];
  let totalAmount = 0;
  let totalSpent = 0;
  const rows: (string | number | undefined | null)[][] = expenses.map((e) => {
    const st = stageOf(e);
    const amt = e.amount ?? 0;
    const { spent } = spentOf(e, lines);
    const rem = st === "approved" ? amt - spent : 0;
    totalAmount += amt;
    totalSpent += spent;
    return [
      requestRef(e) ?? "",
      e.name,
      STAGE_LABEL[st],
      BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "",
      e.assignee ?? "",
      e.vendor ?? "",
      fiscalLabel(requestYear(e, today)),
      amt,
      spent,
      rem,
      e.submittedOn ?? "",
      e.decisionDate ?? ""
    ];
  });
  if (expenses.length > 0) {
    rows.push(["", "Totals", "", "", "", "", "", totalAmount, totalSpent, totalAmount - totalSpent, "", ""]);
  }
  return buildCsv(headers, rows);
}
