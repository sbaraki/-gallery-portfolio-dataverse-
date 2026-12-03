/** Hash routes, so the Power Apps player's own URL is never touched.
 *
 *  Surface model:
 *  1. Top-level screens (header tabs): Roadmap (#/) | Portfolio (#/portfolio) | Team (#/team) | Log (#/log) | Settings (#/settings)
 *  2. Hybrid project model:
 *       - Quick triage in the right-side Inspector rail: ?project=<id>[&tab=overview|raid|spending]
 *       - Full-page ProjectWorkspace (Overview | Plan | Project log | Spending | Team): ?project=<id>&full=1[&tab=...] (or tab=plan|team)
 *  3. Right-side Inspector rail (docked on desktop, overlay drawer on narrow viewports):
 *       …?gate=<id> · ?phase=<id> · ?gallery=<id> · ?request=<id> · ?raid=<id> (layers cleanly over ProjectWorkspace too)
 *  Older links still work: #/portfolio/assignments resolves to Team; #/project/<id>[/tab] opens the project; #/setup opens Settings.
 *  Shared filters ride along as f.site / f.gallery / f.project / f.mine / f.attention. */
import { useCallback, useEffect, useState } from "react";
import type { AssignmentTarget } from "../domain/assignments.ts";

export interface RouteFilter { site?: string; gallery?: string; project?: string; mine?: boolean; attention?: boolean }
const FILTER_KEYS = ["site", "gallery", "project"] as const;

export type ProjectTab = "overview" | "plan" | "raid" | "spending" | "team";
const TABS: ProjectTab[] = ["plan", "raid", "spending", "team"];
export type PeekFocus = "spending" | "raid";

export type InspectorType = "gate" | "phase" | "gallery" | "request" | "raid";
const INSPECTOR_TYPES: InspectorType[] = ["gate", "phase", "gallery", "request", "raid"];
export type InspectorOpen = { type: InspectorType; id: string };

/** A record open over the active screen. A project opens in the quick right-rail inspector by default, or as a
 *  full-page workspace when `full` is true (or on Plan/Team tabs), and may also carry an inspector drawer layered
 *  over it (`inspect`), so inspecting a gate, phase, gallery, request or RAID item never exits the project. */
export type Open =
  | { type: "project"; id: string; tab?: ProjectTab; /** A RAID item or spending request to highlight/expand on that tab. */ item?: string; full?: boolean; inspect?: InspectorOpen }
  | InspectorOpen;

export type Route =
  | { view: "roadmap"; work?: boolean; select?: Open; filter?: RouteFilter }
  | { view: "portfolio"; select?: Open; filter?: RouteFilter }
  | { view: "team"; select?: Open; filter?: RouteFilter }
  | { view: "log"; select?: Open; filter?: RouteFilter }
  | { view: "settings"; select?: Open };

export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean).map(safeDecode);
  const select = parseOpen(query);
  if (parts[0] === "settings" || parts[0] === "setup") {
    return select ? { view: "settings", select } : { view: "settings" };
  }
  const filter = parseFilter(query);
  if (parts[0] === "project" && parts[1]) {
    const tab = TABS.find((t) => t === parts[2]);
    const inspect = parseInspector(new URLSearchParams(query));
    const proj: Open = {
      type: "project",
      id: parts[1],
      ...(tab ? { tab } : {}),
      ...(inspect ? { inspect } : {})
    };
    const r: Route = { view: "roadmap", select: proj };
    if (filter) r.filter = filter;
    return r;
  }
  if (parts[0] === "team" || (parts[0] === "portfolio" && parts[1] === "assignments")) {
    const r: Route = { view: "team" };
    if (filter) r.filter = filter;
    if (select) r.select = select;
    return r;
  }
  if (parts[0] === "portfolio") {
    const r: Route = { view: "portfolio" };
    if (filter) r.filter = filter;
    if (select) r.select = select;
    return r;
  }
  if (parts[0] === "log") {
    const r: Route = { view: "log" };
    if (filter) r.filter = filter;
    if (select) r.select = select;
    return r;
  }
  const r: Route = { view: "roadmap" };
  const q = new URLSearchParams(query);
  if (parts[0] === "my-work" || q.get("work") === "1") r.work = true;
  if (filter) r.filter = filter;
  if (select) r.select = select;
  return r;
}

export function formatRoute(r: Route): string {
  if (r.view === "settings") {
    const q = new URLSearchParams();
    appendOpen(q, r.select);
    const qs = q.toString();
    return qs ? `#/settings?${qs}` : "#/settings";
  }
  const q = filterQuery(r.filter);
  if (r.view === "roadmap" && r.work) q.set("work", "1");
  appendOpen(q, r.select);
  const qs = q.toString();
  const path = r.view === "portfolio" ? "#/portfolio" : r.view === "team" ? "#/team" : r.view === "log" ? "#/log" : "#/";
  return qs ? `${path}?${qs}` : path;
}

function appendOpen(q: URLSearchParams, select?: Open) {
  if (!select) return;
  if (select.type === "project") {
    q.set("project", select.id);
    if (select.tab && select.tab !== "overview") q.set("tab", select.tab);
    if (select.item) q.set("item", select.item);
    if (select.full) q.set("full", "1");
    if (select.inspect) q.set(select.inspect.type, select.inspect.id);
  } else {
    q.set(select.type, select.id);
  }
}

