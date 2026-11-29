/** Roadmap triage strip: upcoming gates stay expandable in place; Approvals and RAID alerts open
 *  the Roadmap Triage Drawer over the timeline, carrying the current filter context. */
import { ArrowRight12Regular, ChevronDown16Regular, ChevronRight16Regular, PanelRight16Regular } from "@fluentui/react-icons";
import { useId } from "react";
import { fmtDay } from "../domain/dates.ts";
import { splitGalleryName } from "../domain/roadmap.ts";
import { gateTiming, gateUnlocks, type GateAgendaItem } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";
import { gateTitle } from "./bits.tsx";
import { CriteriaBar, GateMark } from "./GateMark.tsx";
import type { Selection } from "./Timeline.tsx";

export function DecisionsStrip({
  items, approvalCount = 0, raidCount = 0, selection, today, collapsed, onToggle, onSelect, onOpenApprovals, onOpenRaid
}: {
  items: GateAgendaItem[];
  approvalCount?: number;
  raidCount?: number;
  selection: Selection;
  today: ISODay;
  collapsed: boolean;
  onToggle(): void;
  onSelect(s: Selection): void;
  onOpenApprovals?(): void;
  onOpenRaid?(): void;
}) {
  const listId = useId();
  const hasApprovals = !!onOpenApprovals && approvalCount > 0;
  const hasRaids = !!onOpenRaid && raidCount > 0;
  if (!items.length && !hasApprovals && !hasRaids) return null;

  const isSel = (id: string) => selection?.type === "gate" && selection.id === id;

  // The gates heading is the toggle for the list under it: with no gate upcoming there is nothing to toggle,
  // so the triage chips (if any) carry the strip on their own — no dead "Upcoming gates 0" heading.
  const title = items.length > 0 ? (
    <h2 className="gp-strip-title">
      <button type="button" className="gp-strip-toggle" aria-expanded={!collapsed} aria-controls={listId} onClick={onToggle}>
        {collapsed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
        Upcoming gates <span>{items.length}</span>
      </button>
    </h2>
  ) : null;

  const navChips = (hasApprovals || hasRaids) && (
    <div className="gp-strip-navchips" role="group" aria-label="Open triage queues">
      {hasApprovals && (
        <button type="button" className="gp-strip-navchip" onClick={onOpenApprovals}>
          <PanelRight16Regular aria-hidden="true" />
          Approvals <span className="gp-tabcount is-due">{approvalCount}</span>
        </button>
      )}
      {hasRaids && (
        <button type="button" className="gp-strip-navchip" onClick={onOpenRaid}>
          <PanelRight16Regular aria-hidden="true" />
          RAID alerts <span className="gp-tabcount is-bad">{raidCount}</span>
        </button>
      )}
    </div>
  );

  return (
    <section className={"gp-strip" + (collapsed ? " is-collapsed" : "")} aria-label={items.length ? "Upcoming gates" : "Triage queues"}>
      {collapsed ? (
        <div className="gp-strip-head-collapsed">
          {title}
          {navChips}
        </div>
      ) : (
        <div className="gp-strip-head">
          {title}
          {navChips}
        </div>
      )}

      {items.length > 0 && (collapsed ? (
        <ol className="gp-strip-chips" id={listId}>
          {items.map(({ project, plan, programme }) => {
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
        </ol>
      ) : (
        <ol className="gp-strip-list" id={listId}>
          {items.map(({ project, plan, programme }) => {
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
        </ol>
      ))}
    </section>
  );
}

/** "Gallery 408 · Special Exhibitions" → "Gallery 408" (the room); the part after " · " is the project title. */
export const shortName = (n: string) => splitGalleryName(n).gallery;
