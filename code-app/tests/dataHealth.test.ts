/* Portfolio-wide data health: aggregates project plan warnings and Dataverse load diagnostics. */
import test from "node:test";
import assert from "node:assert/strict";
import { assessDataHealth, collectionLabel } from "../src/domain/dataHealth.ts";
import { indexPortfolio, planProject } from "../src/domain/stageGate.ts";
import { ProjectType } from "../src/domain/choices.ts";
import type { Portfolio } from "../src/domain/types.ts";

const basePortfolio = (): Portfolio => ({
  locations: [{ id: "l1", name: "Main" }],
  galleries: [{ id: "g1", name: "Gallery 1", locationId: "l1" }],
  projects: [
    { id: "p1", name: "Clean Show", galleryId: "g1", type: ProjectType.Traveller, opening: "2027-06-01", closing: "2027-09-01" },
    { id: "p2", name: "Broken Permanent", galleryId: "g1", type: ProjectType.Permanent, opening: "2027-06-01", closing: "2027-05-01" }
  ],
  phases: [
    { id: "ph1", name: "Idea development", projectId: "p1", sequence: 1, start: "2027-01-04", end: "2027-01-29" },
    { id: "ph2", name: "Idea development", projectId: "p2", sequence: 1, start: "2027-02-01", end: "2027-01-15" }
  ],
  gates: [
    { id: "gt1", name: "Idea gate", projectId: "p1", phaseId: "ph1", due: "2027-01-29" },
    { id: "gt2", name: "Idea gate", projectId: "p2", phaseId: "ph2", due: "2027-01-15" }
  ],
  milestones: [],
  gateCriteria: [],
  acceptanceCriteria: [],
  gateDecisions: [],
  raidItems: [],
  expenses: [],
  expenseLines: [],
  keyDates: [],
  templates: [],
  projectMembers: [],
  settings: [],
  comments: [],
  personalTasks: [],
  componentGroups: [],
  budgetCategories: [],
  components: []
});

test("assessDataHealth aggregates project warnings and sorts worst first", () => {
  const data = basePortfolio();
  const ix = indexPortfolio(data);
  const programmes = data.projects.map((p) => planProject(p, ix, "2026-11-26"));
  const report = assessDataHealth(programmes);

  assert.equal(report.hasIssues, true);
  assert.equal(report.projectIssues.length, 1);
  assert.equal(report.projectIssues[0].project.id, "p2");
  assert.ok(report.warningCount >= 2);
  assert.ok(report.projectIssues[0].warnings.some((w) => /Permanent projects don't close/.test(w)));
  assert.ok(report.projectIssues[0].warnings.some((w) => /ends before it starts/.test(w)));
});

test("assessDataHealth reports clean when no warnings or load diagnostics exist", () => {
  const data = basePortfolio();
  data.projects = [data.projects[0]];
  data.phases = [data.phases[0]];
  data.gates = [data.gates[0]];
  const ix = indexPortfolio(data);
  const programmes = data.projects.map((p) => planProject(p, ix, "2026-11-26"));
  const report = assessDataHealth(programmes, { dropped: 0, missingFields: {}, skippedTables: [] });

  assert.equal(report.hasIssues, false);
  assert.equal(report.warningCount, 0);
  assert.deepEqual(report.projectIssues, []);
});

test("assessDataHealth includes dropped rows, missing columns, and skipped tables", () => {
  const report = assessDataHealth([], {
    dropped: 3,
    missingFields: { expenses: ["paymentMethod", "sourceOfFunds"] },
    skippedTables: ["keyDates"]
  });

  assert.equal(report.hasIssues, true);
  assert.equal(report.dropped, 3);
  assert.deepEqual(report.missingFields.expenses, ["paymentMethod", "sourceOfFunds"]);
  assert.deepEqual(report.skippedTables, ["keyDates"]);
  assert.equal(collectionLabel("keyDates"), "Key dates");
  assert.equal(collectionLabel("expenses"), "Spending requests");
});