function parseInspector(q: URLSearchParams): InspectorOpen | undefined {
  for (const type of INSPECTOR_TYPES) {
    const id = q.get(type);
    if (id) return { type, id };
  }
  return undefined;
}

function parseOpen(query: string): Open | undefined {
  const q = new URLSearchParams(query);
  const inspect = parseInspector(q);
  const project = q.get("project");
  if (project) {
    const tab = TABS.find((t) => t === q.get("tab"));
    const item = q.get("item") ?? undefined;
    const full = q.get("full") === "1";
    return {
      type: "project",
      id: project,
      ...(tab ? { tab } : {}),
      ...(item ? { item } : {}),
      ...(full ? { full: true } : {}),
      ...(inspect ? { inspect } : {})
    };
  }
  // Legacy peek links from older emails resolve directly to the full-page project workspace.
  const peek = q.get("peek");
  if (peek) {
    const focus = q.get("focus");
    const tab = focus === "spending" || focus === "raid" ? focus : undefined;
    return { type: "project", id: peek, ...(tab ? { tab } : {}), ...(inspect ? { inspect } : {}) };
  }
  return inspect;
}

function parseFilter(query: string): RouteFilter | undefined {
  const q = new URLSearchParams(query);
  const f: RouteFilter = {};
  for (const k of FILTER_KEYS) { const v = q.get("f." + k); if (v) f[k] = v; }
  if (q.get("f.mine") === "1") f.mine = true;
  if (q.get("f.attention") === "1") f.attention = true;
  return Object.keys(f).length ? f : undefined;
}
function filterQuery(f?: RouteFilter): URLSearchParams {
  const q = new URLSearchParams();
  for (const k of FILTER_KEYS) if (f?.[k]) q.set("f." + k, f[k]!);
  if (f?.mine) q.set("f.mine", "1");
  if (f?.attention) q.set("f.attention", "1");
  return q;
}

function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** Extract the open project selection, if any. */
export const projectOfRoute = (r: Route) => (r.select?.type === "project" ? r.select : undefined);

/** Whether the open project should render as the full-page ProjectWorkspace (explicit `full`, or Plan/Team tabs). */
export const isFullProject = (r: Route): boolean => {
  const p = projectOfRoute(r);
  return !!p && (!!p.full || p.tab === "plan" || p.tab === "team");
};

/** Extract the open right-side inspector drawer target, whether standalone or layered over a project workspace. */
export const inspectorOfRoute = (r: Route): InspectorOpen | undefined =>
  r.select ? (r.select.type === "project" ? r.select.inspect : r.select) : undefined;

/** Map any assignment target to its right-side Inspector drawer target so clicking an assignment never hijacks the page. */
export function assignmentInspector(t: AssignmentTarget): InspectorOpen {
  if (t.type === "project") {
    return { type: t.tab === "raid" ? "raid" : "request", id: t.item };
  }
  return { type: t.type, id: t.id };
}

/** Open or replace a record without changing the underlying screen.
 *  - Opening an inspector target (`gate`, `phase`, `gallery`, `request`, `raid`) while a project is open layers the
 *    drawer on top of that project (`inspect`), so the project workspace stays mounted underneath.
 *  - Opening a project transitions cleanly to that project workspace (closing any open drawer).
 *  - Passing `undefined` clears any open project and inspector. */
export function withOpen(r: Route, select: Open | undefined): Route {
  const { select: prev, ...rest } = r;
  if (!select) return rest as Route;
  if (select.type !== "project" && prev?.type === "project") {
    return { ...rest, select: { ...prev, inspect: select } } as Route;
  }
  return { ...rest, select } as Route;
}

/** Close only the right-side inspector drawer, preserving any full-page project workspace behind it. */
export function withoutInspector(r: Route): Route {
  if (!r.select) return r;
  if (r.select.type === "project") {
    const { inspect: _i, ...proj } = r.select;
    return { ...r, select: proj };
  }
  const { select: _s, ...rest } = r;
  return rest as Route;
}

/** A deep link's query parameters (?gate=<id>, ?project=<id>&tab=raid&item=<id>, ?view=assignments) — the form
 *  the Power Apps player passes through from the app's play URL (canvas apps receive theirs this way), so a
 *  link from outside the app (an emailed assignment) can open the record's modal. Used when the hash carries no
 *  route of its own. */
export function routeFromQuery(query: string): Route | undefined {
  const clean = query.replace(/^\?/, "");
  const q = new URLSearchParams(clean);
  const select = parseOpen(clean);
  const view = q.get("view");
  const work = q.get("work") === "1" || view === "my-work";
  if (view === "portfolio") return { view: "portfolio" };
  if (view === "team") return { view: "team" };
  if (view === "log") return { view: "log" };
  if (select) return { view: "roadmap", ...(work ? { work: true } : {}), select };
  if (work) return { view: "roadmap", work: true };
  return undefined;
}

export function useRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState<Route>(() => {
    const fromHash = parseRoute(location.hash);
    // The hash is the app's own memory; a deep link from outside may arrive as query parameters instead.
    return fromHash.view === "roadmap" && !fromHash.select && !fromHash.work ? routeFromQuery(location.search) ?? fromHash : fromHash;
  });
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((r: Route) => {
    const h = formatRoute(r);
    const screenChanged = parseRoute(location.hash).view !== r.view;
    if (location.hash !== h) location.hash = h;
    else setRoute(r);
    // Opening or closing a record leaves the screen behind it where it was.
    if (screenChanged) window.scrollTo?.(0, 0);
  }, []);
  return [route, go];
}
