/** Small shared pieces. */
import type { ReactNode } from "react";
import { programmeHealth, type GateAssessment, type Programme } from "../domain/stageGate.ts";
import { GATE_STATE_LABEL, GateMark } from "./GateMark.tsx";

const HEALTH: Record<ReturnType<typeof programmeHealth>, { label: string; cls: string }> = {
  risk: { label: "At risk", cls: "is-bad" },
  watch: { label: "Watch", cls: "is-warn" },
  ok: { label: "On track", cls: "is-ok" },
  done: { label: "Gates complete", cls: "is-neutral" }
};

export function HealthBadge({ programme }: { programme: Programme }) {
  const h = HEALTH[programmeHealth(programme)];
  return <span className={"gp-pill " + h.cls}>{h.label}</span>;
}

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

/** Schedule / budget health as a labelled pill. */
export function HealthPill({ health, label }: { health: string; label?: string }) {
  return <span className={"gp-pill " + HEALTH_CLASS[health]}>{label ? `${label}: ` : ""}{HEALTH_TEXT[health]}</span>;
}

/** Budget meter: committed (solid) and in approval (hatched) against the budget. */
export function BudgetMeter({ pctCommitted, pctInApproval, health }: { pctCommitted: number; pctInApproval: number; health: string }) {
  return (
    <div className={"gp-meter is-" + health} role="img" aria-label={`${Math.round(pctCommitted)}% committed, ${Math.round(pctInApproval)}% in approval`}>
      <span className="gp-meter-committed" style={{ width: `${pctCommitted}%` }} />
      <span className="gp-meter-pending" style={{ width: `${pctInApproval}%` }} />
    </div>
  );
}
