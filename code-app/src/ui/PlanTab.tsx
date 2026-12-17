/** A project's Scope (Deliverables): one unified ledger table matching Spending and Log.
 *  - Grouped by Build Plan (Vendor / Hybrid / In-House / TBD) by default, never by Phase.
 *  - Parent rows carry a lightweight Deliverable Status pill (Open / In Progress / Ready for Review / Ready for Production / Complete),
 *    Deliverable Lead (Owner), and an automatic DUE roll-up of the next open subtask's due date (fallback: target delivery date).
 *  - Optional Phase filter shows deliverables with open subtasks tagged to that phase. */
import {
  Button, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger,
  MessageBar, MessageBarBody, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ChevronDown16Regular, ChevronRight16Regular,
  Comment16Regular, Document16Regular, Note16Regular, Open12Regular,
  Person16Regular, TaskListLtrRegular
} from "@fluentui/react-icons";
import { useMemo, useState, type ReactNode } from "react";
import {
  BUDGET_LINE_LABEL, BUILD_ROUTE_LABEL, BUILD_ROUTE_ORDER, CommentTarget,
  DELIVERABLE_STATUS_LABEL, DELIVERABLE_STATUS_ORDER, DeliverableStatus,
  deliverableStatusOf
} from "../domain/choices.ts";
import {
  addDeliverable, assignDeliverable, effectiveDueOf, isSubtaskDone, isWorkplanItemOpen,
  nextWorkplanCode, setDeliverableStatus, subtasksOf
} from "../domain/components.ts";
import { tempId } from "../data/store.ts";
import { fiscalLabel, fmtDay } from "../domain/dates.ts";
import { matchesSearch, pageOf, SEARCH_FROM, TABLE_PAGE } from "../domain/list.ts";
import { itemUpdates } from "../domain/project.ts";
import { parseSuccessCriteriaItems, type Actor } from "../domain/requirements.ts";
import { sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { assignableNames } from "../domain/setup.ts";
import type { AcceptanceCriterion, Gate, GateRequirement, Project, User } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { FindBox, ItemLink, money, Person, ShowAll, useShowAll } from "./bits.tsx";
import { inspectorOfRoute } from "./route.ts";
import { linkName, myName, safeHref } from "./Requirements.tsx";

export type WorkplanStatusFilter = "open" | "done" | "all";
export type WorkplanSort = "build" | "phase" | "owner" | "due" | "status" | "estimate" | "name";
export type Run = (label: string, o: Outcome, need?: "customizer" | "admin" | "member") => void;

/** Tone class for a Deliverable Status pill. */
export function deliverableStatusTone(status: number): "muted" | "info" | "review" | "warn" | "ok" {
  if (status === DeliverableStatus.Complete) return "ok";
  if (status === DeliverableStatus.ReadyForProduction) return "warn";
  if (status === DeliverableStatus.NeedsTechnicalReview) return "review";
  if (status === DeliverableStatus.InProgress) return "info";
  return "muted";
}

/** Apply a rules outcome through the shell, or explain the refusal. Shared by Scope and the record modals. */
export const runner = (ctx: Ctx): Run => (label, out, need = "admin") => {
  if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
  if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, need);
};

