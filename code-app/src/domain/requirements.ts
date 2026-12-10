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
import { CriterionStatus, GateDecisionValue, GateStatus } from "./choices.ts";
import { fmtDay } from "./dates.ts";
import { gateName, type NewRecord, type Outcome, type Patch, type Removal } from "./stageGate.ts";
import type { Gate, GateRequirement, ISODay } from "./types.ts";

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

/* --------------------------------------------------------------- actions */

/** What can be done to a requirement now, by whom: the UI shows exactly these actions. */
export interface RequirementActions {
  /** Add, change or clear its document link (the project team). */
  link: boolean;
  /** Mark complete / incomplete / back to open directly (admin). */
  mark: boolean;
  waive: boolean;
  /** Undo a waiver. */
  reopen: boolean;
}

export function requirementActions(gate: Gate, r: GateRequirement, who: { admin: boolean; member: boolean }): RequirementActions {
  const open = !frozenFor(gate, r);
  const admin = open && who.admin;
  return {
    link: open && (who.admin || who.member),
    mark: admin && !isWaived(r),
    waive: admin && !isSettled(r),
    reopen: admin && isWaived(r)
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

/** Mark a requirement complete or back to open (an admin's judgement). */
export function markRequirement(gate: Gate, r: GateRequirement, met: boolean, who: Actor): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  if (isWaived(r)) return no(`${r.name} is waived. Reopen it first.`);
  const p = toStatus(r, met ? CriterionStatus.Met : CriterionStatus.Pending, who);
  return p ? ok([p], [], [`${r.name} ${met ? "complete" : "reopened"}.`]) : nothing();
}

/** Mark a requirement incomplete with an optional review note. */
export function markRequirementIncomplete(gate: Gate, r: GateRequirement, note: string, who: Actor): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  if (isWaived(r)) return no(`${r.name} is waived. Reopen it first.`);
  const evidence = note.trim() || undefined;
  const p = patch(r, {
    status: CriterionStatus.NotMet,
    reviewedOn: who.today,
    reviewedBy: who.by || undefined,
    evidence,
    ...(r.status === CriterionStatus.Submitted ? { submittedOn: undefined, submittedBy: undefined } : {})
  });
  return Object.keys(p.set).length ? ok([p], [], [`${r.name} marked incomplete.`]) : nothing();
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

/** Undo a waiver: the requirement goes back to Open. */
export function reopenRequirement(gate: Gate, r: GateRequirement, who?: Actor): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  if (!isWaived(r)) return nothing();
  const p = toStatus(r, CriterionStatus.Pending, who);
  return p ? ok([p], [], [`${r.name} reopened.`]) : nothing();
}

/** Set (or clear) the waiting-on-external flag on a gate requirement (admin-only). */
export function setRequirementExternal(gate: Gate, r: GateRequirement, waitingOnExternal: boolean): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  const next = !!waitingOnExternal;
  if (next === !!r.waitingOnExternal) return nothing();
  return ok([patch(r, { waitingOnExternal: next })], [], [next ? `${r.name} marked waiting on external.` : `${r.name} no longer waiting on external.`]);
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

/* ----------------------------------------------------- success criteria */

export interface SuccessCriterionItem { text: string; done: boolean }

const LEADING_BULLET_RE = /^[-*•–—](?:\s+|$)/;
const CHECK_PREFIX_RE = /^\[([xX ])\]\s*/;

/** Read a checklist item's structured success criteria from its `description` memo, including optional
 *  `[x] ` completion markers. Backwards-compatible with plain lines and leading bullets. */
export function parseSuccessCriteriaItems(text?: string): SuccessCriterionItem[] {
  if (!text) return [];
  const out: SuccessCriterionItem[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim().replace(LEADING_BULLET_RE, "").trim();
    let done = false;
    const m = line.match(CHECK_PREFIX_RE);
    if (m) {
      done = m[1].toLowerCase() === "x";
      line = line.slice(m[0].length).trim();
    }
    if (line) out.push({ text: line, done });
  }
  return out;
}

