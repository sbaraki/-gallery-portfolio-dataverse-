/** Hash routes, so the Power Apps player's own URL is never touched:
 *  #/ roadmap · #/portfolio · #/settings (sites & galleries; #/setup still opens it) · #/project/<id>[/plan|/raid|/spending|/team] · #/?gate=<id> (roadmap with a gate open).
 *  Roadmap filters ride along as f.site / f.gallery / f.project, so a filtered roadmap can be shared as a link. */
import { useCallback, useEffect, useState } from "react";

export interface RouteFilter { site?: string; gallery?: string; project?: string }
const FILTER_KEYS = ["site", "gallery", "project"] as const;

export type ProjectTab = "overview" | "plan" | "raid" | "spending" | "team";
export type Route =
  | { view: "roadmap"; select?: { type: "gate" | "phase" | "gallery" | "project"; id: string }; filter?: RouteFilter }
  | { view: "portfolio" }
  | { view: "settings" }
  | { view: "project"; id: string; tab: ProjectTab };

export function parseRoute(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean).map(safeDecode);
  if (parts[0] === "portfolio") return { view: "portfolio" };
  if (parts[0] === "settings" || parts[0] === "setup") return { view: "settings" };
  if (parts[0] === "project" && parts[1]) {
    const tab = parts[2] === "plan" || parts[2] === "raid" || parts[2] === "spending" || parts[2] === "team" ? parts[2] : "overview";
    return { view: "project", id: parts[1], tab };
  }
  const q = new URLSearchParams(query);
  const filter: RouteFilter = {};
  for (const k of FILTER_KEYS) { const v = q.get("f." + k); if (v) filter[k] = v; }
  const r: Route = { view: "roadmap" };
  if (Object.keys(filter).length) r.filter = filter;
  for (const type of ["gate", "phase", "gallery", "project"] as const) {
    const id = q.get(type);
    if (id) { r.select = { type, id }; break; }
  }
  return r;
}

export function formatRoute(r: Route): string {
  if (r.view === "portfolio") return "#/portfolio";
  if (r.view === "settings") return "#/settings";
  if (r.view === "project") return `#/project/${encodeURIComponent(r.id)}${r.tab === "overview" ? "" : "/" + r.tab}`;
  const q = new URLSearchParams();
  for (const k of FILTER_KEYS) if (r.filter?.[k]) q.set("f." + k, r.filter[k]!);
  if (r.select) q.set(r.select.type, r.select.id);
  const qs = q.toString();
  return qs ? `#/?${qs}` : "#/";
}

function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function useRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const go = useCallback((r: Route) => {
    const h = formatRoute(r);
    if (location.hash !== h) location.hash = h;
    else setRoute(r);
    window.scrollTo?.(0, 0);
  }, []);
  return [route, go];
}
