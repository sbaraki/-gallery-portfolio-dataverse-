/** The roadmap grid: a sticky outline on the left, the time chart on the right, one row per item. */
import { Menu, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Tooltip } from "@fluentui/react-components";
import { ArrowRight12Regular, ChevronRight16Regular, ChevronDown16Regular, LockClosed12Regular, Warning12Filled } from "@fluentui/react-icons";
import { createContext, Fragment, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { CriterionStatus, KEY_DATE_TYPE_LABEL, keyDateKind, PhaseType, ProjectType, RECORD_STATUS_LABEL, RecordStatus } from "../domain/choices.ts";
import { addDays, addWorkdays, buildNonWorkingSet, fmtDay, fmtRange, rollForward, stepWorkdayRange, timelineKeyStep, type NonWorkingDays } from "../domain/dates.ts";
import { DEFAULT_WORKDAYS, subPhaseOf } from "../domain/setup.ts";
import { buildAxis, CHAR_PX, milestoneLabels, phaseGroupStatusBadge, phaseStatusBadge, projectStatusBadge, runEnd, splitGalleryName, type Model, type Row, type Scale, type Zoom } from "../domain/roadmap.ts";
import { gateCardLines, gateMarkDay, gateTiming, gateUnlocks, openingGap, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay, Milestone } from "../domain/types.ts";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { gateTitle, keyDateClass } from "./bits.tsx";
import type { ProjectTab } from "./route.ts";
import { useGlide } from "./glide.ts";
import { scrollBehavior } from "./keys.ts";

export type Selection =
  | { type: "gate" | "phase" | "gallery"; id: string }
  | { type: "project"; id: string; tab?: ProjectTab }
  | undefined;

/** Live cascade preview computed while dragging a phase or gate before committing. */
export interface DragPreview {
  ok: boolean;
  reason?: string;
  pushedPhases: number;
  ready?: ISODay;
  openingSlipDays: number;
  nonWorkingDaysSpanned?: number;
}

/** Date edits made by dragging on the chart (admins). Each runs the same rules as the phase and gate forms. */
export interface TimelineEdit {
  phase(pl: PhasePlan, p: Programme, start: ISODay, end: ISODay): void;
  previewPhase?(pl: PhasePlan, p: Programme, start: ISODay, end: ISODay): DragPreview;
  gate(pl: PhasePlan, p: Programme, date: ISODay): void;
  previewGate?(pl: PhasePlan, p: Programme, date: ISODay): DragPreview;
  milestone(pl: PhasePlan, m: Milestone, date: ISODay): void;
  run(p: Programme, opening: ISODay, closing?: ISODay): void;
  projectStatus?(p: Programme, status: number): void;
  phaseStatus?(pl: PhasePlan, status: number): void;
}

const STATUS_CHOICES = [
  RecordStatus.NotStarted,
  RecordStatus.InProgress,
  RecordStatus.AtRisk,
  RecordStatus.Complete,
  RecordStatus.Unconfirmed
] as const;

function StatusMenu({ status, label, tone, onPick }: {
  status: number | undefined; label: string; tone: string; onPick(next: number): void;
}) {
  const cur = String(status ?? RecordStatus.NotStarted);
  return (
    <Menu checkedValues={{ status: [cur] }} onCheckedValueChange={(_, d) => { const v = Number(d.checkedItems[0]); if (Number.isFinite(v)) onPick(v); }}>
      <MenuTrigger disableButtonEnhancement>
        <button type="button" className="gp-tlt-cellbtn gp-tlt-statusbtn is-editable" aria-label={`Change status (${label})`}>
          <span className={"gp-pill is-" + tone}>{label}</span>
        </button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {STATUS_CHOICES.map((s) => (
            <MenuItemRadio key={s} name="status" value={String(s)}>{RECORD_STATUS_LABEL[s]}</MenuItemRadio>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/* ------------------------------------------------------------- dragging */

type DragMode = "move" | "start" | "end";
interface DragSpec {
  id: string;
  projectId?: string;
  hasOpening?: boolean;
  mode: DragMode;
  /** What the dates would become after moving `days`, for the chip that follows the pointer. */
  label(days: number): string;
  preview?(days: number): DragPreview | undefined;
  commit(days: number): void;
}
interface DragState { id: string; projectId?: string; hasOpening?: boolean; mode: DragMode; days: number; x: number; y: number; text: string; preview?: DragPreview }

/** The drag in flight, outside React state: every pointer move re-renders only the item being dragged (and the chip
 *  that follows the pointer), never the whole chart. */
class DragStore {
  private drag?: DragState;
  private listeners = new Set<() => void>();
  get = () => this.drag;
  set(d: DragState | undefined) { this.drag = d; this.listeners.forEach((l) => l()); }
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
}

interface DragApi {
  edit: TimelineEdit;
  store: DragStore;
  pxPerDay: number;
  nonWorking: NonWorkingDays;
  begin(e: React.PointerEvent, spec: DragSpec): void;
  announce(msg: string): void;
}

function formatLiveOutcome(base: string, pv: DragPreview | undefined, hasOpening: boolean): string {
  if (pv && !pv.ok) return pv.reason ?? "Cannot move.";
  const parts = [base];
  if (pv && pv.nonWorkingDaysSpanned) parts.push(`spans ${pv.nonWorkingDaysSpanned} non-working ${pv.nonWorkingDaysSpanned === 1 ? "day" : "days"}`);
  if (pv && pv.pushedPhases > 0) parts.push(`pushes ${pv.pushedPhases} ${pv.pushedPhases === 1 ? "phase" : "phases"}`);
  if (pv && hasOpening) parts.push(pv.openingSlipDays > 0 ? `Opening +${pv.openingSlipDays}d late` : "Opening on track");
  return parts.join("; ");
}
const DragCtx = createContext<DragApi | undefined>(undefined);
const NO_SHIFT = { dl: 0, dr: 0 };
const useDragApi = () => useContext(DragCtx);
const NO_DRAG_STORE = new DragStore();

/** Pixel offsets of an item's left and right edges while it is being dragged, for the items with these ids. The
 *  component re-renders only while one of its own items is the one moving. */
function useShift(api: DragApi | undefined, ids: string[]): (id: string) => { dl: number; dr: number } {
  const store = api?.store ?? NO_DRAG_STORE;
  const key = ids.join("|");
  const drag = useSyncExternalStore(store.subscribe, () => { const d = store.get(); return d && key.split("|").includes(d.id) ? d : undefined; });
  const px = api?.pxPerDay ?? 0;
  return (id: string) => {
    if (!drag || drag.id !== id) return NO_SHIFT;
    const d = drag.days * px;
    return drag.mode === "move" ? { dl: d, dr: d } : drag.mode === "start" ? { dl: d, dr: 0 } : { dl: 0, dr: d };
  };
}

/** Subscribe to a live drag preview affecting a specific project's opening run. */
function useRunPreview(api: DragApi | undefined, projectId?: string): DragPreview | undefined {
  const store = api?.store ?? NO_DRAG_STORE;
  const drag = useSyncExternalStore(store.subscribe, () => {
    const d = store.get();
    return d && projectId && d.projectId === projectId && d.preview?.ok && d.preview.openingSlipDays > 0 ? d : undefined;
  });
  return drag?.preview;
}

/** The chip that follows the pointer while dragging, previewing dates, pushed phases, and opening-day impact. */
function DragChip({ store }: { store: DragStore }) {
  const drag = useSyncExternalStore(store.subscribe, store.get);
  if (!drag) return null;
  const pv = drag.preview;
  return (
    <div className={"gp-dragchip" + (pv && !pv.ok ? " is-refused" : "")} style={{ left: drag.x, top: drag.y }} role="status">
      <span>{drag.text}</span>
      {pv && !pv.ok && pv.reason && <span className="gp-dragchip-delta is-bad">· {pv.reason}</span>}
      {pv && pv.ok && pv.pushedPhases > 0 && (
        <span className="gp-dragchip-delta is-warn">· pushes {pv.pushedPhases} {pv.pushedPhases === 1 ? "phase" : "phases"}</span>
      )}
      {pv && pv.ok && drag.hasOpening && (pv.openingSlipDays > 0
        ? <span className="gp-dragchip-delta is-bad">· Opening +{pv.openingSlipDays}d late</span>
        : <span className="gp-dragchip-delta is-ok">· Opening on track</span>)}
    </div>
  );
}

/** Drag to change dates: a press that travels more than a few pixels becomes a drag (and not a click); Escape cancels. */
function useDrag(pxPerDay: number, suppressClick: React.MutableRefObject<boolean>, glide: { snapshot(): void; run(): void }) {
  const [store] = useState(() => new DragStore());
  const setDrag = (d: DragState | undefined) => store.set(d);
  const cleanupRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => { cleanupRef.current?.(); }, []);
  const begin = useCallback((e: React.PointerEvent, spec: DragSpec) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    cleanupRef.current?.();
    const x0 = e.clientX;
    let moved = false, days = 0;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (!moved && Math.abs(dx) < 4) return;
      moved = true;
      days = Math.round(dx / pxPerDay);
      setDrag({
        id: spec.id, projectId: spec.projectId, hasOpening: spec.hasOpening, mode: spec.mode, days,
        x: ev.clientX, y: ev.clientY, text: spec.label(days), preview: spec.preview?.(days)
      });
    };
    const end = (commit: boolean) => {
      cleanupRef.current = undefined;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("gp-dragging");
      // Where the drag left things, so the cascade glides on from there (and Escape glides the bar home).
      if (moved) glide.snapshot();
      setDrag(undefined);
      if (!moved) return;
      requestAnimationFrame(glide.run);
      suppressClick.current = true;
      setTimeout(() => { suppressClick.current = false; }, 0);
      if (commit && days !== 0) spec.commit(days);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); end(false); } };
    cleanupRef.current = () => {
      cleanupRef.current = undefined;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("gp-dragging");
      setDrag(undefined);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    document.body.classList.add("gp-dragging");
  }, [pxPerDay, suppressClick, store, glide]);
  return { store, begin };
}

/** The two edge handles that make a bar resizable; the bar itself moves. */
function Grips({ api, spec }: { api: DragApi; spec(mode: DragMode): DragSpec }) {
  return (<>
    <span className="gp-grip is-start" onPointerDown={(e) => api.begin(e, spec("start"))} aria-hidden="true" />
    <span className="gp-grip is-end" onPointerDown={(e) => api.begin(e, spec("end"))} aria-hidden="true" />
  </>);
}
const shiftLabel = (a: ISODay, b: ISODay, mode: DragMode, days: number) =>
  fmtRange(mode === "end" ? a : addDays(a, days), mode === "start" ? b : addDays(b, days));

interface Props {
  model: Model;
  zoom: Zoom;
  today: ISODay;
  selection: Selection;
  onSelect(s: Selection, anchor?: HTMLElement | null): void;
  onToggleLocation(id: string): void;
  onToggleProject(id: string): void;
  collapsed: Set<string>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** Show the Status column in the left timeline table (hidden by default). */
  showStatus?: boolean;
  /** Show phase segments, gates, milestones, and phase rows (on by default). */
  showPhases?: boolean;
  /** When set (Portfolio Member view), projects outside this set render as calm institutional public-run context rows. */
  assignedProjectIds?: Set<string>;
  /** Present when the viewer may change dates by dragging on the chart. */
  edit?: TimelineEdit;
  /** Called if an admin tries to drag a bar/mark while timeline editing is locked. */
  onLockedDragAttempt?: () => void;
  /** The project column's width in px (undefined: the stylesheet's default for the screen size). */
  outline?: number;
  onOutline(px: number | undefined): void;
}

/** Header rows: height and the breathing room above the first (keep in step with .gp-tl-head in styles.css). */
const AXIS_ROW = 24, AXIS_PAD = 4;
/** Consolidated high-density row heights that still preserve milestone labels and gate details (keep in step with styles.css). */
const ROW_H: Record<Row["kind"], number> = { location: 26, phaseGroup: 26, phase: 36, run: 28, milestone: 24, project: 42 };
const rowHeight = (r: Row) => ROW_H[r.kind];

interface ColWidths { open: number; status: number }
const DEFAULT_COLS: ColWidths = { open: 84, status: 108 };
const COL_BOUNDS: Record<keyof ColWidths, [number, number]> = { open: [60, 160], status: [76, 180] };
const COLS_KEY = "gp.roadmapCols";
function readCols(): ColWidths {
  try {
    const raw = localStorage.getItem(COLS_KEY);
    if (!raw) return DEFAULT_COLS;
    const p = JSON.parse(raw) as Partial<ColWidths>;
    const clamp = (k: keyof ColWidths, v: unknown) => {
      const n = Number(v);
      const [lo, hi] = COL_BOUNDS[k];
      return Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n))) : DEFAULT_COLS[k];
    };
    return { open: clamp("open", p.open), status: clamp("status", p.status) };
  } catch { return DEFAULT_COLS; }
}
function saveCols(c: ColWidths) {
  try {
    if (c.open === DEFAULT_COLS.open && c.status === DEFAULT_COLS.status) localStorage.removeItem(COLS_KEY);
    else localStorage.setItem(COLS_KEY, JSON.stringify(c));
  } catch { /* storage off */ }
}

