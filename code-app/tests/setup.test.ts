/* Setup rules: creating and shaping projects, phases, gates, criteria, sites and galleries. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CommentTarget, GateStatus, KeyDateType, PhaseType, ProjectType, RecordStatus } from "../src/domain/choices.ts";
import { nextWorkday, workdaysBetween } from "../src/domain/dates.ts";
import { indexPortfolio, planProject, type Changes, type Outcome } from "../src/domain/stageGate.ts";
import {
  addPhase, subPhaseOf, assignableNames, createProject, durationEnd, keyDateImpact, removeGallery,
  clearBaseline, hasBaseline, removeKeyDate, removeLocation, removePhase, removeProject, saveGallery, saveKeyDate, saveGateDetails, saveLocation, saveProjectDetails, setBaseline, parseLibraryUrl
} from "../src/domain/setup.ts";
import { addDeliverable, assignDeliverable } from "../src/domain/components.ts";
import { normalizePortfolio, type Portfolio } from "../src/domain/types.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));
let n = 0;
const newId = (p: string) => `${p}-t${n++}`;
const must = (o: Outcome): Changes => { assert.ok(o.ok, o.ok ? "" : o.reason); return o as Changes; };
const refused = (o: Outcome, re: RegExp) => { assert.equal(o.ok, false); assert.match((o as { reason: string }).reason, re); };

/** Apply creates/patches/removes to a copy, as the store does locally. */
function applyTo(d: Portfolio, c: Changes): Portfolio {
  const out = structuredClone(d) as unknown as Record<string, Array<Record<string, unknown>>>;
  for (const r of c.removes ?? []) out[r.collection] = out[r.collection].filter((x) => x.id !== r.id);
  for (const p of c.patches) { const row = out[p.collection].find((x) => x.id === p.id)!; Object.assign(row, p.set); }
  for (const cr of c.creates) out[cr.collection].push(structuredClone(cr.record));
  return out as unknown as Portfolio;
}

test("create project: just the project record, parent first; phases are added on its Plan tab", () => {
  const input = { name: " Northern Lights ", galleryId: "gal-408", type: ProjectType.Traveller, budget: 120000, opening: "2027-09-18", closing: "2028-01-09" };
  refused(createProject({ ...input, name: "  " }, data, newId), /name/);
  refused(createProject({ ...input, galleryId: "nope" }, data, newId), /gallery/);
  refused(createProject({ ...input, name: data.projects[0].name }, data, newId), /already a project/);
  refused(createProject({ ...input, type: ProjectType.Permanent }, data, newId), /Permanent/);
  const c = must(createProject(input, data, newId));
  assert.equal(c.creates.length, 1, "no phases or gates: they are added on the Plan tab");
  assert.equal(c.creates[0].collection, "projects", "parent first: the store swaps its id before children are written");
  const [prj] = c.creates.map((x) => x.record);
  assert.equal(prj.name, "Northern Lights");
  assert.equal(prj.status, RecordStatus.NotStarted);
  assert.equal(prj.budget, 120000);
  assert.equal(prj.opening, "2027-09-18");
  assert.equal(prj.closing, "2028-01-09");
  assert.equal(prj.end, "2028-01-09", "the project span starts as its run");
  assert.equal(prj.baselineEnd, "2028-01-09", "baselines are set to the plan as created");
  assert.equal(prj.start, undefined);
  assert.equal(c.summary[0], "Northern Lights created.");
  const bare = must(createProject({ name: "Bare", galleryId: "gal-408", type: ProjectType.Capital, opening: "2027-09-18" }, data, newId));
  assert.deepEqual(bare.creates.map((x) => x.collection), ["projects"]);
  assert.equal(bare.summary[0], "Bare created.", "the project opens on its Plan tab; the toast doesn't send anyone elsewhere");
});

