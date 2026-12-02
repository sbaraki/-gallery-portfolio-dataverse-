/** Consolidated project log: every RAID item across all projects in scope, with project/gallery/site context,
 *  rollup counts, and filtering. Pure: no React, no Fluent (tests/log.test.ts). */
import { Priority, RAID_TYPE_LABEL, RaidStatus, RaidType } from "./choices.ts";
import { matchesSearch } from "./list.ts";
import { isOpenRaid, isOverdueRaid, isRaidAlert } from "./project.ts";
import type { ISODay, Portfolio, Project, RaidItem } from "./types.ts";

export type LogStatusFilter = "open" | "alerts" | "closed" | "all";
export type LogTypeFilter = "all" | number;
export type LogSort = "urgency" | "type" | "name" | "project" | "owner" | "priority" | "status" | "due";
export type SortDir = "asc" | "desc";
export type LogGroupBy = "none" | "project" | "site" | "type" | "owner";

export interface LogGroup {
  key: string;
  label: string;
  subtitle?: string;
  alerts: number;
  entries: LogEntry[];
}

export interface LogEntry {
  item: RaidItem;
  project: Project;
  galleryName: string;
  siteName: string;
  alert: boolean;
  overdue: boolean;
  open: boolean;
}

export interface ConsolidatedLogCounts {
  all: number;
  open: number;
  alerts: number;
  overdue: number;
  closed: number;
  projectsWithAlerts: number;
  byType: Record<number, number>;
}

/** Build and sort the consolidated log across every project present in `data.projects`.
 *  Order matches `sortRaid`: alerts first, open before closed, High priority first, soonest due, item name, project name. */
export function buildConsolidatedLog(data: Portfolio, today: ISODay): LogEntry[] {
  const projectById = new Map(data.projects.map((p) => [p.id, p]));
  const galleryById = new Map(data.galleries.map((g) => [g.id, g]));
  const siteById = new Map(data.locations.map((l) => [l.id, l]));

  const entries: LogEntry[] = [];
  for (const item of data.raidItems) {
    const project = projectById.get(item.projectId);
    if (!project) continue;
    const gallery = galleryById.get(project.galleryId);
    const site = gallery ? siteById.get(gallery.locationId) : undefined;
    entries.push({
      item,
      project,
      galleryName: gallery?.name ?? "",
      siteName: site?.name ?? "",
      alert: isRaidAlert(item, today),
      overdue: isOverdueRaid(item, today),
      open: isOpenRaid(item)
    });
  }

  const pr = (r: RaidItem) => (r.priority === Priority.High ? 0 : r.priority === Priority.Medium ? 1 : 2);
  entries.sort((a, b) =>
    Number(b.alert) - Number(a.alert) ||
    Number(!a.open) - Number(!b.open) ||
    pr(a.item) - pr(b.item) ||
    (a.item.due ?? "9999").localeCompare(b.item.due ?? "9999") ||
    a.item.name.localeCompare(b.item.name) ||
    a.project.name.localeCompare(b.project.name)
  );
  return entries;
}

export function consolidatedLogCounts(entries: LogEntry[]): ConsolidatedLogCounts {
  let open = 0;
  let alerts = 0;
  let overdue = 0;
  let closed = 0;
  const alertProjects = new Set<string>();
  const byType: Record<number, number> = {};

  for (const e of entries) {
    if (e.open) {
      open++;
      const t = e.item.type ?? RaidType.Risk;
      byType[t] = (byType[t] ?? 0) + 1;
    } else {
      closed++;
    }
    if (e.alert) {
      alerts++;
      alertProjects.add(e.project.id);
    }
    if (e.overdue) overdue++;
  }

  return {
    all: entries.length,
    open,
    alerts,
    overdue,
    closed,
    projectsWithAlerts: alertProjects.size,
    byType
  };
}

export function filterConsolidatedLog(
  entries: LogEntry[],
  opts: { status: LogStatusFilter; type?: LogTypeFilter; owner?: string; search?: string }
): LogEntry[] {
  const { status, type = "all", owner = "all", search = "" } = opts;
  const ownerNorm = owner.trim().toLowerCase();

  return entries.filter((e) => {
    if (status === "open" && !e.open) return false;
    if (status === "alerts" && !e.alert) return false;
    if (status === "closed" && e.open) return false;
    if (type !== "all" && (e.item.type ?? RaidType.Risk) !== type) return false;
    if (owner !== "all") {
      const a = e.item.assignee?.trim() ?? "";
      if (owner === "__unassigned__") {
        if (a) return false;
      } else if (a.toLowerCase() !== ownerNorm) {
        return false;
      }
    }
    if (search) {
      const typeLabel = RAID_TYPE_LABEL[e.item.type ?? RaidType.Risk] ?? "";
      if (!matchesSearch(search, [e.item.name, e.item.details, e.item.assignee, e.project.name, e.galleryName, e.siteName, typeLabel])) {
        return false;
      }
    }
    return true;
  });
}