export const Timeline = memo(function Timeline({ model, zoom, today, selection, onSelect, onToggleLocation, onToggleProject, collapsed, scrollRef, showStatus = false, showPhases = true, assignedProjectIds, edit, onLockedDragAttempt, outline, onOutline }: Props) {
  const [cols, setCols] = useState<ColWidths>(readCols);
  const updateCol = useCallback((k: keyof ColWidths, px: number) => {
    setCols((prev) => {
      const [lo, hi] = COL_BOUNDS[k];
      const nextVal = Math.round(Math.min(hi, Math.max(lo, px)));
      if (nextVal === prev[k]) return prev;
      const next = { ...prev, [k]: nextVal };
      saveCols(next);
      return next;
    });
  }, []);
  const resetCol = useCallback((k: keyof ColWidths) => {
    setCols((prev) => {
      if (prev[k] === DEFAULT_COLS[k]) return prev;
      const next = { ...prev, [k]: DEFAULT_COLS[k] };
      saveCols(next);
      return next;
    });
  }, []);
  const resetAllWidths = useCallback(() => {
    onOutline(undefined);
    setCols(DEFAULT_COLS);
    saveCols(DEFAULT_COLS);
  }, [onOutline]);
  const { scale, rows } = model;
  const axis = useMemo(() => buildAxis(scale, zoom), [scale, zoom]);
  const height = rows.reduce((h, r) => h + rowHeight(r), 0);
  const todayX = scale.x(today);
  const suppressClick = useRef(false);
  const glide = useGlide(scrollRef, `${scale.pxPerDay}|${scale.x(today)}`);
  const dragging = useDrag(scale.pxPerDay, suppressClick, glide);
  const [liveMsg, setLiveMsg] = useState("");
  const announce = useCallback((msg: string) => {
    setLiveMsg("");
    requestAnimationFrame(() => setLiveMsg(msg));
  }, []);
  const nonWorking = useMemo(() => buildNonWorkingSet(model.keyDates.map((m) => m.keyDate)), [model.keyDates]);
  const dragApi = useMemo<DragApi | undefined>(() => edit ? { store: dragging.store, begin: dragging.begin, pxPerDay: scale.pxPerDay, nonWorking, edit, announce } : undefined,
    [dragging.store, dragging.begin, scale.pxPerDay, nonWorking, edit, announce]);
  const frameRef = useRef<HTMLDivElement>(null);
  // Bring the selected item into view vertically AND horizontally (accounting for the sticky left pane),
  // so stepping through gates/phases with < > in the inspector keeps the roadmap centered on the active stage.
  useEffect(() => {
    if (!selection) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const el = scroller.querySelector<HTMLElement>(".is-selected");
    const rowEl = el?.closest<HTMLElement>(".gp-row") ?? (el?.classList.contains("gp-row") ? el : null);
    let nextTop: number | undefined;
    if (rowEl) {
      const sr = scroller.getBoundingClientRect();
      const er = rowEl.getBoundingClientRect();
      const headH = scroller.querySelector<HTMLElement>(".gp-tl-head")?.offsetHeight ?? 0;
      const topBound = sr.top + headH + 6;
      const botBound = sr.bottom - 6;
      if (er.top < topBound) nextTop = scroller.scrollTop + (er.top - topBound);
      else if (er.bottom > botBound) nextTop = scroller.scrollTop + (er.bottom - botBound);
    }
    let targetX: number | undefined;
    if (selection.type === "gate" || selection.type === "phase") {
      for (const r of rows) {
        if (r.kind !== "phase") continue;
        if (selection.type === "gate" && r.plan.gate?.id === selection.id) {
          const day = gateMarkDay(r.plan) ?? r.plan.forecastEnd ?? r.plan.forecastStart;
          if (day) targetX = scale.x(day);
          break;
        }
        if (selection.type === "phase" && r.plan.phase.id === selection.id) {
          const s = r.plan.forecastStart;
          const e = barEnd(r.plan) ?? s;
          if (s && e) targetX = Math.round((scale.x(s) + scale.x(e)) / 2);
          break;
        }
      }
    }
    let nextLeft: number | undefined;
    if (targetX !== undefined) {
      const outlineW = parseFloat(getComputedStyle(scroller).getPropertyValue("--gp-outline")) || 0;
      const chartW = Math.max(120, scroller.clientWidth - outlineW);
      const visL = scroller.scrollLeft + 48;
      const visR = scroller.scrollLeft + chartW - 96;
      if (targetX < visL || targetX > visR) {
        nextLeft = Math.max(0, Math.round(targetX - chartW * 0.42));
      }
    }
    if (nextTop !== undefined || nextLeft !== undefined) {
      scroller.scrollTo({
        ...(nextTop !== undefined ? { top: Math.max(0, nextTop) } : {}),
        ...(nextLeft !== undefined ? { left: nextLeft } : {}),
        behavior: scrollBehavior()
      });
    }
  }, [selection, rows, scale, scrollRef]);
  // Roving tabindex: the grid is one tab stop; arrows move between its marks row by row.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let current: HTMLElement | null = null;
    const buttons = () => Array.from(el.querySelectorAll<HTMLElement>("button, [role=button]"));
    const sync = () => {
      const list = buttons();
      const anchor = current && el.contains(current) ? current : list[0];
      if (!anchor) return;
      current = anchor;
      for (const b of list) b.tabIndex = b === anchor ? 0 : -1;
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = (e.target as HTMLElement)?.closest?.("button, [role=button]");
      if (t && el.contains(t)) { current = t as HTMLElement; sync(); }
    };
    const move = (e: KeyboardEvent) => {
      if (e.altKey) return;
      if (!e.key.startsWith("Arrow") && e.key !== "Home" && e.key !== "End") return;
      const from = (e.target as HTMLElement)?.closest?.("button, [role=button]");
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
  const frameStyle = {
    ...(outline ? { "--gp-outline": `${outline}px` } : {}),
    "--gp-col-open": `${cols.open}px`,
    "--gp-col-status": `${cols.status}px`,
  } as CSSProperties;
  const resizeProject = useCallback((delta: number, startOutline: number) => {
    const max = Math.max(OUTLINE_MIN, Math.min(820, (frameRef.current?.clientWidth ?? 1200) - 160));
    onOutline(Math.round(Math.min(max, Math.max(OUTLINE_MIN, startOutline + delta))));
  }, [onOutline]);
  const resizeColumn = useCallback((k: keyof ColWidths, delta: number, startCol: number, startOutline: number) => {
    const [lo, hi] = COL_BOUNDS[k];
    const nextCol = Math.round(Math.min(hi, Math.max(lo, startCol + delta)));
    const applied = nextCol - startCol;
    updateCol(k, nextCol);
    const max = Math.max(OUTLINE_MIN, Math.min(820, (frameRef.current?.clientWidth ?? 1200) - 160));
    onOutline(Math.round(Math.min(max, Math.max(OUTLINE_MIN, startOutline + applied))));
  }, [updateCol, onOutline]);
  return (
    <DragCtx.Provider value={dragApi}>
    <div className={"gp-tl-frame" + (edit ? " is-editable" : "") + (showStatus ? "" : " no-status")} ref={frameRef} style={frameStyle}>
    <div className="gp-tl" ref={scrollRef} role="grid" aria-label="Roadmap" aria-rowcount={rows.length + 1}
      onPointerDown={(e) => {
        if (edit || !onLockedDragAttempt || e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (!target?.closest(".gp-phasebar, .gp-gatebtn, .gp-msmark, .gp-run, .gp-mile, .gp-draw")) return;
        const x0 = e.clientX, y0 = e.clientY;
        const move = (ev: PointerEvent) => {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) >= 6) {
            cleanup();
            onLockedDragAttempt();
          }
        };
        const cleanup = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", cleanup);
          window.removeEventListener("pointercancel", cleanup);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", cleanup);
        window.addEventListener("pointercancel", cleanup);
      }}
      onClickCapture={(e) => { if (suppressClick.current) { e.stopPropagation(); e.preventDefault(); suppressClick.current = false; } }}>
      <div className="gp-tl-inner" style={{ width: `calc(var(--gp-outline) + ${scale.width}px)` }}>
        <div className="gp-tl-head" role="row" style={{ "--gp-axis-rows": axis.rows.length } as CSSProperties}>
          <div className="gp-tl-corner gp-tlt-grid" role="columnheader">
            <span className="gp-tlt-col gp-tlt-proj">
              Project
              <ColGrip label="Resize Project column" frameRef={frameRef}
                onDrag={(dx, w0) => resizeProject(dx, w0)} onReset={() => onOutline(undefined)} />
            </span>
            <span className="gp-tlt-col gp-tlt-open">
              Opening
              <ColGrip label="Resize Opening column" frameRef={frameRef} startWidth={cols.open}
                onDrag={(dx, w0, c0) => resizeColumn("open", dx, c0, w0)} onReset={() => resetCol("open")} />
            </span>
            {showStatus && (
              <span className="gp-tlt-col gp-tlt-gate">
                Status
                <ColGrip label="Resize Status column" frameRef={frameRef} startWidth={cols.status}
                  onDrag={(dx, w0, c0) => resizeColumn("status", dx, c0, w0)} onReset={() => resetCol("status")} />
              </span>
            )}
          </div>
          <div className="gp-tl-axis" style={{ width: scale.width }} role="columnheader" aria-label="Timeline">
            {axis.rows.map((cells, r) => (
              <div key={r} className={"gp-axis-row is-r" + r + (axis.names[r] === "Year" ? " is-year" : "") + (r === axis.rows.length - 1 ? " is-last" : "")} style={{ top: AXIS_PAD + r * AXIS_ROW }} aria-label={axis.names[r]}>
                {cells.map((c) => {
                  // The Today flag sits on the last row: a label it would cover moves past it, or steps aside.
                  const shift = r === axis.rows.length - 1 && c.label ? clearOfToday(c, todayX) : 0;
                  return (
                    <span key={c.start} className={c.major ? "is-major" : undefined} style={{ left: c.x, width: c.width }} title={c.title}>
                      {c.label && shift >= 0 && <b style={shift ? { marginLeft: shift } : undefined}>{c.label}</b>}
                    </span>
                  );
                })}
              </div>
            ))}
            {model.keyDates.map((m) => {
              const label = `${m.keyDate.name} · ${KEY_DATE_TYPE_LABEL[keyDateKind(m.keyDate.type) ?? 0] ?? "Key date"} · ${m.end > m.start ? fmtRange(m.start, m.end) : fmtDay(m.start)}`;
              // Focusable and labelled, not hover-only: the keyboard reaches what the pointer is told.
              return (
                <Tooltip key={m.keyDate.id} content={label} relationship="inaccessible" positioning="below">
                  <span className={"gp-kd-head " + keyDateClass(m.keyDate.type)} style={{ left: m.x, width: m.width }} role="img" tabIndex={0} aria-label={label} />
                </Tooltip>
              );
            })}
            <i className="gp-today gp-today-head" style={{ left: todayX }} aria-hidden="true" />
            <div className="gp-today-flag" style={{ left: todayX, top: AXIS_PAD + (axis.rows.length - 1) * AXIS_ROW + 4 }}>Today</div>
          </div>
        </div>
        <div className="gp-tl-body" style={{ minHeight: height }}>
          <div className="gp-grid" style={{ width: scale.width }} aria-hidden="true">
            {axis.weekends.map((w) => <s key={w.x} style={{ left: w.x, width: w.width }} />)}
            {axis.lines.map((l) => <i key={l.day} className={"is-" + l.kind} style={{ left: l.x }} />)}
            {model.keyDates.map((m) => <span key={m.keyDate.id} className={"gp-kd-band " + keyDateClass(m.keyDate.type)} style={{ left: m.x, width: m.width }} />)}
            <b className="gp-today" style={{ left: todayX }} />
          </div>
          {rows.map((r, i) => {
            const prevRow = rows[i - 1];
            const prevPhaseRow = prevRow?.kind === "phaseGroup" ? rows[i - 2] : prevRow;
            return (
              <RowView key={r.key} row={r} index={i} scale={scale} today={today} selection={rowSelection(r, selection)} onSelect={onSelect}
                onToggleLocation={onToggleLocation} onToggleProject={onToggleProject} collapsed={collapsed} showStatus={showStatus} showPhases={showPhases}
                assignedProjectIds={assignedProjectIds} hideMsLabels={zoom === "quarter" || zoom === "year"} prev={prevPhaseRow} afterGroup={prevRow?.kind === "phaseGroup"} />
            );
          })}
          {!rows.length && <div className="gp-empty">{model.total ? "No matching projects." : "No projects yet."}</div>}
          {/* Carries the project column down to the foot of the frame when the rows don't fill it. */}
          <div className="gp-row gp-row-fill" aria-hidden="true">
            <div className="gp-cell gp-tlt-grid">
              <div className="gp-tlt-c gp-tlt-proj" />
              <div className="gp-tlt-c gp-tlt-open" />
              {showStatus && <div className="gp-tlt-c gp-tlt-gate" />}
            </div>
            <div className="gp-chart" />
          </div>
        </div>
      </div>
    </div>
    <OutlineGrip frameRef={frameRef} outline={outline} onOutline={onOutline} onResetAll={resetAllWidths} />
    <DragChip store={dragging.store} />
    <div className="gp-sr-only" role="status" aria-live="polite" aria-atomic="true">{liveMsg}</div>
    </div>
    </DragCtx.Provider>
  );
});

