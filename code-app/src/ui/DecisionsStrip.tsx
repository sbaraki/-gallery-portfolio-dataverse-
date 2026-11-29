/** Unified roadmap triage strip: Gates, Approvals, and RAID alerts scoped to the visible chart.
 *  Collapsible to one line of chips (same items, same order, still one click to act) so the timeline keeps room. */
import { ArrowRight12Regular, ChevronDown16Regular, ChevronRight16Regular } from "@fluentui/react-icons";
import { useId, useState } from "react";
import { PRIORITY_LABEL, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import { isOverdueRaid, stageOf, STAGE_LABEL } from "../domain/project.ts";
import { splitGalleryName } from "../domain/roadmap.ts";
import { gateTiming, gateUnlocks, type GateAgendaItem } from "../domain/stageGate.ts";
import type { Expense, ISODay, Project, RaidItem } from "../domain/types.ts";
import { gateTitle, money } from "./bits.tsx";
import { CriteriaBar, GateMark } from "./GateMark.tsx";
import type { Selection } from "./Timeline.tsx";

export type TriageMode = "gates" | "approvals" | "raid";
export interface ApprovalAgendaItem { expense: Expense; project: Project }
export interface RaidAgendaItem { item: RaidItem; project: Project }

export function DecisionsStrip({
  items, approvals = [], raids = [], selection, today, collapsed, onToggle, onSelect, onSelectApproval, onSelectRaid
}: {
  items: GateAgendaItem[];
  approvals?: ApprovalAgendaItem[];
  raids?: RaidAgendaItem[];
  selection: Selection;
  today: ISODay;
  collapsed: boolean;
  onToggle(): void;
  onSelect(s: Selection): void;
  onSelectApproval?(item: ApprovalAgendaItem): void;
  onSelectRaid?(item: RaidAgendaItem): void;
}) {
  const listId = useId();
  const [mode, setMode] = useState<TriageMode>("gates");
  const totalCount = items.length + approvals.length + raids.length;
  if (!totalCount) return null;

  const isSel = (id: string) => selection?.type === "gate" && selection.id === id;
  const activeCount = mode === "gates" ? items.length : mode === "approvals" ? approvals.length : raids.length;
  const activeLabel = mode === "gates" ? "Upcoming gates" : mode === "approvals" ? "Pending approvals" : "RAID alerts";

  const title = (
    <h2 className="gp-strip-title">
      <button type="button" className="gp-strip-toggle" aria-expanded={!collapsed} aria-controls={listId} onClick={onToggle}>
        {collapsed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
        {activeLabel} <span>{activeCount}</span>
      </button>
    </h2>
  );

  const modes = (
    <div className="gp-seg gp-strip-seg" role="group" aria-label="Triage category">
      <button type="button" className="gp-seg-btn" aria-pressed={mode === "gates"} onClick={() => setMode("gates")}>
        Gates ({items.length})
      </button>
      <button type="button" className="gp-seg-btn" aria-pressed={mode === "approvals"} onClick={() => setMode("approvals")}>
        Approvals ({approvals.length})
      </button>
      <button type="button" className="gp-seg-btn" aria-pressed={mode === "raid"} onClick={() => setMode("raid")}>
        RAID alerts ({raids.length})
      </button>
    </div>
  );

  return (
    <section className={"gp-strip" + (collapsed ? " is-collapsed" : "")} aria-label="Roadmap triage">
      {collapsed ? (
        <div className="gp-strip-head-collapsed">
          {title}
          {modes}
        </div>
      ) : (
        <div className="gp-strip-head">
          {title}
          {modes}
        </div>
      )}

      {collapsed ? (
        <ol className="gp-strip-chips" id={listId}>
          {mode === "gates" && items.map(({ project, plan, programme }) => {
            const g = plan.gate!;
            const a = plan.assessment!;
            const t = gateTiming(plan, today, programme)!;
            return (
              <li key={g.id}>
                <button type="button" className={"gp-chip is-" + a.state + (isSel(g.id) ? " is-selected" : "")} onClick={() => onSelect({ type: "gate", id: g.id })}
                  aria-label={`${project.name}, ${gateTitle(g)}: ${t.phrase}`}>
                  <GateMark state={a.state} readiness={a.readiness} size={14} />
                  <span className="gp-chip-name">{project.name}</span>
                  <span className={"gp-card-when is-" + a.state}>{t.phrase}</span>
                </button>
              </li>
            );
          })}
          {mode === "approvals" && approvals.map((entry) => {
            const { expense, project } = entry;
            const st = stageOf(expense);
            return (
              <li key={expense.id}>
                <button type="button" className={"gp-chip is-" + (isStale(expense, today) ? "due-soon" : "open")}
                  onClick={() => onSelectApproval?.(entry)}
                  aria-label={`${expense.name}, ${project.name}, ${money(expense.amount ?? 0)}, ${STAGE_LABEL[st]}`}>
                  <span className="gp-chip-name">{expense.name}</span>
                  <span className="gp-card-when gp-num">{money(expense.amount ?? 0)}</span>
                </button>
              </li>
            );
          })}
          {mode === "raid" && raids.map((entry) => {
            const { item, project } = entry;
            const overdue = isOverdueRaid(item, today);
            return (
              <li key={item.id}>
                <button type="button" className={"gp-chip is-" + (item.priority === Priority.High || overdue ? "overdue" : "due-soon")}
                  onClick={() => onSelectRaid?.(entry)}
                  aria-label={`${item.name}, ${project.name}, ${RAID_TYPE_LABEL[item.type ?? 100000000]}`}>
                  <span className="gp-chip-name">{item.name}</span>
                  <span className="gp-card-when is-overdue">{overdue ? relDays(daysBetween(today, item.due!)) : PRIORITY_LABEL[item.priority ?? 0]}</span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <ol className="gp-strip-list" id={listId}>
          {mode === "gates" && items.map(({ project, plan, programme }) => {
            const g = plan.gate!;
            const a = plan.assessment!;
            const t = gateTiming(plan, today, programme)!;
            const u = gateUnlocks(plan, programme);
            const unlocks = u?.kind === "phase" ? u.plan.phase.name : u ? `opening ${fmtDay(u.date, true)}` : undefined;
            return (
              <li key={g.id}>
                {/* The exhibition is the title: gate names repeat across projects, so they sit in the meta line. */}
                <button type="button" className={"gp-card is-" + a.state + (isSel(g.id) ? " is-selected" : "")} onClick={() => onSelect({ type: "gate", id: g.id })}>
                  <span className="gp-card-head">
                    <GateMark state={a.state} readiness={a.readiness} size={16} />
                    <span className="gp-card-gate" title={gateTitle(g)}><b>{gateTitle(g)}</b></span>
                    <span className={"gp-card-when is-" + a.state}>{t.phrase}</span>
                  </span>
                  <span className="gp-card-name" title={project.name}>{project.name}</span>
                  {/* The bar and its count share a line, to keep the cards short. */}
                  <span className="gp-card-progress">
                    <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} />
                    {/* The bar's red segment says how many are not met; the count stays one figure. */}
                    <span className="gp-card-verdict">{a.total ? `${a.met + a.waived} of ${a.total} complete` : "No requirements"}</span>
                  </span>
                  <span className="gp-card-foot">
                    {t.date ? <>{t.dateLabel.toLowerCase()} {fmtDay(t.date, true)}</> : null}
                    {unlocks ? <><ArrowRight12Regular className="gp-card-arrow" aria-hidden="true" /><span className="gp-sr-only">unlocks </span><b>{unlocks}</b></> : null}
                  </span>
                </button>
              </li>
            );
          })}

          {mode === "approvals" && (approvals.length === 0 ? (
            <li className="gp-strip-empty">No pending approvals in this view.</li>
          ) : approvals.map((entry) => {
            const { expense, project } = entry;
            const st = stageOf(expense);
            const stale = st === "witheo" && isStale(expense, today);
            const waiting = waitingDays(expense, today);
            return (
              <li key={expense.id}>
                <button type="button" className={"gp-card gp-card-triage is-" + (stale ? "due-soon" : "open")}
                  onClick={() => onSelectApproval?.(entry)}>
                  <span className="gp-card-head">
                    <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                    <span className="gp-card-when gp-num">{money(expense.amount ?? 0)}</span>
                  </span>
                  <span className="gp-card-name" title={expense.name}>{expense.name}</span>
                  <span className="gp-card-sub">{project.name}</span>
                  <span className="gp-card-foot">
                    {expense.assignee && <span>{expense.assignee}</span>}
                    {stale && waiting !== undefined && <span className="gp-rel is-due-soon">· waiting {waiting}d</span>}
                  </span>
                </button>
              </li>
            );
          }))}

          {mode === "raid" && (raids.length === 0 ? (
            <li className="gp-strip-empty">No RAID alerts in this view.</li>
          ) : raids.map((entry) => {
            const { item, project } = entry;
            const overdue = isOverdueRaid(item, today);
            const high = item.priority === Priority.High;
            return (
              <li key={item.id}>
                <button type="button" className={"gp-card gp-card-triage is-" + (high || overdue ? "overdue" : "due-soon")}
                  onClick={() => onSelectRaid?.(entry)}>
                  <span className="gp-card-head">
                    <span className={"gp-pill " + (high ? "is-bad" : "is-warn")}>{RAID_TYPE_LABEL[item.type ?? 100000000]}</span>
                    <span className={"gp-card-when is-" + (high || overdue ? "overdue" : "due-soon")}>
                      {overdue ? relDays(daysBetween(today, item.due!)) : `${PRIORITY_LABEL[item.priority ?? 0] ?? ""} priority`}
                    </span>
                  </span>
                  <span className="gp-card-name" title={item.name}>{item.name}</span>
                  <span className="gp-card-sub">{project.name}</span>
                  <span className="gp-card-foot">
                    {item.assignee && <span>{item.assignee}</span>}
                    {item.due && <span>· due {fmtDay(item.due, true)}</span>}
                  </span>
                </button>
              </li>
            );
          }))}
        </ol>
      )}
    </section>
  );
}

/** "Gallery 408 · Special Exhibitions" → "Gallery 408" (the room); the part after " · " is the project title. */
export const shortName = (n: string) => splitGalleryName(n).gallery;
