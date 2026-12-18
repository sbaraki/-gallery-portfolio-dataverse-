import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ProjectType } from "../src/domain/choices.ts";
import { fmtDay } from "../src/domain/dates.ts";
import { collapseJourneyRows, journeyProgress, journeyRows, type JourneyRow } from "../src/domain/overviewJourney.ts";
import { indexPortfolio, planProject } from "../src/domain/stageGate.ts";
import { normalizePortfolio } from "../src/domain/types.ts";

const TODAY = "2026-12-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));
const ix = indexPortfolio(data);
const project = (id: string) => data.projects.find((p) => p.id === id)!;
const plan = (id: string, today = TODAY) => planProject(project(id), ix, today);

test("seed: the overview is one ordered journey with the public run before Deinstall", () => {
  const programme = plan("prj-408");
  const rows = journeyRows(programme, TODAY);
  assert.deepEqual(rows.map((row) => row.name), [
    "Idea development", "Content development", "Design development", "Implementation", "Public run", "Deinstall"
  ]);
  assert.deepEqual(rows.slice(0, 4).map((row) => row.state), ["passed", "passed", "conditional", "in-review"]);
  assert.equal(rows[0].timing?.short, "decided Apr 23");
  assert.equal(rows[3].current, true);
  assert.equal(rows[3].tone, "brand");
  assert.equal(rows[4].count, "in 56 days");
  assert.equal(rows[4].tone, "run");
  assert.equal(rows[5].locked, true);
  assert.deepEqual(journeyProgress(programme), { passed: 3, total: 4 });
  assert.equal(collapseJourneyRows(rows, false).hidden, 0, "six rows need no disclosure");
});

test("hold and locked rows keep their existing assessment and lock state", () => {
  const today = "2026-11-18";
  const rows = journeyRows(plan("prj-sga", today), today);
  const current = rows.find((row) => row.current)!;
  assert.equal(current.state, "hold");
  assert.equal(current.tone, "bad");
  const locked = rows.find((row) => row.plan?.phase.id === "ph-sga-4")!;
  assert.equal(locked.locked, true);
  assert.equal(locked.tone, "neutral");
});

test("live and ended public runs reuse the existing opening states", () => {
  const liveToday = "2026-11-18";
  const live = journeyRows(plan("prj-205", liveToday), liveToday).find((row) => row.kind === "opening")!;
  assert.equal(live.state, "live");
  assert.equal(live.count, "Now open");
  assert.equal(live.current, true);
  assert.equal(live.tone, "run");

  const endedToday = "2028-01-01";
  const ended = journeyRows(plan("prj-205", endedToday), endedToday).find((row) => row.kind === "opening")!;
  assert.equal(ended.state, "ended");
  assert.equal(ended.count, "Run ended");
  assert.equal(ended.tone, "neutral");
});

test("an unscheduled opening is neutral and a permanent opening keeps its singular label", () => {
  const unscheduledProject = { ...project("prj-408"), opening: undefined, closing: undefined };
  const unscheduled = journeyRows(planProject(unscheduledProject, ix, TODAY), TODAY).find((row) => row.kind === "opening")!;
  assert.equal(unscheduled.state, "unset");
  assert.equal(unscheduled.count, "Not scheduled");
  assert.equal(unscheduled.tone, "neutral");

  const permanent = data.projects.find((p) => p.type === ProjectType.Permanent)!;
  const today = permanent.opening!;
  const opening = journeyRows(planProject(permanent, ix, today), today).find((row) => row.kind === "opening")!;
  assert.equal(opening.name, "Opening");
  assert.equal(opening.count, "Open");
  assert.equal(opening.dates, fmtDay(permanent.opening));
});

test("no gates produces no progress count", () => {
  const withoutGates = { ...data, gates: [], gateDecisions: [] };
  const programme = planProject(project("prj-408"), indexPortfolio(withoutGates), TODAY);
  assert.deepEqual(journeyProgress(programme), { passed: 0, total: 0 });
});

const disclosureRow = (key: string, completed: boolean, current = false, kind: JourneyRow["kind"] = "phase"): JourneyRow => ({
  key,
  kind,
  name: key,
  state: completed ? "passed" : "upcoming",
  tone: completed ? "ok" : "neutral",
  completed,
  current,
  locked: false
});

test("disclosure hides only the oldest completed phases and protects current, next, and Public run", () => {
  const rows = [
    disclosureRow("a", true),
    disclosureRow("b", true),
    disclosureRow("c", true),
    disclosureRow("d", true),
    disclosureRow("current", false, true),
    disclosureRow("next", false),
    disclosureRow("opening", false, false, "opening"),
    disclosureRow("future-1", false),
    disclosureRow("future-2", false)
  ];
  const collapsed = collapseJourneyRows(rows, false);
  assert.equal(collapsed.hidden, 3);
  assert.equal(collapsed.total, 9);
  assert.deepEqual(collapsed.visible.map((row) => row.key), ["d", "current", "next", "opening", "future-1", "future-2"]);

  const expanded = collapseJourneyRows(rows, true);
  assert.equal(expanded.hidden, 0);
  assert.equal(expanded.visible.length, rows.length);
});
