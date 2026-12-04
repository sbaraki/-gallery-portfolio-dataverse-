/** Roadmap next-gates agenda strip: a flat, hairline-separated single-line bar above the timeline. */
import { useEffect, useRef, useState } from "react";
import { splitGalleryName } from "../domain/roadmap.ts";
import { gateTiming, type GateAgendaItem } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";
import { gateTitle } from "./bits.tsx";
import { GateMark } from "./GateMark.tsx";
import type { Selection } from "./Timeline.tsx";

export function DecisionsStrip({
  items, selection, today, onSelect
}: {
  items: GateAgendaItem[];
  selection: Selection;
  today: ISODay;
  onSelect(s: Selection, anchor?: HTMLElement | null): void;
}) {
  const railRef = useRef<HTMLOListElement>(null);
  const [fadeRight, setFadeRight] = useState(false);

  useEffect(() => {
    const el = railRef.current;
    if (!el) { setFadeRight(false); return; }
    const check = () => setFadeRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(check) : undefined;
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", check); ro?.disconnect(); };
  }, [items.length]);

  if (!items.length) return null;

  const isSel = (id: string) => selection?.type === "gate" && selection.id === id;

  return (
    <section className="gp-agenda-bar" aria-label="Next gates">
      <div className="gp-agenda-head">
        <span className="gp-agenda-label">Next gates</span>
        <span className="gp-count">{items.length}</span>
      </div>
      <ol ref={railRef} className={"gp-agenda-list" + (fadeRight ? " has-fade-right" : "")}>
        {items.map(({ project, plan, programme }) => {
          const g = plan.gate!;
          const a = plan.assessment!;
          const t = gateTiming(plan, today, programme)!;
          return (
            <li key={g.id}>
              <button
                type="button"
                className={"gp-agenda-item is-" + a.state + (isSel(g.id) ? " is-selected" : "")}
                onClick={(e) => onSelect({ type: "gate", id: g.id }, e.currentTarget)}
                aria-label={`${project.name}, ${gateTitle(g)}: ${t.phrase}`}
              >
                <GateMark state={a.state} readiness={a.readiness} size={13} />
                <span className="gp-agenda-proj">{project.name}</span>
                <span className={"gp-agenda-when is-" + a.state}>{t.phrase}</span>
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
