import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

/**
 * The roadmap's one motion idea: when dates change, marks glide from where they were to where they now sit, so a
 * slip reads as a push (later phases ripple forward in order) rather than a jump. Rows that move (a project opened
 * or closed, a filter) slide to their new place; rows that appear unfold with a short fade.
 *
 * FLIP over the chart: after every render, each `[data-glide]` mark's inline left/width and each `[data-glide-row]`
 * row's offsetTop are compared with the last pass. Inline styles and offsetTop ignore running animations, so reading
 * them never forces a layout we didn't need, and an interrupted glide picks up from where it visibly is.
 * Reduced motion: no movement; what changed takes a short opacity step so the edit still reads as done.
 */

const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
/** Opacity on the expo curve is done in a blink; a gentler ease-out lets a fade last as long as it says. */
const FADE_EASE = "cubic-bezier(0.33, 1, 0.68, 1)";
const GLIDE_MS = 380, ROW_MS = 260, FADE_MS = 180, CALM_MS = 280;
/** Later rows start a beat after earlier ones (the cascade runs downwards), within a cap. */
const STAGGER_MS = 30, STAGGER_CAP_MS = 150;
/** Past these, a change is a reshuffle (a filter, a reload), not an edit: it lands without ceremony. */
const MAX_MARKS = 240, MAX_ROWS = 60;
const ID = "gp-glide";
/** Below this a move is day rounding, not a change worth showing. */
const MIN_PX = 1.5;

interface Mark { x: number; w?: number }
interface Snap { key: string; marks: Map<string, Mark>; rows: Map<string, number> }

const px = (v: string) => (v ? parseFloat(v) : NaN);
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function take(root: HTMLElement, key: string): Snap {
  const marks = new Map<string, Mark>(), rows = new Map<string, number>();
  root.querySelectorAll<HTMLElement>("[data-glide-row]").forEach((r) => rows.set(r.dataset.glideRow!, r.offsetTop));
  root.querySelectorAll<HTMLElement>("[data-glide]").forEach((el) => {
    const x = px(el.style.left);
    if (Number.isFinite(x)) marks.set(el.dataset.glide!, { x, w: Number.isFinite(px(el.style.width)) ? px(el.style.width) : undefined });
  });
  return { key, marks, rows };
}

/** The glide running on an element, read where it visibly is now, then stopped. */
function interrupt(el: HTMLElement): { dx: number; dy: number; w?: number } | undefined {
  const a = el.getAnimations?.().find((x) => x.id === ID);
  if (!a) return undefined;
  const cs = getComputedStyle(el);
  const [tx, ty] = (cs.translate === "none" ? "0 0" : cs.translate).split(" ").map((v) => parseFloat(v) || 0);
  const w = parseFloat(cs.width);
  a.cancel();
  return { dx: tx, dy: ty ?? 0, w: Number.isFinite(w) ? w : undefined };
}

/**
 * `key` names the chart's geometry (zoom, origin, row density): when it changes, everything moved because the
 * ruler did, so nothing glides. Returns `snapshot` (record where things are now: call just before an edit the
 * chart's own render can't see, like the end of a drag) and `run` (glide whatever moved since).
 */
