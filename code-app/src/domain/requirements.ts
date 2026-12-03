/**
 * Gate requirements and their checklists. Pure, unit-tested (tests/requirements.test.ts).
 *
 * Words: people see "requirement" and "checklist", never "criterion/criteria" — the owner finds that jargon. Code
 * and table names keep their history (GateCriterion = a requirement, AcceptanceCriterion / muse_requirementcriterion
 * = a checklist item).
 *
 * The model (2026-11-25: no submit-and-review; the checklist is the confirmation):
 * - A gate has requirements such as "Final design documentation delivered" (muse_gatecriterion).
 * - A requirement has a checklist: what the work must include ("Floor plan at 1:50") (muse_requirementcriterion).
 *   Admins confirm each item: Met, Not met or Not applicable.
 * - The requirement follows its checklist: every item Met or N/A → Met (stamped with who confirmed it and when); any
 *   item Not met → Not met; otherwise Open. A requirement without a checklist is marked met (or reopened) by an admin
 *   in one click. Waive (admin, with a reason) settles it without the work; Reopen undoes a waiver.
 * - Document links are references, not submissions: one on the requirement and one on each checklist item, pointing
 *   at the outputs of the work (normally in the project's SharePoint library). Anyone on the project team may add,
 *   change or clear them, whatever the status, until the gate is decided. No approval is tied to them.
 * - Once the gate is decided everything is frozen (the record of that decision). A waived requirement's checklist is
 *   frozen until it is reopened.
 * - Except the conditions of a pass with conditions (2026-11-26): a requirement still open when its gate passed with
 *   conditions stays workable — admins confirm its checklist, mark it complete or waive it, and the team keeps its
 *   links — until it is settled; then it freezes like the rest. Its wording and checklist stay as decided.
 * - The gate counts requirements, not checklist items (stageGate.assessGate).
 * - Legacy: rows marked Submitted (the old workflow) read as Open.
 */
import { CheckStatus, CriterionStatus, GateDecisionValue, GateStatus } from "./choices.ts";
import { fmtDay } from "./dates.ts";
import { gateName, type NewRecord, type Outcome, type Patch, type Removal } from "./stageGate.ts";
import type { AcceptanceCriterion, Gate, GateRequirement, ISODay } from "./types.ts";

type NewId = (prefix: string) => string;
const ok = (patches: Patch[], creates: NewRecord[], summary: string[], removes: Removal[] = []): Outcome => ({ ok: true, patches, creates, removes, summary });
const no = (reason: string): Outcome => ({ ok: false, reason });
const nothing = (): Outcome => ok([], [], []);

const isDecided = (g: Gate) => g.status === GateStatus.Passed || g.status === GateStatus.Failed;
/** Passed with conditions: its still-open requirements are the conditions, and stay workable until settled. */
const isConditionalPass = (g: Gate) => g.status === GateStatus.Passed && g.decision === GateDecisionValue.Conditional;
/** A requirement of a conditionally passed gate that wasn't settled when it passed (or since). */
export const isCondition = (g: Gate, r: Pick<GateRequirement, "status">): boolean => isConditionalPass(g) && !isSettled(r);
/** Its status and links can't change: the gate is decided, and it isn't an open condition. */
const frozenFor = (g: Gate, r: Pick<GateRequirement, "status">) => isDecided(g) && !isCondition(g, r);
const frozenGate = (g: Gate) => `${gateName(g)} has been decided: its requirements are the record of that decision.`;
/** A requirement's status as the app reads it: unset and the old Submitted both read as Open. */
export const statusOf = (r: Pick<GateRequirement, "status">): number =>
  r.status === undefined || r.status === CriterionStatus.Submitted ? CriterionStatus.Pending : r.status;
/** Settled: met or waived. */
export const isSettled = (r: Pick<GateRequirement, "status">): boolean => statusOf(r) === CriterionStatus.Met || statusOf(r) === CriterionStatus.Waived;
/** Open requirement that already has a reference document link attached (ready for an admin to review/confirm). */
export const hasReferenceLink = (r: Pick<GateRequirement, "status" | "documentUrl">): boolean =>
  statusOf(r) === CriterionStatus.Pending && !!r.documentUrl?.trim();
const isWaived = (r: Pick<GateRequirement, "status">) => statusOf(r) === CriterionStatus.Waived;

/** Who is doing it, for the confirmation stamp. */
export interface Actor { by: string; today: ISODay }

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
  /** Every item is met or not applicable (true when there are none: nothing to check). */
  complete: boolean;
}

export function requirementProgress(checks: AcceptanceCriterion[]): RequirementProgress {
  const met = checks.filter((c) => c.status === CheckStatus.Met).length;
  const notApplicable = checks.filter((c) => c.status === CheckStatus.NotApplicable).length;
  const notMet = checks.filter((c) => c.status === CheckStatus.NotMet).length;
  const open = checks.length - met - notApplicable - notMet;
  return { total: checks.length, met, notApplicable, notMet, open, done: met + notApplicable, complete: open === 0 && notMet === 0 };
}

