/**
 * Gate requirements and their checklists. Pure, unit-tested (tests/requirements.test.ts).
 *
 * Words: people see "requirement" and "checklist" (items on it: "Must include"), never "criterion/criteria" — the
 * owner finds that jargon. Code and table names keep their history (GateCriterion = a requirement,
 * AcceptanceCriterion / muse_requirementcriterion = a checklist item).
 *
 * The model:
 * - A gate has requirements: deliverables such as "Final design documentation delivered" (muse_gatecriterion).
 * - A requirement has a checklist: what the deliverable must include to be accepted ("Floor plan at 1:50",
 *   "Case layouts with object numbers") (muse_requirementcriterion). A checklist is optional: a requirement without
 *   one is accepted on the reviewer's judgement, as before.
 * - Life of a requirement:  Open ──submit──▶ Submitted ──accept──▶ Met
 *                                ▲                        └─return──▶ Not met ──resubmit──▶ Submitted
 *                                └──────────── reopen (admin) ◀── Met / Waived / Not met
 *   Waive (admin, with a reason) settles it without the deliverable. An admin may also accept a requirement that
 *   was never submitted (work done outside the app), as long as its checklist is all checked.
 * - Who: the project team submits (the assignee or anyone on the team); admins review, tick the checklist, accept,
 *   return, waive, reopen, and shape the list.
 * - The review is the record: a requirement can be accepted only when every checklist item is Met or Not applicable,
 *   and it is returned with a reason (an item marked Not met, or a note). Once Met or Waived its checklist is frozen
 *   until it is reopened; once the gate is decided everything is frozen (the record of that decision).
 * - The gate counts requirements, not checklist items (stageGate.assessGate): Submitted is still open — it holds the
 *   gate until someone reviews it.
 */
import { CheckStatus, CriterionStatus, GateStatus } from "./choices.ts";
import { fmtDay } from "./dates.ts";
import { gateName, type NewRecord, type Outcome, type Patch, type Removal } from "./stageGate.ts";
import type { AcceptanceCriterion, Gate, GateRequirement, ISODay } from "./types.ts";

type NewId = (prefix: string) => string;
const ok = (patches: Patch[], creates: NewRecord[], summary: string[], removes: Removal[] = []): Outcome => ({ ok: true, patches, creates, removes, summary });
const no = (reason: string): Outcome => ({ ok: false, reason });
const nothing = (): Outcome => ok([], [], []);

const isDecided = (g: Gate) => g.status === GateStatus.Passed || g.status === GateStatus.Failed;
const frozenGate = (g: Gate) => `${gateName(g)} has been decided: its requirements are the record of that decision.`;
/** Settled: accepted or waived. Its criteria are the record of that review until it is reopened. */
export const isSettled = (r: Pick<GateRequirement, "status">): boolean => r.status === CriterionStatus.Met || r.status === CriterionStatus.Waived;
const statusOf = (r: Pick<GateRequirement, "status">): number => r.status ?? CriterionStatus.Pending;

/* --------------------------------------------------------------- reading */

export function sortChecks(list: AcceptanceCriterion[]): AcceptanceCriterion[] {
  return [...list].sort((a, b) => (a.sequence ?? 99) - (b.sequence ?? 99) || a.name.localeCompare(b.name));
}

export const checksOf = (r: Pick<GateRequirement, "id">, all: AcceptanceCriterion[]): AcceptanceCriterion[] =>
  sortChecks(all.filter((c) => c.requirementId === r.id));

export interface RequirementProgress {
  total: number; met: number; notApplicable: number; notMet: number; open: number;
  /** Met + not applicable. */
  done: number;
  /** Every criterion is met or not applicable (true when there are none: nothing to check). */
  complete: boolean;
}

export function requirementProgress(checks: AcceptanceCriterion[]): RequirementProgress {
  const met = checks.filter((c) => c.status === CheckStatus.Met).length;
  const notApplicable = checks.filter((c) => c.status === CheckStatus.NotApplicable).length;
  const notMet = checks.filter((c) => c.status === CheckStatus.NotMet).length;
  const open = checks.length - met - notApplicable - notMet;
  return { total: checks.length, met, notApplicable, notMet, open, done: met + notApplicable, complete: open === 0 && notMet === 0 };
}