export function useGlide(rootRef: React.RefObject<HTMLElement | null>, key: string) {
  const last = useRef<Snap | undefined>(undefined);
  const keyRef = useRef(key);
  keyRef.current = key;

  const snapshot = useCallback(() => {
    const root = rootRef.current;
    if (root) last.current = take(root, keyRef.current);
  }, [rootRef]);

  const run = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const prev = last.current;
    const next = take(root, keyRef.current);
    last.current = next;
    if (!prev || prev.key !== next.key || typeof root.animate !== "function") return;
    if (reduced()) return;
    const calm = false;

    // Rows first: their order sets the cascade's beat.
    const rowEls = Array.from(root.querySelectorAll<HTMLElement>("[data-glide-row]"));
    const order = new Map<Element, number>(rowEls.map((r, i) => [r, i]));
    const moved = rowEls.filter((r) => { const p = prev.rows.get(r.dataset.glideRow!); return p !== undefined && p !== next.rows.get(r.dataset.glideRow!); });
    const fresh = rowEls.filter((r) => !prev.rows.has(r.dataset.glideRow!));
    if (moved.length <= MAX_ROWS && fresh.length <= MAX_ROWS) {
      for (const r of moved) {
        const was = interrupt(r);
        const dy = prev.rows.get(r.dataset.glideRow!)! + (was?.dy ?? 0) - next.rows.get(r.dataset.glideRow!)!;
        if (Math.abs(dy) < MIN_PX || calm) continue;
        // A sliding row rides above the rows it passes, whose frozen name cells would otherwise cover it.
        r.animate([{ translate: `0 ${dy}px`, zIndex: 6 }, { translate: "0 0", zIndex: 6 }], { id: ID, duration: ROW_MS, easing: EASE });
      }
      // New rows wait until the rows they displaced have mostly slid clear, so nothing passes over them mid-fade.
      const after = moved.length && !calm ? ROW_MS * 0.6 : 0;
      // The row's contents fade, not the row: the frozen name cell keeps its opaque ground over the scrolled chart.
      fresh.forEach((r, i) => {
        const delay = after + Math.min(i * STAGGER_MS / 2, STAGGER_CAP_MS);
        r.querySelectorAll<HTMLElement>(":scope > .gp-cell > *, :scope > .gp-chart").forEach((el) =>
          el.animate(calm ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, translate: "0 -6px" }, { opacity: 1, translate: "0 0" }],
            { id: ID, duration: FADE_MS, delay, easing: FADE_EASE, fill: "backwards" }));
      });
    }

    // Then the marks on the chart, each a beat behind the row above it.
    const freshRows = new Set(fresh);
    const marks = Array.from(root.querySelectorAll<HTMLElement>("[data-glide]"));
    const changed = marks.filter((el) => {
      const p = prev.marks.get(el.dataset.glide!), n = next.marks.get(el.dataset.glide!);
      return n && (!p || Math.abs(p.x - n.x) >= MIN_PX || (p.w !== undefined && n.w !== undefined && Math.abs(p.w - n.w) >= MIN_PX));
    });
    if (changed.length > MAX_MARKS) return;
    const rowOf = (el: HTMLElement) => el.closest("[data-glide-row]");
    const calmRows = new Set<HTMLElement>();
    const firstRow = Math.min(...changed.map((el) => order.get(rowOf(el)!) ?? 0));
    for (const el of changed) {
      const row = rowOf(el);
      if (row && freshRows.has(row as HTMLElement)) continue; // the row's own fade carries it
      const p = prev.marks.get(el.dataset.glide!), n = next.marks.get(el.dataset.glide!)!;
      if (!p) {
        // Newly drawn (a slip's ghost of the old dates, a gate mark): fade in where it belongs.
        el.animate([{ opacity: 0 }, { opacity: 1 }], { id: ID, duration: FADE_MS, delay: GLIDE_MS / 3, easing: FADE_EASE, fill: "backwards" });
        continue;
      }
      const was = interrupt(el);
      // Reduced motion dims the whole chart row once (below), so overlapping marks never composite into a new picture.
      if (calm) { if (row) calmRows.add(row as HTMLElement); continue; }
      const dx = p.x + (was?.dx ?? 0) - n.x;
      const w0 = was?.w ?? p.w;
      const resize = n.w !== undefined && w0 !== undefined && Math.abs(w0 - n.w) >= MIN_PX;
      if (Math.abs(dx) < MIN_PX && !resize) continue;
      const delay = Math.min(((order.get(row!) ?? firstRow) - firstRow) * STAGGER_MS, STAGGER_CAP_MS);
      el.animate([
        { translate: `${dx}px 0`, ...(resize ? { width: `${w0}px` } : {}) },
        { translate: "0 0", ...(resize ? { width: `${n.w}px` } : {}) }
      ], { id: ID, duration: GLIDE_MS, delay, easing: EASE, fill: "backwards" });
    }
    calmRows.forEach((r) => r.querySelectorAll<HTMLElement>(":scope > .gp-chart").forEach((c) =>
      c.animate([{ opacity: 0.35 }, { opacity: 1 }], { id: ID, duration: CALM_MS, easing: FADE_EASE })));
  }, [rootRef]);

  useLayoutEffect(run);
  return useMemo(() => ({ snapshot, run }), [snapshot, run]);
}
