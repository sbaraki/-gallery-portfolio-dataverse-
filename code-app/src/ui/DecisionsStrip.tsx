/** "Decisions due": each project's current gate as a card, overdue and on-hold first. The roadmap's agenda. */
import { fmtDay, relDays } from "../domain/dates.ts";
import { splitGalleryName } from "../domain/roadmap.ts";
import type { GateAgendaItem } from "../domain/stageGate.ts";
import { CriteriaBar, GateMark } from "./GateMark.tsx";
import type { Selection } from "./Timeline.tsx";

export function DecisionsStrip({ items, selection, onSelect }: { items: GateAgendaItem[]; selection: Selection; onSelect(s: Selection): void }) {
  if (!items.length) return null;
  return (
    <section className="gp-strip" aria-label="Gate decisions due">
      <h2 className="gp-strip-title">Decisions due <span>{items.length}</span></h2>
      <ol className="gp-strip-list">
        {items.map(({ project, plan, programme }) => {
          const g = plan.gate!;
          const a = plan.assessment!;
          const sel = selection?.type === "gate" && selection.id === g.id;
          const due = plan.gateForecast !== g.due && a.state !== "overdue" ? plan.gateForecast : g.due;
          const next = programme.phases[plan.index + 1];
          const unlocks = next ? next.phase.name : project.opening ? `opening ${fmtDay(project.opening, true)}` : undefined;
          return (
            <li key={g.id}>
              {/* The exhibition is the title: gate names repeat across projects, so they sit in the meta line. */}
              <button className={"gp-card is-" + a.state + (sel ? " is-selected" : "")} onClick={() => onSelect({ type: "gate", id: g.id })}>
                <span className="gp-card-head">
                  <GateMark state={a.state} readiness={a.readiness} size={16} />
                  <span className="gp-card-gate"><b>{g.label ?? "Gate"}</b>{g.name ? ` · ${g.name}` : ""}</span>
                  <span className={"gp-card-when is-" + a.state}>{a.daysToDecision !== undefined ? relDays(a.daysToDecision) : "undated"}</span>
                </span>
                <span className="gp-card-name" title={project.name}>{project.name}</span>
                <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} />
                <span className="gp-card-verdict">{a.state === "hold" ? "On hold. " : ""}{a.total ? `${a.met + a.waived} of ${a.total} criteria met` : "No criteria recorded"}{a.notMet ? ` · ${a.notMet} not met` : ""}</span>
                <span className="gp-card-foot">
                  {due ? <>{fmtDay(due, true)}{unlocks ? " · " : ""}</> : null}{unlocks ? <>unlocks <b>{unlocks}</b></> : null}
                  {programme.opening?.atRisk && <em className="gp-card-risk">Opening at risk</em>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** "Gallery 408 · Special Exhibitions" → "Gallery 408" (the room); the part after " · " is the project title. */
export const shortName = (n: string) => splitGalleryName(n).gallery;