/** What can be done to a requirement now, by whom: the UI shows exactly these actions. */
export interface RequirementActions {
  submit: boolean; accept: boolean; return: boolean; waive: boolean; reopen: boolean;
  /** Add, word, order and remove its criteria. */
  shape: boolean;
  /** Set each criterion's check. */
  check: boolean;
}

export function requirementActions(gate: Gate, r: GateRequirement, who: { admin: boolean; member: boolean }): RequirementActions {
  const s = statusOf(r);
  const open = !isDecided(gate);
  const team = open && (who.admin || who.member);
  const review = open && who.admin;
  return {
    submit: team && (s === CriterionStatus.Pending || s === CriterionStatus.NotMet || s === CriterionStatus.Submitted),
    accept: review && s === CriterionStatus.Submitted,
    return: review && s === CriterionStatus.Submitted,
    waive: review && !isSettled(r),
    reopen: review && isSettled(r),
    shape: review && !isSettled(r),
    check: review && !isSettled(r)
  };
}

/** One line under a requirement's name: what its status pill doesn't already say (who, when, why). Empty when
 *  there is nothing to add — a legacy row that was simply marked met. */
export function requirementLine(r: GateRequirement): string {
  const on = (d?: ISODay) => d ? ` ${fmtDay(d, true)}` : "";
  const who = (b?: string) => b ? ` by ${b}` : "";
  switch (statusOf(r)) {
    case CriterionStatus.Submitted: return `Submitted${on(r.submittedOn)}${who(r.submittedBy)} · awaiting review`;
    case CriterionStatus.Met: return r.reviewedOn || r.reviewedBy ? `Accepted${on(r.reviewedOn)}${who(r.reviewedBy)}` : "";
    case CriterionStatus.Waived: return r.evidence ?? "";
    case CriterionStatus.NotMet: return r.evidence ? r.evidence : r.reviewedOn ? `Returned${on(r.reviewedOn)}${who(r.reviewedBy)}` : "";
    default: return r.description ?? "";
  }
}

/* ------------------------------------------------------------- workflow */

const URL_RE = /^https?:\/\/\S+$/i;

/** Submit (or resubmit) the deliverable for review. The team does this; a document link is optional but must be a web link. */
export function submitRequirement(gate: Gate, r: GateRequirement, input: { documentUrl?: string }, by: string, today: ISODay): Outcome {
  if (isDecided(gate)) return no(frozenGate(gate));
  if (isSettled(r)) return no(`${r.name} is already ${statusOf(r) === CriterionStatus.Met ? "accepted" : "waived"}.`);
  const documentUrl = input.documentUrl?.trim() || undefined;
  if (documentUrl && !URL_RE.test(documentUrl)) return no("The document link must start with https://");
  const set: Partial<GateRequirement> = { status: CriterionStatus.Submitted, submittedOn: today, submittedBy: by || undefined, documentUrl };
  const resubmit = statusOf(r) !== CriterionStatus.Pending;
  return ok([patch(r, set)], [], [`${r.name} ${resubmit ? "resubmitted" : "submitted"} for review.`]);
}

/** The reviewer's verdict on a submission: accept (every checklist item met or not applicable) or return (with a
 *  reason). Only submitted work is reviewed; settling anything else without its deliverable is a waiver. */
export function reviewRequirement(gate: Gate, r: GateRequirement, checks: AcceptanceCriterion[],
  input: { outcome: "accept" | "return"; note?: string }, by: string, today: ISODay): Outcome {
  if (isDecided(gate)) return no(frozenGate(gate));
  if (isSettled(r)) return no(`${r.name} is already settled. Reopen it first.`);
  const p = requirementProgress(checks);
  const note = input.note?.trim() || undefined;
  if (statusOf(r) !== CriterionStatus.Submitted) return no(`${r.name} hasn't been submitted. Waive it instead, with a reason.`);
  if (input.outcome === "accept") {
    if (p.notMet) return no(`${p.notMet} ${p.notMet === 1 ? "item on the checklist isn't" : "items on the checklist aren't"} met. Return it, or recheck.`);
    if (p.open) return no(`Go through the checklist first: ${p.open} still open.`);
    return ok([patch(r, { status: CriterionStatus.Met, reviewedOn: today, reviewedBy: by || undefined, evidence: note })], [], [`${r.name} accepted.`]);
  }
  if (!p.notMet && !note) return no("Say what's missing: mark a checklist item Not met, or add a note.");
  return ok([patch(r, { status: CriterionStatus.NotMet, reviewedOn: today, reviewedBy: by || undefined, evidence: note })], [], [`${r.name} returned.`]);
}