/** The status a checklist gives its requirement; undefined without a checklist (an admin decides by hand). */
export function statusFromChecks(checks: AcceptanceCriterion[]): number | undefined {
  if (!checks.length) return undefined;
  const p = requirementProgress(checks);
  return p.complete ? CriterionStatus.Met : p.notMet ? CriterionStatus.NotMet : CriterionStatus.Pending;
}

/** What can be done to a requirement now, by whom: the UI shows exactly these actions. */
export interface RequirementActions {
  /** Add, change or clear its document link, and its checklist items' links (the project team). */
  link: boolean;
  /** Mark met / back to open by hand: only a requirement without a checklist. */
  mark: boolean;
  waive: boolean;
  /** Undo a waiver. */
  reopen: boolean;
  /** Add, word, order and remove its checklist items. */
  shape: boolean;
  /** Confirm each checklist item. */
  check: boolean;
}

export function requirementActions(gate: Gate, r: GateRequirement, checks: AcceptanceCriterion[], who: { admin: boolean; member: boolean }): RequirementActions {
  const open = !frozenFor(gate, r);
  const admin = open && who.admin;
  return {
    link: open && (who.admin || who.member),
    mark: admin && !isWaived(r) && checks.length === 0,
    waive: admin && !isSettled(r),
    reopen: admin && isWaived(r),
    // The wording of a condition's checklist is what the gate passed on: only an undecided gate's is shaped.
    shape: admin && !isWaived(r) && !isDecided(gate),
    check: admin && !isWaived(r)
  };
}

/** One line under a requirement's name: what its status pill doesn't already say (who, when, why). Empty when there
 *  is nothing to add. */
export function requirementLine(r: GateRequirement): string {
  switch (statusOf(r)) {
    case CriterionStatus.Met: return r.reviewedOn || r.reviewedBy ? `Confirmed${r.reviewedOn ? " " + fmtDay(r.reviewedOn, true) : ""}${r.reviewedBy ? " by " + r.reviewedBy : ""}` : "";
    case CriterionStatus.Waived: return r.evidence ?? "";
    case CriterionStatus.NotMet: return r.evidence ?? "";
    default: return r.description ?? "";
  }
}

/* ------------------------------------------------------------- status */

/** Move a requirement to `status`: Met is stamped with who and when; anything else clears the stamp. A waiver's
 *  reason goes when it is reopened. Undefined when nothing changes. */
function toStatus(r: GateRequirement, status: number, who?: Actor): Patch | undefined {
  if (status === r.status) return undefined;
  const set: Partial<GateRequirement> = status === CriterionStatus.Met
    ? { status, reviewedOn: who?.today, reviewedBy: who?.by || undefined }
    : { status, reviewedOn: undefined, reviewedBy: undefined };
  if (isWaived(r) || r.status === CriterionStatus.NotMet) set.evidence = undefined;
  if (r.status === CriterionStatus.Submitted) { set.submittedOn = undefined; set.submittedBy = undefined; }
  return patch(r, set);
}

/** After a checklist change: the requirement follows the new list (a waived one stays waived). */
function follow(r: GateRequirement, next: AcceptanceCriterion[], who?: Actor): Patch[] {
  if (isWaived(r)) return [];
  const s = statusFromChecks(next);
  if (s === undefined) return [];
  const p = toStatus(r, s, who);
  return p ? [p] : [];
}

/** Mark a requirement without a checklist met, or back to open (an admin's judgement). */
export function markRequirement(gate: Gate, r: GateRequirement, checks: AcceptanceCriterion[], met: boolean, who: Actor): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  if (isWaived(r)) return no(`${r.name} is waived. Reopen it first.`);
  if (checks.length) return no(`${r.name} follows its checklist: confirm the items instead.`);
  const p = toStatus(r, met ? CriterionStatus.Met : CriterionStatus.Pending, who);
  return p ? ok([p], [], [`${r.name} ${met ? "complete" : "reopened"}.`]) : nothing();
}

/** Settle a requirement without the work. Needs a reason: it is the record of why. */
export function waiveRequirement(gate: Gate, r: GateRequirement, reason: string, by: string, today: ISODay): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  if (isSettled(r)) return no(`${r.name} is already settled.`);
  const why = reason.trim();
  if (!why) return no("Say why it is waived.");
  const set: Partial<GateRequirement> = { status: CriterionStatus.Waived, reviewedOn: today, reviewedBy: by || undefined, evidence: why };
  // A legacy Submitted row moves on: its submit stamps go with it, as toStatus does (docs/schema.md).
  if (r.status === CriterionStatus.Submitted) { set.submittedOn = undefined; set.submittedBy = undefined; }
  return ok([patch(r, set)], [], [`${r.name} waived.`]);
}

/** Undo a waiver: the requirement goes back to what its checklist says (Open without one). */
export function reopenRequirement(gate: Gate, r: GateRequirement, checks: AcceptanceCriterion[], who?: Actor): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  if (!isWaived(r)) return nothing();
  const p = toStatus(r, statusFromChecks(checks) ?? CriterionStatus.Pending, who);
  return p ? ok([p], [], [`${r.name} reopened.`]) : nothing();
}

