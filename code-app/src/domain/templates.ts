/**
 * Plan templates: a planner builds a project's phases, gates and requirements on the roadmap, then saves them as a
 * template; a new project can start from one. Pure, unit-tested (tests/templates.test.ts).
 *
 * A template keeps what is reusable and drops what belongs to one project: the phases (type, name, duration in
 * working days), each gate's approver, its requirements' wording and description, and each requirement's acceptance
 * criteria. Dates, statuses, checks, submissions, decisions and evidence stay
 * with the project they came from. The plan is stored as JSON in the template row's `body` (muse_definition).
 */
import { PHASE_ORDER, PHASE_TYPE_LABEL } from "./choices.ts";
import { inclusiveWorkdays, isISODay } from "./dates.ts";
import { DEFAULT_WORKDAYS, draftPlan, isGated, type PlanRow } from "./setup.ts";
import { byPhaseOrder, sortCriteria, type Outcome } from "./stageGate.ts";
import { checksOf, readRequirementSpec, type RequirementSpec } from "./requirements.ts";
import type { ISODay, PlanTemplate, Portfolio, Project } from "./types.ts";

export interface TemplatePhase {
  type: number;
  name: string;
  /** Working days the phase usually takes. */
  days: number;
  /** Who decides the gate closing this phase. */
  approver?: string;
  /** What has to be delivered to pass that gate, in order, each with what it must include. */
  requirements: RequirementSpec[];
}
export interface TemplatePlan { phases: TemplatePhase[] }

const MAX_DAYS = 2000;

/** Read a template's plan. Tolerant: unknown phase types, repeated names and bad durations are dropped or repaired,
 *  and the phases come back in the canonical order of types (keeping their order within a type), so a hand-edited or
 *  older row still applies cleanly. A type may repeat: Design development as Concept, Refinement and Final. */
export function readTemplate(t: Pick<PlanTemplate, "body">): TemplatePlan {
  let raw: unknown;
  try { raw = JSON.parse(t.body ?? ""); } catch { return { phases: [] }; }
  const list = Array.isArray((raw as { phases?: unknown })?.phases) ? (raw as { phases: unknown[] }).phases : [];
  const phases: TemplatePhase[] = [];
  const names = new Set<string>();
  for (const x of list) {
    const p = x as Partial<TemplatePhase>;
    if (typeof p?.type !== "number" || !PHASE_ORDER.includes(p.type)) continue;
    const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : PHASE_TYPE_LABEL[p.type];
    if (names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    const days = Number.isFinite(p.days) && (p.days as number) >= 1 ? Math.min(MAX_DAYS, Math.round(p.days as number)) : DEFAULT_WORKDAYS[p.type] ?? 20;
    const gated = isGated(p.type);
    phases.push({
      type: p.type,
      name,
      days,
      approver: gated && typeof p.approver === "string" && p.approver.trim() ? p.approver.trim() : undefined,
      requirements: gated && Array.isArray(p.requirements) ? uniqueSpecs(p.requirements) : []
    });
  }
  const rank = (t: number) => PHASE_ORDER.indexOf(t);
  return { phases: phases.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p.type) - rank(b.p.type) || a.i - b.i).map((x) => x.p) };
}

/** Requirements as a template holds them: strings (version 1) or specs (version 2); blank and repeated ones dropped. */
function uniqueSpecs(list: unknown[]): RequirementSpec[] {
  const seen = new Set<string>();
  return list.map(readRequirementSpec).filter((r): r is RequirementSpec => !!r && !seen.has(r.name.toLowerCase()) && !!seen.add(r.name.toLowerCase()));
}

/** Version 2: requirements carry their description and acceptance criteria. readTemplate still reads version 1. */
export const writeTemplate = (plan: TemplatePlan): string => JSON.stringify({ version: 2, phases: plan.phases });

/** A project's plan as a template: its phases with their current durations, each gate's approver and requirements. */
export function templateFromProject(project: Project, data: Pick<Portfolio, "phases" | "gates" | "gateCriteria"> & Partial<Pick<Portfolio, "acceptanceCriteria">>): TemplatePlan {
  const phases = data.phases.filter((p) => p.projectId === project.id && p.type !== undefined && PHASE_ORDER.includes(p.type))
    .sort(byPhaseOrder);
  return {
    phases: phases.map((p) => {
      const gate = data.gates.find((g) => g.phaseId === p.id);
      const days = p.start && p.end && p.end >= p.start ? inclusiveWorkdays(p.start, p.end) : DEFAULT_WORKDAYS[p.type!] ?? 20;
      return {
        type: p.type!, name: p.name, days: Math.max(1, days),
        approver: gate?.forum?.trim() || undefined,
        requirements: gate ? sortCriteria(data.gateCriteria.filter((c) => c.gateId === gate.id)).map((c) => ({
          name: c.name, ...(c.description ? { description: c.description } : {}),
          criteria: checksOf(c, data.acceptanceCriteria ?? []).map((x) => x.name)
        })) : []
      };
    })
  };
}

