/** "Next gates": every project's current gate as a card, overdue and on-hold first — the roadmap's agenda, however
 *  far off. (The "Due in 3 months" focus tab is the narrower to-do list; the two are named apart on purpose.)
 *  Collapsible to one line of chips (same gates, same order, still one click to the gate) so the timeline keeps the
 *  room on a laptop screen. */
import { ChevronDown16Regular, ChevronRight16Regular } from "@fluentui/react-icons";
import { useId } from "react";
import { fmtDay } from "../domain/dates.ts";
import { splitGalleryName } from "../domain/roadmap.ts";
import { gateTiming, gateUnlocks, type GateAgendaItem } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";
import { CriteriaBar, GateMark } from "./GateMark.tsx";
import type { Selection } from "./Timeline.tsx";

export function DecisionsStrip({ items, selection, today, collapsed, onToggle, onSelect }: {
  items: GateAgendaItem[]; selection: Selection; today: ISODay; collapsed: boolean; onToggle(): void; onSelect(s: Selection): void;
}) {
  const listId = useId();
  if (!items.length) return null;
  const isSel = (id: string) => selection?.type === "gate" && selection.id === id;
  return (
    <section className={"gp-strip" + (collapsed ? " is-collapsed" : "")} aria-label="Next gates">
      <h2 className="gp-strip-title">
        <button className="gp-strip-toggle" aria-expanded={!collapsed} aria-controls={listId} onClick={onToggle}>
          {collapsed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
          Next gates <span>{items.length}</span>
        </button>
      </h2>
      {collapsed ? (
        <ol className="gp-strip-chips" id={listId}>
          {items.map(({ project, plan, programme }) => {
            const g = plan.gate!;
            const a = plan.assessment!;
            const t = gateTiming(plan, today, programme)!;
            return (
              <li key={g.id}>
                <button className={"gp-chip is-" + a.state + (isSel(g.id) ? " is-selected" : "")} onClick={() => onSelect({ type: "gate", id: g.id })}
                  aria-label={`${project.name}, ${g.label ?? "gate"} ${g.name ?? ""}: ${t.phrase}${programme.opening?.atRisk ? ", opening at risk" : ""}`}>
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
                <button className={"gp-card is-" + a.state + (isSel(g.id) ? " is-selected" : "")} onClick={() => onSelect({ type: "gate", id: g.id })}>
                  <span className="gp-card-head">
                    <GateMark state={a.state} readiness={a.readiness} size={16} />
                    <span className="gp-card-gate"><b>{g.label ?? "Gate"}</b>{g.name ? ` · ${g.name}` : ""}</span>
                    <span className={"gp-card-when is-" + a.state}>{t.phrase}</span>
                  </span>
                  <span className="gp-card-name" title={project.name}>{project.name}</span>
                  <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} />
                  <span className="gp-card-verdict">{a.total ? `${a.met + a.waived} of ${a.total} criteria met` : "No criteria recorded"}{a.notMet ? ` · ${a.notMet} not met` : ""}</span>
                  <span className="gp-card-foot">
                    {t.date ? <>{t.dateLabel.toLowerCase()} {fmtDay(t.date, true)}{unlocks ? " · " : ""}</> : null}{unlocks ? <>unlocks <b>{unlocks}</b></> : null}
                    {programme.opening?.atRisk && <em className="gp-card-risk">Opening at risk</em>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** "Gallery 408 · Special Exhibitions" → "Gallery 408" (the room); the part after " · " is the project title. */
export const shortName = (n: string) => splitGalleryName(n).gallery;