/** Serialize structured success criteria (preserving `[x] ` markers on completed items) back into `description`. */
export function formatSuccessCriteriaItems(items: readonly { text: string; done?: boolean }[]): string | undefined {
  const lines: string[] = [];
  for (const item of items) {
    for (const parsed of parseSuccessCriteriaItems(item.text)) {
      const done = item.done ?? parsed.done;
      lines.push(done ? `[x] ${parsed.text}` : parsed.text);
    }
  }
  return lines.length ? lines.join("\n") : undefined;
}

/** Read a checklist item's structured success criteria text lines (without completion markers). */
export function parseSuccessCriteria(text?: string): string[] {
  return parseSuccessCriteriaItems(text).map((item) => item.text);
}

/** Serialize plain success criteria lines back into the `description` memo (newline-separated, undefined when empty). */
export function formatSuccessCriteria(items: readonly string[]): string | undefined {
  return formatSuccessCriteriaItems(items.map((text) => ({ text, done: false })));
}

/** Toggle one success criterion's visual completion marker on an open checklist item (admin or project member). */
export function toggleSuccessCriterion(gate: Gate, r: GateRequirement, index: number): Outcome {
  if (frozenFor(gate, r)) return no(frozenGate(gate));
  const items = parseSuccessCriteriaItems(r.description);
  if (index < 0 || index >= items.length) return nothing();
  const next = items.map((item, i) => (i === index ? { ...item, done: !item.done } : item));
  const description = formatSuccessCriteriaItems(next);
  if (description === (r.description || undefined)) return nothing();
  return ok([patch(r, { description })], [], [`Updated criteria on ${r.name}.`]);
}

/* --------------------------------------------------------- label tones */

export type LabelTone = "blue" | "teal" | "green" | "amber" | "purple" | "red";

export const LABEL_TONES: { tone: LabelTone; label: string; swatch: string }[] = [
  { tone: "blue", label: "Blue", swatch: "#0f6cbd" },
  { tone: "teal", label: "Teal", swatch: "#1b6f8a" },
  { tone: "green", label: "Green", swatch: "#0e6b2d" },
  { tone: "amber", label: "Amber", swatch: "#d39300" },
  { tone: "purple", label: "Purple", swatch: "#6d4fc2" },
  { tone: "red", label: "Red", swatch: "#b42318" }
];

const LABEL_TONE_SET = new Set<string>(LABEL_TONES.map((t) => t.tone));
const LABEL_PREFIX_RE = /^\[([a-z]+)\]\s*(.*)$/;

/** Read a checklist item's label and optional subtle colour tone from `category` (`[tone]Text` or plain `Text`). */
export function parseLabel(raw?: string): { text: string; tone?: LabelTone } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { text: "" };
  const m = trimmed.match(LABEL_PREFIX_RE);
  if (m && LABEL_TONE_SET.has(m[1])) {
    return { text: m[2].trim(), tone: m[1] as LabelTone };
  }
  return { text: trimmed };
}

/** Encode a checklist label and optional tone within the 60-character `muse_category` column. */
export function formatLabel(text: string, tone?: LabelTone): string | undefined {
  const clean = text.trim();
  if (!clean) return undefined;
  if (!tone || !LABEL_TONE_SET.has(tone)) return clean.slice(0, 60);
  const prefix = `[${tone}]`;
  return `${prefix}${clean.slice(0, 60 - prefix.length)}`;
}

/* ------------------------------------------------------ plan & templates */

/** A requirement as a plan or template carries it. `criteria` is retained as empty for v2 template compatibility. */
export interface RequirementSpec { name: string; description?: string; criteria: string[] }

/** Read one requirement spec tolerantly: a string, or an object with a name; legacy checklist/criteria arrays are ignored. */
export function readRequirementSpec(x: unknown): RequirementSpec | undefined {
  if (typeof x === "string") return x.trim() ? { name: x.trim(), criteria: [] } : undefined;
  const o = x as { name?: unknown; description?: unknown };
  if (!o || typeof o.name !== "string" || !o.name.trim()) return undefined;
  const description = typeof o.description === "string" && o.description.trim() ? o.description.trim() : undefined;
  return { name: o.name.trim(), ...(description ? { description } : {}), criteria: [] };
}

/** A gate's requirements as records to create: blank and repeated wording is skipped. */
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
  }
  return out;
}
