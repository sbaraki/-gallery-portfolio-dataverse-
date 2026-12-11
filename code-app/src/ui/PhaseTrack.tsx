/**
 * Compact stage-gate continuity track pinned at the top of ProjectModal.
 * MVP: node + phase name only; full timing/status on hover; click any phase to open it in DetailsSheet.
 */
import { Tooltip } from "@fluentui/react-components";
import { PhaseType, RecordStatus } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { gateTiming, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";

type StepState = "done" | "cond" | "active" | "late" | "locked" | "run-upcoming" | "run-live";

interface TrackStep {
  key: string;
  label: string;
  state: StepState;
  tip: string;
  plan?: PhasePlan;
}

function phaseState(pl: PhasePlan, currentId?: string): StepState {
  const a = pl.assessment;
  if (a) {
    if (a.open) return a.state === "conditional" && a.tone === "warning" ? "cond" : "done";
    if (pl.locked) return "locked";
    if (a.tone === "danger" || pl.slip > 0) return "late";
    return "active";
  }
  if (pl.phase.status === RecordStatus.Complete) return "done";
  if (pl.locked) return "locked";
  if (pl.phase.status === RecordStatus.AtRisk || pl.slip > 0) return "late";
  if (pl.phase.status === RecordStatus.InProgress || pl.phase.id === currentId) return "active";
  return "locked";
}

function lineTone(state: StepState): "done" | "warn" | "late" | "run" | "todo" {
  if (state === "done") return "done";
  if (state === "cond") return "warn";
  if (state === "late") return "late";
  if (state === "run-live") return "run";
  return "todo";
}

function phaseTip(pl: PhasePlan, today: ISODay, programme: Programme): string {
  const t = gateTiming(pl, today, programme);
  if (t) return `${pl.phase.name} · ${t.short}`;
  if (pl.forecastStart && pl.forecastEnd) return `${pl.phase.name} · ${fmtDay(pl.forecastStart, true)} – ${fmtDay(pl.forecastEnd, true)}`;
  return pl.phase.name;
}

export function PhaseTrack({
  programme,
  today,
  onSelectPhase
}: {
  programme: Programme;
  today: ISODay;
  onSelectPhase(pl: PhasePlan): void;
}) {
  if (!programme.phases.length) return null;

  const { project, phases, currentGate } = programme;
  const currentId = currentGate?.phase.id;

  const steps: TrackStep[] = phases.map((pl) => ({
    key: pl.phase.id,
    label: pl.phase.name,
    state: phaseState(pl, currentId),
    tip: phaseTip(pl, today, programme),
    plan: pl
  }));

  if (project.opening) {
    const isPastClose = !!project.closing && today > project.closing;
    const isLive = today >= project.opening && !isPastClose;
    const openStep: TrackStep = {
      key: `open:${project.id}`,
      label: "Open",
      state: isPastClose ? "done" : isLive ? "run-live" : "run-upcoming",
      tip: project.closing
        ? `Open to public · ${fmtDay(project.opening, true)} – ${fmtDay(project.closing, true)}`
        : `Opens ${fmtDay(project.opening, true)}`
    };
    const deinstallAt = phases.findIndex((p) => p.phase.type === PhaseType.Deinstall);
    if (deinstallAt >= 0) steps.splice(deinstallAt, 0, openStep);
    else steps.push(openStep);
  }

  return (
    <nav className="gp-pm-track" aria-label="Exhibition phases">
      <ol className="gp-pm-track-list">
        {steps.map((st, idx) => {
          const prev = steps[idx - 1];
          const left = prev ? `is-l-${lineTone(prev.state)}` : "";
          const right = `is-r-${st.state === "done" || st.state === "cond" || st.state === "run-live" ? lineTone(st.state) : "todo"}`;
          const isCurrent = st.state === "active" || st.state === "late" || st.state === "run-live";
          const dot = (
            <span className="gp-pm-node-dot" aria-hidden="true">
              {st.state === "done" && (
                <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2.5 6.3 5 8.8 9.5 3.5" />
                </svg>
              )}
              {st.state === "cond" && "!"}
            </span>
          );
          const inner = (
            <>
              {dot}
              <span className="gp-pm-node-label">{st.label}</span>
            </>
          );
          return (
            <li key={st.key} className={`gp-pm-node is-${st.state} ${left} ${right}`}>
              <Tooltip content={st.tip} relationship="description">
                {st.plan ? (
                  <button
                    type="button"
                    className="gp-pm-node-btn"
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => onSelectPhase(st.plan!)}
                  >
                    {inner}
                  </button>
                ) : (
                  <span className="gp-pm-node-static" aria-current={isCurrent ? "step" : undefined}>
                    {inner}
                  </span>
                )}
              </Tooltip>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