/** The selection as one row sees it: only when it is that row's own record (or a gate drawn on it), so a new
 *  selection re-renders the rows it changes and no others. */
function rowSelection(r: Row, s: Selection): Selection {
  if (!s) return undefined;
  switch (r.kind) {
    case "phase": return (s.type === "phase" && s.id === r.plan.phase.id) || (s.type === "gate" && s.id === r.plan.gate?.id) ? s : undefined;
    case "project": return (s.type === "project" && s.id === r.programme.project.id)
      || (s.type === "gate" && r.programme.phases.some((pl) => pl.gate?.id === s.id)) ? s : undefined;
    default: return undefined;
  }
}

const OUTLINE_MIN = 220, OUTLINE_STEP = 16;
const currentOutline = (el: HTMLElement | null) => {
  const target = el?.querySelector<HTMLElement>(".gp-tl") ?? el;
  return (target ? parseFloat(getComputedStyle(target).getPropertyValue("--gp-outline")) : 0) || 506;
};

/** Drag to resize an individual Roadmap left-table column; double-click resets it. */
function ColGrip({ label, frameRef, startWidth = 0, onDrag, onReset }: {
  label: string;
  frameRef: React.RefObject<HTMLDivElement | null>;
  startWidth?: number;
  onDrag(dx: number, startOutline: number, startCol: number): void;
  onReset(): void;
}) {
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = currentOutline(frameRef.current);
    const c0 = startWidth;
    const move = (ev: PointerEvent) => onDrag(ev.clientX - x0, w0, c0);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("gp-resizing");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    document.body.classList.add("gp-resizing");
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      const step = (e.shiftKey ? 24 : 8) * (e.key === "ArrowLeft" ? -1 : 1);
      onDrag(step, currentOutline(frameRef.current), startWidth);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      onReset();
    }
  };
  return (
    <span className="gp-tlt-col-grip" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label}
      onPointerDown={down} onKeyDown={onKeyDown} onDoubleClick={(e) => { e.stopPropagation(); onReset(); }} />
  );
}