/** "4 phases · 9 requirements · 23 checklist items" */
export function describeTemplate(plan: TemplatePlan): string {
  const n = plan.phases.length;
  const r = plan.phases.reduce((s, p) => s + p.requirements.length, 0);
  const c = plan.phases.reduce((s, p) => s + p.requirements.reduce((k, q) => k + q.criteria.length, 0), 0);
  if (!n) return "No phases";
  return `${n} phase${n === 1 ? "" : "s"}${r ? ` · ${r} requirement${r === 1 ? "" : "s"}` : ""}${c ? ` · ${c} checklist item${c === 1 ? "" : "s"}` : ""}`;
}

/**
 * A template's phases dated for a new project, ready for createProject: fitted between the start and opening when
 * both are given, else planned back from the opening, else forward from the start (or the next working day) —
 * the same drafting rules as any plan, at the template's durations.
 */
export function templateRows(plan: TemplatePlan, when: { start?: ISODay; opening?: ISODay; closing?: ISODay; today: ISODay }): PlanRow[] {
  const rank = (t: number) => PHASE_ORDER.indexOf(t);
  const list = plan.phases.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p.type) - rank(b.p.type) || a.i - b.i).map((x) => x.p);
  const rows = draftPlan({
    phases: list.map((p) => ({ type: p.type, name: p.name, days: p.days })),
    start: when.start && isISODay(when.start) ? when.start : undefined,
    opening: when.opening && isISODay(when.opening) ? when.opening : undefined,
    closing: when.closing && isISODay(when.closing) ? when.closing : undefined,
    today: when.today
  });
  // draftPlan keeps this same order, so its rows line up with the phases one for one.
  return rows.map((r, i) => {
    const t = list[i];
    return { ...r, name: t.name, approver: t.approver, requirements: t.requirements.map((q) => ({ ...q, criteria: [...q.criteria] })) };
  });
}

type NewId = (prefix: string) => string;

/** Save a plan as a new template, or replace an existing one's plan (and name). */
export function saveTemplate(existing: PlanTemplate | undefined, name: string, plan: TemplatePlan, data: Pick<Portfolio, "templates">, newId: NewId): Outcome {
  const n = name.trim();
  if (!n) return { ok: false, reason: "Give the template a name." };
  if (data.templates.some((t) => t.id !== existing?.id && t.name.trim().toLowerCase() === n.toLowerCase())) {
    return { ok: false, reason: `There is already a template called ${n}.` };
  }
  if (!plan.phases.length) return { ok: false, reason: "Add phases to the project first: a template is made from its plan." };
  const body = writeTemplate(plan);
  if (!existing) {
    return { ok: true, patches: [], creates: [{ collection: "templates", record: { id: newId("tpl"), name: n, body } }], removes: [], summary: [`Template ${n} saved.`] };
  }
  const set: Partial<PlanTemplate> = {};
  const prev: Partial<PlanTemplate> = {};
  if (n !== existing.name) { set.name = n; prev.name = existing.name; }
  if (body !== existing.body) { set.body = body; prev.body = existing.body; }
  if (!Object.keys(set).length) return { ok: true, patches: [], creates: [], removes: [], summary: [] };
  return { ok: true, patches: [{ collection: "templates", id: existing.id, set, prev }], creates: [], removes: [], summary: [`Template ${n} saved.`] };
}

export function renameTemplate(t: PlanTemplate, name: string, data: Pick<Portfolio, "templates">): Outcome {
  const n = name.trim();
  if (!n) return { ok: false, reason: "Give the template a name." };
  if (n === t.name) return { ok: true, patches: [], creates: [], removes: [], summary: [] };
  if (data.templates.some((x) => x.id !== t.id && x.name.trim().toLowerCase() === n.toLowerCase())) return { ok: false, reason: `There is already a template called ${n}.` };
  return { ok: true, patches: [{ collection: "templates", id: t.id, set: { name: n }, prev: { name: t.name } }], creates: [], removes: [], summary: [`Renamed to ${n}.`] };
}

/** Removing a template never touches the projects made from it: they were copies. */
export function removeTemplate(t: PlanTemplate): Outcome {
  return { ok: true, patches: [], creates: [], removes: [{ collection: "templates", id: t.id }], summary: [`Template ${t.name} deleted.`] };
}
