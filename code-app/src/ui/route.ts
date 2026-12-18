/** Hash routes, so the Power Apps player's own URL is never touched.
 *
 *  Surface model — the Roadmap is the app; everything opens over it:
 *  1. The Roadmap (#/) is the only screen. Settings is the header gear's admin dialog, not a route.
 *  2. Unified docked Project Sidebar (top horizontal tabs: Overview | Plan | Project log | Spending | Team):
 *       ?project=<id>[&tab=overview|plan|raid|spending|team][&item=<id>][&gate|phase|request|raid=<id>]
 *     Sub-records (gate, phase, request, raid) drill in-place inside the Project Sidebar (`inspect`).
 *  3. Compact right-side Inspector rail (docked on desktop, overlay drawer on narrow viewports) for standalone records:
 *       …?gate=<id> · ?phase=<id> · ?gallery=<id> · ?request=<id> · ?raid=<id>
 *  Unknown paths normalize back to #/, keeping any ?project / ?gate / ?work / f.* query params so
 *  emailed deep links still land on the record.
 *  #/project/<id>[/tab] and #/my-work open the Project Sidebar / My Work over the Roadmap.
 *  Filters ride along as f.site / f.gallery / f.project / f.mine / f.attention. */
import { useCallback, useEffect, useState } from "react";
import { FEATURES, type FeatureFlags } from "../config/features.ts";
import type { AssignmentTarget } from "../domain/assignments.ts";

export interface RouteFilter { site?: string; gallery?: string; project?: string; mine?: boolean; attention?: boolean }
const FILTER_KEYS = ["site", "gallery", "project"] as const;

export type ProjectTab = "overview" | "plan" | "components" | "raid" | "spending" | "team";
const TABS: ProjectTab[] = ["plan", "components", "raid", "spending", "team"];

export type InspectorType = "gate" | "phase" | "gallery" | "request" | "raid" | "workplan";
const INSPECTOR_TYPES: InspectorType[] = ["gate", "phase", "gallery", "request", "raid", "workplan"];

/** Copy-link buttons belong only on records someone can act on — scope, budget, and log items —
 *  not on schedule markers (phases, gates), galleries, or project headers. */
export function canCopyLink(type: InspectorType): boolean {
  return type === "workplan" || type === "request" || type === "raid";
}
export type InspectorOpen = { type: InspectorType; id: string; /** Optional child item to highlight (e.g. a checklist item inside a gate). */ item?: string };

/** A record open over the active screen. A project opens in the docked Project Sidebar and may carry a
 *  drilled-in sub-record (`inspect`), so inspecting a gate, phase, request or RAID item never exits the project
 *  or the active screen behind it. */
export type Open =
  | { type: "project"; id: string; tab?: ProjectTab; /** A RAID item or spending request to highlight/expand on that tab. */ item?: string; inspect?: InspectorOpen }
  | InspectorOpen;

/** The only view: the Roadmap. `work` opens the My Work rail; `select` opens a record in the rail/inspector. */
export type Route = { view: "roadmap"; work?: boolean; select?: Open; filter?: RouteFilter };

export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean).map(safeDecode);
  const select = parseOpen(query);
  const filter = parseFilter(query);
  const r: Route = { view: "roadmap" };
  const q = new URLSearchParams(query);
  if (parts[0] === "project" && parts[1]) {
    const tab = TABS.find((t) => t === parts[2]);
    const inspect = parseInspector(q);
    r.select = {
      type: "project",
      id: parts[1],
      ...(tab ? { tab } : {}),
      ...(inspect ? { inspect } : {})
    };
  } else {
    // #/my-work opens My Work; any other path resolves to the Roadmap.
    if (parts[0] === "my-work" || q.get("work") === "1") r.work = true;
    if (select) r.select = select;
  }
  if (filter) r.filter = filter;
  return r;
}

export function formatRoute(r: Route): string {
  const q = filterQuery(r.filter);
  if (r.work) q.set("work", "1");
  appendOpen(q, r.select);
  const qs = q.toString();
  return qs ? `#/?${qs}` : "#/";
}

function appendOpen(q: URLSearchParams, select?: Open) {
  if (!select) return;
  if (select.type === "project") {
    q.set("project", select.id);
    if (select.tab && select.tab !== "overview") q.set("tab", select.tab);
    if (select.item) q.set("item", select.item);
    if (select.inspect) {
      q.set(select.inspect.type, select.inspect.id);
      if (select.inspect.item && !select.item) q.set("item", select.inspect.item);
    }
  } else {
    q.set(select.type, select.id);
    if (select.item) q.set("item", select.item);
  }
}

function parseInspector(q: URLSearchParams, includeItem = false): InspectorOpen | undefined {
  for (const type of INSPECTOR_TYPES) {
    const id = q.get(type);
    if (id) {
      const item = includeItem ? q.get("item") ?? undefined : undefined;
      return { type, id, ...(item ? { item } : {}) };
    }
  }
  return undefined;
}