/** Drag (or arrow keys) to widen or narrow the left table pane; double-click resets all column widths. */
function OutlineGrip({ frameRef, outline, onOutline, onResetAll }: {
  frameRef: React.RefObject<HTMLDivElement | null>; outline?: number; onOutline(px: number | undefined): void; onResetAll(): void;
}) {
  const maxWidth = () => Math.max(OUTLINE_MIN, Math.min(820, (frameRef.current?.clientWidth ?? 1200) - 160));
  const clamp = (px: number) => Math.round(Math.min(maxWidth(), Math.max(OUTLINE_MIN, px)));
  const now = outline ?? currentOutline(frameRef.current);
  const max = maxWidth();
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, w0 = currentOutline(frameRef.current);
    const move = (ev: PointerEvent) => onOutline(clamp(w0 + ev.clientX - x0));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("gp-resizing");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    document.body.classList.add("gp-resizing");
  };
  return (
    <div className="gp-outline-grip" role="separator" aria-orientation="vertical" aria-label="Resize table pane"
      aria-valuenow={Math.round(now)} aria-valuemin={OUTLINE_MIN} aria-valuemax={Math.round(max)} tabIndex={0}
      onPointerDown={down} onDoubleClick={onResetAll}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); onOutline(clamp(now + (e.key === "ArrowRight" ? OUTLINE_STEP : -OUTLINE_STEP))); }
        else if (e.key === "Home") { e.preventDefault(); onResetAll(); }
      }} />
  );
}

