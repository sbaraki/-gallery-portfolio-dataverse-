/** The Site → Gallery → Project filter, shared by the roadmap and the portfolio. The shell owns it: it rides in the
 *  link (route.ts), is remembered per browser, and is cleaned against the data (stale ids drop out). */
import { Button, Dropdown, Option, ToggleButton } from "@fluentui/react-components";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cleanFilter, filterOptions, isFiltered, type FilterOption, type RoadmapFilter } from "../domain/roadmap.ts";
import type { Portfolio } from "../domain/types.ts";
import { formatRoute, type Route } from "./route.ts";

export function Filters({ data, filter, onChange, triage }: {
  data: Portfolio; filter: RoadmapFilter; onChange: (f: RoadmapFilter) => void;
  /** When set, shows "My projects" and "At risk" triage toggles alongside the hierarchy dropdowns. */
  triage?: { mineCount?: number };
}) {
  const opts = useMemo(() => filterOptions(data, filter), [data, filter]);
  const pick = (label: string, all: string, list: FilterOption[], value: string | undefined, set: (v?: string) => void) => {
    const current = list.find((o) => o.id === value);
    const text = current?.name ?? all;
    return (
      <Dropdown size="small" className="gp-filter" listbox={{ className: "gp-filter-list" }} aria-label={label} value={text}
        button={{ children: <span className="gp-filter-value" title={text}>{text}</span> }}
        selectedOptions={[value ?? ""]} onOptionSelect={(_, d) => set(d.optionValue || undefined)}>
        <Option value="" text={all}>{all}</Option>
        {list.map((o) => (
          <Option key={o.id} value={o.id} text={o.name}>
            {o.hint ? <span className="gp-filter-opt">{o.name}<span className="gp-muted">{o.hint}</span></span> : o.name}
          </Option>
        ))}
      </Dropdown>
    );
  };
  return (
    <div className="gp-toolgroup gp-filters" role="group" aria-label="Filter">
      {pick("Site", "All sites", opts.sites, filter.site, (site) => onChange({ ...filter, site }))}
      {pick("Gallery", "All galleries", opts.galleries, filter.gallery, (gallery) => onChange({ ...filter, gallery }))}
      {pick("Project", "All projects", opts.projects, filter.project, (project) => onChange({ ...filter, project }))}
      {triage && (
        <>
          <span className="gp-filter-sep" aria-hidden="true" />
          <ToggleButton size="small" appearance="subtle" className="gp-triage-toggle"
            checked={!!filter.mine}
            onClick={() => onChange({ ...filter, mine: filter.mine ? undefined : true })}>
            My projects{triage.mineCount ? ` (${triage.mineCount})` : ""}
          </ToggleButton>
          <ToggleButton size="small" appearance="subtle" className="gp-triage-toggle"
            checked={!!filter.attention}
            onClick={() => onChange({ ...filter, attention: filter.attention ? undefined : true })}>
            At risk
          </ToggleButton>
        </>
      )}
      {isFiltered(filter) && <Button appearance="transparent" size="small" className="gp-filter-clear" onClick={() => onChange({})}>Clear</Button>}
    </div>
  );
}

/** Is the window at least `min` px wide? Follows resizes. */
export function useWide(min = 900) {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= min);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= min);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [min]);
  return wide;
}

/** The shell's filter state: from the link first, else this browser's last one; the link follows it. */
export function useSharedFilter(data: Portfolio | undefined, route: Route): [RoadmapFilter, (f: RoadmapFilter) => void] {
  const routeFilter = route.view === "roadmap" || route.view === "portfolio" ? route.filter : undefined;
  const [raw, setRaw] = useState<RoadmapFilter>(() => routeFilter ?? initialFilter());
  const filter = useMemo(() => (data ? cleanFilter(data, raw) : raw), [data, raw]);
  const setFilter = useCallback((f: RoadmapFilter) => {
    const clean = data ? cleanFilter(data, f) : f;
    setRaw(clean);
    rememberFilter(clean);
  }, [data]);
  // A link with a filter, opened while the app is already running — applied only when it differs from the current one,
  // so a link that repeats the filter (and also opens a record) can't undo a change a screen made in the same moment.
  useEffect(() => {
    if (routeFilter && JSON.stringify(data ? cleanFilter(data, routeFilter) : routeFilter) !== JSON.stringify(filter)) setFilter(routeFilter);
  }, [routeFilter]);
  // The link follows the filter on the screens that use it, without adding history entries or re-running the route.
  useEffect(() => {
    if (route.view !== "roadmap" && route.view !== "portfolio") return;
    const h = formatRoute({ ...route, filter: isFiltered(filter) ? filter : undefined });
    if (location.hash !== h && (location.hash || h !== "#/")) history.replaceState(history.state, "", h);
  }, [filter, route]);
  return [filter, setFilter];
}

/* Remembered per browser: a viewer convenience; a link with a filter overrides it. */
const FILTER_KEY = "gp.roadmapFilter";
function initialFilter(): RoadmapFilter {
  try {
    const v = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "{}");
    return v && typeof v === "object"
      ? { site: str(v.site), gallery: str(v.gallery), project: str(v.project), ...(v.mine ? { mine: true } : {}), ...(v.attention ? { attention: true } : {}) }
      : {};
  } catch { return {}; }
}
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
function rememberFilter(f: RoadmapFilter) {
  try { if (isFiltered(f)) localStorage.setItem(FILTER_KEY, JSON.stringify(f)); else localStorage.removeItem(FILTER_KEY); } catch { /* not remembered */ }
}