export function logOwners(entries: LogEntry[]): { owners: string[]; hasUnassigned: boolean } {
  const seen = new Map<string, string>();
  let hasUnassigned = false;
  for (const e of entries) {
    const a = e.item.assignee?.trim();
    if (!a) {
      hasUnassigned = true;
      continue;
    }
    const key = a.toLowerCase();
    if (!seen.has(key)) seen.set(key, a);
  }
  return {
    owners: [...seen.values()].sort((a, b) => a.localeCompare(b)),
    hasUnassigned
  };
}

function compareByUrgency(a: LogEntry, b: LogEntry): number {
  const pr = (r: RaidItem) => (r.priority === Priority.High ? 0 : r.priority === Priority.Medium ? 1 : 2);
  return (
    Number(b.alert) - Number(a.alert) ||
    Number(!a.open) - Number(!b.open) ||
    pr(a.item) - pr(b.item) ||
    (a.item.due ?? "9999").localeCompare(b.item.due ?? "9999") ||
    a.item.name.localeCompare(b.item.name) ||
    a.project.name.localeCompare(b.project.name)
  );
}

/** Sort consolidated log entries by a chosen column and direction, falling back to urgency order on ties. */
export function sortConsolidatedLog(entries: LogEntry[], sort: LogSort, dir: SortDir): LogEntry[] {
  const flip = (v: number) => (dir === "asc" ? v : -v);
  const pr = (r: RaidItem) => (r.priority === Priority.High ? 0 : r.priority === Priority.Medium ? 1 : 2);
  const st = (r: RaidItem) => (r.status === RaidStatus.Open ? 0 : r.status === RaidStatus.InProgress ? 1 : 2);

  return [...entries].sort((a, b) => {
    if (sort === "urgency") return flip(compareByUrgency(a, b));
    let cmp = 0;
    if (sort === "type") {
      cmp = (RAID_TYPE_LABEL[a.item.type ?? RaidType.Risk] ?? "").localeCompare(RAID_TYPE_LABEL[b.item.type ?? RaidType.Risk] ?? "");
    } else if (sort === "name") {
      cmp = a.item.name.localeCompare(b.item.name);
    } else if (sort === "project") {
      cmp = a.project.name.localeCompare(b.project.name);
    } else if (sort === "owner") {
      const ao = a.item.assignee?.trim() || "\uffff";
      const bo = b.item.assignee?.trim() || "\uffff";
      cmp = ao.localeCompare(bo);
    } else if (sort === "priority") {
      cmp = pr(a.item) - pr(b.item);
    } else if (sort === "status") {
      cmp = st(a.item) - st(b.item);
    } else if (sort === "due") {
      cmp = (a.item.due ?? "9999").localeCompare(b.item.due ?? "9999");
    }
    return cmp ? flip(cmp) : compareByUrgency(a, b);
  });
}

/** Group already-sorted log entries by project, site, type, or owner, preserving item order inside each group. */
export function groupConsolidatedLog(entries: LogEntry[], groupBy: LogGroupBy): LogGroup[] {
  if (groupBy === "none") {
    return entries.length ? [{ key: "__all__", label: "", alerts: entries.filter((e) => e.alert).length, entries }] : [];
  }

  const map = new Map<string, LogGroup>();
  for (const e of entries) {
    let key = "";
    let label = "";
    let subtitle: string | undefined;

    if (groupBy === "project") {
      key = e.project.id;
      label = e.project.name;
      subtitle = [e.galleryName, e.siteName].filter(Boolean).join(" · ") || undefined;
    } else if (groupBy === "site") {
      key = e.siteName || "__no_site__";
      label = e.siteName || "Other";
    } else if (groupBy === "type") {
      const t = e.item.type ?? RaidType.Risk;
      key = String(t);
      label = RAID_TYPE_LABEL[t] ?? "Risk";
    } else if (groupBy === "owner") {
      const owner = e.item.assignee?.trim();
      key = owner ? owner.toLowerCase() : "__unassigned__";
      label = owner || "Unassigned";
    }

    const existing = map.get(key);
    if (existing) {
      existing.entries.push(e);
      if (e.alert) existing.alerts++;
    } else {
      map.set(key, { key, label, subtitle, alerts: e.alert ? 1 : 0, entries: [e] });
    }
  }

  return [...map.values()].sort((a, b) => {
    if (a.key.startsWith("__") !== b.key.startsWith("__")) return a.key.startsWith("__") ? 1 : -1;
    return a.label.localeCompare(b.label);
  });
}