/** Describe the requirement (admins). */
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

/* ------------------------------------------------------- document links */

const URL_RE = /^https?:\/\/\S+$/i;
function readLink(url: string): { url?: string; bad?: string } {
  const u = url.trim();
  if (!u) return {};
  return URL_RE.test(u) ? { url: u } : { bad: "A document link must start with https://" };
}

/** Set (or clear, with an empty link) the requirement's reference document. */
export function setRequirementLink(gate: Gate, r: GateRequirement, url: string): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  const l = readLink(url);
  if (l.bad) return no(l.bad);
  if (l.url === r.documentUrl) return nothing();
  return ok([patch(r, { documentUrl: l.url })], [], [l.url ? `Link ${r.documentUrl ? "changed" : "added"} on ${r.name}.` : `Link removed from ${r.name}.`]);
}

/** Set (or clear) a checklist item's reference document. `r`, its requirement: an open condition's items stay linkable. */
export function setCheckLink(gate: Gate, c: AcceptanceCriterion, url: string, r?: Pick<GateRequirement, "status">): Outcome {
  if (r ? frozenFor(gate, r) : isDecided(gate)) return no(frozenGate(gate));
  const l = readLink(url);
  if (l.bad) return no(l.bad);
  if (l.url === c.documentUrl) return nothing();
  return ok([{ collection: "acceptanceCriteria", id: c.id, set: { documentUrl: l.url }, prev: { documentUrl: c.documentUrl } }], [],
    [l.url ? `Link ${c.documentUrl ? "changed" : "added"} on ${c.name}.` : `Link removed from ${c.name}.`]);
}

/* ------------------------------------------------------------ checklist */

function shapeGuard(gate: Gate, r: GateRequirement): string | undefined {
  if (isDecided(gate)) return frozenGate(gate);
  if (isWaived(r)) return `${r.name} is waived: reopen it to change its checklist.`;
  return undefined;
}

/** Confirm one item (Met, Not met, N/A or back to Open), with an optional note. The requirement follows. An open
 *  condition's items can be confirmed after its gate passed with conditions. */
export function checkCriterion(gate: Gate, r: GateRequirement, checks: AcceptanceCriterion[], c: AcceptanceCriterion, status: number,
  opts: { note?: string } & Partial<Actor> = {}): Outcome {
  const bad = frozenFor(gate, r) ? frozenGate(gate) : isWaived(r) ? `${r.name} is waived: reopen it to change its checklist.` : undefined;
  if (bad) return no(bad);
  const set: Partial<AcceptanceCriterion> = { status };
  if (opts.note !== undefined) set.note = opts.note.trim() || undefined;
  const s: Record<string, unknown> = {}, prev: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(set)) if (v !== (c as unknown as Record<string, unknown>)[k]) { s[k] = v; prev[k] = (c as unknown as Record<string, unknown>)[k]; }
  if (!Object.keys(s).length) return nothing();
  const next = checks.map((x) => x.id === c.id ? { ...x, ...set } : x);
  const req = follow(r, next, { by: opts.by ?? "", today: opts.today ?? "" });
  const summary = req.length ? [`${r.name}: ${statusWord(req[0].set.status as number)}.`] : [];
  return ok([{ collection: "acceptanceCriteria", id: c.id, set: s, prev }, ...req], [], summary);
}

const statusWord = (s: number) => s === CriterionStatus.Met ? "complete" : s === CriterionStatus.NotMet ? "incomplete" : "open";

export function addCheck(gate: Gate, r: GateRequirement, existing: AcceptanceCriterion[], name: string, newId: NewId): Outcome {
  const bad = shapeGuard(gate, r);
  if (bad) return no(bad);
  const n = name.trim();
  if (!n) return no("Say what the work must include.");
  if (existing.some((c) => c.name.trim().toLowerCase() === n.toLowerCase())) return no(`That's already on the checklist for ${r.name}.`);
  const sequence = Math.max(0, ...existing.map((c) => c.sequence ?? 0)) + 1;
  const record: AcceptanceCriterion = { id: newId("chk"), name: n, requirementId: r.id, sequence, status: CheckStatus.Open };
  return ok(follow(r, [...existing, record]), [{ collection: "acceptanceCriteria", record: record as unknown as NewRecord["record"] }],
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

/** Remove an item; the requirement follows what is left (the last item gone: it keeps its status). */
export function removeCheck(gate: Gate, r: GateRequirement, checks: AcceptanceCriterion[], c: AcceptanceCriterion, who?: Actor): Outcome {
  const bad = shapeGuard(gate, r);
  if (bad) return no(bad);
  return ok(follow(r, checks.filter((x) => x.id !== c.id), who), [], [`Removed from the checklist for ${r.name}.`], [{ collection: "acceptanceCriteria", id: c.id }]);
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
