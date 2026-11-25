/** The gate symbol, everywhere a gate appears. Shape = a diamond (a decision point); fill and glyph = its state:
 *  passed ✓ (green), conditional ✓ (amber), hold ‖ (red), recycled ↺ (red), overdue ! (red outline),
 *  undecided: outline filled from the bottom by readiness — amber when due soon (one tone for "due soon" everywhere),
 *  blue while in review, muted when upcoming. */
import { useId } from "react";
import type { GateState } from "../domain/stageGate.ts";

const TONE: Record<GateState, string> = {
  passed: "var(--gp-ok)", conditional: "var(--gp-warn)", hold: "var(--gp-bad)", failed: "var(--gp-bad)",
  overdue: "var(--gp-bad)", "due-soon": "var(--gp-brand)", "in-review": "var(--gp-brand)", upcoming: "var(--gp-brand)"
};

export const GATE_STATE_LABEL: Record<GateState, string> = {
  // Six words, one meaning each. Undecided gates are all "Upcoming": how soon is said by the date, not the status.
  passed: "Passed", conditional: "Passed with conditions", hold: "On hold", failed: "Sent back", overdue: "Overdue",
  "due-soon": "Upcoming", "in-review": "Upcoming", upcoming: "Upcoming"
};

export function GateMark({ state, readiness = 0, size = 18, locked = false }: { state: GateState; readiness?: number; size?: number; locked?: boolean }) {
  const id = useId();
  const c = TONE[state];
  const solid = state === "passed" || state === "conditional" || state === "hold" || state === "failed";
  const fillY = 20 - (Math.max(0, Math.min(100, readiness)) / 100) * 20;
  return (
    <svg className="gp-gatemark" width={size} height={size} viewBox="-1 -1 22 22" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={id}><path d="M10 0 L20 10 L10 20 L0 10 Z" /></clipPath>
      </defs>
      <path d="M10 0.8 L19.2 10 L10 19.2 L0.8 10 Z" fill={solid ? c : "var(--gp-surface)"} stroke={c} strokeWidth={solid ? 0 : 1.8}
        strokeDasharray={locked ? "2.5 2" : undefined} />
      {!solid && readiness > 0 && (
        <rect x="0" y={fillY} width="20" height={20 - fillY} fill={c} opacity={0.32} clipPath={`url(#${id})`} />
      )}
      {(state === "passed" || state === "conditional") && <path d="M6 10.2 L8.8 13 L14 7.4" fill="none" stroke="var(--gp-on-solid)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
      {state === "hold" && <path d="M8 6.5 V13.5 M12 6.5 V13.5" stroke="var(--gp-on-solid)" strokeWidth="2" strokeLinecap="round" />}
      {state === "failed" && <path d="M13.2 8 A3.6 3.6 0 1 0 13.4 12 M13.2 5.6 V8.2 H10.6" fill="none" stroke="var(--gp-on-solid)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
      {state === "overdue" && <path d="M10 5.5 V11 M10 13.8 V14" stroke={c} strokeWidth="2.2" strokeLinecap="round" />}
    </svg>
  );
}

/** Requirements as a segmented bar: met, waived, awaiting review, not met, open. `pending` includes `submitted`. */
export function CriteriaBar({ met, waived, notMet, pending, submitted = 0, className }: {
  met: number; waived: number; notMet: number; pending: number; submitted?: number; className?: string;
}) {
  const total = met + waived + notMet + pending;
  const cls = "gp-critbar" + (className ? " " + className : "");
  if (!total) return <div className={cls + " gp-critbar-empty"} aria-hidden="true" />;
  const seg = (n: number, c: string) => n ? <span className={c} style={{ flexGrow: n }} /> : null;
  const open = pending - submitted;
  return (
    <div className={cls} role="img" aria-label={`${met} met, ${waived} waived, ${submitted} awaiting review, ${notMet} not met, ${open} open`}>
      {seg(met, "is-met")}{seg(waived, "is-waived")}{seg(submitted, "is-submitted")}{seg(notMet, "is-notmet")}{seg(open, "is-pending")}
    </div>
  );
}
