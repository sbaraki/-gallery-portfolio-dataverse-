/* Portfolio-wide data health: aggregates project plan warnings and Dataverse load diagnostics. */
import test from "node:test";
import assert from "node:assert/strict";
import { assessDataHealth, collectionLabel, weeklyHygiene } from "../src/domain/dataHealth.ts";
import { GateStatus, RaidStatus } from "../src/domain/choices.ts";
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
  personalTasks: []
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

test("weeklyHygiene flags overdue gates, missing openings, unassigned active items, and stale projects", () => {
  const data = basePortfolio();
  data.projects[0].opening = undefined;
  data.phases[0].start = "2026-10-01";
  data.gates[0].due = "2026-11-01";
  data.gates[0].status = GateStatus.Upcoming;
  data.raidItems.push({ id: "r1", name: "Unassigned risk", projectId: "p1", status: RaidStatus.Open });
  data.comments.push({ id: "c1", name: "Fresh update", projectId: "p2", targetType: 100000000, targetId: "gt2", body: "Fresh", createdOn: "2026-11-24T12:00:00Z" });
  const ix = indexPortfolio(data);
  const programmes = data.projects.map((p) => planProject(p, ix, "2026-11-26"));
  const h = weeklyHygiene(data, programmes, "2026-11-26");

  assert.equal(h.overdueGates.length, 1);
  assert.equal(h.missingOpenings.length, 1);
  assert.equal(h.missingOpenings[0].projectId, "p1");
  assert.equal(h.unassignedItems.length, 1);
  assert.equal(h.unassignedItems[0].projectId, "p1");
  assert.equal(h.staleProjects.length, 1);
  assert.equal(h.staleProjects[0].projectId, "p1");
  assert.equal(h.total, 4);
});
