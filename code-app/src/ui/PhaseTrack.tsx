/**
 * Compact stage-gate continuity track pinned at the top of ProjectModal.
 * Groups sub-phases under their master phase (Idea, Content, Design, Implementation)
 * using the Roadmap's phase hues; full timing/status on hover; click any phase to open DetailsSheet.
 */
import { Tooltip } from "@fluentui/react-components";
import { PHASE_TYPE_LABEL, PhaseType, RecordStatus } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { gateTiming, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay, Phase } from "../domain/types.ts";

type StepState = "done" | "cond" | "active" | "late" | "locked" | "run-upcoming" | "run-live";

interface TrackStep {
  key: string;
  label: string;
  state: StepState;
  tip: string;
  groupLabel?: string;
  groupHue?: string;
  plan?: PhasePlan;
}

interface TrackGroup {
  key: string;
  label?: string;
  hue?: string;
  steps: { step: TrackStep; index: number }[];
}

function phaseHueClass(type: number | undefined): string {
  if (type === PhaseType.ContentDevelopment) return "gp-hue-content";
  if (type === PhaseType.DesignDevelopment) return "gp-hue-design";
  if (type === PhaseType.Implementation) return "gp-hue-build";
  return "gp-hue-other";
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

function masterPhaseOf(ph: Phase, typeCounts: Map<number, number>): string | undefined {
  if (ph.type === undefined || (typeCounts.get(ph.type) ?? 0) <= 1) return undefined;
  return PHASE_TYPE_LABEL[ph.type];
}

function phaseTip(pl: PhasePlan, today: ISODay, programme: Programme, typeCounts: Map<number, number>): string {
  const parent = masterPhaseOf(pl.phase, typeCounts);
  const sameAsParent = parent && pl.phase.name.trim().toLowerCase() === parent.toLowerCase();
  const prefix = parent && !sameAsParent && !pl.phase.name.toLowerCase().startsWith(parent.toLowerCase()) ? `${parent} · ` : "";
  const t = gateTiming(pl, today, programme);
  if (t) return `${prefix}${pl.phase.name} · ${t.short}`;
  if (pl.forecastStart && pl.forecastEnd) return `${prefix}${pl.phase.name} · ${fmtDay(pl.forecastStart, true)} – ${fmtDay(pl.forecastEnd, true)}`;
  return `${prefix}${pl.phase.name}`;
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
  const typeCounts = new Map<number, number>();
  for (const pl of phases) {
    if (pl.phase.type !== undefined) typeCounts.set(pl.phase.type, (typeCounts.get(pl.phase.type) ?? 0) + 1);
  }

  const steps: TrackStep[] = phases.map((pl) => {
    const parent = masterPhaseOf(pl.phase, typeCounts);
    return {
      key: pl.phase.id,
      label: pl.phase.name,
      state: phaseState(pl, currentId),
      tip: phaseTip(pl, today, programme, typeCounts),
      ...(parent ? { groupLabel: parent, groupHue: phaseHueClass(pl.phase.type) } : {}),
      plan: pl
    };
  });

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

  const groups: TrackGroup[] = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const last = groups[groups.length - 1];
    if (step.groupLabel && last && last.label === step.groupLabel) {
      last.steps.push({ step, index: i });
    } else {
      groups.push({
        key: step.groupLabel ? `m:${step.groupLabel}:${i}` : `s:${step.key}`,
        label: step.groupLabel,
        hue: step.groupHue,
        steps: [{ step, index: i }]
      });
    }
  }
  const hasMasterGroups = groups.some((g) => !!g.label);

  return (
    <nav className="gp-pm-track" aria-label="Exhibition phases">
      <div className={`gp-pm-track-groups${hasMasterGroups ? " has-groups" : ""}`}>
        {groups.map((grp) => {
          const isActiveGroup = grp.steps.some(({ step }) => step.state === "active" || step.state === "late");
          const isDoneGroup = !!grp.label && grp.steps.every(({ step }) => step.state === "done");
          return (
            <div
              key={grp.key}
              className={`gp-pm-group${grp.hue ? ` ${grp.hue}` : ""}${grp.label ? " has-master" : ""}${isActiveGroup ? " is-active-group" : ""}${isDoneGroup ? " is-done-group" : ""}`}
              style={{ flex: `${grp.steps.length} 1 0` }}
            >
              {grp.label && (
                <div className="gp-pm-group-head">
                  <span className="gp-pm-group-dot" aria-hidden="true" />
                  <span className="gp-pm-group-label">{grp.label}</span>
                </div>
              )}
              <ol className="gp-pm-track-list">
                {grp.steps.map(({ step: st, index: idx }) => {
                  const prev = steps[idx - 1];
                  const leftTone = prev ? (prev.state === "done" || prev.state === "cond" || prev.state === "run-live" ? lineTone(prev.state) : "todo") : "";
                  const rightTone = st.state === "done" || st.state === "cond" || st.state === "run-live" ? lineTone(st.state) : "todo";
                  const left = leftTone ? `is-l-${leftTone}` : "";
                  const right = `is-r-${rightTone}`;
                  const edge = `${idx === 0 ? " is-first" : ""}${idx === steps.length - 1 ? " is-last" : ""}`;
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
                    <li key={st.key} className={`gp-pm-node is-${st.state} ${left} ${right}${edge}`}>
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
            </div>
          );
        })}
      </div>
    </nav>
  );
}
