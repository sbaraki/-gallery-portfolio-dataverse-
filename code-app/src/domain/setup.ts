/**
 * Setup rules: how planners create and shape the records the roadmap runs on — sites, galleries, projects, their
 * phase plan, gates and exit criteria. Pure, unit-tested (tests/setup.test.ts). Each edit returns patches/creates/
 * removes with the data to undo them, or a refusal with a reason a planner can act on.
 *
 * What the rules protect:
 * - A project's phases are named freely and there can be any number of each type (Design development may be split
 *   into Concept, Refinement and Final on one project and stay whole on another). The type only places a phase:
 *   types keep their canonical order, phases of the same type sit in date order, and Deinstall comes after the run.
 *   Every phase but Deinstall is closed by its own gate, dated on the phase's last day by default (an admin can set
 *   another day: stageGate.setGateDate).
 * - Milestones are dated checkpoints inside a phase: on or after its start, on or before its gate.
 * - Phases don't overlap: each starts after the phase before it ends (its gate).
 * - The record of a decision is kept: a decided gate's criteria are frozen, and a phase, gate or project with a
 *   decision or approved spending on it cannot be deleted — change its status instead.
 * - Dates of an existing phase change through the reschedule rule (stageGate.ts), which pushes later phases.
 * - Nothing is invented: a gate starts with the requirements and approver the planner gave (by hand or from a saved
 *   template, domain/templates.ts), and none when they gave none.
 */
import { CriterionStatus, CommentTarget, ExpenseStatus, GateStatus, KEY_DATE_TYPE_LABEL, keyDateKind, PHASE_ORDER, PHASE_TYPE_LABEL, PhaseType, ProjectType, RecordStatus, isStartedStatus } from "./choices.ts";
import { addMonths, addWorkdays, fmtDay, isISODay, isWorkday, maxDay, nextWorkday, rollForward, workdaysBetween, type NonWorkingDays } from "./dates.ts";
import { boundaryOf, byPhaseOrder, gateName, type Changes, type NewRecord, type Outcome, type Patch, type Removal } from "./stageGate.ts";
import type { Gallery, Gate, GateCriterion, ISODay, KeyDate, Location, Phase, Portfolio, Project } from "./types.ts";
import { checkCode, cleanCode } from "./project.ts";
import { requirementRecords, type RequirementSpec } from "./requirements.ts";

/* ------------------------------------------------------------ assignments */

/** Who requirements can be assigned to: the project's team, by display name, A–Z. */
export function assignableNames(data: Pick<Portfolio, "projectMembers">, projectId: string): string[] {
  const names = new Set(data.projectMembers.filter((m) => m.projectId === projectId && m.name.trim()).map((m) => m.name.trim()));
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** Assign a gate requirement to someone on the project's team, or clear it. Frozen once the gate is decided. */
export function assignCriterion(gate: Gate, c: GateCriterion, team: string[], name: string | undefined): Outcome {
  if (decided(gate)) return no(frozen(gate));
  const who = name?.trim() || undefined;
  if (who && !team.includes(who)) return no(`${who} isn't on this project's team. Add them on the Team tab first.`);
  if (who === (c.assignee || undefined)) return ok([], [], []);
  return ok([{ collection: "gateCriteria", id: c.id, set: { assignee: who }, prev: { assignee: c.assignee } }], [],
    [who ? `${c.name} assigned to ${who}.` : `${c.name} unassigned.`]);
}

/* ---------------------------------------------------------- phase durations */

/** Working days a phase takes when it is placed without a duration (a click on the roadmap, a template phase with none). */
export const DEFAULT_WORKDAYS: Record<number, number> = {
  [PhaseType.IdeaDevelopment]: 20, [PhaseType.ContentDevelopment]: 30, [PhaseType.DesignDevelopment]: 40,
  [PhaseType.Implementation]: 50, [PhaseType.Deinstall]: 10
};

/** Working days of float a drafted plan leaves between the last gate and opening day. */
export const OPENING_FLOAT = 5;

/** Every canonical phase but Deinstall closes with a gate. */
export const isGated = (type: number | undefined): boolean => type !== PhaseType.Deinstall;
/** The gate label follows the phase's place in the canonical set, so inserting a phase never relabels a decided gate. */
export const gateLabel = (type: number): string => `Gate ${PHASE_ORDER.indexOf(type) + 1}`;
const isPreRun = (type: number) => type !== PhaseType.Deinstall;
type Named = { name: string; type?: number };
/**
 * The phase a sub-phase belongs to. A phase is split into sub-phases when the project has more than one record of
 * it (Design development as Concept, Refinement and Final); each record named other than the phase is a sub-phase.
 * A lone record is the phase itself, whatever it is called. `siblings` are the project's phases (or plan rows).
 */
export const subPhaseOf = (ph: Named, siblings: Named[]): string | undefined => {
  const label = ph.type === undefined ? undefined : PHASE_TYPE_LABEL[ph.type];
  if (!label || ph.name.trim().toLowerCase() === label.toLowerCase()) return undefined;
  return siblings.filter((s) => s.type === ph.type).length > 1 ? label : undefined;
};
/** "phase" or "sub-phase", for messages. */
const kindOf = (ph: Named, siblings: Named[]) => subPhaseOf(ph, siblings) ? "sub-phase" : "phase";
/** Where a phase's type sits in the canonical order; a phase of no known type sits first (legacy rows). */
export const typeRank = (type: number | undefined): number => PHASE_ORDER.indexOf(type ?? -1);

/** The phase types a new project starts with: all five for an exhibition; a permanent project has no run to deinstall. */
export const defaultTypes = (projectType: number): number[] =>
  projectType === ProjectType.Permanent ? PHASE_ORDER.filter(isPreRun) : [...PHASE_ORDER];

/* ------------------------------------------------------- durations by unit */

/** A phase duration the planner picks as a unit: weeks or months. */
export interface Duration { weeks?: number; months?: number }

/** The durations offered as one-click chips when a phase is added: short stints in working weeks, longer ones in
 *  calendar months (four months is a usual concept phase). */
export const DURATION_PRESETS: (Duration & { label: string })[] = [
  { label: "2 weeks", weeks: 2 }, { label: "4 weeks", weeks: 4 }, { label: "8 weeks", weeks: 8 },
  { label: "1 month", months: 1 }, { label: "2 months", months: 2 }, { label: "3 months", months: 3 },
  { label: "4 months", months: 4 }, { label: "6 months", months: 6 }
];

/** A phase's last day for a duration, from its first: weeks are working weeks (5 workdays each, like DEFAULT_WORKDAYS);
 *  months are calendar months (addMonths), rolled back onto a working day so the gate never sits on a weekend. */
export function durationEnd(start: ISODay, d: Duration, nonWorking?: NonWorkingDays): ISODay {
  if (d.weeks && d.weeks > 0) return addWorkdays(start, Math.round(d.weeks) * 5 - 1, nonWorking);
  const months = Math.round(d.months ?? 0);
  if (months <= 0) return start;
  return maxDay(start, rollBack(addMonths(start, months), nonWorking));
}

/** The gate (or end) of the last phase at or before this type that has dates: where a new phase of the type may start after. */
function prevPhaseEnd(project: Project, data: Pick<Portfolio, "phases" | "gates">, type: number): ISODay | undefined {
  const pos = typeRank(type);
  const candidates = data.phases.filter((p) => p.projectId === project.id && typeRank(p.type) <= pos).sort(byPhaseOrder);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const p = candidates[i];
    const g = data.gates.find((x) => x.phaseId === p.id && x.projectId === project.id);
    const b = boundaryOf(p, g);
    if (b) return b;
  }
  return undefined;
}

