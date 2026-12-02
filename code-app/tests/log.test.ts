import test from "node:test";
import assert from "node:assert/strict";
import { Priority, RaidStatus, RaidType } from "../src/domain/choices.ts";
import {
  buildConsolidatedLog, consolidatedLogCounts, filterConsolidatedLog, groupConsolidatedLog, logOwners, sortConsolidatedLog
} from "../src/domain/log.ts";
import { normalizePortfolio, type Portfolio } from "../src/domain/types.ts";

const sampleData: Portfolio = normalizePortfolio({
  locations: [
    { id: "loc-1", name: "Main Museum" },
    { id: "loc-2", name: "Annex" }
  ],
  galleries: [
    { id: "gal-1", name: "Gallery 101", locationId: "loc-1" },
    { id: "gal-2", name: "Gallery 202", locationId: "loc-2" }
  ],
  projects: [
    { id: "proj-1", name: "Arctic Voices", galleryId: "gal-1", status: 100000001 },
    { id: "proj-2", name: "Fossil Hall", galleryId: "gal-2", status: 100000001 }
  ],
  raidItems: [
    { id: "r1", projectId: "proj-1", name: "Low risk", type: RaidType.Risk, priority: Priority.Low, status: RaidStatus.Open, due: "2026-12-20", assignee: "Alice" },
    { id: "r2", projectId: "proj-2", name: "Overdue action", type: RaidType.Action, priority: Priority.Medium, status: RaidStatus.Open, due: "2026-11-30", assignee: "Bob" },
    { id: "r3", projectId: "proj-1", name: "High issue", type: RaidType.Issue, priority: Priority.High, status: RaidStatus.InProgress, due: "2026-12-10", assignee: "Alice" },
    { id: "r4", projectId: "proj-2", name: "Closed decision", type: RaidType.Decision, priority: Priority.High, status: RaidStatus.Closed, due: "2026-11-15", details: "Resolved." },
    { id: "r-orphan", projectId: "proj-missing", name: "Orphaned", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open }
  ]
});

test("log: buildConsolidatedLog resolves project, gallery, site and sorts alerts first", () => {
  const entries = buildConsolidatedLog(sampleData, "2026-12-02");
  assert.equal(entries.length, 4, "orphaned items outside projects in scope are excluded");
  // Alerts (r3 High issue, r2 overdue action) come before non-alert open (r1), which comes before closed (r4).
  assert.deepEqual(entries.map((e) => e.item.id), ["r3", "r2", "r1", "r4"]);
  assert.equal(entries[0].project.name, "Arctic Voices");
  assert.equal(entries[0].galleryName, "Gallery 101");
  assert.equal(entries[0].siteName, "Main Museum");
  assert.equal(entries[0].alert, true);
  assert.equal(entries[1].overdue, true);
  assert.equal(entries[3].open, false);
});

test("log: consolidatedLogCounts summarizes open, alerts, overdue, closed, and projectsWithAlerts", () => {
  const entries = buildConsolidatedLog(sampleData, "2026-12-02");
  const counts = consolidatedLogCounts(entries);
  assert.deepEqual(counts, {
    all: 4,
    open: 3,
    alerts: 2,
    overdue: 1,
    closed: 1,
    projectsWithAlerts: 2,
    byType: {
      [RaidType.Issue]: 1,
      [RaidType.Action]: 1,
      [RaidType.Risk]: 1
    }
  });
});

test("log: filterConsolidatedLog filters by status, type, owner, and search across project/gallery/site", () => {
  const entries = buildConsolidatedLog(sampleData, "2026-12-02");
  assert.deepEqual(filterConsolidatedLog(entries, { status: "alerts" }).map((e) => e.item.id), ["r3", "r2"]);
  assert.deepEqual(filterConsolidatedLog(entries, { status: "closed" }).map((e) => e.item.id), ["r4"]);
  assert.deepEqual(filterConsolidatedLog(entries, { status: "open", type: RaidType.Action }).map((e) => e.item.id), ["r2"]);
  assert.deepEqual(filterConsolidatedLog(entries, { status: "all", owner: "alice" }).map((e) => e.item.id), ["r3", "r1"]);
  assert.deepEqual(filterConsolidatedLog(entries, { status: "all", owner: "__unassigned__" }).map((e) => e.item.id), ["r4"]);
  assert.deepEqual(filterConsolidatedLog(entries, { status: "all", search: "Annex" }).map((e) => e.item.id), ["r2", "r4"]);
  assert.deepEqual(filterConsolidatedLog(entries, { status: "all", search: "Arctic" }).map((e) => e.item.id), ["r3", "r1"]);
});

test("log: logOwners lists distinct owners sorted and detects unassigned items", () => {
  const entries = buildConsolidatedLog(sampleData, "2026-12-02");
  assert.deepEqual(logOwners(entries), { owners: ["Alice", "Bob"], hasUnassigned: true });
});

test("log: sortConsolidatedLog sorts by due, priority, project, and owner", () => {
  const entries = buildConsolidatedLog(sampleData, "2026-12-02");
  assert.deepEqual(sortConsolidatedLog(entries, "due", "asc").map((e) => e.item.id), ["r4", "r2", "r3", "r1"]);
  assert.deepEqual(sortConsolidatedLog(entries, "due", "desc").map((e) => e.item.id), ["r1", "r3", "r2", "r4"]);
  assert.deepEqual(sortConsolidatedLog(entries, "project", "asc").map((e) => e.item.id), ["r3", "r1", "r2", "r4"]);
  assert.deepEqual(sortConsolidatedLog(entries, "owner", "asc").map((e) => e.item.id), ["r3", "r1", "r2", "r4"]);
});

test("log: groupConsolidatedLog groups by project, site, type, and owner with alert counts", () => {
  const entries = buildConsolidatedLog(sampleData, "2026-12-02");
  const byProject = groupConsolidatedLog(entries, "project");
  assert.deepEqual(byProject.map((g) => ({ label: g.label, count: g.entries.length, alerts: g.alerts })), [
    { label: "Arctic Voices", count: 2, alerts: 1 },
    { label: "Fossil Hall", count: 2, alerts: 1 }
  ]);
  const byOwner = groupConsolidatedLog(entries, "owner");
  assert.deepEqual(byOwner.map((g) => g.label), ["Alice", "Bob", "Unassigned"]);
  const bySite = groupConsolidatedLog(entries, "site");
  assert.deepEqual(bySite.map((g) => g.label), ["Annex", "Main Museum"]);
});
