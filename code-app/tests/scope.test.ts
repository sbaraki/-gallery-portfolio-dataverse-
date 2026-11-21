import test from "node:test";
import assert from "node:assert/strict";
import { ProjectType, RecordStatus } from "../src/domain/choices.ts";
import { fiscalSpan, inScope, projectSpan, readScope, scopeLabel, scopeParam, scopePortfolio, scopeYears } from "../src/domain/scope.ts";
import type { Portfolio, Project } from "../src/domain/types.ts";

const p = (id: string, more: Partial<Project>): Project => ({ id, name: id, galleryId: "g-" + id, ...more } as Project);
const done = p("done", { start: "2025-05-01", end: "2025-11-30", status: RecordStatus.Complete });
const running = p("running", { start: "2026-02-01", opening: "2026-12-12", closing: "2027-06-13", end: "2027-06-25" });
const permanent = p("perm", { type: ProjectType.Permanent, start: "2026-03-01", opening: "2026-06-12" });
const undated = p("undated", {});

test("fiscal years run April 1 to March 31", () => {
  assert.deepEqual(fiscalSpan(2026), ["2026-04-01", "2027-03-31"]);
});

test("a project's span: earliest to latest date; a running permanent project has no end", () => {
  assert.deepEqual(projectSpan(running), { from: "2026-02-01", to: "2027-06-25" });
  assert.deepEqual(projectSpan(permanent), { from: "2026-03-01", to: undefined });
  assert.equal(projectSpan(undated), undefined);
});

test("scopes: current leaves out finished; a fiscal year counts what runs in it; all counts everything", () => {
  const ids = (s: Parameters<typeof inScope>[1]) => [done, running, permanent, undated].filter((x) => inScope(x, s)).map((x) => x.id);
  assert.deepEqual(ids({ kind: "current" }), ["running", "perm", "undated"]);
  assert.deepEqual(ids({ kind: "all" }), ["done", "running", "perm", "undated"]);
  assert.deepEqual(ids({ kind: "fy", year: 2025 }), ["done", "running", "perm"], "FY 2025-26 ends March 31, 2026");
  assert.deepEqual(ids({ kind: "fy", year: 2027 }), ["running", "perm"]);
  assert.deepEqual(ids({ kind: "fy", year: 2030 }), ["perm"], "a running permanent project counts every year");
});

test("the portfolio narrows to the scope's projects, galleries and sites", () => {
  const data = {
    projects: [done, running], galleries: [{ id: "g-done", locationId: "a" }, { id: "g-running", locationId: "b" }],
    locations: [{ id: "a" }, { id: "b" }]
  } as unknown as Portfolio;
  const s = scopePortfolio(data, { kind: "current" });
  assert.deepEqual(s.projects.map((x) => x.id), ["running"]);
  assert.deepEqual(s.galleries.map((g) => g.id), ["g-running"]);
  assert.deepEqual(s.locations.map((l) => l.id), ["b"]);
});

test("years offered: every year a project runs in plus this one, latest first", () => {
  assert.deepEqual(scopeYears([done, running], "2026-11-21"), [2027, 2026, 2025]);
  assert.deepEqual(scopeYears([permanent], "2026-11-21"), [2027, 2026, 2025], "open-ended reaches next year only");
  assert.deepEqual(scopeYears([], "2026-11-21"), [2026]);
});

test("labels and the page address", () => {
  assert.equal(scopeLabel({ kind: "fy", year: 2026 }), "FY 2026-27");
  assert.equal(scopeLabel({ kind: "current" }), "Current projects");
  for (const s of [{ kind: "all" }, { kind: "fy", year: 2026 }, { kind: "current" }] as const) assert.deepEqual(readScope(scopeParam(s)), s);
  assert.deepEqual(readScope("nonsense"), { kind: "current" });
});

test("money in a fiscal year: each cost counts in its recorded year, else the year of its date", async () => {
  const { fiscalYearMoney } = await import("../src/domain/scope.ts");
  const { ExpenseStatus } = await import("../src/domain/choices.ts");
  const data = {
    projects: [{ id: "a" }, { id: "b" }],
    expenses: [
      { id: "r1", name: "r1", projectId: "a", amount: 1000, status: ExpenseStatus.Approved, fiscalYear: 2026 },
      { id: "r2", name: "r2", projectId: "a", amount: 500, status: ExpenseStatus.Approved, date: "2027-02-01" },
      { id: "r3", name: "r3", projectId: "b", amount: 300, status: ExpenseStatus.Submitted, date: "2026-06-01" },
      { id: "r4", name: "r4", projectId: "b", amount: 9999, status: ExpenseStatus.Approved, fiscalYear: 2025 },
      { id: "r5", name: "r5", projectId: "elsewhere", amount: 7777, status: ExpenseStatus.Approved, fiscalYear: 2026 }
    ],
    expenseLines: [
      { id: "l1", name: "l1", expenseId: "r1", amount: 200, date: "2026-05-01" },
      { id: "l2", name: "l2", expenseId: "r4", amount: 50, date: "2026-04-03" },
      { id: "l3", name: "l3", expenseId: "r1", amount: 70, date: "2026-04-10", fiscalYear: 2025 }
    ]
  } as unknown as Parameters<typeof fiscalYearMoney>[0];
  assert.deepEqual(fiscalYearMoney(data, 2026, "2026-11-21"), { committed: 1500, inApproval: 300, spent: 250 },
    "r1 recorded + r2 from Feb 2027; r3 awaiting; l1 and l2 by date, l3 recorded in the year before; other projects left out");
});

test("a project's request years, latest first", async () => {
  const { requestYears } = await import("../src/domain/project.ts");
  const e = (id: string, more: object) => ({ id, name: id, projectId: "p", ...more });
  assert.deepEqual(requestYears([e("a", { fiscalYear: 2025 }), e("b", { date: "2026-05-01" }), e("c", { date: "2026-06-01" })] as never, "2026-11-21"), [2026, 2025]);
});
