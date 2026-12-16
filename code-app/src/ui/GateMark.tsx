/** The gate symbol, everywhere a gate appears. Shape = a diamond (a decision point); fill and glyph = its state:
 *  passed ✓ (green), conditional ✓ (amber), hold ‖ (red), recycled ↺ (red), overdue ! (red outline), upcoming (outline). */
import type { GateState } from "../domain/stageGate.ts";

const TONE: Record<GateState, string> = {
  passed: "var(--gp-ok)", conditional: "var(--gp-warn)", hold: "var(--gp-bad)", failed: "var(--gp-bad)",
  overdue: "var(--gp-bad)", "due-soon": "var(--gp-brand)", "in-review": "var(--gp-brand)", upcoming: "var(--gp-brand)"
};

export const GATE_STATE_LABEL: Record<GateState, string> = {
  passed: "Passed", conditional: "Passed with conditions", hold: "On hold", failed: "Sent back", overdue: "Overdue",
  "due-soon": "Upcoming", "in-review": "Upcoming", upcoming: "Upcoming"
};

export function GateMark({ state, size = 18 }: { state: GateState; readiness?: number; size?: number; locked?: boolean }) {
  const c = TONE[state];
  const solid = state === "passed" || state === "conditional" || state === "hold" || state === "failed";
  return (
    <svg className="gp-gatemark" width={size} height={size} viewBox="-1 -1 22 22" aria-hidden="true" focusable="false">
      <path d="M10 0.8 L19.2 10 L10 19.2 L0.8 10 Z" fill={solid ? c : "var(--gp-surface)"} stroke={c} strokeWidth={solid ? 0 : 1.8} />
      {(state === "passed" || state === "conditional") && <path d="M6 10.2 L8.8 13 L14 7.4" fill="none" stroke="var(--gp-on-solid)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
      {state === "hold" && <path d="M8 6.5 V13.5 M12 6.5 V13.5" stroke="var(--gp-on-solid)" strokeWidth="2" strokeLinecap="round" />}
      {state === "failed" && <path d="M13.2 8 A3.6 3.6 0 1 0 13.4 12 M13.2 5.6 V8.2 H10.6" fill="none" stroke="var(--gp-on-solid)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
      {state === "overdue" && <path d="M10 5.5 V11 M10 13.8 V14" stroke={c} strokeWidth="2.2" strokeLinecap="round" />}
    </svg>
  );
}
