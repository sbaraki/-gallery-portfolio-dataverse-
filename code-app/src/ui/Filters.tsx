/** Shared portfolio filter: unified Filter popover (Site → Gallery → Project + optional screen-specific fields & triage)
 *  paired with removable active filter chips. The shell owns the core filter: it rides in the link (route.ts),
 *  is remembered per browser, and is cleaned against the data (stale ids drop out). */
import { Button, Dropdown, Option, Popover, PopoverSurface, PopoverTrigger, ToggleButton } from "@fluentui/react-components";
import { Dismiss12Regular, Filter16Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { cleanFilter, filterOptions, isFiltered, type FilterOption, type RoadmapFilter } from "../domain/roadmap.ts";
import type { Portfolio } from "../domain/types.ts";
import { formatRoute, type Route } from "./route.ts";

export interface ExtraFilterChip {
  key: string;
  /** Short category label shown muted before the value (e.g. "Role"). */
  k?: string;
  /** The selected value (e.g. "Curator"). */
  v: string;
  clear(): void;
}

export function Filters({ data, filter, onChange, triage, extraFields, extraChips, onClearExtra, ariaLabel = "Filter" }: {
  data: Portfolio; filter: RoadmapFilter; onChange: (f: RoadmapFilter) => void;
  /** When set, shows "My projects" and "At risk" triage toggles inside the filter popover. */
  triage?: { mineCount?: number };
  /** Optional screen-specific fields rendered inside the popover (e.g. Role on Team). */
  extraFields?: ReactNode;
  /** Optional active chips for screen-specific filters, shown alongside core chips. */
  extraChips?: ExtraFilterChip[];
  /** Called alongside clearing core filters when "Clear" / "Clear all" is clicked. */
  onClearExtra?: () => void;
  /** Accessible label for the filter popover. */
  ariaLabel?: string;
  /** Kept for backwards compatibility; all filter bars now use the unified popover + chip bar. */
  compact?: boolean;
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

  const chips: ExtraFilterChip[] = [];
  if (filter.site) {
    const name = opts.sites.find((o) => o.id === filter.site)?.name ?? "Site";
    chips.push({ key: "site", k: "Site", v: name, clear: () => onChange({ ...filter, site: undefined }) });
  }
  if (filter.gallery) {
    const name = opts.galleries.find((o) => o.id === filter.gallery)?.name ?? "Gallery";
    chips.push({ key: "gallery", k: "Gallery", v: name, clear: () => onChange({ ...filter, gallery: undefined }) });
  }
  if (filter.project) {
    const name = opts.projects.find((o) => o.id === filter.project)?.name ?? "Project";
    chips.push({ key: "project", k: "Project", v: name, clear: () => onChange({ ...filter, project: undefined }) });
  }
  if (filter.mine) chips.push({ key: "mine", v: "My projects", clear: () => onChange({ ...filter, mine: undefined }) });
  if (filter.attention) chips.push({ key: "attention", v: "At risk", clear: () => onChange({ ...filter, attention: undefined }) });
  if (extraChips?.length) chips.push(...extraChips);

  const clearAll = () => {
    onChange({});
    onClearExtra?.();
  };

  return (
    <div className="gp-toolgroup gp-filters gp-filters-compact" role="group" aria-label={ariaLabel}>
      <Popover positioning="below-start">
        <PopoverTrigger disableButtonEnhancement>
          <Button appearance="subtle" size="small" icon={<Filter16Regular />}
            className={"gp-filter-trigger" + (chips.length ? " is-active" : "")}>
            Filter{chips.length > 0 && <span className="gp-toolcount">{chips.length}</span>}
          </Button>
        </PopoverTrigger>
        <PopoverSurface className="gp-filterpop" aria-label={ariaLabel}>
          <div className="gp-filterpop-head">
            <span className="gp-filterpop-title">Filters</span>
            {chips.length > 0 && (
              <Button appearance="transparent" size="small" className="gp-filter-clear" onClick={clearAll}>Clear all</Button>
            )}
          </div>
          <div className="gp-filterpop-grid">
            <div className="gp-filterpop-field">
              <span className="gp-viewpop-label">Site</span>
              {pick("Site", "All sites", opts.sites, filter.site, (site) => onChange({ ...filter, site }))}
            </div>
            <div className="gp-filterpop-field">
              <span className="gp-viewpop-label">Gallery</span>
              {pick("Gallery", "All galleries", opts.galleries, filter.gallery, (gallery) => onChange({ ...filter, gallery }))}
            </div>
            <div className="gp-filterpop-field">
              <span className="gp-viewpop-label">Project</span>
              {pick("Project", "All projects", opts.projects, filter.project, (project) => onChange({ ...filter, project }))}
            </div>
            {extraFields}
          </div>
          {triage && (
            <div className="gp-filterpop-toggles">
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
            </div>
          )}
        </PopoverSurface>
      </Popover>
      {chips.map((c) => (
        <button key={c.key} type="button" className="gp-filter-chip" onClick={c.clear}
          aria-label={`Remove filter: ${c.k ? `${c.k} ${c.v}` : c.v}`}>
          {c.k && <span className="gp-filter-chip-k">{c.k}</span>}
          <span className="gp-filter-chip-v">{c.v}</span>
          <span className="gp-filter-chip-x" aria-hidden="true"><Dismiss12Regular /></span>
        </button>
      ))}
      {chips.length > 1 && (
        <Button appearance="transparent" size="small" className="gp-filter-clear" onClick={clearAll}>Clear</Button>
      )}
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
  const routeFilter = route.view === "roadmap" || route.view === "team" ? route.filter : undefined;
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
    if (route.view !== "roadmap" && route.view !== "team") return;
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