const RowView = memo(function RowView({ row, index, scale, today, selection, onSelect, onToggleLocation, onToggleProject, collapsed, showStatus, showPhases, assignedProjectIds, hideMsLabels, prev, afterGroup }: {
  row: Row; index: number; scale: Scale; today: ISODay; selection: Selection; onSelect(s: Selection, anchor?: HTMLElement | null): void;
  onToggleLocation(id: string): void; onToggleProject(id: string): void; collapsed: Set<string>; showStatus: boolean; showPhases: boolean; assignedProjectIds?: Set<string>; hideMsLabels?: boolean; prev?: Row; afterGroup?: boolean;
}) {
  const api = useDragApi();
  const runId = row.kind === "run" || row.kind === "milestone" ? "run:" + row.programme.project.id : "";
  const shift = useShift(api, runId ? [runId] : []);
  const liveRunPreview = useRunPreview(api, row.kind === "run" ? row.programme.project.id : undefined);
  const style: CSSProperties = { height: rowHeight(row) };
  const aria = { role: "row" as const, "aria-rowindex": index + 2, "data-glide-row": row.key };
  switch (row.kind) {
    case "location": {
      const open = !collapsed.has(row.location.id);
      return (
        <div className="gp-row gp-row-location" style={style} {...aria}>
          <div className="gp-cell gp-tlt-grid" role="rowheader">
            <div className="gp-tlt-c gp-tlt-proj">
              <button className="gp-twisty" aria-expanded={open} title={row.location.name} onClick={() => onToggleLocation(row.location.id)}>
                {open ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                <span className="gp-loc-name">{row.location.name}</span>
              </button>
            </div>
          </div>
          <div className="gp-chart" role="gridcell" />
        </div>
      );
    }
    case "phaseGroup": {
      const st = phaseGroupStatusBadge(row.plans);
      const starts = row.plans.map((pl) => pl.forecastStart).filter((d): d is ISODay => !!d).sort();
      const ends = row.plans.map((pl) => barEnd(pl)).filter((d): d is ISODay => !!d).sort();
      const forecastEnds = row.plans.map((pl) => pl.forecastEnd).filter((d): d is ISODay => !!d).sort();
      const firstStart = starts[0];
      const lastEnd = ends[ends.length - 1];
      const lastForecastEnd = forecastEnds[forecastEnds.length - 1];
      const hue = PHASE_HUE[row.phaseType] ?? "gp-hue-other";
      const unconfirmed = row.programme.project.status === RecordStatus.Unconfirmed;
      return (
        <div className={"gp-row gp-row-phasegroup" + (unconfirmed ? " is-unconfirmed" : "")} style={style} {...aria}>
          <div className="gp-cell gp-tlt-grid" role="rowheader">
            <div className="gp-tlt-c gp-tlt-proj">
              <div className="gp-namelabel gp-indent">
                <span className="gp-phasegroup-name">{row.label}</span>
              </div>
            </div>
            <div className="gp-tlt-c gp-tlt-open">
              {lastForecastEnd && <span className="gp-tlt-muted">{fmtDay(lastForecastEnd, true)}</span>}
            </div>
            {showStatus && (
              <div className="gp-tlt-c gp-tlt-gate">
                <span className={"gp-pill is-" + st.tone}>{st.label}</span>
              </div>
            )}
          </div>
          <div className="gp-chart" role="gridcell">
            {firstStart && lastEnd && (
              <span
                className={"gp-phasegroup-bar " + hue}
                style={{ left: scale.x(firstStart), width: Math.max(6, scale.x(lastEnd) - scale.x(firstStart)) }}
                title={`${row.label} · ${fmtRange(firstStart, lastEnd)}`}
              />
            )}
          </div>
        </div>
      );
    }
    case "phase": {
      const pl = row.plan;
      const of = subPhaseOf(pl.phase, row.programme.phases.map((x) => x.phase));
      const sel = (selection?.type === "phase" && selection.id === pl.phase.id) || (selection?.type === "gate" && selection.id === pl.gate?.id);
      const prevPlan = prev?.kind === "phase" ? prev.plan : undefined;
      const st = phaseStatusBadge(pl);
      const unconfirmed = row.programme.project.status === RecordStatus.Unconfirmed;
      return (
        <div className={"gp-row gp-row-phase" + (sel ? " is-selected" : "") + (pl.locked ? " is-locked" : "") + (of ? " is-sub" : "") + (unconfirmed ? " is-unconfirmed" : "")} style={style} {...aria}>
          <div className="gp-cell gp-tlt-grid" role="rowheader">
            <div className="gp-tlt-c gp-tlt-proj">
              <div className={"gp-namelabel gp-indent" + (of ? " is-sub" : "")} title={of ? `Part of ${of}` : undefined}>
                {of && <span className="gp-sr-only">{`Part of ${of}: `}</span>}
                <button type="button" className="gp-tlt-phasebtn" onClick={(e) => onSelect({ type: "phase", id: pl.phase.id }, e.currentTarget)}>
                  <span className="gp-phase-name">{pl.phase.name}</span>
                </button>
                {pl.locked && <Tooltip content={`Waits on ${gateTitle(pl.waitsOn)}`} relationship="inaccessible"><LockClosed12Regular className="gp-lock" /></Tooltip>}
                {pl.startedEarly && <Tooltip content="Started early" relationship="inaccessible"><Warning12Filled className="gp-warnicon" /></Tooltip>}
                {pl.fastTracked && !pl.startedEarly && <Tooltip content="Fast-tracked" relationship="inaccessible"><Warning12Filled className="gp-warnicon" /></Tooltip>}
                {(pl.locked || pl.startedEarly || pl.fastTracked) && <span className="gp-sr-only">{pl.locked ? `, waits on ${gateTitle(pl.waitsOn)}` : ""}{pl.startedEarly ? ", started early" : ""}{pl.fastTracked ? ", fast-tracked" : ""}</span>}
              </div>
            </div>
            <div className="gp-tlt-c gp-tlt-open">
              {pl.forecastEnd && <span className="gp-tlt-muted">{fmtDay(pl.forecastEnd, true)}</span>}
            </div>
            {showStatus && (
              <div className="gp-tlt-c gp-tlt-gate">
                {api?.edit?.phaseStatus ? (
                  <StatusMenu status={pl.phase.status} label={st.label} tone={st.tone} onPick={(next) => api.edit!.phaseStatus!(pl, next)} />
                ) : (
                  <button
                    type="button"
                    className="gp-tlt-cellbtn gp-tlt-statusbtn"
                    onClick={(e) => onSelect({ type: "phase", id: pl.phase.id }, e.currentTarget)}
                  >
                    <span className={"gp-pill is-" + st.tone}>{st.label}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="gp-chart" role="gridcell">
            <PhaseBar pl={pl} programme={row.programme} prev={prevPlan} afterGroup={afterGroup} scale={scale} today={today} onSelect={onSelect} selection={selection}
              hideMsLabels={hideMsLabels}
              linkAcrossRun={!!prevPlan && gateUnlocks(prevPlan, row.programme)?.kind === "opening"} />
          </div>
        </div>
      );
    }
    case "run": {
      const project = row.programme.project;
      const end = runEnd(project.opening!, project.closing);
      const closed = !!project.closing && project.closing >= project.opening!;
      const dragId = "run:" + project.id;
      const { dl, dr } = shift(dragId);
      const x1 = scale.x(project.opening!) + dl, x2 = scale.x(end) + dr;
      // An open-ended run has no closing to drag: it moves by its opening only.
      const runSpec = (mode: DragMode): DragSpec => ({
        id: dragId, mode: closed ? mode : "start",
        label: (d) => closed ? `Open ${shiftLabel(project.opening!, project.closing!, mode, d)}` : `Opens ${fmtDay(addDays(project.opening!, d))}`,
        commit: (d) => api!.edit.run(row.programme, mode === "end" ? project.opening! : addDays(project.opening!, d),
          closed ? (mode === "start" ? project.closing! : addDays(project.closing!, d)) : project.closing)
      });
      const barText = project.closing
          ? `${project.name} · Open ${fmtDay(project.opening!, true)} – ${fmtDay(project.closing, true)}`
          : `${project.name} · Opens ${fmtDay(project.opening!, true)}`;
      // When the work is forecast ready after opening day (or while dragging a phase past opening), strike the
      // run's first days in red hatching up to that date so planners see the consequence before committing.
      const gap = liveRunPreview?.ready
        ? { ready: liveRunPreview.ready, days: liveRunPreview.openingSlipDays, preview: true }
        : { ...openingGap(row.programme), preview: false };
      const gx2 = gap.days > 0 ? Math.min(scale.x(gap.ready!) + dl, x2) : 0;
      const unconfirmed = project.status === RecordStatus.Unconfirmed;
      return (
        <div className={"gp-row gp-row-run" + (unconfirmed ? " is-unconfirmed" : "")} style={style} {...aria}>
          <div className="gp-cell gp-tlt-grid" role="rowheader">
            <div className="gp-tlt-c gp-tlt-proj">
              <span className="gp-indent gp-run-label">Open to public</span>
            </div>
            <div className="gp-tlt-c gp-tlt-open">
              <span className="gp-run-ink">{fmtDay(project.opening!, true)}</span>
            </div>
            {showStatus && (
              <div className="gp-tlt-c gp-tlt-gate">
                <span
                  className={"gp-pill " + (today >= project.opening! && (!closed || today <= project.closing!) ? "is-run" : "is-neutral")}
                  title={closed ? `Through ${fmtDay(project.closing!, true)}` : "Open-ended"}
                >
                  {today >= project.opening! && (!closed || today <= project.closing!) ? "Open" : closed && today > project.closing! ? "Closed" : "Scheduled"}
                </span>
              </div>
            )}
          </div>
          <div className="gp-chart" role="gridcell">
            {/* Focusable and named like a key-date head (the only place a closing date shows); an admin's drag
                and keyboard nudge ride the same element without disturbing it. */}
            <div className={"gp-run" + (closed ? "" : " is-open") + (api ? " is-draggable" : "")} data-glide={dragId} style={{ left: x1, width: Math.max(4, x2 - x1) }}
              tabIndex={0}
              role="button"
              aria-label={barText}
              onClick={(e) => onSelect({ type: "project", id: project.id }, e.currentTarget)}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !e.altKey && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  onSelect({ type: "project", id: project.id }, e.currentTarget);
                  return;
                }
                if (!api) return;
                const step = timelineKeyStep(e);
                if (!step) return;
                e.preventDefault();
                e.stopPropagation();
                if (closed) {
                  const next = stepWorkdayRange(project.opening!, project.closing!, step, api.nonWorking);
                  api.edit.run(row.programme, next.start, next.end);
                  api.announce(`${project.name} runs ${fmtRange(next.start, next.end)}`);
                } else if (step.mode === "move") {
                  const nextOpen = addWorkdays(project.opening!, step.workdays, api.nonWorking);
                  api.edit.run(row.programme, nextOpen, project.closing);
                  api.announce(`${project.name} opens ${fmtDay(nextOpen)}`);
                }
              }}
              onPointerDown={api ? (e) => api.begin(e, runSpec("move")) : undefined}>
              <span title={barText} style={gap.days > 0 ? { marginLeft: Math.max(0, gx2 - x1 + 4) } : undefined}>{barText}</span>
              {api && closed && <Grips api={api} spec={runSpec} />}
            </div>
            {gap.days > 0 && (
              <div className={"gp-run-gap" + (gap.preview ? " is-preview" : "")} data-glide={"gap:" + project.id} style={{ left: x1, width: Math.max(6, gx2 - x1) }}
                title={`${gap.days} ${gap.days === 1 ? "day" : "days"} after opening`}>
                <span className="gp-run-gap-label">{gap.days} {gap.days === 1 ? "day" : "days"} late</span>
              </div>
            )}
          </div>
        </div>
      );
    }
    case "milestone": {
      // A permanent project has no public run: its opening milestone is the point it opens.
      const project = row.programme.project;
      const dragId = "run:" + project.id;
      const x = scale.x(project.opening!) + shift(dragId).dl;
      const unconfirmed = project.status === RecordStatus.Unconfirmed;
      return (
        <div className={"gp-row gp-row-run" + (unconfirmed ? " is-unconfirmed" : "")} style={style} {...aria}>
          <div className="gp-cell gp-tlt-grid" role="rowheader">
            <div className="gp-tlt-c gp-tlt-proj">
              <span className="gp-indent gp-run-label">Opening</span>
            </div>
            <div className="gp-tlt-c gp-tlt-open">
              <span className="gp-run-ink">{fmtDay(project.opening!, true)}</span>
            </div>
            {showStatus && (
              <div className="gp-tlt-c gp-tlt-gate">
                <span className="gp-tlt-muted">Permanent</span>
              </div>
            )}
          </div>
          <div className="gp-chart" role="gridcell">
            <button className={"gp-mile is-open" + (api ? " is-draggable" : "")} data-glide={dragId} style={{ left: x }}
              onClick={(e) => onSelect({ type: "project", id: project.id }, e.currentTarget)}
              onKeyDown={api ? (e) => {
                const step = timelineKeyStep(e);
                if (!step || step.mode !== "move") return;
                e.preventDefault();
                e.stopPropagation();
                const nextOpen = addWorkdays(project.opening!, step.workdays);
                api.edit.run(row.programme, nextOpen);
                api.announce(`${project.name} opens ${fmtDay(nextOpen)}`);
              } : undefined}
              onPointerDown={api ? (e) => api.begin(e, {
                id: dragId, mode: "start", label: (d) => `Opens ${fmtDay(addDays(project.opening!, d))}`,
                commit: (d) => api.edit.run(row.programme, addDays(project.opening!, d))
              }) : undefined}
              title={`Opens ${fmtDay(project.opening!)}`} aria-label={`${project.name} opens ${fmtDay(project.opening!)}`} />
          </div>
        </div>
      );
    }
    case "project": {
      const p = row.programme;
      const pr = p.project;
      const sel = selection?.type === "project" && selection.id === pr.id;
      const galCls = row.sharedGallery ? ` is-gal-group-${row.sharedGallery}` : "";
      const st = projectStatusBadge(pr.status);
      const galName = splitGalleryName(row.gallery.name).gallery;
      const unconfirmed = pr.status === RecordStatus.Unconfirmed;
      const isContext = !!assignedProjectIds && !assignedProjectIds.has(pr.id);
      const rowPhases = showPhases && !isContext;
      return (
        <div className={"gp-row gp-row-project" + (sel ? " is-selected" : "") + (unconfirmed ? " is-unconfirmed" : "") + (isContext ? " is-context" : "") + galCls} style={style} {...aria}>
          <div className="gp-cell gp-tlt-grid" role="rowheader">
            <div className={"gp-tlt-c gp-tlt-proj" + (rowPhases ? "" : " is-flat")}>
              {rowPhases && (
                <button className="gp-twisty gp-twisty-icon" aria-expanded={row.expanded} aria-label={(row.expanded ? "Collapse " : "Expand ") + pr.name}
                  onClick={() => onToggleProject(pr.id)}>
                  {row.expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                </button>
              )}
              <div className="gp-project-cell-body">
                <button className="gp-namebtn gp-tlt-projbtn" onClick={(e) => onSelect({ type: "project", id: pr.id }, e.currentTarget)}>
                  <span className="gp-gal-line">
                    <span className="gp-gal-name">{pr.name}</span>
                    <ArrowRight12Regular className="gp-proj-arrow" aria-hidden="true" />
                  </span>
                  <span className="gp-tlt-galsub">{galName}</span>
                </button>
              </div>
            </div>
            <div className="gp-tlt-c gp-tlt-open">
              <button
                type="button"
                className={"gp-tlt-cellbtn" + (pr.opening ? " is-run" : "")}
                onClick={(e) => onSelect({ type: "project", id: pr.id, tab: "plan" }, e.currentTarget)}
              >
                {pr.opening ? fmtDay(pr.opening, true) : <span className="gp-tlt-muted">—</span>}
              </button>
            </div>
            {showStatus && (
              <div className="gp-tlt-c gp-tlt-gate">
                {api?.edit?.projectStatus ? (
                  <StatusMenu status={pr.status} label={st.label} tone={st.tone} onPick={(next) => api.edit!.projectStatus!(p, next)} />
                ) : (
                  <button
                    type="button"
                    className="gp-tlt-cellbtn gp-tlt-statusbtn"
                    onClick={(e) => onSelect({ type: "project", id: pr.id, tab: "plan" }, e.currentTarget)}
                  >
                    <span className={"gp-pill is-" + st.tone}>{st.label}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          {/* Expanded, the phase rows below draw the project; the summary bar would only repeat them. */}
          <div className="gp-chart" role="gridcell">
            {!row.expanded && <GalleryLane p={p} scale={scale} today={today} onSelect={onSelect} selection={selection} showPhases={rowPhases} hideMsLabels={hideMsLabels} />}
          </div>
        </div>
      );
    }
  }
});

/** Half the Today flag's width, and the room a label needs (its padding included). */
const FLAG_HALF = 24;
const labelWidth = (label: string) => label.length * CHAR_PX + 12;
/** How far to push an axis label so the Today flag doesn't cover it: 0 when clear, -1 when there's no room (hide it). */
function clearOfToday(c: { x: number; width: number; label?: string }, todayX: number): number {
  const w = labelWidth(c.label ?? "");
  const flagL = todayX - FLAG_HALF, flagR = todayX + FLAG_HALF;
  if (c.x + w <= flagL || c.x >= flagR) return 0;
  const after = flagR - 4 - c.x; // the label's own 6px padding keeps it clear of the flag
  return after + w <= c.width ? after : -1;
}

/** Project summary: phase segments, gate marks, milestones, the public run (exhibitions) or opening milestone. */
function GalleryLane({ p, scale, today, onSelect, selection, showPhases, hideMsLabels }: { p: Programme; scale: Scale; today: ISODay; onSelect(s: Selection, anchor?: HTMLElement | null): void; selection: Selection; showPhases: boolean; hideMsLabels?: boolean }) {
  const pr = p.project;
  const permanent = pr.type === ProjectType.Permanent;
  const unconfirmed = pr.status === RecordStatus.Unconfirmed;
  const hasClose = !!(pr.opening && pr.closing && pr.closing >= pr.opening);
  const runEndDay = pr.opening && !permanent ? runEnd(pr.opening, pr.closing) : undefined;
  const laneMilestones = showPhases
    ? p.phases
        .flatMap((pl) => pl.milestones.filter((m) => m.forecast).map((m) => ({ ...m, pl, x: scale.x(m.forecast!) })))
        .sort((a, b) => a.x - b.x)
    : [];
  const laneMsLabels = !hideMsLabels && laneMilestones.length
    ? milestoneLabels(laneMilestones.map((m) => ({ x: m.x, name: m.milestone.name, date: fmtDay(m.forecast!, true) })))
    : [];
  // Keep lane milestone labels from colliding with the current gate's status+date label in the same above-lane band.
  const cg = p.currentGate;
  const cgDay = cg?.gate ? gateMarkDay(cg) : undefined;
  if (cg && cgDay && laneMsLabels.length) {
    const a = cg.assessment;
    const detail = !a || a.state === "passed" ? "" : a.open ? GATE_STATE_LABEL[a.state] : a.total ? `${a.met + a.waived}/${a.total}` : `${a.readiness}%`;
    const dateStr = fmtDay(cgDay, true);
    const gateText = `${detail}${detail && dateStr ? " · " : ""}${dateStr}`;
    const gx = scale.x(cgDay);
    const gateL = gx - 6;
    const gateR = gx + 12 + gateText.length * 6.5 + 12;
    for (let i = 0; i < laneMsLabels.length; i++) {
      const lbl = laneMsLabels[i];
      if (!lbl.name) continue;
      const mx = laneMilestones[i].x;
      const w = (lbl.name.length + (lbl.date ? 3 + lbl.date.length : 0)) * 6.5 + 14;
      const msL = lbl.align === "end" ? mx - w + 7 : mx - 7;
      const msR = lbl.align === "end" ? mx + 7 : mx + w - 7;
      if (msL <= gateR && msR >= gateL) laneMsLabels[i] = { ...lbl, name: "" };
    }
  }
  return (
    <div className="gp-lane">
      {showPhases && p.phases.map((pl) => pl.forecastStart && barEnd(pl) && (
        <span key={pl.phase.id} className={"gp-seg " + segClass(pl) + " " + phaseHue(pl)} data-glide={"sg:" + pl.phase.id}
          style={{ left: scale.x(pl.forecastStart), width: Math.max(3, scale.x(barEnd(pl)!) - scale.x(pl.forecastStart)) }}
          title={`${pl.phase.name} · ${fmtRange(pl.forecastStart, barEnd(pl)!)}${pl.slip > 0 ? " · running late" : ""}${pl.locked ? " · locked" : ""}`} />
      ))}
      {/* The type decides: an exhibition runs (missing closing -> the provisional year via runEnd); a permanent never. */}
      {pr.opening && runEndDay && (
        <span className={"gp-seg gp-seg-run" + (hasClose ? "" : " is-open")} data-glide={"sr:" + pr.id}
          style={{ left: scale.x(pr.opening), width: Math.max(3, scale.x(runEndDay) - scale.x(pr.opening)) }}
          title={`${pr.name} · ${unconfirmed ? "TBC – TBC" : hasClose ? `Open ${fmtRange(pr.opening, pr.closing)}` : `Opens ${fmtDay(pr.opening)}`}`}>
          <span className="gp-seg-name">
            {pr.name}
            {!showPhases && (
              <span className="gp-seg-dates">
                {" · "}
                {unconfirmed ? "TBC – TBC" : hasClose ? fmtRange(pr.opening, pr.closing) : `Opens ${fmtDay(pr.opening, true)}`}
              </span>
            )}
          </span>
        </span>
      )}
      {showPhases && p.phases.filter(isHeld).map((pl) => <Overrun key={"o" + pl.phase.id} pl={pl} scale={scale} on="lane" />)}
      {showPhases && laneMilestones.map(({ milestone: m, forecast, done, pl, x }, i) => (
        <Fragment key={"lms:" + m.id}>
          {laneMsLabels[i]?.name && (
            <span className={"gp-mslabel gp-lane-mslabel is-" + laneMsLabels[i].align + (done ? " is-done" : "")} style={{ left: x }} aria-hidden="true">
              <span className="gp-mslabel-text">
                <b>{laneMsLabels[i].name}</b>
                {laneMsLabels[i].date && <> · {laneMsLabels[i].date}</>}
              </span>
            </span>
          )}
          <Tooltip content={`${m.name}${m.assignee ? ` · ${m.assignee}` : ""} · ${fmtDay(forecast!, true)}${done ? " · done" : ""}`} relationship="label">
            <button className={"gp-msmark gp-lane-msmark" + (done ? " is-done" : "") + (pr.opening && runEndDay && forecast! >= pr.opening && forecast! <= runEndDay ? " is-on-run" : "")} style={{ left: x }}
              onClick={(e) => onSelect(pl.gate ? { type: "gate", id: pl.gate.id } : { type: "phase", id: pl.phase.id }, e.currentTarget)} />
          </Tooltip>
        </Fragment>
      ))}
      {showPhases && p.phases.map((pl) => {
        const gd = pl.gate ? gateMarkDay(pl) : undefined;
        if (!pl.gate || !gd) return null;
        const onRun = !!(pr.opening && runEndDay && gd >= pr.opening && gd <= runEndDay);
        return (
          <GateButton key={pl.gate.id} pl={pl} today={today} x={scale.x(gd)} size={14} onSelect={onSelect}
            selected={selection?.type === "gate" && selection.id === pl.gate.id} showLabel={pl === p.currentGate} nameless
            onRun={onRun} date={fmtDay(gd, true)} />
        );
      })}
      {pr.opening && (
        <button className="gp-mile" data-glide={"lo:" + pr.id} style={{ left: scale.x(pr.opening) }} onClick={(e) => onSelect({ type: "project", id: pr.id }, e.currentTarget)}
          title={`Opens ${fmtDay(pr.opening)}`}
          aria-label={`${pr.name} opens ${fmtDay(pr.opening)}`} />
      )}
      {!showPhases && permanent && pr.opening && (
        <span className="gp-mile-label" style={{ left: scale.x(pr.opening) }} aria-hidden="true">
          {pr.name} · {unconfirmed ? "TBC" : fmtDay(pr.opening, true)}
        </span>
      )}
      {pr.closing && !permanent && pr.closing >= pr.opening! && (
        <button className="gp-mile is-close" data-glide={"lc:" + pr.id} style={{ left: scale.x(pr.closing) }} onClick={(e) => onSelect({ type: "project", id: pr.id }, e.currentTarget)}
          title={`Closes ${fmtDay(pr.closing)}`} aria-label={`Last public day ${fmtDay(pr.closing)}`} />
      )}
    </div>
  );
}

/**
 * An empty stretch of a row to draw a phase on, Gantt-style: press and drag across the days it should take, or
 * click to place it at its usual duration from that day. Escape cancels a drag. The rules decide whether it fits.
 */
function DrawSurface({ scale, onDraw }: { scale: Scale; onDraw(start: ISODay, end?: ISODay): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [band, setBand] = useState<{ a: ISODay; b: ISODay }>();
  const dayAt = (clientX: number): ISODay => {
    const left = ref.current?.getBoundingClientRect().left ?? 0;
    return addDays(scale.start, Math.max(0, Math.floor((clientX - left) / scale.pxPerDay)));
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX, a = dayAt(e.clientX);
    let moved = false, b = a;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      moved = true;
      b = dayAt(ev.clientX);
      setBand({ a, b });
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("gp-drawing");
      setBand(undefined);
      if (!commit) return;
      if (moved) onDraw(a < b ? a : b, a < b ? b : a);
      else onDraw(a);
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); finish(false); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key, true);
    document.body.classList.add("gp-drawing");
  };
  const lo = band ? (band.a < band.b ? band.a : band.b) : undefined, hi = band ? (band.a < band.b ? band.b : band.a) : undefined;
  return (
    <div ref={ref} className="gp-draw" onPointerDown={down} aria-hidden="true">
      {lo && hi && (
        <span className="gp-draw-band" style={{ left: scale.x(lo), width: Math.max(4, scale.x(addDays(hi, 1)) - scale.x(lo)) }}>
          <span>{fmtRange(lo, hi)}</span>
        </span>
      )}
    </div>
  );
}

/** A phase's colour is its type, so the kind of work reads at a glance; its state (done, locked, late) is the
 *  treatment of that colour (segClass). Idea development, Deinstall and untyped phases stay a neutral warm grey. */
const PHASE_HUE: Record<number, string> = {
  [PhaseType.ContentDevelopment]: "gp-hue-content", [PhaseType.DesignDevelopment]: "gp-hue-design", [PhaseType.Implementation]: "gp-hue-build"
};
export const phaseHue = (pl: PhasePlan) => PHASE_HUE[pl.phase.type ?? 0] ?? "gp-hue-other";

/** A phase's tone everywhere it is drawn (the chart's bar, the phase modal's band): done, locked, late or current. */
export const segClass = (pl: PhasePlan) =>
  pl.assessment?.open ? "is-done" : pl.locked ? "is-locked" : pl.slip > 0 || pl.phase.status === RecordStatus.AtRisk ? "is-late" : "is-active";

function PhaseBar({ pl, programme, prev, afterGroup, scale, today, onSelect, selection, linkAcrossRun, hideMsLabels }: {
  pl: PhasePlan; programme: Programme; prev?: PhasePlan; afterGroup?: boolean; scale: Scale; today: ISODay; onSelect(s: Selection, anchor?: HTMLElement | null): void; selection: Selection; linkAcrossRun?: boolean; hideMsLabels?: boolean;
}) {
  const api = useDragApi();
  const shift = useShift(api, ["ph:" + pl.phase.id, pl.gate ? "gate:" + pl.gate.id : "", ...pl.milestones.map((m) => "ms:" + m.milestone.id)]);
  const end = barEnd(pl);
  if (!pl.forecastStart || !end) {
    // An undated phase is drawn like a missing one: drag its dates, or click for its usual duration.
    if (!api || (pl.gate && pl.assessment?.open)) return null;
    const ph = pl.phase;
    return <DrawSurface scale={scale} onDraw={(a, b) => {
      const s0 = rollForward(a);
      const e0 = b ? (b < s0 ? s0 : b) : addWorkdays(s0, (DEFAULT_WORKDAYS[ph.type ?? 0] ?? 20) - 1);
      api.edit.phase(pl, programme, s0, e0);
    }} />;
  }
  const ph = pl.phase;
  // A phase whose gate has passed is history: its dates are the record. Undated phases are set in the phase's modal.
  const movable = !!api && !!ph.start && !!ph.end && !(pl.gate && pl.assessment?.open);
  const dragId = "ph:" + ph.id;
  const gateId = pl.gate ? "gate:" + pl.gate.id : "";
  const { dl, dr: phaseDr } = shift(dragId);
  const gateDrag = shift(gateId);
  // Gate and phase end are tied together: dragging the gate moves the phase's end, and dragging the phase's end moves the gate.
  const dr = phaseDr + (pl.gate ? gateDrag.dl : 0);
  const x1 = scale.x(pl.forecastStart) + dl, x2 = scale.x(end) + dr;
  const phaseSpec = (mode: DragMode): DragSpec => ({
    id: dragId, projectId: programme.project.id, hasOpening: !!programme.project.opening, mode,
    label: (d) => `${ph.name} · ${shiftLabel(ph.start!, ph.end!, mode, d)}`,
    preview: (d) => api?.edit.previewPhase?.(pl, programme, mode === "end" ? ph.start! : addDays(ph.start!, d), mode === "start" ? ph.end! : addDays(ph.end!, d)),
    commit: (d) => api!.edit.phase(pl, programme, mode === "end" ? ph.start! : addDays(ph.start!, d), mode === "start" ? ph.end! : addDays(ph.end!, d))
  });
  const gateShift = pl.gate ? (phaseDr || gateDrag.dl) : 0;
  const gateMovable = !!api && !!pl.gate && !pl.assessment?.open && !!(pl.gate.due ?? ph.end);
  // The label's date is where the mark sits: the committed day, plus whatever the drag in flight has moved it to.
  const markDay = gateMarkDay(pl);
  const gateDate = markDay ? fmtDay(addDays(markDay, Math.round(gateShift / scale.pxPerDay)), true) : undefined;
  const px1 = pl.phase.start ? scale.x(pl.phase.start) : x1, px2 = pl.phase.end ? scale.x(pl.phase.end) : x2;
  const prevGateX = prev?.gateForecast ? scale.x(prev.gateForecast) : undefined;
  const bx = pl.phase.baselineEnd ? scale.x(pl.phase.baselineEnd) : undefined;
  const bsx = pl.phase.baselineStart ? scale.x(pl.phase.baselineStart) : px1;
  const label = `${pl.phase.name}${pl.slip > 0 ? " · running late" : ""}`;
  // Milestones on the bar, left to right, each with a little label that fits before the next one.
  const msMarks = pl.milestones.filter((m) => m.forecast)
    .map((m) => ({ ...m, x: scale.x(m.forecast!) + shift("ms:" + m.milestone.id).dl }))
    .sort((a, b) => a.x - b.x);
  const msLabels = !hideMsLabels
    ? milestoneLabels(msMarks.map((m) => ({ x: m.x, name: m.milestone.name, date: fmtDay(m.forecast!, true) })))
    : msMarks.map(() => ({ name: "", date: "", align: "start" as const }));
  return (
    <>
      {prevGateX !== undefined && x1 > prevGateX && !linkAcrossRun && (
        <span className={"gp-link" + (pl.locked ? " is-locked" : "") + (afterGroup ? " is-after-group" : "")} data-glide={"lk:" + ph.id} style={{ left: prevGateX, width: x1 - prevGateX }} aria-hidden="true" />
      )}
      {pl.slip > 0 && <span className="gp-ghost" data-glide={"gh:" + ph.id} style={{ left: px1, width: Math.max(4, px2 - px1) }} aria-hidden="true" />}
      {bx !== undefined && <span className="gp-baseline" data-glide={"bl:" + ph.id} style={{ left: bsx, width: Math.max(2, bx - bsx) }} aria-hidden="true" />}
      <button className={"gp-phasebar " + segClass(pl) + " " + phaseHue(pl) + (movable ? " is-draggable" : "")} data-glide={dragId} style={{ left: x1, width: Math.max(6, x2 - x1) }}
        onClick={(e) => onSelect({ type: "phase", id: pl.phase.id }, e.currentTarget)}
        onKeyDown={api && ph.start && ph.end ? (e) => {
          const step = timelineKeyStep(e);
          if (!step) return;
          e.preventDefault();
          e.stopPropagation();
          const next = stepWorkdayRange(ph.start!, ph.end!, step, api.nonWorking);
          const pv = api.edit.previewPhase?.(pl, programme, next.start, next.end);
          api.edit.phase(pl, programme, next.start, next.end);
          api.announce(formatLiveOutcome(`${ph.name} moved to ${fmtRange(next.start, next.end)}`, pv, !!programme.project.opening));
        } : undefined}
        onPointerDown={movable ? (e) => api!.begin(e, phaseSpec("move")) : undefined}
        aria-label={`${pl.phase.name}, ${fmtRange(pl.forecastStart, end)}${pl.locked ? ", locked until " + gateTitle(pl.waitsOn) + " passes" : ""}${pl.slip ? ", running late" : ""}`}>
        {pl.locked && <LockClosed12Regular />}
        {movable && <Grips api={api!} spec={phaseSpec} />}
      </button>
      {msMarks.map(({ milestone: m, forecast, done, x }, i) => {
        const msId = "ms:" + m.id;
        const can = !!api && !!m.date;
        return (
          <Fragment key={m.id}>
          {msLabels[i].name && (
            <span className={"gp-mslabel is-" + msLabels[i].align + (done ? " is-done" : "")} data-glide={"msl:" + m.id} style={{ left: x }} aria-hidden="true">
              <span className="gp-mslabel-text">
                <b>{msLabels[i].name}</b>
                {msLabels[i].date && <> · {msLabels[i].date}</>}
              </span>
            </span>
          )}
          <Tooltip key={m.id} content={`${m.name}${m.assignee ? ` · ${m.assignee}` : ""} · ${fmtDay(forecast!, true)}${done ? " · done" : ""}`} relationship="label">
            <button className={"gp-msmark" + (done ? " is-done" : "") + (can ? " is-draggable" : "")} data-glide={msId} style={{ left: x }}
              onClick={(e) => onSelect(pl.gate ? { type: "gate", id: pl.gate.id } : { type: "phase", id: pl.phase.id }, e.currentTarget)}
              onKeyDown={can ? (e) => {
                const step = timelineKeyStep(e);
                if (!step || step.mode !== "move") return;
                e.preventDefault();
                e.stopPropagation();
                const next = addWorkdays(m.date!, step.workdays);
                api!.edit.milestone(pl, m, next);
                api!.announce(`${m.name} moved to ${fmtDay(next)}`);
              } : undefined}
              onPointerDown={can ? (e) => api!.begin(e, {
                id: msId, mode: "move", label: (d) => `${m.name} · ${fmtDay(addDays(m.date!, d))}`,
                commit: (d) => api!.edit.milestone(pl, m, addDays(m.date!, d))
              }) : undefined} />
          </Tooltip>
          </Fragment>
        );
      })}
      <span className={"gp-barlabel" + (pl.slip > 0 ? " is-late" : "")} data-glide={"lb:" + ph.id} style={{ left: x2 + (pl.gate ? 18 : 6) }}>
        {pl.gate ? null : label}
      </span>
      {isHeld(pl) && <Overrun pl={pl} scale={scale} on="bar" />}
      {pl.gate && gateMarkDay(pl) && (
        <GateButton pl={pl} today={today} x={scale.x(gateMarkDay(pl)!) + gateShift} size={18} onSelect={onSelect}
          selected={selection?.type === "gate" && selection.id === pl.gate.id} showLabel date={gateDate} extra={gateAssignees(pl)}
          onKeyDown={api && (pl.gate.due ?? ph.end) ? (e) => {
            const step = timelineKeyStep(e);
            if (!step || step.mode !== "move") return;
            e.preventDefault();
            e.stopPropagation();
            const base = pl.gate!.due ?? ph.end!;
            const next = addWorkdays(base, step.workdays);
            const pv = api.edit.previewGate?.(pl, programme, next);
            api.edit.gate(pl, programme, next);
            api.announce(formatLiveOutcome(`${gateTitle(pl.gate!)} moved to ${fmtDay(next)}`, pv, !!programme.project.opening));
          } : undefined}
          onPointerDown={gateMovable ? (e) => {
            const base = pl.gate!.due ?? ph.end!;
            api!.begin(e, {
              id: gateId, projectId: programme.project.id, hasOpening: !!programme.project.opening, mode: "move",
              label: (d) => `${gateTitle(pl.gate!)} · ${fmtDay(addDays(base, d))}`,
              preview: (d) => api!.edit.previewGate?.(pl, programme, addDays(base, d)),
              commit: (d) => api!.edit.gate(pl, programme, addDays(base, d))
            });
          } : undefined} />
      )}
    </>
  );
}

/** Open requirement assignees for a gate, shown inline on the Gantt chart. */
function gateAssignees(pl: PhasePlan): string | undefined {
  const names = [...new Set((pl.assessment?.blockers ?? []).map((b) => b.assignee).filter((x): x is string => !!x))];
  if (!names.length) return undefined;
  return names.length <= 2 ? names.join(", ") : `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

/** A held or overdue gate: drawn on the day it was due, with the phase held open to today. */
const isHeld = (pl: PhasePlan) => !!pl.gate && !!pl.gateForecast && gateMarkDay(pl) !== pl.gateForecast;
/** Where the phase bar ends: with the work, not with a hold that keeps its gate open. */
const barEnd = (pl: PhasePlan) => (isHeld(pl) ? pl.workEnd ?? pl.forecastEnd : pl.forecastEnd);

/** The red line from a held gate's due day to today: how long the decision has been outstanding. */
/** Its height follows the summary lane or the phase bar it runs along (.gp-overrun.is-lane / .is-bar in styles.css). */
function Overrun({ pl, scale, on }: { pl: PhasePlan; scale: Scale; on: "lane" | "bar" }) {
  const from = scale.x(gateMarkDay(pl)!), to = scale.x(pl.gateForecast!);
  if (to <= from) return null;
  return <span className={"gp-overrun is-" + on} data-glide={"ov:" + on + pl.phase.id} style={{ left: from, width: to - from }} aria-hidden="true" />;
}

const TONE_PILL = { success: "is-ok", warning: "is-warn", danger: "is-bad", info: "is-info", neutral: "is-neutral" } as const;

/** What hovering (or focusing) a gate shows: its status and date, its requirements with who has each, the last
 *  decision. Read-only; a click opens the gate panel. */
function GateCard({ pl, today }: { pl: PhasePlan; today: ISODay }) {
  const g = pl.gate!;
  const a = pl.assessment!;
  const label = gateTitle(g);
  const t = gateTiming(pl, today)!;
  const { lines, more } = gateCardLines(a);
  const who = a.latest?.by;
  return (
    <div className="gp-gatecard">
      <div className="gp-gc-head">
        <GateMark state={a.state} readiness={a.readiness} size={14} locked={pl.locked} />
        <b>{label}</b>
        <span className={"gp-pill " + TONE_PILL[a.tone]}>{GATE_STATE_LABEL[a.state]}</span>
      </div>
      <div className="gp-gc-meta">
        <span>
          {t.dateLabel} {t.date ? fmtDay(t.date) : "undated"}
          {!a.open && t.date ? ` · ${t.phrase}` : ""}
          {who ? ` · ${who}` : ""}
        </span>
      </div>
      {t.note && <div className="gp-gc-muted">{t.note[0].toUpperCase() + t.note.slice(1)}.</div>}
      {a.total ? (
        <>
          <div className="gp-gc-count">
            <span>{a.met + a.waived} of {a.total} complete</span>
            <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} />
          </div>
          <ul className="gp-gc-list">
            {lines.map((c) => {
              const st = c.status ?? CriterionStatus.Pending;
              const isMet = st === CriterionStatus.Met || st === CriterionStatus.Waived;
              const isBad = st === CriterionStatus.NotMet;
              return (
                <li key={c.id} className={isMet ? "is-done" : isBad ? "is-bad" : undefined}>
                  <span className="gp-gc-glyph" aria-hidden="true">{isMet ? "✓" : isBad ? "!" : "○"}</span>
                  <span className="gp-gc-name">{c.name}</span>
                  {c.assignee && <span className="gp-gc-who">{c.assignee}</span>}
                </li>
              );
            })}
          </ul>
          {more > 0 && <div className="gp-gc-muted">+{more} more</div>}
        </>
      ) : <div className="gp-gc-muted">No requirements yet.</div>}
    </div>
  );
}

/** A gate mark's accessible name: what its hover card leads with (name, state, when, requirements). */
function gateButtonName(pl: PhasePlan, today: ISODay): string {
  const a = pl.assessment!;
  const t = gateTiming(pl, today);
  return [`${gateTitle(pl.gate!)}: ${GATE_STATE_LABEL[a.state]}`, t?.date ? `${t.dateLabel.toLowerCase()} ${fmtDay(t.date)}` : undefined,
    a.total ? `${a.met + a.waived} of ${a.total} requirements complete` : undefined,
    pl.locked ? `waits on ${gateTitle(pl.waitsOn)}` : undefined].filter(Boolean).join(", ");
}

function GateButton({ pl, today, x, size, onSelect, selected, showLabel, nameless, onRun, extra, date, onPointerDown, onKeyDown }: {
  pl: PhasePlan; today: ISODay; x: number; size: number; onSelect(s: Selection, anchor?: HTMLElement | null): void; selected: boolean; showLabel?: boolean; extra?: string;
  /** The day the mark sits on, shown beside the label the way milestone labels carry their date. */
  date?: string;
  /** A collapsed project row: the status alone, no name (the expanded rows carry it). */
  nameless?: boolean;
  /** True when the gate falls inside the public run bar, nudging it to the bar's bottom edge so the title stays legible. */
  onRun?: boolean;
  onPointerDown?: (e: React.PointerEvent) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  const g = pl.gate!;
  const a = pl.assessment!;
  const label = gateTitle(g);
  // A passed gate's green check says it; the word stays for the states that need reading (hold, conditions, sent back).
  const detail = a.state === "passed" ? "" : a.open ? GATE_STATE_LABEL[a.state] : a.total ? `${a.met + a.waived}/${a.total}` : `${a.readiness}%`;
  return (
    <>
      {/* The card mounts only while shown (dozens of gates stay cheap); the button's name says what it says. */}
      <Tooltip content={{ className: "gp-gatetip", children: <GateCard pl={pl} today={today} /> }}
        relationship="inaccessible" withArrow>
        <button className={"gp-gatebtn is-" + a.state + (selected ? " is-selected" : "") + (onRun ? " is-on-run" : "") + (onPointerDown ? " is-draggable" : "")} data-glide={"gt:" + (nameless ? "lane:" : "") + g.id} style={{ left: x - size / 2 - 3, width: size + 6, height: size + 6 }}
          onPointerDown={onPointerDown}
          onKeyDown={onKeyDown}
          onClick={(e) => { e.stopPropagation(); onSelect({ type: "gate", id: g.id }, e.currentTarget); }} aria-label={gateButtonName(pl, today)}>
          <GateMark state={a.state} readiness={a.readiness} size={size} locked={pl.locked} />
        </button>
      </Tooltip>
      {showLabel && (!nameless || detail || extra) && (
        <span className={"gp-gatelabel is-" + a.state} data-glide={"gl:" + (nameless ? "lane:" : "") + g.id} style={{ left: x + size / 2 + 5 }}>
          {!nameless && <><b>{label}</b> </>}{detail}{date && <> · {date}</>}{extra && <em> {extra}</em>}
        </span>
      )}
    </>
  );
}