/** The first working day a new phase of this type can start on when no day is picked: after the previous phase's
 *  gate (or end), else the next working day. */
export function nextPhaseStart(project: Project, data: Pick<Portfolio, "phases" | "gates">, type: number, today: ISODay, nonWorking?: NonWorkingDays): ISODay {
  const prevEnd = prevPhaseEnd(project, data, type);
  return prevEnd ? nextWorkday(prevEnd, nonWorking) : nextWorkday(today, nonWorking);
}

/* ------------------------------------------------------------ plan drafts */

/** One phase of a plan about to be created. A template carries the gate's approver and requirements with it. */
export interface PlanRow { type: number; name: string; start?: ISODay; end?: ISODay; approver?: string; requirements?: (RequirementSpec | string)[] }

/** One phase of a plan to draft: its type, its name (the type's label when blank) and its usual duration. */
export interface DraftPhase { type: number; name?: string; days?: number }

export interface DraftInput {
  /** The phases, in order; a type may repeat. Kept in the canonical order of types (stable within a type). */
  phases?: DraftPhase[];
  /** Shorthand for one phase of each type given, at its default duration. */
  types?: number[];
  /** First working day of the project; used when there's no opening to plan back from. */
  start?: ISODay;
  opening?: ISODay;
  closing?: ISODay;
  today: ISODay;
  nonWorking?: NonWorkingDays;
}

/**
 * A first phase plan, for the planner to adjust before anything is saved.
 * - With an opening: the pre-run phases end OPENING_FLOAT working days before it — fitted between the start and
 *   that day in proportion to their default durations when a start is given, else planned back at default durations.
 * - Without an opening: planned forward from the start (or the next working day) at default durations.
 * - Deinstall starts the working day after closing; with no closing it stays undated.
 */
export function draftPlan(input: DraftInput): PlanRow[] {
  const given: DraftPhase[] = input.phases ?? (input.types ?? []).map((type) => ({ type }));
  const list = given.filter((p) => PHASE_ORDER.includes(p.type))
    .map((p, i) => ({ p, i })).sort((a, b) => typeRank(a.p.type) - typeRank(b.p.type) || a.i - b.i).map((x) => x.p);
  const rows: PlanRow[] = list.map((p) => ({ type: p.type, name: p.name?.trim() || PHASE_TYPE_LABEL[p.type] }));
  const len = (i: number) => Math.max(1, Math.round(list[i].days ?? DEFAULT_WORKDAYS[list[i].type] ?? 20));
  const pre = list.map((_, i) => i).filter((i) => isPreRun(list[i].type));

  const nw = input.nonWorking;
  if (pre.length) {
    const lastEnd = input.opening ? addWorkdays(input.opening, -(OPENING_FLOAT + 1), nw) : undefined;
    const start = input.start ? rollForward(input.start, nw) : undefined;
    if (lastEnd && start && start <= lastEnd && workdaysBetween(start, lastEnd, nw) + 1 >= pre.length) {
      // Fit: share the working days available in proportion to the default durations.
      const available = workdaysBetween(start, lastEnd, nw) + 1;
      const total = pre.reduce((s, i) => s + len(i), 0);
      let cursor = start;
      let used = 0;
      pre.forEach((i, k) => {
        const remaining = pre.length - 1 - k;
        const maxForThis = available - used - remaining;
        const days = k === pre.length - 1 ? available - used : Math.min(maxForThis, Math.max(1, Math.round((len(i) / total) * available)));
        used += days;
        const end = addWorkdays(cursor, days - 1, nw);
        rows[i] = { ...rows[i], start: cursor, end };
        cursor = nextWorkday(end, nw);
      });
    } else if (lastEnd) {
      let end = rollBack(lastEnd, nw);
      for (const i of [...pre].reverse()) {
        const s = addWorkdays(end, -(len(i) - 1), nw);
        rows[i] = { ...rows[i], start: s, end };
        end = addWorkdays(s, -1, nw);
      }
    } else {
      let cursor = start ?? nextWorkday(input.today, nw);
      for (const i of pre) {
        const end = addWorkdays(cursor, len(i) - 1, nw);
        rows[i] = { ...rows[i], start: cursor, end };
        cursor = nextWorkday(end, nw);
      }
    }
  }
  if (input.closing) {
    let cursor = nextWorkday(input.closing, nw);
    list.forEach((p, i) => {
      if (isPreRun(p.type)) return;
      const end = addWorkdays(cursor, len(i) - 1, nw);
      rows[i] = { ...rows[i], start: cursor, end };
      cursor = nextWorkday(end, nw);
    });
  }
  return rows;
}

function rollBack(d: ISODay, nonWorking?: NonWorkingDays): ISODay {
  let x = d;
  let skipped = 0;
  while (!isWorkday(x, nonWorking)) {
    if (++skipped > 400) {
      let fb = d;
      while (!isWorkday(fb)) fb = addWorkdays(fb, -1);
      return fb;
    }
    x = addWorkdays(x, -1);
  }
  return x;
}

export interface PlanCheck { reason?: string; warnings: string[] }