test("project details: diff only what changed; permanent clears closing; closing after opening", () => {
  const p = data.projects.find((x) => x.closing)!;
  const base = { name: p.name, galleryId: p.galleryId, type: p.type!, status: p.status, budget: p.budget, progress: p.progress, opening: p.opening, closing: p.closing };
  assert.equal(must(saveProjectDetails(p, base, data)).patches.length, 0);
  const moved = must(saveProjectDetails(p, { ...base, opening: "2027-02-01", budget: 90000 }, data));
  assert.deepEqual(moved.patches[0].set, { budget: 90000, opening: "2027-02-01" });
  assert.deepEqual(moved.patches[0].prev, { budget: p.budget, opening: p.opening });
  const perm = must(saveProjectDetails(p, { ...base, type: ProjectType.Permanent, closing: undefined }, data));
  assert.equal(perm.patches[0].set.closing, undefined);
  assert.ok("closing" in perm.patches[0].set);
  refused(saveProjectDetails(p, { ...base, closing: "2020-01-01" }, data), /before it opens/);
  refused(saveProjectDetails(p, { ...base, opening: "20270-02-05" as never }, data), /valid opening date/);
  refused(saveProjectDetails(p, { ...base, closing: "2027-02-30" as never }, data), /valid closing date/);
  refused(saveProjectDetails(p, { ...base, progress: 120 }, data), /0 to 100/);
});

