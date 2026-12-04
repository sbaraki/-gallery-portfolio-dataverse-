/* Plan templates: saved from a project's plan, read back tolerantly, applied to a new project. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PhaseType, ProjectType } from "../src/domain/choices.ts";
import { workdaysBetween } from "../src/domain/dates.ts";
import { createProject } from "../src/domain/setup.ts";
import { type Changes, type Outcome } from "../src/domain/stageGate.ts";
import {
  describeTemplate, readTemplate, removeTemplate, renameTemplate, saveTemplate, templateFromProject, templateRows, writeTemplate
} from "../src/domain/templates.ts";
import { normalizePortfolio, type PlanTemplate } from "../src/domain/types.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));
let n = 0;
const newId = (p: string) => `${p}-t${n++}`;
const must = (o: Outcome): Changes => { assert.ok(o.ok, o.ok ? "" : o.reason); return o as Changes; };
const refused = (o: Outcome, re: RegExp) => { assert.equal(o.ok, false); assert.match((o as { reason: string }).reason, re); };
/** A requirement with no acceptance criteria, as a version 1 template's string reads. */
const req = (name: string) => ({ name, criteria: [] as string[] });

test("template from a project: phases in order with durations, approvers and requirements in order; no dates", () => {
  const project = data.projects.find((p) => data.gateCriteria.some((c) => data.gates.some((g) => g.id === c.gateId && g.projectId === p.id)))!;
  const plan = templateFromProject(project, data);
  const phases = data.phases.filter((p) => p.projectId === project.id);
  assert.equal(plan.phases.length, phases.length);
  for (let i = 1; i < plan.phases.length; i++) assert.ok(plan.phases[i].type > plan.phases[i - 1].type, "canonical order");
  const ph = phases.find((p) => p.type === plan.phases[0].type)!;
  if (ph.start && ph.end) assert.equal(plan.phases[0].days, workdaysBetween(ph.start, ph.end) + 1);
  assert.ok(plan.phases.some((p) => p.requirements.length > 0));
  assert.ok(!writeTemplate(plan).includes("20"+"26-"), "no dates are kept");
  assert.match(describeTemplate(plan), /phases? · \d+ requirements?/);
});

test("read template: tolerant of bad rows, repeated names, order and junk; a type may repeat", () => {
  assert.deepEqual(readTemplate({ body: "not json" }), { phases: [] });
  assert.deepEqual(readTemplate({}), { phases: [] });
  const plan = readTemplate({ body: JSON.stringify({ phases: [
    { type: PhaseType.DesignDevelopment, name: " Design ", days: 12.4, requirements: ["A", " ", 3, "B "] },
    { type: PhaseType.IdeaDevelopment, days: -4, approver: " Board " },
    { type: PhaseType.IdeaDevelopment, name: "Second idea" },
    { type: PhaseType.IdeaDevelopment, name: " design " },
    { type: 42 },
    { type: PhaseType.Deinstall, requirements: ["ignored: no gate"], approver: "x" }
  ] }) });
  assert.deepEqual(plan.phases.map((p) => p.name), ["Idea development", "Second idea", "Design", "Deinstall"], "a repeated name is dropped; a repeated type is kept");
  assert.equal(plan.phases[0].days, 20, "a bad duration falls back to the usual one");
  assert.equal(plan.phases[0].approver, "Board");
  assert.deepEqual(plan.phases[2], { type: PhaseType.DesignDevelopment, name: "Design", days: 12, approver: undefined, requirements: [req("A"), req("B")] });
  assert.deepEqual(plan.phases[3].requirements, []);
  assert.equal(plan.phases[3].approver, undefined);
});

test("template rows: dated at the template's durations, carrying approver and requirements into the new project", () => {
  const plan = readTemplate({ body: writeTemplate({ phases: [
    { type: PhaseType.IdeaDevelopment, name: "Concept", days: 10, approver: "Board", requirements: [req("Brief agreed")] },
    { type: PhaseType.Implementation, name: "Build", days: 15, requirements: [req("Snag list clear"), req("Insurance signed")] }
  ] }) });
  const rows = templateRows(plan, { start: "2027-01-04", today: TODAY });
  assert.equal(rows[0].start, "2027-01-04");
  assert.equal(workdaysBetween(rows[0].start!, rows[0].end!) + 1, 10);
  assert.equal(workdaysBetween(rows[1].start!, rows[1].end!) + 1, 15);
  assert.equal(rows[0].name, "Concept");
  const c = must(createProject({ name: "From template", galleryId: "gal-408", type: ProjectType.Traveller }, rows, data, newId));
  const gates = c.creates.filter((x) => x.collection === "gates").map((x) => x.record);
  assert.deepEqual(gates.map((g) => g.forum), ["Board", undefined]);
  assert.deepEqual(c.creates.filter((x) => x.collection === "gateCriteria").map((x) => x.record.name), ["Brief agreed", "Snag list clear", "Insurance signed"]);
});

