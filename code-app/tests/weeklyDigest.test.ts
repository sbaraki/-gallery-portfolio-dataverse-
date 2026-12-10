import test from "node:test";
import assert from "node:assert/strict";
import {
  CriterionStatus, ExpenseStatus, GateStatus, PhaseType, Priority, ProjectType,
  RaidStatus, RaidType, RecordStatus
} from "../src/domain/choices.ts";
import { SETTING } from "../src/domain/emailApproval.ts";
import { buildWeeklyDigest, digestHtml, digestSubject, pmRecipient } from "../src/domain/weeklyDigest.ts";
import type { Portfolio } from "../src/domain/types.ts";

function samplePortfolio(): Portfolio {
  return {
    locations: [{ id: "loc-1", name: "RAM" }],
    galleries: [{ id: "gal-1", name: "Feature Gallery", locationId: "loc-1" }],
    projects: [
      {
        id: "p-1",
        name: "Northern Lights",
        galleryId: "gal-1",
        type: ProjectType.Traveller,
        status: RecordStatus.InProgress,
        opening: "2026-06-01",
        budget: 100000
      },
      {
        id: "p-done",
        name: "Past Show",
        galleryId: "gal-1",
        type: ProjectType.Traveller,
        status: RecordStatus.Complete,
        opening: "2025-01-01",
        budget: 50000
      }
    ],
    phases: [
      { id: "ph-1", projectId: "p-1", name: "Design", type: PhaseType.DesignDevelopment, start: "2026-03-01", end: "2026-03-20", status: RecordStatus.InProgress }
    ],
    gates: [
      { id: "gt-1", projectId: "p-1", phaseId: "ph-1", name: "Design sign-off", due: "2026-03-20", status: GateStatus.Upcoming }
    ],
    gateCriteria: [
      { id: "cr-1", gateId: "gt-1", name: "Floorplan approved", status: CriterionStatus.Met },
      { id: "cr-2", gateId: "gt-1", name: "Lighting spec", status: CriterionStatus.Pending }
    ],
    gateDecisions: [],
    milestones: [],
    raidItems: [
      { id: "rd-1", projectId: "p-1", name: "Glass case vendor delay", type: RaidType.Risk, priority: Priority.High, status: RaidStatus.Open, due: "2026-03-10", assignee: "Alex" },
      { id: "rd-closed", projectId: "p-1", name: "Old issue", type: RaidType.Issue, priority: Priority.High, status: RaidStatus.Closed, due: "2026-03-01" }
    ],
    expenses: [
      { id: "ex-1", projectId: "p-1", name: "Display cases", amount: 25000, status: ExpenseStatus.Approved },
      { id: "ex-2", projectId: "p-1", name: "Vinyl graphics", amount: 4500, status: ExpenseStatus.Submitted, submittedOn: "2026-03-14" },
      { id: "ex-3", projectId: "p-1", name: "Lighting rig", amount: 8000, status: ExpenseStatus.InReview, sentToEoAt: "2026-03-01T10:00:00Z" }
    ],
    expenseLines: [
      { id: "el-1", expenseId: "ex-1", name: "Deposit", amount: 10000, date: "2026-03-05" }
    ],
    keyDates: [],
    templates: [],
    settings: [],
    acceptanceCriteria: [],
    projectMembers: [],
    comments: [],
    personalTasks: []
  };
}

test("weeklyDigest: summarizes active projects, gates due, flagged RAID, and pending spending", () => {
  const data = samplePortfolio();
  const digest = buildWeeklyDigest(data, {
    today: "2026-03-15",
    appUrl: "https://apps.powerapps.com/play/e/env/a/app"
  });

  assert.equal(digest.summary.activeProjects, 1, "completed projects are excluded");
  assert.equal(digest.summary.gatesDueCount, 1);
  assert.equal(digest.summary.flaggedRaidCount, 1, "closed RAID items are excluded");
  assert.equal(digest.summary.pendingSpendCount, 2);
  assert.equal(digest.summary.pendingSpendAmount, 12500);
  assert.equal(digest.summary.totalBudget, 100000);
  assert.equal(digest.summary.totalCommitted, 25000);
  assert.equal(digest.summary.totalSpent, 10000);

  assert.equal(digest.gates[0].gateName, "Design sign-off");
  assert.equal(digest.gates[0].readiness, "1/2 met");
  assert.equal(digest.gates[0].relLabel, "In 5d");
  assert.equal(digest.gates[0].url, "https://apps.powerapps.com/play/e/env/a/app?gate=gt-1#/?gate=gt-1");

  assert.equal(digest.flaggedRaid[0].name, "Glass case vendor delay");
  assert.equal(digest.flaggedRaid[0].overdue, true);
  assert.equal(digest.flaggedRaid[0].url, "https://apps.powerapps.com/play/e/env/a/app?raid=rd-1#/?raid=rd-1");

  assert.equal(digest.pendingSpend[0].stage, "submitted");
  assert.equal(digest.pendingSpend[1].stage, "witheo");
  assert.equal(digest.pendingSpend[1].stale, true);
});

test("weeklyDigest: formats subject and Outlook-safe HTML with optional PM note and escaped text", () => {
  const data = samplePortfolio();
  const digest = buildWeeklyDigest(data, {
    today: "2026-03-15",
    appUrl: "https://apps.powerapps.com/play/e/env/a/app",
    scopeLabel: "RAM"
  });

  assert.equal(digestSubject(digest), "Weekly Portfolio Digest — Mar 15, 2026");
  assert.equal(digestSubject(digest, { dev: true }), "[DEV] Weekly Portfolio Digest — Mar 15, 2026");

  const html = digestHtml(digest, {
    note: "Quick update for Monday:\nWatch <Lighting> lead times.",
    appUrl: "https://apps.powerapps.com/play/e/env/a/app"
  });
  assert.match(html, /Weekly Portfolio Digest/);
  assert.match(html, /Mar 15, 2026 · RAM/);
  assert.match(html, /Quick update for Monday:<br>Watch &lt;Lighting&gt; lead times\./);
  assert.match(html, /Design sign-off/);
  assert.match(html, /Northern Lights/);
  assert.match(html, /Glass case vendor delay/);
  assert.match(html, /Vinyl graphics/);
  assert.match(html, /Protected A/);
  assert.match(html, /Open Exhibitions Roadmap/);
});

test("weeklyDigest: pmRecipient prefers signed-in directory email and falls back to spending.pmEmail", () => {
  const users = [{ id: "u-pm", name: "Spencer Baraki", email: "spencer@gov.ab.ca" }];
  assert.deepEqual(
    pmRecipient([], { id: "u-pm", name: "Spencer Baraki" }, users),
    { email: "spencer@gov.ab.ca", name: "Spencer Baraki" }
  );
  assert.deepEqual(
    pmRecipient([{ id: "s1", name: SETTING.pmEmail, value: "pm@gov.ab.ca" }], { id: "other" }, []),
    { email: "pm@gov.ab.ca", name: undefined }
  );
});