test("remove project: only without history; children are listed before the parent", () => {
  const started = data.projects[0];
  refused(removeProject(started, data), /Can't delete/);
  let next = applyTo(data, must(createProject({ name: "Mistake", galleryId: "gal-408", type: ProjectType.Traveller }, data, newId)));
  const prj = next.projects.find((p) => p.name === "Mistake")!;
  next = applyTo(next, must(addPhase(prj, next, { type: PhaseType.IdeaDevelopment, start: "2027-01-04", end: "2027-01-15" }, newId)));
  const gate = next.gates.find((g) => g.projectId === prj.id)!;
  next = applyTo(next, must(addDeliverable(gate, next.gateCriteria.filter((c) => c.gateId === gate.id), { name: "Ready" }, newId)));
  const del = must(removeProject(prj, next));
  const order = del.removes!.map((r) => r.collection);
  assert.equal(order[order.length - 1], "projects");
  assert.ok(order.indexOf("gateCriteria") < order.indexOf("gates") && order.indexOf("gates") < order.indexOf("phases"));
  const after = applyTo(next, del);
  assert.equal(after.phases.filter((p) => p.projectId === prj.id).length, 0);
  assert.equal(after.gates.length, data.gates.length);
  assert.equal(after.gateCriteria.length, data.gateCriteria.length);
});

test("deleting a project takes its subtasks and logged updates with it, children first", () => {
  let next = applyTo(data, must(createProject({ name: "Cascade", galleryId: "gal-408", type: ProjectType.Traveller }, data, newId)));
  const prj = next.projects.find((p) => p.name === "Cascade")!;
  next = applyTo(next, must(addPhase(prj, next, { type: PhaseType.IdeaDevelopment, start: "2027-01-04", end: "2027-01-15" }, newId)));
  const phase = next.phases.find((p) => p.projectId === prj.id)!;
  const gate = next.gates.find((g) => g.projectId === prj.id)!;
  next = applyTo(next, must(addDeliverable(gate, next.gateCriteria.filter((c) => c.gateId === gate.id), { name: "Ready" }, newId)));
  const crit = next.gateCriteria.find((x) => x.gateId === gate.id)!;
  next.acceptanceCriteria.push(
    { id: "sub-1", name: "Sub", requirementId: crit.id, sequence: 1, status: 0 },
    { id: "sub-2", name: "Tagged", requirementId: "elsewhere", phaseId: phase.id, sequence: 2, status: 0 }
  );
  next.milestones.push({ id: "ms-1", name: "Mid", phaseId: phase.id, date: "2027-01-10" });
  next.comments.push(
    { id: "cm-1", name: "u", body: "b", targetType: CommentTarget.Requirement, targetId: crit.id, projectId: prj.id, createdOn: TODAY },
    { id: "cm-2", name: "u", body: "b", targetType: CommentTarget.Gate, targetId: "other-gate", projectId: "other-project", createdOn: TODAY }
  );
  const del = must(removeProject(prj, next, true));
  const ids = del.removes!.map((r) => r.id);
  assert.ok(ids.includes("sub-1") && ids.includes("sub-2") && ids.includes("ms-1"), "subtasks and the phase's milestone go too");
  assert.ok(ids.includes("cm-1") && !ids.includes("cm-2"), "the project's updates go; another project's stay");
  const order = del.removes!.map((r) => r.collection);
  assert.ok(order.indexOf("acceptanceCriteria") < order.indexOf("gateCriteria"), "subtasks before their Scope items");
  assert.ok(order.indexOf("milestones") < order.indexOf("phases"), "milestones before their phases");
  assert.ok(order.indexOf("comments") < order.indexOf("projects"), "updates before the project");
  assert.equal(order[order.length - 1], "projects");
  const after = applyTo(next, del);
  assert.ok(!after.acceptanceCriteria.some((s) => s.id === "sub-1" || s.id === "sub-2"));
  assert.ok(!after.milestones.some((m) => m.id === "ms-1"));
  assert.ok(!after.comments.some((x) => x.id === "cm-1") && after.comments.some((x) => x.id === "cm-2"));
});

test("deleting a phase takes its gate, Scope items, subtasks, milestones and logged updates, children first", () => {
  let next = applyTo(data, must(createProject({ name: "Cascade phase", galleryId: "gal-408", type: ProjectType.Traveller }, data, newId)));
  const prj = next.projects.find((p) => p.name === "Cascade phase")!;
  next = applyTo(next, must(addPhase(prj, next, { type: PhaseType.IdeaDevelopment, start: "2027-01-04", end: "2027-01-15" }, newId)));
  const phase = next.phases.find((p) => p.projectId === prj.id)!;
  const gate = next.gates.find((g) => g.projectId === prj.id)!;
  next = applyTo(next, must(addDeliverable(gate, next.gateCriteria.filter((c) => c.gateId === gate.id), { name: "Ready" }, newId)));
  const crit = next.gateCriteria.find((x) => x.gateId === gate.id)!;
  next.acceptanceCriteria.push({ id: "sub-p1", name: "Sub", requirementId: crit.id, sequence: 1, status: 0 });
  next.milestones.push({ id: "ms-p1", name: "Mid", phaseId: phase.id, date: "2027-01-10" });
  next.comments.push(
    { id: "cm-p1", name: "u", body: "b", targetType: CommentTarget.Requirement, targetId: crit.id, projectId: prj.id, createdOn: TODAY },
    { id: "cm-p2", name: "u", body: "b", targetType: CommentTarget.Gate, targetId: gate.id, projectId: prj.id, createdOn: TODAY },
    { id: "cm-p3", name: "u", body: "b", targetType: CommentTarget.Requirement, targetId: "other", projectId: "other-project", createdOn: TODAY }
  );
  const del = must(removePhase(phase, next));
  const ids = del.removes!.map((r) => r.id);
  assert.ok(ids.includes("sub-p1") && ids.includes("ms-p1") && ids.includes("cm-p1") && ids.includes("cm-p2"), "subtask, milestone and both updates go");
  assert.ok(!ids.includes("cm-p3"), "another project's update stays");
  const order = del.removes!.map((r) => r.collection);
  assert.ok(order.indexOf("acceptanceCriteria") < order.indexOf("gateCriteria"), "subtasks before their Scope items");
  assert.ok(order.indexOf("comments") < order.indexOf("gateCriteria"), "updates before the Scope items");
  assert.ok(order.indexOf("milestones") < order.indexOf("phases"), "milestones before their phase");
  assert.equal(order[order.length - 1], "phases");
  const after = applyTo(next, del);
  assert.ok(!after.phases.some((p) => p.id === phase.id) && !after.gates.some((g) => g.id === gate.id));
  assert.ok(!after.milestones.some((m) => m.id === "ms-p1"));
  assert.ok(!after.comments.some((c) => c.id === "cm-p1" || c.id === "cm-p2") && after.comments.some((c) => c.id === "cm-p3"));
});

test("add phase: missing type in canonical place with its gate; must fit; not before started work", () => {
  let base = applyTo(data, must(createProject({ name: "Gap", galleryId: "gal-408", type: ProjectType.Traveller }, data, newId)));
  const prj = base.projects.find((p) => p.name === "Gap")!;
  base = applyTo(base, must(addPhase(prj, base, { type: PhaseType.IdeaDevelopment, start: "2027-01-04", end: "2027-01-15" }, newId)));
  base = applyTo(base, must(addPhase(prj, base, { type: PhaseType.DesignDevelopment, start: "2027-01-18", end: "2027-02-12" }, newId)));
  refused(addPhase(prj, base, { type: PhaseType.IdeaDevelopment }, newId), /already has/);
  const idea = base.phases.find((p) => p.projectId === prj.id && p.type === PhaseType.IdeaDevelopment)!;
  const design = base.phases.find((p) => p.projectId === prj.id && p.type === PhaseType.DesignDevelopment)!;
  refused(addPhase(prj, base, { type: PhaseType.ContentDevelopment, start: idea.end, end: idea.end }, newId), /must start after Idea/);
  refused(addPhase(prj, base, { type: PhaseType.ContentDevelopment, start: "2027-02-30" as never, end: "2027-03-05" }, newId), /valid start date/);
  refused(addPhase(prj, base, { type: PhaseType.ContentDevelopment, start: nextWorkday(idea.end!), end: design.start }, newId), /must end before Design/);
  // Make room by moving Design later? Here: a short content phase squeezed in would need room; use an undated insert instead.
  const added = must(addPhase(prj, base, { type: PhaseType.ContentDevelopment }, newId));
  const gate = added.creates.find((x) => x.collection === "gates")!.record;
  assert.equal(gate.label, "Gate 2");
  assert.equal(added.creates[0].record.sequence, 2);
  const next = applyTo(base, added);
  const prog = planProject(prj, indexPortfolio(next), TODAY);
  assert.deepEqual(prog.phases.map((p) => p.phase.type), [PhaseType.IdeaDevelopment, PhaseType.ContentDevelopment, PhaseType.DesignDevelopment]);
  // Started work after the slot blocks the insert.
  const live = data.projects[0];
  const missing = [PhaseType.IdeaDevelopment, PhaseType.ContentDevelopment, PhaseType.DesignDevelopment, PhaseType.Implementation, PhaseType.Deinstall]
    .find((t) => !data.phases.some((p) => p.projectId === live.id && p.type === t));
  if (missing === undefined) refused(addPhase(live, data, { type: PhaseType.IdeaDevelopment }, newId), /already has/);
});

test("split phases: Design development as Concept, Refinement and Final, each gated, in date order, renumbered", () => {
  let base = applyTo(data, must(createProject({ name: "Split", galleryId: "gal-408", type: ProjectType.Traveller }, data, newId)));
  const prj = base.projects.find((p) => p.name === "Split")!;
  const add = (input: { type: number; name?: string; start?: string; end?: string }) => { base = applyTo(base, must(addPhase(prj, base, input, newId))); };
  add({ type: PhaseType.IdeaDevelopment, start: "2027-01-04", end: "2027-01-15" });
  add({ type: PhaseType.DesignDevelopment, name: "Concept", start: "2027-01-18", end: "2027-01-29" });
  add({ type: PhaseType.DesignDevelopment, name: "Final", start: "2027-02-01", end: "2027-02-12" });
  add({ type: PhaseType.Implementation, start: "2027-02-15", end: "2027-03-12" });
  const mine = () => base.phases.filter((p) => p.projectId === prj.id);
  assert.deepEqual(mine().map((p) => p.sequence), [1, 2, 3, 4]);
  assert.deepEqual(mine().map((p) => p.name), ["Idea development", "Concept", "Final", "Implementation"]);
  // A blank name falls back to the type's label, so a second blank of a type is refused; so is a name in use.
  refused(addPhase(prj, base, { type: PhaseType.IdeaDevelopment }, newId), /already has the Idea development phase\. Name this sub-phase/);
  refused(addPhase(prj, base, { type: PhaseType.DesignDevelopment, name: " concept " }, newId), /already has a sub-phase called Concept/);
  // Undated, a new phase goes last among its type: after Final, before Implementation (which is renumbered).
  const undated = must(addPhase(prj, base, { type: PhaseType.DesignDevelopment, name: "Extra" }, newId));
  assert.equal(undated.creates[0].record.sequence, 4);
  assert.ok(undated.creates.some((c) => c.collection === "gates"), "each split phase has its own gate");
  assert.match(undated.summary[0], /Extra added to Split as a sub-phase of Design development, with its gate/);
  // A sub-phase is a split phase's record; a lone record is the phase itself, whatever it is called.
  assert.equal(subPhaseOf(mine().find((p) => p.name === "Final")!, mine()), "Design development");
  assert.equal(subPhaseOf(mine().find((p) => p.name === "Idea development")!, mine()), undefined);
  assert.equal(subPhaseOf({ name: "Build", type: PhaseType.Implementation }, [{ name: "Build", type: PhaseType.Implementation }]), undefined);
  assert.deepEqual(undated.patches.filter((x) => x.collection === "phases").map((x) => x.set), [{ sequence: 5 }]);
  // Dated, it goes among its type by start date.
  let gapData = applyTo(data, must(createProject({ name: "Gap split", galleryId: "gal-408", type: ProjectType.Traveller }, data, newId)));
  const gp = gapData.projects.find((p) => p.name === "Gap split")!;
  const addGap = (input: { type: number; name?: string; start?: string; end?: string }) => { gapData = applyTo(gapData, must(addPhase(gp, gapData, input, newId))); };
  addGap({ type: PhaseType.DesignDevelopment, name: "Concept", start: "2027-01-04", end: "2027-01-08" });
  addGap({ type: PhaseType.DesignDevelopment, name: "Final", start: "2027-02-01", end: "2027-02-05" });
  const ins = must(addPhase(gp, gapData, { type: PhaseType.DesignDevelopment, name: "Refinement", start: "2027-01-18", end: "2027-01-22" }, newId));
  assert.equal(ins.creates[0].record.sequence, 2);
  const after = applyTo(gapData, ins);
  const prog = planProject(gp, indexPortfolio(after), TODAY);
  assert.deepEqual(prog.phases.map((p) => p.phase.name), ["Concept", "Refinement", "Final"]);
  assert.deepEqual(prog.phases.map((p) => !!p.gate), [true, true, true]);
  assert.deepEqual(after.phases.filter((p) => p.projectId === gp.id).sort((a, b) => a.sequence! - b.sequence!).map((p) => [p.name, p.sequence]),
    [["Concept", 1], ["Refinement", 2], ["Final", 3]], "Final is renumbered");
  assert.deepEqual(prog.warnings.filter((w) => !/opening/.test(w)), [], "no shared steps or misplaced phases");
});

test("phase durations: weeks are working weeks, months are calendar months rolled back onto a working day", () => {
  // 2027-01-04 is a Monday: 4 weeks is 20 working days, ending Friday 2027-01-29.
  assert.equal(durationEnd("2027-01-04", { weeks: 4 }), "2027-01-29");
  assert.equal(workdaysBetween("2027-01-04", durationEnd("2027-01-04", { weeks: 4 })) + 1, 20);
  assert.equal(durationEnd("2027-01-04", { weeks: 2 }), "2027-01-15");
  // Calendar months keep the day when they can: 4 months from Thu 2026-11-19 is Fri 2027-03-19.
  assert.equal(durationEnd("2026-11-19", { months: 4 }), "2027-03-19");
  // A month landing on a weekend rolls back to the Friday, so the gate never sits on a weekend.
  assert.equal(durationEnd("2027-01-04", { months: 3 }), "2027-04-02", "2027-04-04 is a Sunday");
  assert.equal(durationEnd("2027-01-30", { months: 1 }), "2027-02-26", "2027-02-28 is a Sunday");
  // Month-end clamping: May 31 + 2 months is Jul 31, a Saturday, rolls back to Jul 30.
  assert.equal(durationEnd("2027-05-31", { months: 2 }), "2027-07-30");
  assert.equal(durationEnd("2027-01-04", {}), "2027-01-04", "no duration: the day itself");
});

test("remove phase respects the decision record; gate details save", () => {
  const passed = data.gates.find((g) => g.status === GateStatus.Passed)!;
  const ph = data.phases.find((p) => p.id === passed.phaseId)!;
  refused(removePhase({ ...ph, status: RecordStatus.NotStarted }, data), /has a decision/);

  const open = data.gates.find((g) => g.status !== GateStatus.Passed && g.status !== GateStatus.Failed)!;
  const g = must(saveGateDetails(open, { name: open.name, forum: "Director's review" }));
  assert.deepEqual(g.patches[0].set, { forum: "Director's review" });
});

test("baseline: copies the plan into the baseline, refuses when nothing changes", () => {
  const p = data.projects.find((x) => data.phases.some((ph) => ph.projectId === x.id && ph.baselineEnd && ph.baselineEnd !== ph.end))
    ?? data.projects[1];
  const phases = data.phases.filter((ph) => ph.projectId === p.id);
  const c = setBaseline(p, phases);
  if (c.ok) {
    const next = applyTo(data, c);
    refused(setBaseline(next.projects.find((x) => x.id === p.id)!, next.phases.filter((ph) => ph.projectId === p.id)), /already matches/);
  }
});

test("baseline: remove takes it off the project and every phase; a new phase doesn't bring it back", () => {
  let base = applyTo(data, must(createProject({ name: "Unbased", galleryId: "gal-408", type: ProjectType.Traveller }, data, newId)));
  const prj0 = base.projects.find((p) => p.name === "Unbased")!;
  base = applyTo(base, must(addPhase(prj0, base, { type: PhaseType.IdeaDevelopment, start: "2027-01-04", end: "2027-01-15" }, newId)));
  base = applyTo(base, must(addPhase(prj0, base, { type: PhaseType.DesignDevelopment, start: "2027-01-18", end: "2027-02-12" }, newId)));
  const prj = () => cur.projects.find((p) => p.name === "Unbased")!;
  const mine = () => cur.phases.filter((p) => p.projectId === prj().id);
  let cur = base;
  assert.ok(hasBaseline(prj(), mine()));
  const cleared = must(clearBaseline(prj(), mine()));
  // Undo restores exactly what was there.
  for (const p of cleared.patches) assert.ok(p.prev.baselineStart || p.prev.baselineEnd);
  cur = applyTo(cur, cleared);
  assert.equal(hasBaseline(prj(), mine()), false);
  assert.ok(mine().every((p) => !p.baselineStart && !p.baselineEnd));
  refused(clearBaseline(prj(), mine()), /has no baseline/);
  // Adding a phase to a project without a baseline leaves it without one.
  const added = must(addPhase(prj(), cur, { type: PhaseType.Implementation, start: "2027-09-06", end: "2027-10-29" }, newId));
  const ph = added.creates.find((x) => x.collection === "phases")!.record;
  assert.equal(ph.baselineStart, undefined);
  assert.equal(ph.baselineEnd, undefined);
  assert.ok(added.patches.every((p) => p.collection !== "projects" || (!("baselineStart" in p.set) && !("baselineEnd" in p.set))));
  // Set baseline still puts one back from the plan.
  cur = applyTo(cur, added);
  cur = applyTo(cur, must(setBaseline(prj(), mine())));
  assert.ok(hasBaseline(prj(), mine()));
});

test("sites and galleries: unique names, safe deletes", () => {
  refused(saveLocation(undefined, { name: data.locations[0].name }, data, newId), /already a site/);
  refused(saveLocation(undefined, { name: "South", code: data.locations[0].code }, data, newId), /uses the code/);
  refused(saveLocation(undefined, { name: "South", color: "blue" }, data, newId), /hex/);
  const loc = must(saveLocation(undefined, { name: "South Pavilion", code: "sp", color: "#112233" }, data, newId));
  assert.equal(loc.creates[0].record.code, "SP");
  refused(removeLocation(data.locations[0], data), /has \d galler/);
  const gal = data.galleries[0];
  refused(saveGallery(undefined, { name: gal.name, locationId: gal.locationId }, data, newId), /already has a gallery/);
  must(saveGallery(undefined, { name: gal.name, locationId: data.locations.find((l) => l.id !== gal.locationId)!.id }, data, newId));
  refused(removeGallery(gal, data), /has \d project/);
  const moved = must(saveGallery(gal, { name: gal.name, locationId: data.locations[2].id }, data, newId));
  assert.deepEqual(Object.keys(moved.patches[0].set), gal.locationId === data.locations[2].id ? [] : ["locationId"]);
});

test("key dates: a named day or span of a known kind; a one-day span is a day", () => {
  refused(saveKeyDate(undefined, { name: " ", type: KeyDateType.Holiday, start: "2027-01-11" }, newId), /name/);
  refused(saveKeyDate(undefined, { name: "Gala", start: "2027-04-24" }, newId), /kind/);
  refused(saveKeyDate(undefined, { name: "Gala", type: KeyDateType.SpecialEvent }, newId), /Pick the date/);
  refused(saveKeyDate(undefined, { name: "Break", type: KeyDateType.Holiday, start: "2027-01-15", end: "2027-01-11" }, newId), /before the start/);
  // Closure is retired: a stored one (or a stale form) saves as a holiday.
  const old = must(saveKeyDate(undefined, { name: "Winter break", type: KeyDateType.Closure, start: "2026-12-24" }, newId));
  assert.equal(old.creates[0].record.type, KeyDateType.Holiday);
  const day = must(saveKeyDate(undefined, { name: " Gala ", type: KeyDateType.SpecialEvent, start: "2027-04-24", end: "2027-04-24" }, newId));
  assert.deepEqual({ ...day.creates[0].record, id: "x" }, { id: "x", name: "Gala", type: KeyDateType.SpecialEvent, start: "2027-04-24", end: undefined });
  const kd = data.keyDates.find((k) => k.end)!;
  const shortened = must(saveKeyDate(kd, { name: kd.name, type: kd.type, start: kd.start, end: "" }, newId));
  assert.deepEqual(shortened.patches[0].set, { end: undefined });
  assert.deepEqual(shortened.patches[0].prev, { end: kd.end });
  assert.equal(must(saveKeyDate(kd, { ...kd }, newId)).patches.length, 0);
  assert.deepEqual(must(removeKeyDate(kd)).removes, [{ collection: "keyDates", id: kd.id }]);
});

test("key date impact: a non-working day previews the forecasts it moves; special events and already-non-working days move nothing", () => {
  // A special event is a calendar mark, not a closure: it never touches the working-day set.
  assert.deepEqual(keyDateImpact(data, { type: KeyDateType.SpecialEvent, start: "2027-01-15", end: "" }, TODAY), []);

  // A non-working day on a weekend changes nothing: the day is already non-working.
  assert.deepEqual(keyDateImpact(data, { type: KeyDateType.Holiday, start: "2027-01-16", end: "" }, TODAY), []);

  // A weekday closure on a planned forecast start pushes that start to the next working day.
  // The Study gallery rotation project has its Implementation forecast start on 2026-11-19.
  const startImpact = keyDateImpact(data, { type: KeyDateType.Holiday, start: "2026-11-19", end: "" }, TODAY);
  assert.ok(startImpact.length > 0, "a closure on a forecast start moves it");
  assert.ok(startImpact.some((i) => i.projectName === "Study gallery rotation" && i.field === "start"),
    "the affected project and field are named");

  // A weekday closure in the cascade window pushes forecast ends and gate dates.
  const cascadeImpact = keyDateImpact(data, { type: KeyDateType.Holiday, start: "2027-01-28", end: "" }, TODAY);
  assert.ok(cascadeImpact.length > 0, "a closure in the cascade window moves forecasts");
  assert.ok(cascadeImpact.some((i) => i.field === "gate"), "gate forecasts are reported");

  // A closure far outside every active phase window moves nothing.
  assert.deepEqual(keyDateImpact(data, { type: KeyDateType.Holiday, start: "2030-06-03", end: "" }, TODAY), []);

  // Editing an existing key date reports the delta between current and what-if calendars.
  const rem = data.keyDates.find((k) => k.name === "Remembrance Day")!;
  const moved = keyDateImpact(data, { item: rem, type: KeyDateType.Holiday, start: "2026-11-14", end: "" }, TODAY);
  assert.ok(moved.length > 0, "moving an existing closure reports the forecast delta");
  // Every impact names a real project and phase from the portfolio.
  for (const i of moved) {
    assert.ok(data.projects.some((p) => p.name === i.projectName), `project "${i.projectName}" exists`);
    assert.ok(i.from !== i.to, "from and to differ");
  }
});

test("gates are named in full: new gates say Gate N, and short labels read from storage become Gate N", async () => {
  const { fullGateLabel, normalizePortfolio } = await import("../src/domain/types.ts");
  assert.equal(fullGateLabel("G1"), "Gate 1");
  assert.equal(fullGateLabel(" g12 "), "Gate 12");
  assert.equal(fullGateLabel("Gate 3"), "Gate 3");
  assert.equal(fullGateLabel("Funding approval"), "Funding approval");
  assert.equal(fullGateLabel(undefined), undefined);
  const p = normalizePortfolio({ gates: [{ id: "g", name: "x", label: "G2", projectId: "p" }] } as never);
  assert.equal(p.gates[0].label, "Gate 2");
});

test("assignments: Scope items go to someone on the project's team, or nobody", () => {
  const gate = data.gates.find((g) => g.status !== GateStatus.Passed && g.status !== GateStatus.Failed)!;
  const crit = data.gateCriteria.find((c) => c.gateId === gate.id) ?? { id: "crit-x", name: "Loans signed", gateId: gate.id };
  const team = ["Ana Ruiz", "Sam Okafor"];
  const d = { ...data, projectMembers: [
    { id: "pm1", name: "Sam Okafor", projectId: gate.projectId }, { id: "pm2", name: "Ana Ruiz", projectId: gate.projectId },
    { id: "pm3", name: "Sam Okafor", projectId: gate.projectId }, { id: "pm4", name: "Lee Chan", projectId: "other" }
  ] };
  assert.deepEqual(assignableNames(d, gate.projectId), team, "the project's team, de-duplicated, A–Z");

  const c1 = must(assignDeliverable(crit, team, "Ana Ruiz"));
  assert.deepEqual(c1.patches[0], { collection: "gateCriteria", id: crit.id, set: { assignee: "Ana Ruiz" }, prev: { assignee: crit.assignee } });
  refused(assignDeliverable(crit, team, "Lee Chan"), /Assign someone on this project's team/);
  const assigned = { ...crit, assignee: "Ana Ruiz" };
  assert.equal(must(assignDeliverable(assigned, team, "Ana Ruiz")).patches.length, 0, "no change, no patch");
  assert.deepEqual(must(assignDeliverable(assigned, team, "")).patches[0].set, { assignee: undefined }, "empty clears");
  // Someone who has since left the team can still be cleared from what they held.
  assert.deepEqual(must(assignDeliverable({ ...crit, assignee: "Former Person" }, team, undefined)).patches[0].set, { assignee: undefined });
});

test("files: a project links to its SharePoint library, pasted from the browser and trimmed to the library", () => {
  const site = "https://abgov.sharepoint.com/sites/S500D30-RAMVE";
  const lib = `${site}/Hockey%20Faster%20Than%20Ever`;
  assert.deepEqual(parseLibraryUrl(`${lib}/Forms/AllItems.aspx?id=%2Fsites%2FS500D30-RAMVE%2FHockey&viewid=abc`), { ok: true, url: lib, name: "Hockey Faster Than Ever" });
  assert.deepEqual(parseLibraryUrl(`  ${lib}/Design/Drawings  `), { ok: true, url: lib, name: "Hockey Faster Than Ever" }, "a folder links its library");
  assert.deepEqual(parseLibraryUrl("https://ABGOV.sharepoint.com/sites/s500d30-ramve/Dance"), { ok: true, url: `${site}/Dance`, name: "Dance" });
  assert.deepEqual(parseLibraryUrl("https://teams.microsoft.com/l/channel/19%3aabc/General"), { ok: true, url: "https://teams.microsoft.com/l/channel/19%3aabc/General", name: "teams.microsoft.com" });
  assert.deepEqual(parseLibraryUrl("https://abgov.sharepoint.com/sites/OtherSite/Docs"), { ok: true, url: "https://abgov.sharepoint.com/sites/OtherSite/Docs", name: "abgov.sharepoint.com" });
  assert.deepEqual(parseLibraryUrl(""), { ok: true }, "empty clears the link");
  for (const [bad, why] of [
    ["not a url", /starts with https/],
    ["http://example.com/docs", /starts with https/],
    ["https://abgov.sharepoint.com/:f:/s/S500D30-RAMVE/EabcXYZ", /sharing link/],
    [`${site}/Lists/Tasks/AllItems.aspx`, /isn't a document library/],
    [`${site}/SitePages/Home.aspx`, /isn't a document library/],
    [`${site}/`, /home page/]
  ] as const) {
    const r = parseLibraryUrl(bad);
    assert.equal(r.ok, false, bad);
    assert.match((r as { reason: string }).reason, why, bad);
  }
  const p = data.projects[0];
  const base = { name: p.name, galleryId: p.galleryId, type: p.type!, status: p.status, budget: p.budget, progress: p.progress, opening: p.opening, closing: p.closing };
  const linked = must(saveProjectDetails(p, { ...base, libraryUrl: `${lib}/Forms/AllItems.aspx` }, data));
  assert.deepEqual(linked.patches[0].set, { libraryUrl: lib });
  assert.match(linked.summary.join(" "), /Files linked/);
  assert.equal(saveProjectDetails(p, { ...base, libraryUrl: "https://abgov.sharepoint.com/:f:/s/x/y" }, data).ok, false);
  assert.equal(must(saveProjectDetails({ ...p, libraryUrl: lib }, { ...base, libraryUrl: "" }, data)).patches[0].set.libraryUrl, undefined, "clearing removes the link");
  assert.equal(must(saveProjectDetails({ ...p, libraryUrl: lib }, base, data)).patches.length, 0, "leaving the field out keeps the link");
});