/** Who is responsible: a quiet button showing the person (or "Assign"); the menu lists the project's team. */
export function AssignMenu({ value, team, users, canAssign, what, onAssign }: {
  value?: string; team: string[]; users?: readonly User[]; canAssign: boolean; what: string; onAssign(name: string | undefined): void;
}) {
  if (!canAssign) return value ? <span className="gp-assign is-ro"><Person name={value} users={users} size={16} /></span> : <span className="gp-muted">—</span>;
  const names = value && !team.includes(value) ? [...team, value] : team;
  return (
    <Menu checkedValues={{ who: [value ?? ""] }} onCheckedValueChange={(_, d) => onAssign(d.checkedItems[0] || undefined)}>
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className={"gp-assign" + (value ? "" : " is-empty")}
          aria-label={value ? `${what}: assigned to ${value}. Change` : `Assign ${what}`}>
          {value ? <Person name={value} users={users} size={16} /> : (
            <span className="gp-assign-empty">
              <Person16Regular aria-hidden="true" />
              <span>Assign</span>
            </span>
          )}
        </Button>
      </MenuTrigger>
      <MenuPopover><MenuList>
        {!team.length && <MenuItem disabled>No one on this project's team yet</MenuItem>}
        {names.map((n) => (
          <MenuItemRadio key={n} name="who" value={n} disabled={!team.includes(n)}>
            {team.includes(n) ? <Person name={n} users={users} size={16} /> : `${n} (not on the team)`}
          </MenuItemRadio>
        ))}
        {value && <MenuDivider />}
        {value && <MenuItemRadio name="who" value="">Unassigned</MenuItemRadio>}
      </MenuList></MenuPopover>
    </Menu>
  );
}

/** Interactive (for admins) or read-only Deliverable Status pill. */
export function DeliverableStatusPill({
  status, name, canEdit, onChange
}: {
  status: number;
  name: string;
  canEdit: boolean;
  onChange(next: number): void;
}) {
  const label = DELIVERABLE_STATUS_LABEL[status] ?? "Open";
  const tone = deliverableStatusTone(status);
  if (!canEdit) {
    return <span className={`gp-req-cat gp-del-pill is-${tone}`}>{label}</span>;
  }
  return (
    <Menu
      checkedValues={{ status: [String(status)] }}
      onCheckedValueChange={(_, d) => {
        const next = Number(d.checkedItems[0]);
        if (Number.isFinite(next) && next !== status) onChange(next);
      }}
    >
      <MenuTrigger disableButtonEnhancement>
        <button
          type="button"
          className={`gp-req-cat gp-del-pill is-${tone} is-interactive`}
          aria-label={`${name} status: ${label}. Change status`}
        >
          <span>{label}</span>
          <ChevronDown16Regular className="gp-del-pill-caret" aria-hidden="true" />
        </button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {DELIVERABLE_STATUS_ORDER.map((v) => (
            <MenuItemRadio key={v} name="status" value={String(v)}>
              <span className={`gp-del-dot is-${deliverableStatusTone(v)}`} aria-hidden="true" />
              {DELIVERABLE_STATUS_LABEL[v]}
            </MenuItemRadio>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

interface ScopeRowData {
  item: GateRequirement;
  gate: Gate;
  subtasks: AcceptanceCriterion[];
  effectiveDue: ReturnType<typeof effectiveDueOf>;
  status: number;
  open: boolean;
}

const UNASSIGNED_ROUTE_KEY = -1;

export function PlanTab({
  ctx, project, programme, alerts,
  filter: propFilter, onFilter, phaseFilter: propPhase, onPhaseFilter, search: propSearch, onSearch,
  onNewItem
}: {
  ctx: Ctx; project: Project; programme: Programme; alerts?: ReactNode;
  filter?: WorkplanStatusFilter; onFilter?(f: WorkplanStatusFilter): void;
  phaseFilter?: string; onPhaseFilter?(p: string): void;
  search?: string; onSearch?(s: string): void;
  onAddPhase?(): void; onNewItem?(defaultPhaseId?: string): void;
}) {
  const { data } = ctx;
  const admin = ctx.can("admin");
  const [localFilter, setLocalFilter] = useState<WorkplanStatusFilter>("all");
  const statusFilter = onFilter ? (propFilter ?? "all") : localFilter;
  const setStatusFilter = onFilter ?? setLocalFilter;
  const [localPhase, setLocalPhase] = useState("");
  const phaseFilter = onPhaseFilter ? (propPhase ?? "") : localPhase;
  const setPhaseFilter = onPhaseFilter ?? setLocalPhase;
  const [localSearch, setLocalSearch] = useState("");
  const search = onSearch ? (propSearch ?? "") : localSearch;
  const setSearch = onSearch ?? setLocalSearch;
  const [sort, setSort] = useState<WorkplanSort>("due");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const toggleColSort = (key: "name" | "status" | "owner" | "build" | "estimate" | "due") => {
    if (sort === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSort(key);
      setSortDir(key === "estimate" ? "desc" : "asc");
    }
  };
  const [foldedGroups, setFoldedGroups] = useState<Record<string, boolean>>({});
  const [phaseDrafts, setPhaseDrafts] = useState<Record<string, string>>({});
  const team = useMemo(() => assignableNames(data, project.id), [data, project.id]);

  const phases = programme.phases;
  const gatedPhases = useMemo(
    () => phases.filter((pl): pl is PhasePlan & { gate: Gate } => !!pl.gate),
    [phases]
  );
  const phaseOrder = useMemo(
    () => new Map(gatedPhases.map((pl, idx) => [pl.gate.id, idx])),
    [gatedPhases]
  );
  const run = runner(ctx);

  const activeInsp = inspectorOfRoute(ctx.route);
  const openWorkplanId = activeInsp?.type === "workplan" ? activeInsp.id : undefined;

  const projectGates = useMemo(
    () => data.gates.filter((g) => g.projectId === project.id),
    [data.gates, project.id]
  );

  const allRows = useMemo<ScopeRowData[]>(() => {
    const gateById = new Map(projectGates.map((g) => [g.id, g]));
    const projectItems = sortCriteria(data.gateCriteria.filter((c) => gateById.has(c.gateId)));
    return projectItems.map((item) => {
      const gate = gateById.get(item.gateId)!;
      const subtasks = subtasksOf(item.id, data.acceptanceCriteria);
      const effectiveDue = effectiveDueOf(item, subtasks);
      const status = deliverableStatusOf(item);
      const open = isWorkplanItemOpen(item, subtasks);
      return { item, gate, subtasks, effectiveDue, status, open };
    });
  }, [projectGates, data.gateCriteria, data.acceptanceCriteria]);

  const phaseScopedRows = useMemo(() => {
    if (!phaseFilter) return allRows;
    return allRows.filter((r) =>
      r.subtasks.some((s) => s.phaseId === phaseFilter && !isSubtaskDone(s))
    );
  }, [allRows, phaseFilter]);

  const counts = useMemo(() => {
    let open = 0;
    let done = 0;
    for (const r of phaseScopedRows) {
      if (r.open) open++;
      else done++;
    }
    return { all: phaseScopedRows.length, open, done };
  }, [phaseScopedRows]);

  const visibleRows = useMemo(() => {
    const filtered = phaseScopedRows.filter((row) => {
      if (statusFilter === "open" && !row.open) return false;
      if (statusFilter === "done" && row.open) return false;
      if (search && !matchesSearch(search, [
        row.item.code, row.item.name, row.item.assignee,
        DELIVERABLE_STATUS_LABEL[row.status],
        row.item.budgetLine !== undefined ? BUDGET_LINE_LABEL[row.item.budgetLine] : undefined,
        row.item.buildRoute !== undefined ? BUILD_ROUTE_LABEL[row.item.buildRoute] : undefined,
        ...row.subtasks.map((s) => s.name),
        ...row.subtasks.map((s) => s.assignee)
      ])) return false;
      return true;
    });
    const copy = [...filtered];
    const mult = sortDir === "asc" ? 1 : -1;
    if (sort === "build") {
      const rank = (route?: number) => {
        if (route === undefined) return BUILD_ROUTE_ORDER.length;
        const i = BUILD_ROUTE_ORDER.indexOf(route);
        return i >= 0 ? i : BUILD_ROUTE_ORDER.length;
      };
      copy.sort((a, b) =>
        mult * (rank(a.item.buildRoute) - rank(b.item.buildRoute))
        || (a.effectiveDue.date ?? "9999-99-99").localeCompare(b.effectiveDue.date ?? "9999-99-99")
        || a.item.name.localeCompare(b.item.name)
      );
    } else if (sort === "phase") {
      copy.sort((a, b) =>
        (phaseOrder.get(a.item.gateId) ?? 999) - (phaseOrder.get(b.item.gateId) ?? 999)
        || (a.item.sequence ?? 99) - (b.item.sequence ?? 99)
        || a.item.name.localeCompare(b.item.name)
      );
    } else if (sort === "owner") {
      copy.sort((a, b) => {
        const ao = a.item.assignee?.trim() || "\uffff";
        const bo = b.item.assignee?.trim() || "\uffff";
        return mult * ao.localeCompare(bo)
          || (a.effectiveDue.date ?? "9999-99-99").localeCompare(b.effectiveDue.date ?? "9999-99-99")
          || a.item.name.localeCompare(b.item.name);
      });
    } else if (sort === "due") {
      copy.sort((a, b) =>
        mult * (a.effectiveDue.date ?? "9999-99-99").localeCompare(b.effectiveDue.date ?? "9999-99-99")
        || a.item.name.localeCompare(b.item.name)
      );
    } else if (sort === "status") {
      const rank = (st: number) => DELIVERABLE_STATUS_ORDER.indexOf(st);
      copy.sort((a, b) => mult * (rank(a.status) - rank(b.status)) || a.item.name.localeCompare(b.item.name));
    } else if (sort === "estimate") {
      copy.sort((a, b) => mult * ((a.item.estimate ?? -1) - (b.item.estimate ?? -1)) || a.item.name.localeCompare(b.item.name));
    } else if (sort === "name") {
      copy.sort((a, b) => mult * a.item.name.localeCompare(b.item.name));
    }
    return copy;
  }, [phaseScopedRows, statusFilter, search, sort, sortDir, phaseOrder]);

  const [showAll, onShowAll] = useShowAll(statusFilter, phaseFilter, search, sort);
  const { shown, more } = pageOf(visibleRows, showAll, TABLE_PAGE);

  const groupedBy = sort === "build" || sort === "phase" || sort === "owner" ? sort : undefined;
  const showBuildRoute = groupedBy !== "build";
  const showOwner = groupedBy !== "owner";
  const tableColCount = 7 + (showOwner ? 1 : 0) + (showBuildRoute ? 1 : 0);
  const hasActiveFilter = !!(search.trim() || phaseFilter || statusFilter !== "all");

  const scopeGroups = useMemo(() => {
    if (!groupedBy) return [];
    type ScopeGroup = { key: string; label: string; rows: ScopeRowData[]; estimate: number; gate?: Gate; phaseId?: string };
    const groups: ScopeGroup[] = [];
    const byKey = new Map<string, ScopeGroup>();

    if (groupedBy === "phase") {
      for (const pl of gatedPhases) {
        const g: ScopeGroup = { key: pl.gate.id, label: pl.phase.name, rows: [], estimate: 0, gate: pl.gate, phaseId: pl.phase.id };
        byKey.set(g.key, g);
        groups.push(g);
      }
      for (const row of shown) {
        let g = byKey.get(row.item.gateId);
        if (!g) {
          g = { key: "__other__", label: "Other", rows: [], estimate: 0 };
          byKey.set(g.key, g);
          groups.push(g);
        }
        g.rows.push(row);
        g.estimate += row.item.estimate ?? 0;
      }
      return hasActiveFilter ? groups.filter((g) => g.rows.length > 0) : groups;
    }

    for (const row of shown) {
      let key: string;
      let label: string;
      if (groupedBy === "build") {
        const route = row.item.buildRoute ?? UNASSIGNED_ROUTE_KEY;
        key = String(route);
        label = route === UNASSIGNED_ROUTE_KEY ? "Build plan TBD" : (BUILD_ROUTE_LABEL[route] ?? "Other");
      } else {
        const who = row.item.assignee?.trim() ?? "";
        key = who || "__unassigned__";
        label = who || "Unassigned";
      }
      let g = byKey.get(key);
      if (!g) {
        g = { key, label, rows: [], estimate: 0 };
        byKey.set(key, g);
        groups.push(g);
      }
      g.rows.push(row);
      g.estimate += row.item.estimate ?? 0;
    }
    return groups;
  }, [groupedBy, gatedPhases, shown, hasActiveFilter]);

  const addQuickToPhase = (gate: Gate) => {
    const title = (phaseDrafts[gate.id] ?? "").trim();
    if (!title) return;
    const existing = allRows.map((r) => r.item);
    const code = nextWorkplanCode(project, existing);
    const out = addDeliverable(gate, existing, { name: title, code, deliverableStatus: DeliverableStatus.Open }, tempId);
    if (!out.ok) {
      ctx.toast(out.reason, "warning");
      return;
    }
    ctx.apply(`${title} added to Scope`, out, "admin");
    setPhaseDrafts((prev) => ({ ...prev, [gate.id]: "" }));
  };

  const visibleOpenCount = useMemo(() => visibleRows.filter((r) => r.open).length, [visibleRows]);
  const visibleEstimateTotal = useMemo(
    () => visibleRows.reduce((s, r) => s + (r.item.estimate ?? 0), 0),
    [visibleRows]
  );
  const activePhaseName = phases.find((p) => p.phase.id === phaseFilter)?.phase.name;

  const openGatedPhases = useMemo(
    () => phases.filter((pl): pl is PhasePlan & { gate: Gate } => !!pl.gate && !(pl.assessment?.open || pl.assessment?.state === "failed")),
    [phases]
  );
  const canAddItem = admin && projectGates.length > 0 && !!onNewItem;
  const defaultAddPhaseId = openGatedPhases[0]?.phase.id ?? phases[0]?.phase.id;

  return (
    <div className="gp-plan">
      <section className="gp-sb-section" aria-label="Scope">
        <div className="gp-tab-filters">
          <div className="gp-seg" role="group" aria-label="Filter scope items">
            <button type="button" className="gp-seg-btn" aria-pressed={statusFilter === "all"} onClick={() => setStatusFilter("all")}>
              All <span className="gp-count">{counts.all}</span>
            </button>
            <button type="button" className="gp-seg-btn" aria-pressed={statusFilter === "open"} onClick={() => setStatusFilter("open")}>
              Open <span className="gp-count">{counts.open}</span>
            </button>
            <button type="button" className="gp-seg-btn" aria-pressed={statusFilter === "done"} onClick={() => setStatusFilter("done")}>
              Complete <span className="gp-count">{counts.done}</span>
            </button>
          </div>

          {phases.length > 1 && (
            <Menu positioning="below-start">
              <MenuTrigger disableButtonEnhancement>
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<ChevronDown16Regular />}
                  iconPosition="after"
                  className={"gp-scope-menu-btn" + (phaseFilter ? " is-active" : "")}
                >
                  Phase: {activePhaseName ?? "All"}
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList checkedValues={{ phase: [phaseFilter] }} onCheckedValueChange={(_, d) => setPhaseFilter(d.checkedItems[0] ?? "")}>
                  <MenuItemRadio name="phase" value="">All scope</MenuItemRadio>
                  <MenuDivider />
                  {phases.map((pl) => (
                    <MenuItemRadio key={pl.phase.id} name="phase" value={pl.phase.id}>Open in {pl.phase.name}</MenuItemRadio>
                  ))}
                </MenuList>
              </MenuPopover>
            </Menu>
          )}

          {(allRows.length > SEARCH_FROM || search) && (
            <FindBox label="Find" value={search} onChange={setSearch} />
          )}

          <div className="gp-tab-head-acts gp-tab-filters-end">
            {(allRows.length > 0 || gatedPhases.length > 0) && (
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Button size="small" appearance="subtle" icon={<ChevronDown16Regular />} iconPosition="after" className="gp-scope-menu-btn">
                    {sort === "build" ? "Group: Build plan"
                      : sort === "phase" ? "Group: Phase"
                        : sort === "owner" ? "Group: Owner"
                          : sort === "due" ? "Sort: Due"
                            : sort === "status" ? "Sort: Status"
                              : sort === "estimate" ? "Sort: Estimate"
                                : "Sort: Name (A–Z)"}
                  </Button>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList checkedValues={{ sort: [sort] }} onCheckedValueChange={(_, d) => setSort(d.checkedItems[0] as WorkplanSort)}>
                    <MenuItemRadio name="sort" value="build">Group by Build plan</MenuItemRadio>
                    {gatedPhases.length > 0 && <MenuItemRadio name="sort" value="phase">Group by Phase</MenuItemRadio>}
                    <MenuItemRadio name="sort" value="owner">Group by Owner</MenuItemRadio>
                    <MenuDivider />
                    <MenuItemRadio name="sort" value="due">Due date</MenuItemRadio>
                    <MenuItemRadio name="sort" value="status">Status</MenuItemRadio>
                    <MenuItemRadio name="sort" value="estimate">Largest estimate</MenuItemRadio>
                    <MenuItemRadio name="sort" value="name">Name (A–Z)</MenuItemRadio>
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
            {canAddItem && (
              <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => onNewItem(defaultAddPhaseId)}>
                New item
              </Button>
            )}
          </div>
        </div>

        {alerts}
        {programme.warnings.length > 0 && (
          <MessageBar intent="warning" layout="multiline" className="gp-plan-warn">
            <MessageBarBody>{programme.warnings.map((w) => <div key={w}>{w}</div>)}</MessageBarBody>
          </MessageBar>
        )}

        {shown.length > 0 || (sort === "phase" && scopeGroups.length > 0) ? (
          <>
            <div className="gp-workplan-table-wrap">
              <table className="gp-ledger-table gp-workplan-table" aria-label="Scope">
                <thead>
                  <tr>
                    <th aria-sort={sort === "name" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                      <button type="button" className={"gp-bg-sortbtn" + (sort === "name" ? " is-active" : "")} onClick={() => toggleColSort("name")}>
                        <span>Scope</span>
                        {sort === "name" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                      </button>
                    </th>
                    <th className="gp-wp-col-status" aria-sort={sort === "status" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                      <button type="button" className={"gp-bg-sortbtn" + (sort === "status" ? " is-active" : "")} onClick={() => toggleColSort("status")}>
                        <span>Status</span>
                        {sort === "status" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                      </button>
                    </th>
                    <th className="gp-col-md gp-wp-col-spo" title="SharePoint files">Files</th>
                    {showOwner && (
                      <th className="gp-col-lg gp-wp-col-owner" aria-sort={sort === "owner" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                        <button type="button" className={"gp-bg-sortbtn" + (sort === "owner" ? " is-active" : "")} onClick={() => toggleColSort("owner")}>
                          <span>Owner</span>
                          {sort === "owner" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                        </button>
                      </th>
                    )}
                    {showBuildRoute && (
                      <th className="gp-col-md gp-wp-col-route" aria-sort={sort === "build" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                        <button type="button" className={"gp-bg-sortbtn" + (sort === "build" ? " is-active" : "")} onClick={() => toggleColSort("build")}>
                          <span>Build plan</span>
                          {sort === "build" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                        </button>
                      </th>
                    )}
                    <th className="gp-col-md gp-wp-col-fy" title="Fiscal year">FY</th>
                    <th className="gp-col-num gp-wp-col-est" aria-sort={sort === "estimate" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                      <button type="button" className={"gp-bg-sortbtn is-num" + (sort === "estimate" ? " is-active" : "")} onClick={() => toggleColSort("estimate")}>
                        <span>Estimate</span>
                        {sort === "estimate" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                      </button>
                    </th>
                    <th className="gp-col-date" aria-sort={sort === "due" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                      <button type="button" className={"gp-bg-sortbtn" + (sort === "due" ? " is-active" : "")} onClick={() => toggleColSort("due")}>
                        <span>Due</span>
                        {sort === "due" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                      </button>
                    </th>
                    <th className="gp-col-act" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {groupedBy ? scopeGroups.flatMap((grp) => {
                    const openN = grp.rows.filter((r) => r.open).length;
                    const foldKey = `${project.id}:${groupedBy}:${grp.key}`;
                    const hasOpenSelection = grp.rows.some((r) => r.item.id === openWorkplanId);
                    const isFolded = !search.trim() && !hasOpenSelection && !!foldedGroups[foldKey];
                    const quickVal = grp.gate ? (phaseDrafts[grp.gate.id] ?? "") : "";
                    return [
                      <tr key={`${groupedBy}:${grp.key}`} className="gp-sheet-grouphead gp-wp-grouphead">
                        <td colSpan={tableColCount}>
                          <div className="gp-wp-groupbar">
                            <button
                              type="button"
                              className="gp-wp-group-btn"
                              aria-expanded={!isFolded}
                              aria-label={`${isFolded ? "Expand" : "Collapse"} ${grp.label}`}
                              onClick={() => setFoldedGroups((prev) => ({ ...prev, [foldKey]: !isFolded }))}
                            >
                              {isFolded ? <ChevronRight16Regular aria-hidden="true" /> : <ChevronDown16Regular aria-hidden="true" />}
                              <span className="gp-sc-strong">{grp.label}</span>
                            </button>
                            <span className="gp-muted gp-wp-group-meta">
                              {grp.rows.length} {grp.rows.length === 1 ? "item" : "items"}
                              {openN > 0 ? ` · ${openN} open` : ""}
                              {grp.estimate > 0 ? ` · ${money(grp.estimate)}` : ""}
                            </span>
                          </div>
                        </td>
                      </tr>,
                      ...(isFolded ? [] : grp.rows.map((row) => (
                        <ScopeTableRow
                          key={row.item.id}
                          ctx={ctx}
                          row={row}
                          team={team}
                          run={run}
                          showBuildRoute={showBuildRoute}
                          showOwner={showOwner}
                          selected={openWorkplanId === row.item.id}
                        />
                      ))),
                      ...(!isFolded && groupedBy === "phase" && admin && grp.gate ? [
                        <tr key={`phase-add:${grp.key}`} className="gp-wp-quick-row">
                          <td colSpan={tableColCount}>
                            <form
                              className="gp-wp-quick-form"
                              onSubmit={(e) => { e.preventDefault(); addQuickToPhase(grp.gate!); }}
                            >
                              <Add16Regular className="gp-wp-quick-ico" aria-hidden="true" />
                              <input
                                type="text"
                                className="gp-wp-quick-input"
                                value={quickVal}
                                onChange={(e) => setPhaseDrafts((prev) => ({ ...prev, [grp.gate!.id]: e.target.value }))}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    e.preventDefault();
                                    setPhaseDrafts((prev) => ({ ...prev, [grp.gate!.id]: "" }));
                                    e.currentTarget.blur();
                                  }
                                }}
                                placeholder={`Add scope to ${grp.label}…`}
                                aria-label={`Add scope to ${grp.label}`}
                              />
                              {quickVal.trim().length > 0 && (
                                <Button size="small" appearance="primary" type="submit">Add</Button>
                              )}
                            </form>
                          </td>
                        </tr>
                      ] : [])
                    ];
                  }) : shown.map((row) => (
                    <ScopeTableRow
                      key={row.item.id}
                      ctx={ctx}
                      row={row}
                      team={team}
                      run={run}
                      showBuildRoute={showBuildRoute}
                      showOwner={showOwner}
                      selected={openWorkplanId === row.item.id}
                    />
                  ))}
                </tbody>
                {(more > 0 || visibleEstimateTotal > 0) && (
                  <tfoot>
                    <tr>
                      <td />
                      <td className="gp-wp-foot-count">
                        {visibleRows.length} {visibleRows.length === 1 ? "item" : "items"}
                        {visibleOpenCount > 0 && <span className="gp-muted"> · {visibleOpenCount} open</span>}
                      </td>
                      <td className="gp-col-md" />
                      {showOwner && <td className="gp-col-lg" />}
                      {showBuildRoute && <td className="gp-col-md" />}
                      <td className="gp-col-md" />
                      <td className="gp-col-num gp-num gp-wp-col-est">{visibleEstimateTotal > 0 ? money(visibleEstimateTotal) : ""}</td>
                      <td className="gp-col-date" />
                      <td className="gp-col-act" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <ShowAll more={more} total={visibleRows.length} onShow={onShowAll} />
          </>
        ) : allRows.length === 0 ? (
          <div className="gp-empty gp-scope-empty">
            <span>No scope items yet.</span>
            {admin && gatedPhases.length > 0 && (
              <Button size="small" appearance="subtle" onClick={() => setSort("phase")}>
                Plan by phase
              </Button>
            )}
          </div>
        ) : (
          <div className="gp-empty gp-scope-empty">
            <span>Nothing matches the current filters.</span>
            {(search || phaseFilter || statusFilter !== "all") && (
              <Button
                size="small"
                appearance="subtle"
                onClick={() => { setSearch(""); setPhaseFilter(""); setStatusFilter("all"); }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/* ----------------------------------------------------- Scope table row */

function ScopeTableRow({ ctx, row, team, run, showBuildRoute, showOwner, selected }: {
  ctx: Ctx;
  row: ScopeRowData;
  team: string[];
  run: Run;
  showBuildRoute: boolean;
  showOwner: boolean;
  selected: boolean;
}) {
  const { item: r, subtasks, effectiveDue, status } = row;
  const admin = ctx.can("admin");
  const canWork = admin || ctx.can("member", row.gate.projectId);
  const complete = status === DeliverableStatus.Complete;
  const who: Actor = { by: myName(ctx) ?? "", today: ctx.today };

  const legacyCriteria = subtasks.length === 0 ? parseSuccessCriteriaItems(r.description) : [];
  const taskTotal = subtasks.length > 0 ? subtasks.length : legacyCriteria.length;
  const taskDone = subtasks.length > 0
    ? subtasks.filter(isSubtaskDone).length
    : legacyCriteria.filter((c) => c.done).length;
  const updatesCount = itemUpdates(ctx.data.comments, CommentTarget.Requirement, r.id).length;
  const late = !complete && !!effectiveDue.date && effectiveDue.date < ctx.today;
  const openDetail = () => ctx.open({ type: "workplan", id: r.id });
  const spoHref = r.documentUrl ? safeHref(r.documentUrl) : undefined;
  const spoName = r.documentUrl ? linkName(r.documentUrl) : undefined;

  const dueTip = effectiveDue.source === "subtask" && effectiveDue.subtaskName
    ? `Next open subtask: ${effectiveDue.subtaskName}${r.due ? ` · Target delivery ${fmtDay(r.due, true)}` : ""}`
    : r.due ? `Target delivery date: ${fmtDay(r.due)}` : undefined;

  const rowAriaLabel = [
    r.code ? `${r.code} ${r.name}` : r.name,
    DELIVERABLE_STATUS_LABEL[status],
    effectiveDue.date ? `due ${fmtDay(effectiveDue.date, true)}` : undefined
  ].filter(Boolean).join(", ");

  return (
    <tr className={"gp-ledger-row gp-wp-row" + (complete ? " is-closed" : "") + (selected ? " is-selected" : "")}>
      <td className="gp-td-main">
        <div className="gp-wp-title-line">
          <button type="button" className="gp-sb-rowbtn gp-ledger-title-btn" onClick={openDetail} aria-label={rowAriaLabel}>
            <span className="gp-sb-title">{r.name}</span>
          </button>
          {(taskTotal > 0 || updatesCount > 0 || !!r.description?.trim()) && (
            <span className="gp-wp-indicators">
              {taskTotal > 0 && (
                <button
                  type="button"
                  className="gp-wp-ind gp-wp-ind-btn"
                  onClick={openDetail}
                  aria-label={`Open ${taskTotal} subtasks for ${r.name} (${taskDone} complete)`}
                >
                  <TaskListLtrRegular fontSize={14} aria-hidden="true" /> {taskDone}/{taskTotal}
                </button>
              )}
              {!!r.description?.trim() && (
                <Tooltip content="Has notes" relationship="label">
                  <span className="gp-wp-ind" aria-label="Has notes">
                    <Note16Regular fontSize={14} aria-hidden="true" />
                  </span>
                </Tooltip>
              )}
              {updatesCount > 0 && (
                <span className="gp-wp-ind"><Comment16Regular fontSize={14} aria-hidden="true" /> {updatesCount}</span>
              )}
            </span>
          )}
        </div>
        <div className="gp-td-sub gp-only-sm">
          <DeliverableStatusPill
            status={status}
            name={r.name}
            canEdit={canWork}
            onChange={(next) => run(`${r.name} → ${DELIVERABLE_STATUS_LABEL[next]}`, setDeliverableStatus(r, next, who), admin ? "admin" : "member")}
          />
          {[
            r.assignee,
            r.buildRoute !== undefined ? BUILD_ROUTE_LABEL[r.buildRoute] : undefined,
            r.targetFy !== undefined ? fiscalLabel(r.targetFy, true) : undefined,
            r.estimate !== undefined ? money(r.estimate) : undefined
          ].filter(Boolean).length > 0 && (
            <span>
              {" · "}
              {[
                r.assignee,
                r.buildRoute !== undefined ? BUILD_ROUTE_LABEL[r.buildRoute] : undefined,
                r.targetFy !== undefined ? fiscalLabel(r.targetFy, true) : undefined,
                r.estimate !== undefined ? money(r.estimate) : undefined
              ].filter(Boolean).join(" · ")}
            </span>
          )}
          {spoHref && (
            <>
              {(r.assignee || r.buildRoute !== undefined || r.targetFy !== undefined || r.estimate !== undefined) && " · "}
              <a
                className="gp-wp-spo-inline"
                href={spoHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open SPO link for ${r.name}: ${spoName ?? r.documentUrl}`}
              >
                {spoName ?? "SPO link"}
              </a>
            </>
          )}
        </div>
      </td>

      <td className="gp-wp-col-status">
        <DeliverableStatusPill
          status={status}
          name={r.name}
          canEdit={canWork}
          onChange={(next) => run(`${r.name} → ${DELIVERABLE_STATUS_LABEL[next]}`, setDeliverableStatus(r, next, who), admin ? "admin" : "member")}
        />
      </td>

      <td className="gp-col-md gp-wp-col-spo">
        {spoHref ? (
          <Tooltip content={r.documentUrl!} relationship="description">
            <a
              className="gp-wp-spo-link"
              href={spoHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open SPO link for ${r.name}: ${spoName ?? r.documentUrl}`}
            >
              <Document16Regular aria-hidden="true" />
              <span className="gp-wp-spo-name">{spoName ?? r.documentUrl}</span>
              <Open12Regular aria-hidden="true" />
            </a>
          </Tooltip>
        ) : r.documentUrl ? (
          <Tooltip content={r.documentUrl} relationship="description">
            <span className="gp-muted gp-wp-spo-link">
              <Document16Regular aria-hidden="true" />
              <span className="gp-wp-spo-name">{spoName ?? r.documentUrl}</span>
            </span>
          </Tooltip>
        ) : (
          <span className="gp-muted">—</span>
        )}
      </td>

      {showOwner && (
        <td className="gp-col-lg gp-wp-col-owner">
          <AssignMenu
            value={r.assignee}
            team={team}
            users={ctx.users}
            canAssign={admin}
            what={r.name}
            onAssign={(whoName) => run(whoName ? `${r.name} assigned to ${whoName}` : `${r.name} unassigned`, assignDeliverable(r, team, whoName))}
          />
        </td>
      )}

      {showBuildRoute && (
        <td className="gp-col-md gp-wp-col-route">
          {r.buildRoute !== undefined ? (
            <span className={"gp-route-tag" + (r.buildRoute === 100000003 ? " is-tbd" : "")}>
              {BUILD_ROUTE_LABEL[r.buildRoute]}
            </span>
          ) : (
            <span className="gp-muted">—</span>
          )}
        </td>
      )}

      <td className="gp-col-md gp-muted gp-wp-col-fy">
        {r.targetFy !== undefined ? fiscalLabel(r.targetFy, true) : "—"}
      </td>

      <td className="gp-col-num gp-num gp-wp-col-est">
        {r.estimate !== undefined ? money(r.estimate) : <span className="gp-muted">—</span>}
      </td>

      <td className={"gp-col-date" + (late ? " gp-cell-bad" : " gp-muted")}>
        {effectiveDue.date ? (
          dueTip ? (
            <Tooltip content={dueTip} relationship="description">
              <button type="button" className="gp-wp-due-btn" onClick={openDetail}>
                {fmtDay(effectiveDue.date, true)}{late ? " · late" : ""}
              </button>
            </Tooltip>
          ) : (
            <span>{fmtDay(effectiveDue.date, true)}{late ? " · late" : ""}</span>
          )
        ) : "—"}
      </td>

      <td className="gp-col-act">
        <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "workplan", id: r.id }} label={r.name} />
      </td>
    </tr>
  );
}
