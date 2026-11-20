/** The roadmap grid: a sticky outline on the left, the time chart on the right, one row per item. */
import { Tooltip } from "@fluentui/react-components";
import { ChevronRight16Regular, ChevronDown16Regular, LockClosed12Regular, Warning12Filled } from "@fluentui/react-icons";
import { useEffect, useMemo, type CSSProperties } from "react";
import { KEY_DATE_TYPE_LABEL, ProjectType, RecordStatus } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { buildAxis, runEnd, splitGalleryName, type Model, type Row, type Scale, type Zoom } from "../domain/roadmap.ts";
import { gateMarkDay, gateTiming, gateUnlocks, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { HealthBadge, keyDateClass } from "./bits.tsx";

export type Selection = { type: "gate" | "phase" | "gallery" | "project"; id: string } | undefined;

interface Props {
  model: Model;
  zoom: Zoom;
  today: ISODay;
  selection: Selection;
  onSelect(s: Selection): void;
  onToggleLocation(id: string): void;
  onToggleProject(id: string): void;
  collapsed: Set<string>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}

const ROW_H: Record<Row["kind"], number> = { location: 34, gallery: 30, phase: 38, run: 34, milestone: 30, project: 52 };

export function Timeline({ model, zoom, today, selection, onSelect, onToggleLocation, onToggleProject, collapsed, scrollRef }: Props) {
  const { scale, rows } = model;
  const axis = useMemo(() => buildAxis(scale, zoom), [scale, zoom]);
  const height = rows.reduce((h, r) => h + ROW_H[r.kind], 0);
  const todayX = scale.x(today);
  // Bring the selected item into view (e.g. after picking a card in the decisions strip).
  useEffect(() => {
    if (!selection) return;
    const el = scrollRef.current?.querySelector(".is-selected");
    el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [selection, scrollRef]);
  // Roving tabindex: the grid is one tab stop; arrows move between its marks row by row.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let current: HTMLElement | null = null;
    const buttons = () => Array.from(el.querySelectorAll<HTMLElement>("button"));
    const sync = () => {
      const list = buttons();
      const anchor = current && el.contains(current) ? current : list[0];
      if (!anchor) return;
      current = anchor;
      for (const b of list) b.tabIndex = b === anchor ? 0 : -1;
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = (e.target as HTMLElement)?.closest?.("button");
      if (t && el.contains(t)) { current = t as HTMLElement; sync(); }
    };
    const move = (e: KeyboardEvent) => {
      if (!e.key.startsWith("Arrow") && e.key !== "Home" && e.key !== "End") return;
      const from = (e.target as HTMLElement)?.closest?.("button");
      if (!from || !el.contains(from)) return;
      const list = buttons().filter((b) => b.offsetParent !== null);
      const i = list.indexOf(from as HTMLElement);
      if (i < 0) return;
      const rect = (b: HTMLElement) => b.getBoundingClientRect();
      const from0 = rect(from as HTMLElement);
      let target: HTMLElement | undefined;
      if (e.key === "Home") target = list[0];
      else if (e.key === "End") target = list[list.length - 1];
      else if (e.key === "ArrowLeft") target = list[Math.max(0, i - 1)];
      else if (e.key === "ArrowRight") target = list[Math.min(list.length - 1, i + 1)];
      else {
        const down = e.key === "ArrowDown";
        let best: { d: number; dl: number; b: HTMLElement } | undefined;
        for (const b of list) {
          if (b === from) continue;
          const r = rect(b);
          const dy = r.top - from0.top;
          if (down ? dy < 2 : dy > -2) continue;
          const d = Math.abs(dy), dl = Math.abs(r.left - from0.left);
          if (!best || d < best.d || (d === best.d && dl < best.dl)) best = { d, dl, b };
        }
        target = best?.b ?? (down ? list[list.length - 1] : list[0]);
      }
      if (!target || target === from) return;
      e.preventDefault();
      current = target;
      sync();
      target.focus();
      const r = rect(target);
      const inside = (x: number, y: number) => {
        const er = el.getBoundingClientRect();
        return x >= er.left && x <= er.right && y >= er.top && y <= er.bottom;
      };
      if (!inside(r.left, r.top) || !inside(r.right, r.bottom)) target.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(el, { childList: true, subtree: true });
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("keydown", move);
    return () => { mo.disconnect(); el.removeEventListener("focusin", onFocusIn); el.removeEventListener("keydown", move); };
  }, [scrollRef]);
  return (
    <div className="gp-tl" ref={scrollRef} role="grid" aria-label="Roadmap" aria-rowcount={rows.length + 1}>
      <div className="gp-tl-inner" style={{ width: `calc(var(--gp-outline) + ${scale.width}px)` }}>
        <div className="gp-tl-head" role="row">
          <div className="gp-tl-corner" role="columnheader">
            <span className="gp-corner-title" >Projects</span>
            <span className="gp-corner-rows" aria-hidden="true">{axis.names.map((n) => <span key={n}>{n}</span>)}</span>
          </div>
          <div className="gp-tl-axis" style={{ width: scale.width }} role="columnheader" aria-label="Timeline">
            {axis.rows.map((cells, r) => (
              <div key={r} className={"gp-axis-row is-r" + r} aria-label={axis.names[r]}>
                {cells.map((c) => (
                  <span key={c.start} className={c.major ? "is-major" : undefined} style={{ left: c.x, width: c.width }} title={c.title}>
                    {c.label && <b>{c.label}</b>}
                  </span>
                ))}
              </div>
            ))}
            {model.keyDates.map((m) => {
              const label = `${m.keyDate.name} · ${KEY_DATE_TYPE_LABEL[m.keyDate.type ?? 0] ?? "Key date"} · ${m.end > m.start ? fmtRange(m.start, m.end) : fmtDay(m.start)}`;
              return (
                <Tooltip key={m.keyDate.id} content={label} relationship="label" positioning="below">
                  <span className={"gp-kd-head " + keyDateClass(m.keyDate.type)} style={{ left: m.x, width: m.width }} role="img" />
                </Tooltip>
              );
            })}
            <i className="gp-today gp-today-head" style={{ left: todayX }} aria-hidden="true" />
            <div className="gp-today-flag" style={{ left: todayX }}>Today</div>
          </div>
        </div>
        <div className="gp-tl-body" style={{ height }}>
          <div className="gp-grid" style={{ width: scale.width }} aria-hidden="true">
            {axis.weekends.map((w) => <s key={w.x} style={{ left: w.x, width: w.width }} />)}
            {axis.lines.map((l) => <i key={l.day} className={"is-" + l.kind} style={{ left: l.x }} />)}
            {model.keyDates.map((m) => <span key={m.keyDate.id} className={"gp-kd-band " + keyDateClass(m.keyDate.type)} style={{ left: m.x, width: m.width }} />)}
            <b className="gp-today" style={{ left: todayX }} />
          </div>
          {rows.map((r, i) => (
            <RowView key={r.key} row={r} index={i} scale={scale} today={today} selection={selection} onSelect={onSelect}
              onToggleLocation={onToggleLocation} onToggleProject={onToggleProject} collapsed={collapsed} prev={rows[i - 1]} />
          ))}
          {!rows.length && <div className="gp-empty">{model.total ? "Nothing here. Choose All." : "No projects yet."}</div>}
        </div>
      </div>
    </div>
  );
}

function RowView({ row, index, scale, today, selection, onSelect, onToggleLocation, onToggleProject, collapsed, prev }: {
  row: Row; index: number; scale: Scale; today: ISODay; selection: Selection; onSelect(s: Selection): void;
  onToggleLocation(id: string): void; onToggleProject(id: string): void; collapsed: Set<string>; prev?: Row;
}) {
  const style: CSSProperties = { height: ROW_H[row.kind] };
  const aria = { role: "row" as const, "aria-rowindex": index + 2 };
  switch (row.kind) {
    case "location": {
      const open = !collapsed.has(row.location.id);
      return (
        <div className="gp-row gp-row-location" style={style} {...aria}>
          <div className="gp-cell" role="rowheader">
            <button className="gp-twisty" aria-expanded={open} onClick={() => onToggleLocation(row.location.id)}>
              {open ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
              <span className="gp-dot" style={{ background: row.location.color ?? "var(--gp-muted)" }} />
              <span className="gp-loc-name">{row.location.name}</span>
              <span className="gp-meta">{row.galleries} {row.galleries === 1 ? "gallery" : "galleries"}</span>
            </button>
          </div>
          <div className="gp-chart" role="gridcell" />
        </div>
      );
    }
    case "gallery": {
      const g = row.gallery;
      const sel = selection?.type === "gallery" && selection.id === g.id;
      return (
        <div className={"gp-row gp-row-galleryhead" + (sel ? " is-selected" : "")} style={style} {...aria}>
          <div className="gp-cell" role="rowheader">
            <button className="gp-namebtn" onClick={() => onSelect({ type: "gallery", id: g.id })} title={g.name}>
              <span className="gp-galhead-name">{splitGalleryName(g.name).gallery}</span>
              <span className="gp-meta">{row.projects} {row.projects === 1 ? "project" : "projects"}</span>
            </button>
          </div>
          <div className="gp-chart" role="gridcell" />
        </div>
      );
    }
    case "phase": {
      const pl = row.plan;
      const sel = selection?.type === "phase" && selection.id === pl.phase.id;
      const prevPlan = prev?.kind === "phase" ? prev.plan : undefined;
      return (
        <div className={"gp-row gp-row-phase" + (sel ? " is-selected" : "") + (pl.locked ? " is-locked" : "")} style={style} {...aria}>
          <div className="gp-cell" role="rowheader">
            <button className="gp-namebtn gp-indent" onClick={() => onSelect({ type: "phase", id: pl.phase.id })}>
              <span className="gp-seq">{pl.index + 1}</span>
              <span className="gp-phase-name">{pl.phase.name}</span>
              {pl.locked && <Tooltip content={`Waits on ${pl.waitsOn?.label ?? "the previous gate"}`} relationship="description"><LockClosed12Regular className="gp-lock" /></Tooltip>}
              {pl.startedEarly && <Tooltip content="Started before its gate" relationship="description"><Warning12Filled className="gp-warnicon" /></Tooltip>}
              <span className="gp-meta">{fmtRange(pl.forecastStart, barEnd(pl))}</span>
            </button>
          </div>
          <div className="gp-chart" role="gridcell">
            <PhaseBar pl={pl} prev={prevPlan} scale={scale} today={today} onSelect={onSelect} selection={selection}
              linkAcrossRun={!!prevPlan && gateUnlocks(prevPlan, row.programme)?.kind === "opening"} />
          </div>
        </div>
      );
    }
    case "run": {
      const project = row.programme.project;
      const o = row.programme.opening!;
      const end = runEnd(project.opening!, project.closing);
      const x1 = scale.x(project.opening!), x2 = scale.x(end);
      const barText = o.atRisk
        ? `${project.name} · Opening at risk · ${fmtDay(project.opening!, true)}`
        : project.closing
          ? `${project.name} · Open ${fmtDay(project.opening!, true)} – ${fmtDay(project.closing, true)}`
          : `${project.name} · Opens ${fmtDay(project.opening!, true)}`;
      return (
        <div className="gp-row gp-row-run" style={style} {...aria}>
          <div className="gp-cell" role="rowheader">
            <span className="gp-indent gp-run-label">
              <span className="gp-run-swatch" />Open to public
              <span className="gp-meta">{project.closing && project.closing >= project.opening! ? fmtRange(project.opening, project.closing) : `From ${fmtDay(project.opening!, true)}`}</span>
            </span>
          </div>
          <div className="gp-chart" role="gridcell">
            <div className={"gp-run" + (o.atRisk ? " is-risk" : "") + (project.closing && project.closing >= project.opening! ? "" : " is-open")} style={{ left: x1, width: Math.max(4, x2 - x1) }}>
              <span title={barText}>{barText}</span>
            </div>
            {o.lastGateForecast && !o.atRisk && o.floatDays !== undefined && o.floatDays < 15 && (
              <span className="gp-float" style={{ left: x1 + 6 + Math.max(4, x2 - x1) }}>{o.floatDays} days spare</span>
            )}
          </div>
        </div>
      );
    }
    case "milestone": {
      // A permanent project has no public run: its opening milestone is the point it opens.
      const project = row.programme.project;
      const o = row.programme.opening!;
      const x = scale.x(project.opening!);
      return (
        <div className="gp-row gp-row-run" style={style} {...aria}>
          <div className="gp-cell" role="rowheader">
            <span className="gp-indent gp-run-label">
              <span className="gp-run-swatch" />Opens
              <span className="gp-meta">{fmtDay(project.opening)}</span>
            </span>
          </div>
          <div className="gp-chart" role="gridcell">
            <button className={"gp-mile is-open" + (o.atRisk ? " is-risk" : "")} style={{ left: x }}
              onClick={() => onSelect({ type: "project", id: project.id })}
              title={`Opens ${fmtDay(project.opening!)}`} aria-label={`${project.name} opens ${fmtDay(project.opening!)}`} />
            {o.atRisk && <span className="gp-flag" style={{ left: x + 12 }} title="Opening at risk" />}
          </div>
        </div>
      );
    }
    case "project": {
      const p = row.programme;
      const s = row.summary;
      const pr = p.project;
      const sel = selection?.type === "project" && selection.id === pr.id;
      return (
        <div className={"gp-row gp-row-project" + (sel ? " is-selected" : "")} style={style} {...aria}>
          <div className="gp-cell" role="rowheader">
            <button className="gp-twisty gp-twisty-icon" aria-expanded={row.expanded} aria-label={(row.expanded ? "Collapse " : "Expand ") + pr.name}
              onClick={() => onToggleProject(pr.id)}>
              {row.expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
            </button>
            <button className="gp-namebtn" onClick={() => onSelect({ type: "project", id: pr.id })}>
              <span className="gp-gal-name">{pr.name}{pr.type === ProjectType.Permanent && <span className="gp-pill is-perm">Permanent</span>}
                {s.highRaid > 0 && <span className="gp-pill is-bad">{s.highRaid} high</span>}</span>
              <span className="gp-gal-sub">
                <span className="gp-gal-room" title={row.gallery.name}>{splitGalleryName(row.gallery.name).gallery}</span>
                <HealthBadge programme={p} /> {waitingText(p, today)}
              </span>
            </button>
          </div>
          <div className="gp-chart" role="gridcell"><GalleryLane p={p} scale={scale} today={today} onSelect={onSelect} selection={selection} /></div>
        </div>
      );
    }
  }
}

function waitingText(p: Programme, today: ISODay): string {
  const cg = p.currentGate;
  if (cg?.gate) {
    const a = cg.assessment!;
    return `${a.state === "hold" ? "On hold at" : "Next:"} ${cg.gate.label ?? cg.gate.name} · ${gateTiming(cg, today, p)!.short}`;
  }
  const pr = p.project;
  if (pr.opening && pr.opening <= today && (!pr.closing || pr.closing >= today)) return "Open to public";
  if (pr.opening && pr.opening > today) return `Opens ${fmtDay(pr.opening, true)}`;
  return p.phases.length ? "All gates passed" : "No phases";
}

/** Project summary: phase segments, gate marks, the public run (exhibitions) or opening milestone. */
function GalleryLane({ p, scale, today, onSelect, selection }: { p: Programme; scale: Scale; today: ISODay; onSelect(s: Selection): void; selection: Selection }) {
  const pr = p.project;
  const permanent = pr.type === ProjectType.Permanent;
  const runEndDay = pr.opening && !permanent ? runEnd(pr.opening, pr.closing) : undefined;
  return (
    <div className="gp-lane">
      {p.phases.map((pl) => pl.forecastStart && barEnd(pl) && (
        <span key={pl.phase.id} className={"gp-seg " + segClass(pl)}
          style={{ left: scale.x(pl.forecastStart), width: Math.max(3, scale.x(barEnd(pl)!) - scale.x(pl.forecastStart)) }} />
      ))}
      {/* The type decides: an exhibition runs (missing closing -> the provisional year via runEnd); a permanent never. */}
      {pr.opening && runEndDay && (
        <span className={"gp-seg gp-seg-run" + (p.opening?.atRisk ? " is-risk" : "") + (pr.closing && pr.closing >= pr.opening ? "" : " is-open")}
          style={{ left: scale.x(pr.opening), width: Math.max(3, scale.x(runEndDay) - scale.x(pr.opening)) }} />
      )}
      {p.phases.filter(isHeld).map((pl) => <Overrun key={"o" + pl.phase.id} pl={pl} scale={scale} top={25} />)}
      {p.phases.map((pl) => pl.gate && gateMarkDay(pl) && (
        <GateButton key={pl.gate.id} pl={pl} today={today} x={scale.x(gateMarkDay(pl)!)} size={14} onSelect={onSelect}
          selected={selection?.type === "gate" && selection.id === pl.gate.id} showLabel={pl === p.currentGate} />
      ))}
      {pr.opening && !p.opening?.atRisk && (
        <button className="gp-mile" style={{ left: scale.x(pr.opening) }} onClick={() => onSelect({ type: "project", id: pr.id })}
          title={`Opens ${fmtDay(pr.opening)}`}
          aria-label={`${pr.name} opens ${fmtDay(pr.opening)}`} />
      )}
      {pr.closing && !permanent && pr.closing >= pr.opening! && (
        <button className="gp-mile is-close" style={{ left: scale.x(pr.closing) }} onClick={() => onSelect({ type: "project", id: pr.id })}
          title={`Closes ${fmtDay(pr.closing)}`} aria-label={`Last public day ${fmtDay(pr.closing)}`} />
      )}
      {p.opening?.atRisk && <span className="gp-flag" style={{ left: scale.x(pr.opening!) }} title="Opening at risk" />}
    </div>
  );
}

const segClass = (pl: PhasePlan) =>
  pl.assessment?.open ? "is-done" : pl.locked ? "is-locked" : pl.slip > 0 || pl.phase.status === RecordStatus.AtRisk ? "is-late" : "is-active";

function PhaseBar({ pl, prev, scale, today, onSelect, selection, linkAcrossRun }: {
  pl: PhasePlan; prev?: PhasePlan; scale: Scale; today: ISODay; onSelect(s: Selection): void; selection: Selection; linkAcrossRun?: boolean;
}) {
  const end = barEnd(pl);
  if (!pl.forecastStart || !end) return null;
  const x1 = scale.x(pl.forecastStart), x2 = scale.x(end);
  const px1 = pl.phase.start ? scale.x(pl.phase.start) : x1, px2 = pl.phase.end ? scale.x(pl.phase.end) : x2;
  const prevGateX = prev?.gateForecast ? scale.x(prev.gateForecast) : undefined;
  const bx = pl.phase.baselineEnd ? scale.x(pl.phase.baselineEnd) : undefined;
  const bsx = pl.phase.baselineStart ? scale.x(pl.phase.baselineStart) : px1;
  const label = `${pl.phase.name}${pl.slip > 0 ? ` · +${pl.slip} working days` : ""}`;
  return (
    <>
      {prevGateX !== undefined && x1 > prevGateX && !linkAcrossRun && (
        <span className={"gp-link" + (pl.locked ? " is-locked" : "")} style={{ left: prevGateX, width: x1 - prevGateX }} aria-hidden="true" />
      )}
      {pl.slip > 0 && <span className="gp-ghost" style={{ left: px1, width: Math.max(4, px2 - px1) }} aria-hidden="true" />}
      {bx !== undefined && <span className="gp-baseline" style={{ left: bsx, width: Math.max(2, bx - bsx) }} aria-hidden="true" />}
      <button className={"gp-phasebar " + segClass(pl)} style={{ left: x1, width: Math.max(6, x2 - x1) }}
        onClick={() => onSelect({ type: "phase", id: pl.phase.id })}
        aria-label={`${pl.phase.name}, ${fmtRange(pl.forecastStart, end)}${pl.locked ? ", locked until " + (pl.waitsOn?.label ?? "the previous gate") + " passes" : ""}${pl.slip ? `, forecast ${pl.slip} working days late` : ""}`}>
        {pl.locked && <LockClosed12Regular />}
      </button>
      {pl.milestones.filter((m) => m.forecast).map(({ milestone: m, forecast, done }) => (
        <Tooltip key={m.id} content={`${m.name} · ${fmtDay(forecast!, true)}${done ? " · done" : ""}`} relationship="label">
          <button className={"gp-msmark" + (done ? " is-done" : "")} style={{ left: scale.x(forecast!) }}
            onClick={() => onSelect({ type: "phase", id: pl.phase.id })} />
        </Tooltip>
      ))}
      <span className={"gp-barlabel" + (pl.slip > 0 ? " is-late" : "")} style={{ left: x2 + (pl.gate ? 18 : 6) }}>
        {pl.gate ? null : label}
      </span>
      {isHeld(pl) && <Overrun pl={pl} scale={scale} top={18} />}
      {pl.gate && gateMarkDay(pl) && (
        <GateButton pl={pl} today={today} x={scale.x(gateMarkDay(pl)!)} size={18} onSelect={onSelect}
          selected={selection?.type === "gate" && selection.id === pl.gate.id} showLabel extra={pl.slip > 0 ? `+${pl.slip}d` : undefined} />
      )}
    </>
  );
}

/** A held or overdue gate: drawn on the day it was due, with the phase held open to today. */
const isHeld = (pl: PhasePlan) => !!pl.gate && !!pl.gateForecast && gateMarkDay(pl) !== pl.gateForecast;
/** Where the phase bar ends: with the work, not with a hold that keeps its gate open. */
const barEnd = (pl: PhasePlan) => (isHeld(pl) ? pl.workEnd ?? pl.forecastEnd : pl.forecastEnd);

/** The red line from a held gate's due day to today: how long the decision has been outstanding. */
function Overrun({ pl, scale, top }: { pl: PhasePlan; scale: Scale; top: number }) {
  const from = scale.x(gateMarkDay(pl)!), to = scale.x(pl.gateForecast!);
  if (to <= from) return null;
  return <span className="gp-overrun" style={{ left: from, width: to - from, top }} aria-hidden="true" />;
}

function GateButton({ pl, today, x, size, onSelect, selected, showLabel, extra }: {
  pl: PhasePlan; today: ISODay; x: number; size: number; onSelect(s: Selection): void; selected: boolean; showLabel?: boolean; extra?: string;
}) {
  const g = pl.gate!;
  const a = pl.assessment!;
  const label = g.label ?? g.name;
  const detail = a.open ? GATE_STATE_LABEL[a.state] : a.total ? `${a.met + a.waived}/${a.total}` : `${a.readiness}%`;
  const t = gateTiming(pl, today)!;
  const tip = `${label} · ${g.name} — ${GATE_STATE_LABEL[a.state]}. ${a.detail} ${t.dateLabel} ${t.date ? fmtDay(t.date) : "undated"}${!a.open && t.date ? ` (${t.phrase})` : ""}.`;
  return (
    <>
      <Tooltip content={tip} relationship="description" withArrow>
        <button className={"gp-gatebtn is-" + a.state + (selected ? " is-selected" : "")} style={{ left: x - size / 2 - 3, width: size + 6, height: size + 6 }}
          onClick={(e) => { e.stopPropagation(); onSelect({ type: "gate", id: g.id }); }} aria-label={`${label} ${g.name}: ${GATE_STATE_LABEL[a.state]}`}>
          <GateMark state={a.state} readiness={a.readiness} size={size} locked={pl.locked} />
        </button>
      </Tooltip>
      {showLabel && (
        <span className={"gp-gatelabel is-" + a.state} style={{ left: x + size / 2 + 5 }}>
          <b>{label}</b> {detail}{extra && <em> {extra}</em>}
        </span>
      )}
    </>
  );
}
