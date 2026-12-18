/** The Project overview's continuous vertical journey, using the programme and the existing record inspectors. */
import { ChevronRight16Regular, LockClosed12Regular } from "@fluentui/react-icons";
import { useMemo } from "react";
import { RECORD_STATUS_LABEL, RecordStatus } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { collapseJourneyRows, journeyProgress, journeyRows, type JourneyRow, type JourneyRowState } from "../domain/overviewJourney.ts";
import type { GateState, GateTiming, PhasePlan, Programme } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";
import { gateTitle, ShowAll, useShowAll } from "./bits.tsx";
import { GATE_STATE_LABEL, GateMark } from "./GateMark.tsx";

const PHASE_STATE_LABEL: Partial<Record<JourneyRowState, string>> = {
  passed: GATE_STATE_LABEL.passed,
  conditional: GATE_STATE_LABEL.conditional,
  hold: GATE_STATE_LABEL.hold,
  failed: GATE_STATE_LABEL.failed,
  overdue: GATE_STATE_LABEL.overdue,
  "due-soon": GATE_STATE_LABEL["due-soon"],
  "in-review": GATE_STATE_LABEL["in-review"],
  upcoming: GATE_STATE_LABEL.upcoming,
  complete: RECORD_STATUS_LABEL[RecordStatus.Complete],
  "in-progress": RECORD_STATUS_LABEL[RecordStatus.InProgress],
  "at-risk": RECORD_STATUS_LABEL[RecordStatus.AtRisk],
  unconfirmed: RECORD_STATUS_LABEL[RecordStatus.Unconfirmed],
  "not-started": RECORD_STATUS_LABEL[RecordStatus.NotStarted]
};

function gateWhenText(timing: GateTiming | undefined, state: GateState | undefined): string {
  if (!timing) return "";
  if (state === "passed" || state === "conditional") return timing.date ? fmtDay(timing.date, true) : "";
  if (state === "overdue" || state === "failed") {
    return timing.date ? `${timing.dateLabel.toLowerCase()} ${fmtDay(timing.date, true)}` : timing.short;
  }
  return timing.short;
}

function rowTiming(row: JourneyRow): string {
  if (row.plan?.assessment) return gateWhenText(row.timing, row.plan.assessment.state);
  return row.dates ?? "";
}

function rowMeta(row: JourneyRow): string {
  if (row.kind === "opening") return row.dates ?? "";
  return [
    row.current && row.plan?.gate ? "Current gate" : undefined,
    PHASE_STATE_LABEL[row.state],
    rowTiming(row) || undefined
  ].filter(Boolean).join(" · ");
}

function rowAriaLabel(row: JourneyRow): string {
  return [
    row.name,
    row.kind === "opening" ? row.count : rowMeta(row),
    row.kind === "opening" ? row.dates : undefined,
    row.locked && !row.completed ? `locked until ${gateTitle(row.plan?.waitsOn)} passes` : undefined
  ].filter(Boolean).join(", ");
}

function JourneyMark({ row }: { row: JourneyRow }) {
  if (row.locked && !row.completed) {
    return <span className="gp-journey-mark"><LockClosed12Regular aria-hidden="true" /></span>;
  }
  if (row.plan?.gate && row.plan.assessment) {
    return <span className="gp-journey-mark"><GateMark state={row.plan.assessment.state} size={18} /></span>;
  }
  if (row.kind === "opening") {
    return (
      <span className="gp-journey-mark">
        <svg className="gp-journey-symbol" viewBox="0 0 20 20" width={18} height={18} aria-hidden="true" focusable="false">
          <path d="M10 2.2 17.8 10 10 17.8 2.2 10Z" fill={row.state === "live" ? "currentColor" : "var(--gp-surface)"} stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" />
        </svg>
      </span>
    );
  }
  const alert = row.tone === "bad" && !row.completed;
  const current = row.current && !row.completed;
  return (
    <span className="gp-journey-mark">
      <svg className="gp-journey-symbol" viewBox="0 0 20 20" width={18} height={18} aria-hidden="true" focusable="false">
        <circle cx={10} cy={10} r={7.4} fill={row.completed ? "currentColor" : "var(--gp-surface)"} stroke="currentColor" strokeWidth={1.6} />
        {row.completed && <path d="M6.2 10.2 8.8 12.8 13.9 7.4" fill="none" stroke="var(--gp-on-solid)" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />}
        {alert && <path d="M10 5.4V11 M10 14.1V14.3" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />}
        {current && !alert && <circle cx={10} cy={10} r={3} fill="currentColor" />}
      </svg>
    </span>
  );
}

function RowContent({ row }: { row: JourneyRow }) {
  const meta = rowMeta(row);
  return (
    <>
      <JourneyMark row={row} />
      <span className="gp-journey-row-main">
        <span className="gp-journey-row-line">
          <span className="gp-journey-row-name">{row.name}</span>
          {row.kind === "opening" && row.count && <span className="gp-journey-row-count">{row.count}</span>}
          {row.kind === "phase" && (row.current || row.tone === "bad") && <ChevronRight16Regular className="gp-journey-go" aria-hidden="true" />}
        </span>
        {meta && <span className="gp-journey-row-meta">{meta}</span>}
      </span>
    </>
  );
}

export function OverviewJourney({ programme, today, onOpenPhase, focusKey, onFocused }: {
  programme: Programme;
  today: ISODay;
  onOpenPhase(plan: PhasePlan): void;
  focusKey?: string;
  onFocused?(): void;
}) {
  const rows = useMemo(() => journeyRows(programme, today), [programme, today]);
  const progress = useMemo(() => journeyProgress(programme), [programme]);
  const [showAll, onShowAll] = useShowAll(programme.project.id);
  const { visible, hidden, total } = collapseJourneyRows(rows, showAll);

  return (
    <section className="gp-journey" aria-label="Exhibition phases">
      {progress.total > 0 && <p className="gp-journey-progress">{progress.passed} of {progress.total} gates passed</p>}
      <ShowAll more={hidden} total={total} onShow={onShowAll} />
      <ol className="gp-journey-list">
        {visible.map((row) => {
          const className = "gp-journey-row" + ` is-${row.tone}` + (row.current ? " is-current" : "") + (row.locked && !row.completed ? " is-locked" : "");
          return (
            <li key={row.key} className={className}>
              {row.plan ? (
                <button
                  type="button"
                  className="gp-journey-row-btn"
                  data-journey-key={row.key}
                  aria-label={rowAriaLabel(row)}
                  aria-current={row.current ? "step" : undefined}
                  autoFocus={focusKey === row.key}
                  onFocus={() => { if (focusKey === row.key) onFocused?.(); }}
                  onClick={() => onOpenPhase(row.plan!)}
                >
                  <RowContent row={row} />
                </button>
              ) : (
                <div className="gp-journey-row-static" role="note" aria-label={rowAriaLabel(row)} aria-current={row.current ? "step" : undefined}>
                  <RowContent row={row} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
