/** Hash routes, so the Power Apps player's own URL is never touched.
 *
 *  Three screens as header tabs (Roadmap | Portfolio | Settings), with records opening over them: a project as a
 *  full-page workspace with breadcrumbs, gates, phases, galleries and peeks in the right-side inspector drawer:
 *    #/                    roadmap            #/portfolio            portfolio rollups
 *    #/settings            admin workspace    #/portfolio/assignments  everyone's assignments
 *    …?project=<id>[&tab=plan|raid|spending|team]   a project, open over whichever screen you were on
 *    …?gate=<id> · ?phase=<id> · ?gallery=<id>       a gate, phase or gallery, likewise
 *    …?peek=<id>[&focus=raid|spending]               a project peek, likewise
 *  Older links still work: #/project/<id>[/tab] opens the project over the roadmap; #/setup opens Settings.
 *  Filters (shared by the roadmap and the portfolio) ride along as f.site / f.gallery / f.project. */
import { useCallback, useEffect, useState } from "react";

export interface RouteFilter { site?: string; gallery?: string; project?: string; mine?: boolean; attention?: boolean }
const FILTER_KEYS = ["site", "gallery", "project"] as const;

export type ProjectTab = "overview" | "plan" | "raid" | "spending" | "team";
const TABS: ProjectTab[] = ["plan", "raid", "spending", "team"];
export type PeekFocus = "spending" | "raid";
export type PortfolioTab = "overview" | "assignments";
export type AssignmentsView = "needs-approval" | "raid-alerts";
const ASSIGNMENTS_VIEWS: AssignmentsView[] = ["needs-approval", "raid-alerts"];

/** A record open in the modal. A project remembers which of its tabs is showing. */
export type Open =
  | { type: "project"; id: string; tab?: ProjectTab; /** A RAID item or spending request to open on that tab. */ item?: string }
  | { type: "project-peek"; id: string; focus?: PeekFocus }
  | { type: "gate" | "phase" | "gallery"; id: string };

export type Route =
  | { view: "roadmap"; work?: boolean; select?: Open; filter?: RouteFilter }
  | { view: "portfolio"; tab?: PortfolioTab; assignView?: AssignmentsView; mine?: boolean; select?: Open; filter?: RouteFilter }
  | { view: "settings" };

export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean).map(safeDecode);
  if (parts[0] === "settings" || parts[0] === "setup") return { view: "settings" };
  const filter = parseFilter(query);
  if (parts[0] === "project" && parts[1]) {
    const tab = TABS.find((t) => t === parts[2]);
    const r: Route = { view: "roadmap", select: tab ? { type: "project", id: parts[1], tab } : { type: "project", id: parts[1] } };
    if (filter) r.filter = filter;
    return r;
  }
  const select = parseOpen(query);
  if (parts[0] === "portfolio") {
    const r: Route = { view: "portfolio" };
    if (parts[1] === "assignments") {
      r.tab = "assignments";
      const q = new URLSearchParams(query);
      const view = q.get("view");
      if (ASSIGNMENTS_VIEWS.includes(view as AssignmentsView)) r.assignView = view as AssignmentsView;
      if (q.get("mine") === "1") r.mine = true;
    }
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
  if (r.view === "settings") return "#/settings";
  const q = filterQuery(r.filter);
  if (r.view === "roadmap" && r.work) q.set("work", "1");
  if (r.view === "portfolio" && r.tab === "assignments") {
    if (r.assignView) q.set("view", r.assignView);
    if (r.mine) q.set("mine", "1");
  }
  if (r.select) {
    if (r.select.type === "project-peek") {
      q.set("peek", r.select.id);
      if (r.select.focus) q.set("focus", r.select.focus);
    } else {
      q.set(r.select.type, r.select.id);
      if (r.select.type === "project" && r.select.tab && r.select.tab !== "overview") q.set("tab", r.select.tab);
      if (r.select.type === "project" && r.select.item) q.set("item", r.select.item);
    }
  }
  const qs = q.toString();
  const path = r.view === "portfolio" ? (r.tab === "assignments" ? "#/portfolio/assignments" : "#/portfolio") : "#/";
  return qs ? `${path}?${qs}` : path;
}

function parseOpen(query: string): Open | undefined {
  const q = new URLSearchParams(query);
  const project = q.get("project");
  if (project) {
    const tab = TABS.find((t) => t === q.get("tab"));
    const item = q.get("item") ?? undefined;
    return tab ? { type: "project", id: project, tab, ...(item ? { item } : {}) } : { type: "project", id: project };
  }
  const peek = q.get("peek");
  if (peek) {
    const focus = q.get("focus");
    return focus === "spending" || focus === "raid" ? { type: "project-peek", id: peek, focus } : { type: "project-peek", id: peek };
  }
  for (const type of ["gate", "phase", "gallery"] as const) {
    const id = q.get(type);
    if (id) return { type, id };
  }
  return undefined;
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

/** The same place with a different record open (or none): the screen behind the modal never changes. */
export function withOpen(r: Route, select: Open | undefined): Route {
  if (r.view === "settings") return select ? { view: "roadmap", select } : r;
  const { select: _old, ...rest } = r;
  return select ? { ...rest, select } : rest;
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
  if (select) return { view: "roadmap", ...(work ? { work: true } : {}), select };
  if (work) return { view: "roadmap", work: true };
  if (view === "assignments") return { view: "portfolio", tab: "assignments" };
  if (ASSIGNMENTS_VIEWS.includes(view as AssignmentsView)) return { view: "portfolio", tab: "assignments", assignView: view as AssignmentsView };
  if (view === "portfolio") return { view: "portfolio" };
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