/** Check a phase plan: refusals for what the stage-gate model can't hold, warnings for what's merely risky. */
export function checkPlan(rows: PlanRow[], run: { type: number; opening?: ISODay; closing?: ISODay }): PlanCheck {
  const warnings: string[] = [];
  const seen = new Set<string>();
  let prev: PlanRow | undefined;
  for (const r of rows) {
    if (!r.name.trim()) return { reason: `Give the ${PHASE_TYPE_LABEL[r.type]} phase a name.`, warnings };
    const key = r.name.trim().toLowerCase();
    if (seen.has(key)) return { reason: `Two ${kindOf(r, rows)}s are called ${r.name.trim()}.`, warnings };
    seen.add(key);
    if (!!r.start !== !!r.end) return { reason: `${r.name} needs a start and end, or neither.`, warnings };
    if (r.start && !isISODay(r.start)) return { reason: `${r.name} needs a valid start date.`, warnings };
    if (r.end && !isISODay(r.end)) return { reason: `${r.name} needs a valid end date.`, warnings };
    if (r.start && r.end && r.end < r.start) return { reason: `${r.name} ends before it starts.`, warnings };
    if (r.start && prev?.end && r.start <= prev.end) {
      return { reason: `${r.name} must start after ${prev.name} ends (${fmtDay(prev.end)}).`, warnings };
    }
    if (r.end) prev = r;
    if (r.start && !isWorkday(r.start)) warnings.push(`${r.name} starts on a weekend.`);
    if (r.end && isGated(r.type) && !isWorkday(r.end)) warnings.push(`${rowGate(r)} is on a weekend.`);
  }
  const order = rows.map((r) => typeRank(r.type));
  if (order.some((o, i) => i > 0 && o < order[i - 1])) return { reason: "Phases must follow the canonical order.", warnings };
  if (run.type === ProjectType.Permanent && run.closing) return { reason: "Permanent projects don't close.", warnings };
  if (run.opening && run.closing && run.closing < run.opening) return { reason: `Closes before it opens.`, warnings };
  const lastPre = rows.filter((r) => isPreRun(r.type) && r.end).pop();
  if (run.opening && lastPre?.end && lastPre.end >= run.opening) {
    warnings.push(`${rowGate(lastPre)} is on or after opening.`);
  }
  for (const de of rows.filter((r) => r.type === PhaseType.Deinstall)) {
    if (de.start && run.closing && de.start <= run.closing) warnings.push(`${de.name.trim()} starts before closing.`);
    if (!de.start) warnings.push(`${de.name.trim()} has no dates.`);
  }
  return { warnings };
}

/* --------------------------------------------------------------- projects */

export interface ProjectInput {
  name: string; galleryId: string; type: number; budget?: number;
  opening?: ISODay; closing?: ISODay;
}

type NewId = (prefix: string) => string;

const ok = (patches: Patch[], creates: NewRecord[], summary: string[], removes: Removal[] = []): Changes =>
  ({ ok: true, patches, creates, removes, summary });
const no = (reason: string): Outcome => ({ ok: false, reason });

function checkProjectFields(input: Pick<ProjectInput, "name" | "galleryId" | "type" | "budget" | "opening" | "closing">, data: Pick<Portfolio, "galleries" | "projects">, self?: Project): string | undefined {
  const name = input.name.trim();
  if (!name) return "Give the project a name.";
  if (!data.galleries.some((g) => g.id === input.galleryId)) return "Choose the gallery it happens in.";
  if (data.projects.some((p) => p.id !== self?.id && p.name.trim().toLowerCase() === name.toLowerCase())) return `There is already a project called ${name}.`;
  if (input.budget !== undefined && (!Number.isFinite(input.budget) || input.budget < 0)) return "The budget must be zero or more.";
  if (input.opening !== undefined && !isISODay(input.opening)) return "Pick a valid opening date.";
  if (input.closing !== undefined && !isISODay(input.closing)) return "Pick a valid closing date.";
  if (input.type === ProjectType.Permanent && input.closing) return "Permanent projects don't close.";
  if (input.opening && input.closing && input.closing < input.opening) return `Closes before it opens.`;
  return undefined;
}

/**
 * Create a project, with the phase plan given (from a template) or none: phases are then added on its Plan tab.
 * Each row becomes a phase, with a gate closing every gated phase (on its last day) carrying the row's approver and
 * requirements. Nothing is added that the planner didn't choose. Baselines are set to the plan as created.
 * Records are created parent-first; the store swaps temporary ids for Dataverse's as they come back.
 */
export function createProject(input: ProjectInput, rows: PlanRow[], data: Pick<Portfolio, "galleries" | "projects">, newId: NewId): Outcome {
  const bad = checkProjectFields(input, data);
  if (bad) return no(bad);
  const check = checkPlan(rows, input);
  if (check.reason) return no(check.reason);
  const dated = rows.filter((r) => r.start && r.end);
  const start = dated[0]?.start;
  const end = [...dated.map((r) => r.end!), input.closing ?? ""].filter(Boolean).sort().pop();
  const projectId = newId("prj");
  const creates: NewRecord[] = [{
    collection: "projects",
    record: {
      id: projectId, name: input.name.trim(), galleryId: input.galleryId, type: input.type, status: RecordStatus.NotStarted, progress: 0,
      budget: input.budget, opening: input.opening, closing: input.type === ProjectType.Permanent ? undefined : input.closing,
      start, end, baselineStart: start, baselineEnd: end
    }
  }];
  const gates: NewRecord[] = [];
  const criteria: NewRecord[] = [];
  for (const [i, r] of rows.entries()) {
    const phaseId = newId("ph");
    creates.push({
      collection: "phases",
      record: { id: phaseId, name: r.name.trim(), projectId, type: r.type, sequence: i + 1, status: RecordStatus.NotStarted,
        start: r.start, end: r.end, baselineStart: r.start, baselineEnd: r.end }
    });
    if (!isGated(r.type)) continue;
    const gate = newGate(r.type, r.name.trim(), projectId, phaseId, r.end, r.approver, newId);
    gates.push(gate);
    criteria.push(...requirementRecords(r.requirements, gate.record.id, newId));
  }
  creates.push(...gates, ...criteria);
  const summary = [rows.length
    ? `${input.name.trim()} created with ${rows.length} phase${rows.length === 1 ? "" : "s"} and ${gates.length} gate${gates.length === 1 ? "" : "s"}.`
    : `${input.name.trim()} created.`, ...check.warnings];
  return ok([], creates, summary);
}

/** The gate a planned row will get, by the name it will have (newGate). */
const rowGate = (r: { name: string; type: number }) => r.name.trim() ? `${r.name.trim()} gate` : gateLabel(r.type);

function newGate(type: number, phaseName: string, projectId: string, phaseId: string, due: ISODay | undefined, forum: string | undefined, newId: NewId): NewRecord & { record: { id: string } } {
  return {
    collection: "gates",
    record: { id: newId("gate"), name: `${phaseName} gate`, label: gateLabel(type), projectId, phaseId, due, status: GateStatus.Upcoming,
      forum: forum?.trim() || undefined }
  };
}

/** The approver a project's gates already use: a new gate in the project starts with it. */
export const projectApprover = (projectId: string, data: Pick<Portfolio, "gates">): string | undefined =>
  data.gates.find((g) => g.projectId === projectId && g.forum?.trim())?.forum;

export interface DetailsInput {
  name: string; galleryId: string; type: number; status?: number; budget?: number; progress?: number;
  opening?: ISODay; closing?: ISODay;
  /** The project's SharePoint library, as pasted (empty clears it). */
  libraryUrl?: string;
  /** Its short code for request references (empty: suggested from the name). Left out: unchanged. */
  code?: string;
}

