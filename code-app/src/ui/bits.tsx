/** Small shared pieces. */
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { KeyDateType, keyDateKind } from "../domain/choices.ts";
import type { GateAssessment } from "../domain/stageGate.ts";
import type { ProjectView } from "../domain/project.ts";
import type { Ctx } from "./ctx.ts";
import { GATE_STATE_LABEL, GateMark } from "./GateMark.tsx";

/** The colour class a key date wears in Settings and on the timeline. */
export const keyDateClass = (type: number | undefined): string => {
  const kind = keyDateKind(type);
  return kind === KeyDateType.Holiday ? "is-holiday" : kind === KeyDateType.SpecialEvent ? "is-event" : "is-other";
};

export function GateStateBadge({ a }: { a: GateAssessment }) {
  return (
    <span className={"gp-statebadge is-" + a.state}>
      <GateMark state={a.state} readiness={a.readiness} size={14} />
      {GATE_STATE_LABEL[a.state]}
    </span>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="gp-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export const money = (n: number) =>
  n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });

const HEALTH_CLASS: Record<string, string> = { done: "is-neutral", ok: "is-ok", risk: "is-warn", off: "is-bad", none: "is-neutral" };
const HEALTH_TEXT: Record<string, string> = { done: "Done", ok: "On track", risk: "At risk", off: "Off track", none: "Not assessed" };

export const HEALTH_RANK: Record<string, number> = { off: 0, risk: 1, ok: 2, none: 3, done: 4 };
/** The worse of two healths. */
export const worstHealth = (a: string, b: string) => (HEALTH_RANK[a] <= HEALTH_RANK[b] ? a : b);
const HEALTH_WORD: Record<string, string> = { done: "done", ok: "on track", risk: "at risk", off: "off track", none: "not assessed" };

/** A project's health — the worse of its schedule and its budget — the same everywhere it shows. */
export function ProjectHealthPill({ view }: { view: Pick<ProjectView, "schedule" | "budget"> }) {
  return (
    <span title={`Schedule: ${HEALTH_WORD[view.schedule]} · Budget: ${HEALTH_WORD[view.budget.health]}`}>
      <HealthPill health={worstHealth(view.schedule, view.budget.health)} />
    </span>
  );
}

/** Schedule / budget health as a labelled pill. */
export function HealthPill({ health, label }: { health: string; label?: string }) {
  return <span className={"gp-pill " + HEALTH_CLASS[health]}>{label ? `${label}: ` : ""}{HEALTH_TEXT[health]}</span>;
}

/** Budget meter: spent (dark, inside commitments), committed (solid), in approval (hatched). */
export function BudgetMeter({ pctCommitted, pctInApproval, pctSpent = 0, health, className }: {
  pctCommitted: number; pctInApproval: number; pctSpent?: number; health: string; className?: string;
}) {
  return (
    <div className={"gp-meter is-" + health + (className ? " " + className : "")}
      role="img"
      aria-label={`${Math.round(pctCommitted)}% committed, ${Math.round(pctInApproval)}% in approval, ${Math.round(pctSpent)}% spent`}>
      <span className="gp-meter-committed" style={{ width: `${pctCommitted}%` }} />
      <span className="gp-meter-pending" style={{ width: `${pctInApproval}%` }} />
      {pctSpent > 0 && <span className="gp-meter-spent" style={{ width: `${Math.min(pctCommitted, pctSpent)}%` }} />}
    </div>
  );
}

/** Undo next to the save state: the safety net lives where the trust signal is. */
export function UndoLink({ ctx }: { ctx: Ctx }) {
  if (!ctx.canUndo) return null;
  return (
    <button type="button" className="gp-link-btn gp-undo" onClick={ctx.undo}>
      Undo: {ctx.undoLabel}
    </button>
  );
}

/** Rows act like buttons: Enter *and* Space activate, without breaking page scroll. */
export const rowActivate =
  (fn: () => void) =>
  (e: { key: string; preventDefault: () => void }) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fn();
    }
  };

/** Return focus to the opener when this subtree unmounts (dialog / drawer close). */
export function useReturnFocus() {
  const restore = useRef<HTMLElement | null>(null);
  if (restore.current === null) restore.current = document.activeElement as HTMLElement | null;
  useEffect(
    () => () => {
      if (restore.current && restore.current.isConnected) restore.current.focus?.();
    },
    []
  );
  return restore;
}

/** The budget sentence shown at the moment of approval. */
export function approveImpact(amount: number, remaining: number, budget: number): string {
  if (budget <= 0) return "No budget set";
  if (amount > remaining) return `Only ${money(remaining)} left`;
  const committed = budget - remaining + amount;
  return `${money(committed)} of ${money(budget)} after this`;
}