test("save, rename and delete templates: unique names; a template needs phases", () => {
  const plan = { phases: [{ type: PhaseType.IdeaDevelopment, name: "Idea", days: 5, requirements: [] }] };
  const created = must(saveTemplate(undefined, " Small show ", plan, data, newId));
  const t = created.creates[0].record as unknown as PlanTemplate;
  assert.equal(t.name, "Small show");
  assert.deepEqual(readTemplate(t), { phases: [{ ...plan.phases[0], approver: undefined }] });
  const withOne = { ...data, templates: [t] };
  refused(saveTemplate(undefined, "small SHOW", plan, withOne, newId), /already a template/);
  refused(saveTemplate(undefined, "Empty", { phases: [] }, withOne, newId), /Add phases/);
  refused(saveTemplate(undefined, " ", plan, withOne, newId), /name/);
  const replaced = must(saveTemplate(t, "Small show", { phases: [{ ...plan.phases[0], days: 9 }] }, withOne, newId));
  assert.deepEqual(Object.keys(replaced.patches[0].set), ["body"]);
  assert.deepEqual(must(renameTemplate(t, "Small show", withOne)).patches, []);
  assert.deepEqual(must(renameTemplate(t, "Pop-up", withOne)).patches[0].set, { name: "Pop-up" });
  assert.deepEqual(must(removeTemplate(t)).removes, [{ collection: "templates", id: t.id }]);
});

test("template rows: a split type (Concept, Refinement, Final) keeps its names, order and requirements", () => {
  const plan = readTemplate({ body: writeTemplate({ phases: [
    { type: PhaseType.Implementation, name: "Build", days: 10, requirements: [] },
    { type: PhaseType.DesignDevelopment, name: "Concept", days: 5, requirements: [req("Concept signed off")] },
    { type: PhaseType.DesignDevelopment, name: "Refinement", days: 5, requirements: [req("Refined")] },
    { type: PhaseType.DesignDevelopment, name: "Final", days: 5, requirements: [req("Final drawings")] }
  ] }) });
  const rows = templateRows(plan, { start: "2027-01-04", today: "2026-11-18" });
  assert.deepEqual(rows.map((r) => r.name), ["Concept", "Refinement", "Final", "Build"]);
  assert.deepEqual(rows.map((r) => r.requirements), [[req("Concept signed off")], [req("Refined")], [req("Final drawings")], []]);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].start! > rows[i - 1].end!, "back to back, no overlap");
});

test("templates carry each requirement's description and acceptance criteria, and new projects get them", () => {
  const project = data.projects.find((p) => p.id === "prj-sga")!;
  const r0 = data.gateCriteria.find((c) => c.gateId === "gate-sga-g3")!;
  const synth = {
    ...data,
    gateCriteria: data.gateCriteria.map((c) => c.id === r0.id ? { ...c, description: "The design package the fabricator builds from." } : c),
    acceptanceCriteria: [
      { id: "ac-t1", name: "Floor plan and elevations at 1:50", requirementId: r0.id, sequence: 1 },
      { id: "ac-t2", name: "Case layouts with object numbers", requirementId: r0.id, sequence: 2 }
    ]
  };
  const plan = templateFromProject(project, synth);
  const design = plan.phases.flatMap((p) => p.requirements).find((r) => r.name === r0.name)!;
  assert.equal(design.description, "The design package the fabricator builds from.");
  assert.deepEqual(design.criteria.slice(0, 2), ["Floor plan and elevations at 1:50", "Case layouts with object numbers"]);
  assert.match(describeTemplate(plan), /· \d+ checklist items$/);
  const round = readTemplate({ body: writeTemplate(plan) });
  assert.deepEqual(round.phases.flatMap((p) => p.requirements).find((r) => r.name === design.name), design, "survives a save and read");
  const rows = templateRows(round, { start: "2027-01-04", today: TODAY });
  const c = must(createProject({ name: "From SGA", galleryId: "gal-408", type: ProjectType.Traveller }, rows, synth, newId));
  const made = c.creates.find((x) => x.collection === "gateCriteria" && x.record.name === design.name)!;
  const checks = c.creates.filter((x) => x.collection === "acceptanceCriteria" && x.record.requirementId === made.record.id);
  assert.deepEqual(checks.map((x) => x.record.name), design.criteria);
  assert.ok(c.creates.indexOf(made) < c.creates.indexOf(checks[0]), "parent first");
  assert.equal(made.record.description, design.description);
});