/** The exhibitions SharePoint site: every project's library lives here . */
export const EXHIBITIONS_SITE = "https://abgov.sharepoint.com/sites/S500D30-RAMVE";

/** A project link an admin pasted (SharePoint library, Teams channel, or any https:// URL).
 *  URLs on the exhibitions SharePoint site are trimmed to their document library; any other valid https:// URL is kept as-is. */
export function parseLibraryUrl(raw: string, site = EXHIBITIONS_SITE): { ok: true; url?: string; name?: string } | { ok: false; reason: string } {
  const text = raw.trim();
  if (!text) return { ok: true };
  let u: URL;
  try { u = new URL(text); } catch { return { ok: false, reason: "Paste a link that starts with https://" }; }
  if (u.protocol !== "https:") return { ok: false, reason: "Paste a link that starts with https://" };
  const s = new URL(site);
  if (u.host.toLowerCase() === s.host.toLowerCase()) {
    if (/^\/:[a-z]:\//i.test(u.pathname)) return { ok: false, reason: "That's a sharing link. Open the library in SharePoint and copy the address from the browser instead." };
    const base = s.pathname.replace(/\/$/, "").toLowerCase();
    if (u.pathname.toLowerCase() === base || u.pathname.toLowerCase() === base + "/") {
      return { ok: false, reason: "That's the site's home page. Open the project's library and copy its address." };
    }
    if (u.pathname.toLowerCase().startsWith(base + "/")) {
      const segment = u.pathname.slice(base.length + 1).split("/")[0];
      let name: string;
      try { name = decodeURIComponent(segment); } catch { name = segment; }
      if (/^(lists|sitepages|_layouts|_api|siteassets)$/i.test(name)) return { ok: false, reason: "That isn't a document library. Open the project's library in SharePoint and copy its address." };
      return { ok: true, url: `${s.origin}${s.pathname.replace(/\/$/, "")}/${segment}`, name };
    }
  }
  return { ok: true, url: u.href, name: u.hostname };
}

/** Edit a project's details. Moving the opening or closing is an admin's explicit act: it never happens by itself. */
export function saveProjectDetails(project: Project, input: DetailsInput, data: Pick<Portfolio, "galleries" | "projects">): Outcome {
  const bad = checkProjectFields(input, data, project);
  if (bad) return no(bad);
  if (input.progress !== undefined && (!Number.isFinite(input.progress) || input.progress < 0 || input.progress > 100)) return no("Progress is a percentage from 0 to 100.");
  const library = input.libraryUrl === undefined ? { ok: true as const, url: project.libraryUrl } : parseLibraryUrl(input.libraryUrl);
  if (!library.ok) return no(library.reason);
  const code = input.code === undefined ? project.code : cleanCode(input.code) || undefined;
  const codeProblem = code ? checkCode(code, project.id, data.projects) : undefined;
  if (codeProblem) return no(codeProblem);
  const next: Partial<Project> = {
    name: input.name.trim(), galleryId: input.galleryId, type: input.type, status: input.status, budget: input.budget,
    progress: input.progress, opening: input.opening || undefined, closing: input.type === ProjectType.Permanent ? undefined : input.closing || undefined,
    libraryUrl: library.url, code
  };
  const set: Partial<Project> = {};
  const prev: Partial<Project> = {};
  for (const k of Object.keys(next) as (keyof Project)[]) {
    if (next[k] !== project[k]) { (set as Record<string, unknown>)[k] = next[k]; (prev as Record<string, unknown>)[k] = project[k]; }
  }
  // A cleared code must reach the store: "" clears the column, undefined would be left out of the write.
  if ("code" in set && set.code === undefined) set.code = "";
  if (!Object.keys(set).length) return ok([], [], []);
  const summary = [`${input.name.trim()} saved.`];
  if ("opening" in set) summary.push(set.opening ? `Opening is now ${fmtDay(set.opening)}.` : "Opening cleared.");
  if ("galleryId" in set) summary.push(`Moved to ${data.galleries.find((g) => g.id === input.galleryId)?.name}.`);
  if ("libraryUrl" in set) summary.push(set.libraryUrl ? "Files linked." : "Files link removed.");
  return ok([{ collection: "projects", id: project.id, set, prev }], [], summary);
}

/** The project's record is permanent once work has a decision or money against it. */
function projectHistory(project: Project, data: Portfolio): string | undefined {
  const phases = data.phases.filter((p) => p.projectId === project.id);
  const gates = data.gates.filter((g) => g.projectId === project.id);
  const gateIds = new Set(gates.map((g) => g.id));
  if (data.gateDecisions.some((d) => gateIds.has(d.gateId)) || gates.some((g) => g.status === GateStatus.Passed || g.status === GateStatus.Failed)) {
    return "it has gate decisions on the record";
  }
  const expenses = data.expenses.filter((e) => e.projectId === project.id);
  const expIds = new Set(expenses.map((e) => e.id));
  if (expenses.some((e) => e.status === ExpenseStatus.Approved) || data.expenseLines.some((l) => expIds.has(l.expenseId))) return "it has approved spending";
  if (phases.some((p) => isStartedStatus(p.status))) return "work has started on it";
  return undefined;
}

/** Archive a project (marks it Complete so it moves off the active Roadmap and into Settings → Archive). */
export function archiveProject(project: Project): Outcome {
  if (project.status === RecordStatus.Complete) return ok([], [], []);
  return ok(
    [{ collection: "projects", id: project.id, set: { status: RecordStatus.Complete }, prev: { status: project.status } }],
    [],
    [`${project.name} archived.`]
  );
}

/** Restore an archived project back to the active Roadmap. */
export function restoreProject(project: Project): Outcome {
  if (project.status !== RecordStatus.Complete) return ok([], [], []);
  return ok(
    [{ collection: "projects", id: project.id, set: { status: RecordStatus.InProgress }, prev: { status: project.status } }],
    [],
    [`${project.name} restored.`]
  );
}

/** Delete a project. By default (force=false), only unstarted projects can be deleted. From Settings → Archive
 *  (force=true), an archived project and all of its child records can be permanently deleted. */
export function removeProject(project: Project, data: Portfolio, force = false): Outcome {
  if (!force) {
    const why = projectHistory(project, data);
    if (why) return no(`Can't delete: ${why}.`);
  }
  const gates = data.gates.filter((g) => g.projectId === project.id);
  const gateIds = new Set(gates.map((g) => g.id));
  const phases = data.phases.filter((p) => p.projectId === project.id);
  const phaseIds = new Set(phases.map((p) => p.id));
  const expenses = data.expenses.filter((e) => e.projectId === project.id);
  const expIds = new Set(expenses.map((e) => e.id));
  const reqs = data.gateCriteria.filter((c) => gateIds.has(c.gateId));
  const reqIds = new Set(reqs.map((c) => c.id));
  const removes: Removal[] = [
    // Children before parents: subtasks of the removed Scope items (and phase-tagged ones) go first.
    ...data.acceptanceCriteria
      .filter((s) => (s.requirementId && reqIds.has(s.requirementId)) || (s.phaseId && phaseIds.has(s.phaseId)))
      .map((s) => ({ collection: "acceptanceCriteria" as const, id: s.id })),
    ...reqs.map((c) => ({ collection: "gateCriteria" as const, id: c.id })),
    ...data.gateDecisions.filter((d) => gateIds.has(d.gateId)).map((d) => ({ collection: "gateDecisions" as const, id: d.id })),
    ...gates.map((g) => ({ collection: "gates" as const, id: g.id })),
    ...phases.map((p) => ({ collection: "phases" as const, id: p.id })),
    ...data.expenseLines.filter((l) => expIds.has(l.expenseId)).map((l) => ({ collection: "expenseLines" as const, id: l.id })),
    ...expenses.map((e) => ({ collection: "expenses" as const, id: e.id })),
    ...data.raidItems.filter((r) => r.projectId === project.id).map((r) => ({ collection: "raidItems" as const, id: r.id })),
    ...data.projectMembers.filter((m) => m.projectId === project.id).map((m) => ({ collection: "projectMembers" as const, id: m.id })),
    // Logged updates belong to the project: they go with it, like removeExpense/removeRaid take theirs.
    ...data.comments.filter((c) => c.projectId === project.id).map((c) => ({ collection: "comments" as const, id: c.id })),
    { collection: "projects", id: project.id }
  ];
  return ok([], [], [`${project.name} deleted.`], removes);
}

/** Make today's plan the baseline: what later slips are measured against. */
export function setBaseline(project: Project, phases: Phase[]): Outcome {
  const patches: Patch[] = [];
  for (const p of phases) {
    if (p.baselineStart !== p.start || p.baselineEnd !== p.end) {
      patches.push({ collection: "phases", id: p.id, set: { baselineStart: p.start, baselineEnd: p.end }, prev: { baselineStart: p.baselineStart, baselineEnd: p.baselineEnd } });
    }
  }
  const dated = phases.filter((p) => p.start && p.end);
  const start = dated.map((p) => p.start!).sort()[0];
  const end = [...dated.map((p) => p.end!), project.closing ?? ""].filter(Boolean).sort().pop();
  if (start && end && (project.baselineStart !== start || project.baselineEnd !== end)) {
    patches.push({ collection: "projects", id: project.id, set: { baselineStart: start, baselineEnd: end }, prev: { baselineStart: project.baselineStart, baselineEnd: project.baselineEnd } });
  }
  if (!patches.length) return no("The baseline already matches the plan.");
  return ok(patches, [], [`Baseline set to the current plan for ${project.name}.`]);
}

/** Does the project keep a baseline? Any baselined phase (or the project's own span) says yes. */
export const hasBaseline = (project: Project, phases: Phase[]): boolean =>
  !!(project.baselineStart || project.baselineEnd) || phases.some((p) => p.baselineStart || p.baselineEnd);

/** Take the baseline away: the project and every phase lose it, so the chart and the plan stop measuring slips
 *  against it. Undoable like any change; "Set baseline" puts one back from the plan of the day. */
export function clearBaseline(project: Project, phases: Phase[]): Outcome {
  const patches: Patch[] = [];
  for (const p of phases) {
    if (p.baselineStart || p.baselineEnd) {
      patches.push({ collection: "phases", id: p.id, set: { baselineStart: undefined, baselineEnd: undefined }, prev: { baselineStart: p.baselineStart, baselineEnd: p.baselineEnd } });
    }
  }
  if (project.baselineStart || project.baselineEnd) {
    patches.push({ collection: "projects", id: project.id, set: { baselineStart: undefined, baselineEnd: undefined }, prev: { baselineStart: project.baselineStart, baselineEnd: project.baselineEnd } });
  }
  if (!patches.length) return no(`${project.name} has no baseline.`);
  return ok(patches, [], [`Baseline removed from ${project.name}.`]);
}

/* ----------------------------------------------------------------- phases */

export interface PhaseInput { type: number; name?: string; start?: ISODay; end?: ISODay; forum?: string; requirements?: (RequirementSpec | string)[]; allowOverlap?: boolean }

/**
 * Add a phase to a project, with its gate (and starting criteria). Any number of phases of a type may be added, each
 * with its own name. The type places it: after every phase of an earlier type, before every phase of a later one,
 * and among phases of its own type by start date (last when undated). The project's phases are renumbered 1..n.
 * It must fit between its neighbours, and nothing after it may already be under way or decided.
 */
export function addPhase(project: Project, data: Pick<Portfolio, "phases" | "gates">, input: PhaseInput, newId: NewId): Outcome {
  const mine = data.phases.filter((p) => p.projectId === project.id).sort(byPhaseOrder);
  if (!PHASE_ORDER.includes(input.type)) return no("Choose a phase type.");
  const typed = (input.name ?? "").trim();
  const name = typed || PHASE_TYPE_LABEL[input.type];
  const taken = mine.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
  if (taken) return no(typed ? `${project.name} already has a ${kindOf(taken, mine)} called ${taken.name}.` : `${project.name} already has the ${name} phase. Name this sub-phase.`);
  if (!!input.start !== !!input.end) return no("Add a start and end, or neither.");
  if (input.start && !isISODay(input.start)) return no("Pick a valid start date.");
  if (input.end && !isISODay(input.end)) return no("Pick a valid end date.");
  if (input.start && input.end && input.end < input.start) return no("The end date is before the start date.");
  const pos = typeRank(input.type);
  // Insert before the first phase of a later type, or of the same type starting after this one.
  let at = mine.findIndex((p) => typeRank(p.type) > pos ||
    (typeRank(p.type) === pos && !!input.start && !!p.start && p.start > input.start));
  if (at < 0) at = mine.length;
  const after = mine.slice(at);
  const gateOf = (ph: Phase) => data.gates.find((g) => g.phaseId === ph.id && g.projectId === project.id);
  const busy = after.find((p) => isStartedStatus(p.status) || (gateOf(p) && decided(gateOf(p)!)));
  if (busy) return no(`${busy.name} has started.`);
  let before: Phase | undefined;
  let prevEnd: ISODay | undefined;
  for (let k = at - 1; k >= 0; k--) {
    const b = boundaryOf(mine[k], gateOf(mine[k]));
    if (b) { before = mine[k]; prevEnd = b; break; }
  }
  const fastTracked = !!input.start && !!prevEnd && input.start <= prevEnd;
  if (fastTracked && !input.allowOverlap) return no(`${name} must start after ${before!.name} ends (${fmtDay(prevEnd)}).`);
  const next = after.filter((p) => p.start).sort((a, b) => a.start!.localeCompare(b.start!))[0];
  if (input.end && next?.start && input.end >= next.start) {
    return no(`${name} must end before ${next.name} starts (${fmtDay(next.start)}).`);
  }
  const phaseId = newId("ph");
  // A new phase joins the baseline only when the project keeps one (or this is its first phase): once a baseline has
  // been removed, adding a phase must not quietly start a new one.
  const baselined = !mine.length || hasBaseline(project, mine);
  const creates: NewRecord[] = [{
    collection: "phases",
    record: { id: phaseId, name, projectId: project.id, type: input.type, sequence: at + 1, status: RecordStatus.NotStarted,
      start: input.start, end: input.end, ...(baselined ? { baselineStart: input.start, baselineEnd: input.end } : {}) }
  }];
  if (isGated(input.type)) {
    const gate = newGate(input.type, name, project.id, phaseId, input.end, input.forum ?? projectApprover(project.id, data), newId);
    creates.push(gate);
    creates.push(...requirementRecords(input.requirements, gate.record.id, newId));
  }
  // Renumber the project's phases 1..n around the new one, so the order holds wherever it is read.
  const patches: Patch[] = [];
  mine.forEach((p, i) => {
    const seq = i < at ? i + 1 : i + 2;
    if (p.sequence !== seq) patches.push({ collection: "phases", id: p.id, set: { sequence: seq }, prev: { sequence: p.sequence } });
  });
  // The project's own span widens to take the new phase in (a project created empty has none until its first phase).
  const set: Partial<Project> = {}, prev: Partial<Project> = {};
  if (input.start && (!project.start || input.start < project.start)) { set.start = input.start; prev.start = project.start; }
  if (input.end && (!project.end || input.end > project.end)) { set.end = input.end; prev.end = project.end; }
  if (baselined && !project.baselineStart && set.start) { set.baselineStart = set.start; prev.baselineStart = undefined; }
  if (baselined && !project.baselineEnd && set.end) { set.baselineEnd = set.end; prev.baselineEnd = undefined; }
  if (Object.keys(set).length) patches.push({ collection: "projects", id: project.id, set, prev });
  const of = subPhaseOf({ name, type: input.type }, [...mine, { name, type: input.type }]);
  const gated = isGated(input.type) ? ", with its gate" : "";
  return ok(patches, creates, [of ? `${name} added to ${project.name} as a sub-phase of ${of}${gated}.` : `${name} added to ${project.name}${gated}.`]);
}

/**
 * Place a phase on the roadmap, Gantt-style: from a drag (start and end as drawn) or a click (start only:
 * the phase gets its usual duration). A click inside the previous phase starts the new one the working day after that
 * phase's gate, so a quick click always lands somewhere the rules allow; a drawn range is taken as drawn and
 * addPhase refuses it with a reason if it overlaps a neighbour.
 */
export function placePhase(project: Project, data: Pick<Portfolio, "phases" | "gates">, type: number, start: ISODay, end?: ISODay, newId: NewId = (p) => p, nonWorking?: NonWorkingDays): Outcome {
  if (!isISODay(start) || (end !== undefined && !isISODay(end))) return no("Pick a valid date.");
  if (end !== undefined) {
    const [a, b] = start <= end ? [start, end] : [end, start];
    const rs = rollForward(a, nonWorking);
    const re = rollBack(b, nonWorking);
    return addPhase(project, data, { type, start: rs, end: re < rs ? rs : re }, newId);
  }
  const prevEnd = prevPhaseEnd(project, data, type);
  let s = rollForward(start, nonWorking);
  if (prevEnd && s <= prevEnd) s = nextWorkday(prevEnd, nonWorking);
  return addPhase(project, data, { type, start: s, end: addWorkdays(s, (DEFAULT_WORKDAYS[type] ?? 20) - 1, nonWorking) }, newId);
}

/**
 * Add a phase by duration, one click: the start is the day given or the first free working day (nextPhaseStart), the
 *  end is the duration from there (durationEnd). A duration that doesn't fit between the neighbours is refused by
 *  addPhase with its reason, like a hand-drawn range.
 */
export function addPhaseByDuration(project: Project, data: Pick<Portfolio, "phases" | "gates">, input: PhaseInput & { duration: Duration; today: ISODay; nonWorking?: NonWorkingDays }, newId: NewId): Outcome {
  const { duration, today, nonWorking, ...rest } = input;
  const start = rest.start ?? nextPhaseStart(project, data, rest.type, today, nonWorking);
  return addPhase(project, data, { ...rest, start, end: durationEnd(start, duration, nonWorking) }, newId);
}

/** Rename a phase. Dates move through the reschedule rule, status through setPhaseStatus. */
export function renamePhase(phase: Phase, name: string): Outcome {
  const n = name.trim();
  if (!n) return no("Give the phase a name.");
  if (n === phase.name) return ok([], [], []);
  return ok([{ collection: "phases", id: phase.id, set: { name: n }, prev: { name: phase.name } }], [], [`Renamed to ${n}.`]);
}

/** Remove a phase (with its gate, Scope items, subtasks and their updates) that has no history: nothing started, nothing decided. */
export function removePhase(phase: Phase, data: Pick<Portfolio, "gates" | "gateCriteria" | "gateDecisions" | "acceptanceCriteria" | "comments">): Outcome {
  if (isStartedStatus(phase.status)) return no(`${phase.name} has started.`);
  const gate = data.gates.find((g) => g.phaseId === phase.id && g.projectId === phase.projectId);
  if (gate && (gate.status === GateStatus.Passed || gate.status === GateStatus.Failed || data.gateDecisions.some((d) => d.gateId === gate.id))) {
    return no(`${gateName(gate)} has a decision.`);
  }
  const reqs = gate ? data.gateCriteria.filter((c) => c.gateId === gate.id) : [];
  const reqIds = new Set(reqs.map((c) => c.id));
  const removes: Removal[] = [
    // Children first: subtasks of the removed Scope items and phase-tagged ones, then their logged updates.
    ...data.acceptanceCriteria
      .filter((s) => (s.requirementId && reqIds.has(s.requirementId)) || s.phaseId === phase.id)
      .map((s) => ({ collection: "acceptanceCriteria" as const, id: s.id })),
    ...data.comments
      .filter((c) => (gate && c.targetType === CommentTarget.Gate && c.targetId === gate.id) || (c.targetType === CommentTarget.Requirement && reqIds.has(c.targetId)))
      .map((c) => ({ collection: "comments" as const, id: c.id })),
    ...reqs.map((c) => ({ collection: "gateCriteria" as const, id: c.id })),
    ...(gate ? [{ collection: "gates" as const, id: gate.id }] : []),
    { collection: "phases" as const, id: phase.id }
  ];
  return ok([], [], [`${phase.name} removed${gate ? ` with ${gateName(gate)}` : ""}.`], removes);
}

/** Give an ungated phase its gate back (e.g. after data entry outside the app). */
export function addGate(phase: Phase, data: Pick<Portfolio, "gates">, newId: NewId, forum?: string): Outcome {
  if (!isGated(phase.type)) return no(`${phase.name} has no gate.`);
  if (data.gates.some((g) => g.phaseId === phase.id)) return no(`${phase.name} already has a gate.`);
  const type = phase.type ?? PhaseType.IdeaDevelopment;
  const gate = newGate(type, phase.name, phase.projectId, phase.id, phase.end, forum, newId);
  return ok([], [gate], [`${gate.record.name} added to ${phase.name}.`]);
}

/* ------------------------------------------------------- gates & criteria */

const decided = (g: Gate) => g.status === GateStatus.Passed || g.status === GateStatus.Failed;

/** Edit a gate's name, forum and note. Its date is its phase's last day (reschedule the phase to move it). */
export function saveGateDetails(gate: Gate, input: { name: string; forum?: string; criteriaNote?: string }): Outcome {
  const name = input.name.trim();
  if (!name) return no("Give the gate a name.");
  // Only the fields given are changed: an omitted note is left as it is, not cleared.
  const next: Partial<Gate> = { name };
  if ("forum" in input) next.forum = input.forum?.trim() || undefined;
  if ("criteriaNote" in input) next.criteriaNote = input.criteriaNote?.trim() || undefined;
  const set: Partial<Gate> = {};
  const prev: Partial<Gate> = {};
  for (const k of Object.keys(next) as (keyof Gate)[]) {
    if (next[k] !== gate[k]) { (set as Record<string, unknown>)[k] = next[k]; (prev as Record<string, unknown>)[k] = gate[k]; }
  }
  if (!Object.keys(set).length) return ok([], [], []);
  return ok([{ collection: "gates", id: gate.id, set, prev }], [], [`${gateName({ ...gate, name })} saved.`]);
}

const frozen = (g: Gate) => `${gateName(g)} has been decided: its requirements are the record of that decision.`;

export function addCriterion(
  gate: Gate,
  existing: GateCriterion[],
  name: string,
  newId: NewId,
  extra?: { due?: ISODay; category?: string; description?: string; assignee?: string; code?: string; buildRoute?: number; estimate?: number; targetFy?: number; budgetLine?: number }
): Outcome {
  if (decided(gate)) return no(frozen(gate));
  const n = name.trim();
  if (!n) return no("Say what needs to be done before the gate closes.");
  if (existing.some((c) => c.name.trim().toLowerCase() === n.toLowerCase())) return no(`${gateName(gate)} already has that item.`);
  const due = extra?.due?.trim() || undefined;
  if (due && !isISODay(due)) return no("Pick a valid due date.");
  const category = extra?.category?.trim().slice(0, 60) || undefined;
  const description = extra?.description?.trim() || undefined;
  const assignee = extra?.assignee?.trim() || undefined;
  const code = extra?.code?.trim().toUpperCase().slice(0, 20) || undefined;
  const buildRoute = extra?.buildRoute;
  if (extra?.estimate !== undefined && (!Number.isFinite(extra.estimate) || extra.estimate < 0)) return no("Estimate must be zero or positive.");
  const estimate = extra?.estimate !== undefined ? Math.round(extra.estimate * 100) / 100 : undefined;
  const targetFy = extra?.targetFy;
  const budgetLine = extra?.budgetLine;
  const sequence = Math.max(0, ...existing.map((c) => c.sequence ?? 0)) + 1;
  return ok([], [{
    collection: "gateCriteria",
    record: {
      id: newId("crit"), name: n, gateId: gate.id, sequence, status: CriterionStatus.Pending,
      ...(due ? { due } : {}),
      ...(category ? { category } : {}),
      ...(description ? { description } : {}),
      ...(assignee ? { assignee } : {}),
      ...(code ? { code } : {}),
      ...(buildRoute !== undefined ? { buildRoute } : {}),
      ...(estimate !== undefined ? { estimate } : {}),
      ...(targetFy !== undefined ? { targetFy } : {}),
      ...(budgetLine !== undefined ? { budgetLine } : {})
    }
  }], [`Item added to ${gateName(gate)}.`]);
}

export function updateCriterionDetails(
  gate: Gate,
  c: GateCriterion,
  existing: GateCriterion[],
  input: { name: string; due?: ISODay; category?: string; description?: string; assignee?: string; code?: string; buildRoute?: number; estimate?: number; targetFy?: number; budgetLine?: number }
): Outcome {
  if (decided(gate)) return no(frozen(gate));
  const n = input.name.trim();
  if (!n) return no("An item needs a title.");
  if (existing.some((x) => x.id !== c.id && x.name.trim().toLowerCase() === n.toLowerCase())) return no(`${gateName(gate)} already has that item.`);
  const due = input.due?.trim() || undefined;
  if (due && !isISODay(due)) return no("Pick a valid due date.");
  if (input.estimate !== undefined && (!Number.isFinite(input.estimate) || input.estimate < 0)) return no("Estimate must be zero or positive.");
  const category = input.category?.trim().slice(0, 60) || undefined;
  const description = input.description?.trim() || undefined;
  const set: Partial<GateCriterion> = {};
  const prev: Partial<GateCriterion> = {};
  if (n !== c.name) { set.name = n; prev.name = c.name; }
  if (due !== (c.due || undefined)) { set.due = due; prev.due = c.due; }
  if (category !== (c.category || undefined)) { set.category = category; prev.category = c.category; }
  if (description !== (c.description || undefined)) { set.description = description; prev.description = c.description; }
  if ("assignee" in input) {
    const assignee = input.assignee?.trim() || undefined;
    if (assignee !== (c.assignee || undefined)) { set.assignee = assignee; prev.assignee = c.assignee; }
  }
  if ("code" in input) {
    const code = input.code?.trim().toUpperCase().slice(0, 20) || undefined;
    if (code !== (c.code || undefined)) { set.code = code; prev.code = c.code; }
  }
  if ("buildRoute" in input && input.buildRoute !== c.buildRoute) { set.buildRoute = input.buildRoute; prev.buildRoute = c.buildRoute; }
  if ("estimate" in input) {
    const est = input.estimate !== undefined ? Math.round(input.estimate * 100) / 100 : undefined;
    if (est !== c.estimate) { set.estimate = est; prev.estimate = c.estimate; }
  }
  if ("targetFy" in input && input.targetFy !== c.targetFy) { set.targetFy = input.targetFy; prev.targetFy = c.targetFy; }
  if ("budgetLine" in input && input.budgetLine !== c.budgetLine) { set.budgetLine = input.budgetLine; prev.budgetLine = c.budgetLine; }
  if (!Object.keys(set).length) return ok([], [], []);
  return ok([{ collection: "gateCriteria", id: c.id, set, prev }], [], ["Item saved."]);
}

export function renameCriterion(gate: Gate, c: GateCriterion, existing: GateCriterion[], name: string): Outcome {
  if (decided(gate)) return no(frozen(gate));
  const n = name.trim();
  if (!n) return no("A requirement needs wording.");
  if (n === c.name) return ok([], [], []);
  if (existing.some((x) => x.id !== c.id && x.name.trim().toLowerCase() === n.toLowerCase())) return no(`${gateName(gate)} already has that requirement.`);
  return ok([{ collection: "gateCriteria", id: c.id, set: { name: n }, prev: { name: c.name } }], [], ["Requirement saved."]);
}

/** Remove a requirement. */
export function removeCriterion(gate: Gate, c: GateCriterion): Outcome {
  if (decided(gate)) return no(frozen(gate));
  return ok([], [], [`Requirement removed from ${gateName(gate)}.`], [{ collection: "gateCriteria", id: c.id }]);
}

/** Move a criterion up or down the list (swaps sequence with its neighbour). */
export function moveCriterion(gate: Gate, list: GateCriterion[], id: string, dir: -1 | 1): Outcome {
  if (decided(gate)) return no(frozen(gate));
  const sorted = [...list].sort((a, b) => (a.sequence ?? 99) - (b.sequence ?? 99) || a.name.localeCompare(b.name));
  const i = sorted.findIndex((c) => c.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= sorted.length) return ok([], [], []);
  // Renumber 1..n so legacy duplicate sequences sort out as a side effect.
  const order = sorted.map((c) => c.id);
  [order[i], order[j]] = [order[j], order[i]];
  const patches: Patch[] = [];
  order.forEach((cid, k) => {
    const c = sorted.find((x) => x.id === cid)!;
    if (c.sequence !== k + 1) patches.push({ collection: "gateCriteria", id: c.id, set: { sequence: k + 1 }, prev: { sequence: c.sequence } });
  });
  return ok(patches, [], []);
}

/* ------------------------------------------------------ sites & galleries */

const HEX = /^#[0-9a-f]{6}$/i;

export function saveLocation(loc: Location | undefined, input: { name: string; code?: string; color?: string }, data: Pick<Portfolio, "locations">, newId: NewId): Outcome {
  const name = input.name.trim();
  const code = input.code?.trim().toUpperCase() || undefined;
  if (!name) return no("Give the site a name.");
  if (data.locations.some((l) => l.id !== loc?.id && l.name.trim().toLowerCase() === name.toLowerCase())) return no(`There is already a site called ${name}.`);
  if (code && code.length > 6) return no("Keep the site code to 6 characters or fewer.");
  if (code && data.locations.some((l) => l.id !== loc?.id && l.code?.toUpperCase() === code)) return no(`Another site uses the code ${code}.`);
  if (input.color && !HEX.test(input.color)) return no("The colour must be a hex value like #595478.");
  const next: Partial<Location> = { name, code, color: input.color || undefined };
  if (!loc) return ok([], [{ collection: "locations", record: { id: newId("loc"), ...next, status: RecordStatus.NotStarted } }], [`${name} added.`]);
  return diff("locations", loc, next, `${name} saved.`);
}

export function removeLocation(loc: Location, data: Pick<Portfolio, "galleries">): Outcome {
  const n = data.galleries.filter((g) => g.locationId === loc.id).length;
  if (n) return no(`${loc.name} has ${n} galler${n === 1 ? "y" : "ies"}.`);
  return ok([], [], [`${loc.name} deleted.`], [{ collection: "locations", id: loc.id }]);
}

export function saveGallery(gal: Gallery | undefined, input: { name: string; locationId: string }, data: Pick<Portfolio, "locations" | "galleries">, newId: NewId): Outcome {
  const name = input.name.trim();
  if (!name) return no("Give the gallery a name.");
  if (!data.locations.some((l) => l.id === input.locationId)) return no("Choose the site the gallery is in.");
  if (data.galleries.some((g) => g.id !== gal?.id && g.locationId === input.locationId && g.name.trim().toLowerCase() === name.toLowerCase())) {
    return no(`That site already has a gallery called ${name}.`);
  }
  const next: Partial<Gallery> = { name, locationId: input.locationId };
  if (!gal) return ok([], [{ collection: "galleries", record: { id: newId("gal"), ...next, status: RecordStatus.NotStarted } }], [`${name} added.`]);
  return diff("galleries", gal, next, `${name} saved.`);
}

export function removeGallery(gal: Gallery, data: Pick<Portfolio, "projects">): Outcome {
  const n = data.projects.filter((p) => p.galleryId === gal.id).length;
  if (n) return no(`${gal.name} has ${n} project${n === 1 ? "" : "s"}.`);
  return ok([], [], [`${gal.name} deleted.`], [{ collection: "galleries", id: gal.id }]);
}

/* -------------------------------------------------------------- key dates */

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Add or edit a key date: a name, a type and a day — or a span when it has an end. A one-day span is stored as a single day. */
export function saveKeyDate(kd: KeyDate | undefined, input: { name: string; type?: number; start?: ISODay; end?: ISODay }, newId: NewId): Outcome {
  const name = input.name.trim();
  const start = input.start || undefined;
  const end = input.end && input.end !== start ? input.end : undefined;
  if (!name) return no("Give the key date a name.");
  const type = keyDateKind(input.type);
  if (type === undefined || !KEY_DATE_TYPE_LABEL[type]) return no("Choose what kind of date this is.");
  if (!start || !ISO.test(start)) return no("Pick the date.");
  if (end && !ISO.test(end)) return no("The end date isn't a valid date.");
  if (end && end < start) return no("The end date is before the start date.");
  const next: Partial<KeyDate> = { name, type, start, end };
  if (!kd) return ok([], [{ collection: "keyDates", record: { id: newId("kd"), ...next } }], [`${name} added.`]);
  return diff("keyDates", kd, next, `${name} saved.`);
}

export function removeKeyDate(kd: KeyDate): Outcome {
  return ok([], [], [`${kd.name} deleted.`], [{ collection: "keyDates", id: kd.id }]);
}

function diff<T extends { id: string }>(collection: Patch["collection"], row: T, next: Partial<T>, label: string): Outcome {
  const set: Partial<T> = {};
  const prev: Partial<T> = {};
  for (const k of Object.keys(next) as (keyof T)[]) if (next[k] !== row[k]) { set[k] = next[k]; prev[k] = row[k]; }
  if (!Object.keys(set).length) return ok([], [], []);
  return ok([{ collection, id: row.id, set: set as Record<string, unknown>, prev: prev as Record<string, unknown> }], [], [label]);
}