/** Settle a requirement without its deliverable. Needs a reason: it is the record of why. */
export function waiveRequirement(gate: Gate, r: GateRequirement, reason: string, by: string, today: ISODay): Outcome {
  if (isDecided(gate)) return no(frozenGate(gate));
  if (isSettled(r)) return no(`${r.name} is already settled.`);
  const why = reason.trim();
  if (!why) return no("Say why it is waived.");
  return ok([patch(r, { status: CriterionStatus.Waived, reviewedOn: today, reviewedBy: by || undefined, evidence: why })], [], [`${r.name} waived.`]);
}

/** Back to Open: the review is cleared (the submission link is kept, so it can be resubmitted). Checks are kept. */
export function reopenRequirement(gate: Gate, r: GateRequirement): Outcome {
  if (isDecided(gate)) return no(frozenGate(gate));
  if (statusOf(r) === CriterionStatus.Pending) return nothing();
  return ok([patch(r, { status: CriterionStatus.Pending, reviewedOn: undefined, reviewedBy: undefined, evidence: undefined, submittedOn: undefined, submittedBy: undefined })],
    [], [`${r.name} reopened.`]);
}

/** Describe the deliverable (admins, while the requirement is open). */
export function describeRequirement(gate: Gate, r: GateRequirement, description: string): Outcome {
  if (isDecided(gate)) return no(frozenGate(gate));
  const d = description.trim() || undefined;
  if (d === r.description) return nothing();
  return ok([patch(r, { description: d })], [], ["Description saved."]);
}

function patch(r: GateRequirement, set: Partial<GateRequirement>): Patch {
  const s: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(set)) {
    const old = (r as unknown as Record<string, unknown>)[k];
    if (v !== old) { s[k] = v; prev[k] = old; }
  }
  return { collection: "gateCriteria", id: r.id, set: s, prev };
}

/* ------------------------------------------------------------- criteria */

function shapeGuard(gate: Gate, r: GateRequirement): string | undefined {
  if (isDecided(gate)) return frozenGate(gate);
  if (isSettled(r)) return `${r.name} is ${statusOf(r) === CriterionStatus.Met ? "accepted" : "waived"}: reopen it to change its checklist.`;
  return undefined;
}

/** Set one criterion's check (the reviewer), with an optional note. */
export function checkCriterion(gate: Gate, r: GateRequirement, c: AcceptanceCriterion, status: number, note?: string): Outcome {
  const bad = shapeGuard(gate, r);
  if (bad) return no(bad);
  const set: Partial<AcceptanceCriterion> = { status };
  if (note !== undefined) set.note = note.trim() || undefined;
  const s: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(set)) if (v !== (c as unknown as Record<string, unknown>)[k]) { s[k] = v; prev[k] = (c as unknown as Record<string, unknown>)[k]; }
  if (!Object.keys(s).length) return nothing();
  return ok([{ collection: "acceptanceCriteria", id: c.id, set: s, prev }], [], []);
}

export function addCheck(gate: Gate, r: GateRequirement, existing: AcceptanceCriterion[], name: string, newId: NewId): Outcome {
  const bad = shapeGuard(gate, r);
  if (bad) return no(bad);
  const n = name.trim();
  if (!n) return no("Say what the deliverable must include.");
  if (existing.some((c) => c.name.trim().toLowerCase() === n.toLowerCase())) return no(`That's already on the checklist for ${r.name}.`);
  const sequence = Math.max(0, ...existing.map((c) => c.sequence ?? 0)) + 1;
  return ok([], [{ collection: "acceptanceCriteria", record: { id: newId("chk"), name: n, requirementId: r.id, sequence, status: CheckStatus.Open } }],
    [`Added to the checklist for ${r.name}.`]);
}