function parseOpen(query: string): Open | undefined {
  const q = new URLSearchParams(query);
  const project = q.get("project");
  if (project) {
    const inspect = parseInspector(q);
    const tab = TABS.find((t) => t === q.get("tab"));
    const item = q.get("item") ?? undefined;
    return {
      type: "project",
      id: project,
      ...(tab ? { tab } : {}),
      ...(item ? { item } : {}),
      ...(inspect ? { inspect } : {})
    };
  }
  return parseInspector(q, true);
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

/** Extract the open right-side inspector target, whether standalone or drilled inside an open Project Sidebar. */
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
 *  - Opening an inspector target (`gate`, `phase`, `gallery`, `request`, `raid`) while a project is open drills
 *    in-place inside that project (`inspect`), unless `replace` is true (e.g., selecting a record on another project).
 *  - Opening a project transitions cleanly to that Project Sidebar (closing any open sub-inspector).
 *  - Passing `undefined` clears any open project and inspector. */
export function withOpen(r: Route, select: Open | undefined, replace = false): Route {
  const { select: prev, ...rest } = r;
  if (!select) return rest as Route;
  if (!replace && select.type !== "project" && prev?.type === "project") {
    return { ...rest, select: { ...prev, inspect: select } } as Route;
  }
  return { ...rest, select } as Route;
}

/** Normalize a route against active feature flags so deep links to parked features fail gracefully. */
export function sanitizeRoute(r: Route, features: FeatureFlags = FEATURES): Route {
  if (features.spending || !r.select) return r;
  const s = r.select;
  if (s.type === "request") {
    const { select: _s, ...rest } = r;
    return rest as Route;
  }
  if (s.type === "project") {
    const tab = s.tab === "spending" ? "plan" : s.tab;
    const inspect = s.inspect?.type === "request" ? undefined : s.inspect;
    const item = s.tab === "spending" ? undefined : s.item;
    if (tab === s.tab && inspect === s.inspect && item === s.item) return r;
    return {
      ...r,
      select: {
        type: "project",
        id: s.id,
        ...(tab ? { tab } : {}),
        ...(item ? { item } : {}),
        ...(inspect ? { inspect } : {})
      }
    };
  }
  return r;
}

/** Close only the drilled-in sub-inspector, preserving the open Project Sidebar behind it. */
export function withoutInspector(r: Route): Route {
  if (!r.select) return r;
  if (r.select.type === "project") {
    const { inspect: _i, ...proj } = r.select;
    return { ...r, select: proj };
  }
  const { select: _s, ...rest } = r;
  return rest as Route;
}

/** A deep link's query parameters (?gate=<id>, ?project=<id>&tab=raid&item=<id>, ?work=1) — the form
 *  the Power Apps player passes through from the app's play URL (canvas apps receive theirs this way), so a
 *  link from outside the app (an emailed assignment or intake notice) can open the record over the Roadmap.
 *  Used when the hash carries no route of its own. Retired ?view=portfolio|log|team|spending values are ignored. */
export function routeFromQuery(query: string): Route | undefined {
  const clean = query.replace(/^\?/, "");
  const q = new URLSearchParams(clean);
  const select = parseOpen(clean);
  const filter = parseFilter(clean);
  const work = q.get("work") === "1" || q.get("view") === "my-work";
  if (select || work || filter) {
    return { view: "roadmap", ...(work ? { work: true } : {}), ...(select ? { select } : {}), ...(filter ? { filter } : {}) };
  }
  return undefined;
}

/** Parse Power Apps host `app.queryParams` (key-value map from the outer play URL) into a Route. */
export function routeFromParams(params: Record<string, string> | undefined): Route | undefined {
  if (!params) return undefined;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string" && v !== "") q.set(k, v);
  }
  return routeFromQuery(q.toString());
}

/** Build a shareable deep link for a record (Project, Gate, Phase, Gallery, Spending Request, or RAID item)
 *  using both query params (Power Apps player) and hash (direct web). */
export function itemLink(baseUrl: string, target: Open): string {
  const base = baseUrl.trim().split("#")[0].replace(/\/+$/, "");
  const qs = formatRoute({ view: "roadmap", select: target }).replace(/^#\/?\??/, "");
  if (!qs) return base ? `${base}#/` : "#/";
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${qs}#/?${qs}`;
}

/** Build a shareable deep link for a filtered Roadmap view using both query params (Power Apps player) and hash (direct web). */
export function viewLink(baseUrl: string, filter?: RouteFilter): string {
  const base = baseUrl.trim().split("#")[0].replace(/\/+$/, "");
  const qs = formatRoute({ view: "roadmap", filter }).replace(/^#\/?\??/, "");
  if (!qs) return base ? `${base}#/` : "#/";
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${qs}#/?${qs}`;
}

export function resolveAppBase(configuredUrl?: string): string {
  const trimmed = configuredUrl?.trim();
  if (trimmed) return trimmed;
  if (typeof window !== "undefined") return `${window.location.origin}${window.location.pathname}`;
  return "";
}

export function useRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState<Route>(() => {
    const fromHash = parseRoute(location.hash);
    // The hash is the app's own memory; a deep link from outside may arrive as query parameters instead.
    return !fromHash.select && !fromHash.work && !fromHash.filter ? routeFromQuery(location.search) ?? fromHash : fromHash;
  });
  useEffect(() => {
    const sync = (allowQuery: boolean) => {
      const fromHash = parseRoute(location.hash);
      const parsed = allowQuery && !fromHash.select && !fromHash.work && !fromHash.filter
        ? routeFromQuery(location.search) ?? fromHash
        : fromHash;
      setRoute(parsed);
      // Retired paths (#/portfolio, #/settings, …) rewrite themselves to the Roadmap link, query params intact.
      const h = formatRoute(parsed);
      if (location.hash !== h) location.hash = h;
    };
    sync(true);
    const onHash = () => sync(false);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const go = useCallback((r: Route) => {
    const h = formatRoute(r);
    if (location.hash !== h) location.hash = h;
    else setRoute(r);
  }, []);
  return [route, go];
}