export function renameCheck(gate: Gate, r: GateRequirement, c: AcceptanceCriterion, existing: AcceptanceCriterion[], name: string): Outcome {
  const bad = shapeGuard(gate, r);
  if (bad) return no(bad);
  const n = name.trim();
  if (!n) return no("A checklist item needs wording.");
  if (n === c.name) return nothing();
  if (existing.some((x) => x.id !== c.id && x.name.trim().toLowerCase() === n.toLowerCase())) return no(`That's already on the checklist for ${r.name}.`);
  return ok([{ collection: "acceptanceCriteria", id: c.id, set: { name: n }, prev: { name: c.name } }], [], ["Checklist item saved."]);
}

export function removeCheck(gate: Gate, r: GateRequirement, c: AcceptanceCriterion): Outcome {
  const bad = shapeGuard(gate, r);
  if (bad) return no(bad);
  return ok([], [], [`Removed from the checklist for ${r.name}.`], [{ collection: "acceptanceCriteria", id: c.id }]);
}

export function moveCheck(gate: Gate, r: GateRequirement, list: AcceptanceCriterion[], id: string, dir: -1 | 1): Outcome {
  const bad = shapeGuard(gate, r);
  if (bad) return no(bad);
  const sorted = sortChecks(list);
  const i = sorted.findIndex((c) => c.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= sorted.length) return nothing();
  [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
  const patches: Patch[] = [];
  sorted.forEach((c, k) => { if (c.sequence !== k + 1) patches.push({ collection: "acceptanceCriteria", id: c.id, set: { sequence: k + 1 }, prev: { sequence: c.sequence } }); });
  return ok(patches, [], []);
}

/* ------------------------------------------------------ plan & templates */

/** A requirement as a plan or template carries it: its wording, what it is, and its criteria' wording. A bare string
 *  (older templates) is a requirement with no criteria. */
export interface RequirementSpec { name: string; description?: string; criteria: string[] }

/** Read one requirement spec tolerantly: a string, or an object with a name; blank and repeated criteria are dropped. */
export function readRequirementSpec(x: unknown): RequirementSpec | undefined {
  if (typeof x === "string") return x.trim() ? { name: x.trim(), criteria: [] } : undefined;
  const o = x as { name?: unknown; description?: unknown; criteria?: unknown };
  if (!o || typeof o.name !== "string" || !o.name.trim()) return undefined;
  const seen = new Set<string>();
  const criteria = (Array.isArray(o.criteria) ? o.criteria : [])
    .filter((c): c is string => typeof c === "string").map((c) => c.trim())
    .filter((c) => c && !seen.has(c.toLowerCase()) && seen.add(c.toLowerCase()));
  const description = typeof o.description === "string" && o.description.trim() ? o.description.trim() : undefined;
  return { name: o.name.trim(), ...(description ? { description } : {}), criteria };
}

/** A gate's requirements with their criteria, as records to create: blank and repeated wording is skipped. */
export function requirementRecords(specs: (RequirementSpec | string)[] | undefined, gateId: string, newId: NewId): NewRecord[] {
  const seen = new Set<string>();
  const out: NewRecord[] = [];
  let seq = 0;
  for (const raw of specs ?? []) {
    const spec = readRequirementSpec(raw);
    if (!spec || seen.has(spec.name.toLowerCase())) continue;
    seen.add(spec.name.toLowerCase());
    const id = newId("crit");
    out.push({ collection: "gateCriteria", record: { id, name: spec.name, gateId, sequence: ++seq, status: CriterionStatus.Pending, ...(spec.description ? { description: spec.description } : {}) } });
    spec.criteria.forEach((name, i) => out.push({ collection: "acceptanceCriteria", record: { id: newId("chk"), name, requirementId: id, sequence: i + 1, status: CheckStatus.Open } }));
  }
  return out;
}

/** A requirement's acceptance criteria as removals (children first), for deleting it or anything above it. */
export const checkRemovals = (requirementIds: Set<string>, all: AcceptanceCriterion[]): Removal[] =>
  all.filter((c) => requirementIds.has(c.requirementId)).map((c) => ({ collection: "acceptanceCriteria" as const, id: c.id }));
