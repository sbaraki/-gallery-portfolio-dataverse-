/** Team: who is assigned to each active exhibition, their museum role, and what they are working on.
 *  - Top pulse: 3 summary KPIs + 10-month delivery workload curve across requirements, milestones, RAID, and spending.
 *  - Default view ("By exhibition"): grouped by site, each exhibition lists its team members, inline museum role,
 *    live summary of open items on that exhibition, and expandable clickable work items (plus any unassigned work).
 *  - Secondary view ("By person"): cross-portfolio view of each person's exhibitions, roles, and stacked workload bar.
 *  Clicking any exhibition or work item opens it in the docked right-side Inspector rail. */
import { Button, Dropdown, Option, Tooltip } from "@fluentui/react-components";
import {
  Add16Regular, ChevronDown16Regular, ChevronRight12Regular, ChevronRight16Regular, Delete16Regular, Warning16Regular
} from "@fluentui/react-icons";
import { useMemo, useRef, useState } from "react";
import { tempId } from "../data/store.ts";
import { assignPerson, MUSEUM_ROLES, unassign, updateMemberRole } from "../domain/access.ts";
import {
  assignments, capacityTimeline, dueText, KIND_LABEL, type Assignment, type AssignmentKind, type CapacityMonth
} from "../domain/assignments.ts";
import { fmtDay } from "../domain/dates.ts";
import { isFinished, matchesSearch } from "../domain/list.ts";
import { filterPortfolio, isFiltered } from "../domain/roadmap.ts";
import { indexPortfolio, planProject, type Programme } from "../domain/stageGate.ts";
import type { Project, ProjectMember } from "../domain/types.ts";
import { FindBox, SaveErrorBar, SyncFooter } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { shortName } from "./DecisionsStrip.tsx";
import { Filters } from "./Filters.tsx";
import { assignmentInspector, inspectorOfRoute } from "./route.ts";
import { ConfirmDialog } from "./setupForms.tsx";

type TeamView = "projects" | "people";
type WorkKind = Exclude<AssignmentKind, "gate">;

const KIND_UNIT: Record<WorkKind, [string, string]> = {
  requirement: ["requirement", "requirements"],
  milestone: ["milestone", "milestones"],
  raid: ["log item", "log items"],
  request: ["spending", "spending"]
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Compact summary of open items for one person on one exhibition, e.g. "2 requirements · 1 RAID". */
function summarizeWork(items: Assignment[]): string {
  if (!items.length) return "";
  const counts: Partial<Record<WorkKind, number>> = {};
  for (const a of items) {
    if (a.kind === "gate") continue;
    counts[a.kind] = (counts[a.kind] ?? 0) + 1;
  }
  const order: WorkKind[] = ["requirement", "milestone", "raid", "request"];
  const parts: string[] = [];
  for (const k of order) {
    const n = counts[k];
    if (!n) continue;
    const [sg, pl] = KIND_UNIT[k];
    parts.push(`${n} ${n === 1 ? sg : pl}`);
  }
  return parts.join(" · ");
}

interface PersonRow {
  key: string;
  name: string;
  title?: string;
  unassigned?: boolean;
  /** Active exhibitions this person is formally staffed on (with their role). */
  staffing: { member: ProjectMember; project: Project; role?: string }[];
  /** Distinct roles held across active exhibitions. */
  roles: string[];
  /** Open assigned work items across active exhibitions. */
  openItems: Assignment[];
  overdue: number;
  waiting: number;
  counts: Record<WorkKind, number>;
}

export function TeamScreen({ ctx }: { ctx: Ctx }) {
  const { today } = ctx;
  const admin = ctx.can("admin");
  const data = useMemo(() => filterPortfolio(ctx.data, ctx.filter, { me: ctx.me, today }), [ctx.data, ctx.filter, ctx.me, today]);
  const [view, setView] = useState<TeamView>("projects");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [removing, setRemoving] = useState<ProjectMember>();
  const pageRef = useRef<HTMLDivElement>(null);

  const activeProjects = useMemo(() => data.projects.filter((p) => !isFinished(p)), [data.projects]);
  const activeProjectById = useMemo(() => new Map(activeProjects.map((p) => [p.id, p])), [activeProjects]);
  const galleryById = useMemo(() => new Map(data.galleries.map((g) => [g.id, g])), [data.galleries]);
  const siteById = useMemo(() => new Map(data.locations.map((l) => [l.id, l])), [data.locations]);
  const userByName = useMemo(() => new Map(ctx.users.map((u) => [u.name.trim().toLowerCase(), u])), [ctx.users]);

  const programmes = useMemo(() => {
    const ix = indexPortfolio(data);
    return activeProjects.map((p) => planProject(p, ix, today));
  }, [data, activeProjects, today]);

  const programmeById = useMemo(() => new Map(programmes.map((p) => [p.project.id, p])), [programmes]);
  const allWork = useMemo(() => assignments(data, programmes, today), [data, programmes, today]);

  // Open actionable work grouped by project (excludes gate decisions, done, and waiting-for-approval items).
  const openWorkByProject = useMemo(() => {
    const map = new Map<string, Assignment[]>();
    for (const a of allWork) {
      if (a.approver || a.kind === "gate") continue;
      if (a.state === "done" || a.state === "review") continue;
      const list = map.get(a.projectId);
      if (list) list.push(a);
      else map.set(a.projectId, [a]);
    }
    return map;
  }, [allWork]);

  // All distinct museum roles currently assigned across active exhibitions.
  const availableRoles = useMemo(() => {
    const set = new Set<string>();
    for (const m of data.projectMembers) {
      if (!activeProjectById.has(m.projectId)) continue;
      if (m.role?.trim()) set.add(m.role.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [data.projectMembers, activeProjectById]);

  const { people, unassignedRow, maxLoad, totalOpen, totalOverdue } = useMemo(() => {
    const map = new Map<string, PersonRow>();
    const ensure = (name: string): PersonRow => {
      const k = name.trim().toLowerCase();
      let row = map.get(k);
      if (!row) {
        const u = userByName.get(k);
        row = {
          key: k,
          name: u?.name ?? name.trim(),
          title: u?.title,
          staffing: [],
          roles: [],
          openItems: [],
          overdue: 0,
          waiting: 0,
          counts: { requirement: 0, milestone: 0, raid: 0, request: 0 }
        };
        map.set(k, row);
      }
      return row;
    };

    for (const m of data.projectMembers) {
      const pr = activeProjectById.get(m.projectId);
      if (!pr || !m.name?.trim()) continue;
      const row = ensure(m.name);
      row.staffing.push({ member: m, project: pr, role: m.role?.trim() || undefined });
    }

    const unassigned: PersonRow = {
      key: "__unassigned__",
      name: "Unassigned",
      unassigned: true,
      staffing: [],
      roles: [],
      openItems: [],
      overdue: 0,
      waiting: 0,
      counts: { requirement: 0, milestone: 0, raid: 0, request: 0 }
    };

    let openTotal = 0;
    let overdueTotal = 0;

    for (const a of allWork) {
      if (a.approver || a.kind === "gate") continue;
      if (a.state === "done") continue;
      const ownerName = a.owner?.trim();
      const target = ownerName ? ensure(ownerName) : unassigned;
      if (a.state === "review") {
        target.waiting++;
      } else {
        target.openItems.push(a);
        target.counts[a.kind]++;
        if (ownerName) openTotal++;
        if (a.overdue) {
          target.overdue++;
          if (ownerName) overdueTotal++;
        }
      }
    }

    const list: PersonRow[] = [];
    let peak = 1;
    for (const r of map.values()) {
      const roleSet = new Set(r.staffing.map((s) => s.role).filter(Boolean) as string[]);
      r.roles = [...roleSet];
      r.staffing.sort((a, b) => a.project.name.localeCompare(b.project.name));
      if (r.openItems.length > peak) peak = r.openItems.length;
      list.push(r);
    }
    if (unassigned.openItems.length > peak) peak = unassigned.openItems.length;

    list.sort((a, b) =>
      b.overdue - a.overdue
      || b.openItems.length - a.openItems.length
      || b.staffing.length - a.staffing.length
      || a.name.localeCompare(b.name)
    );

    return {
      people: list,
      unassignedRow: unassigned.openItems.length > 0 ? unassigned : undefined,
      maxLoad: peak,
      totalOpen: openTotal,
      totalOverdue: overdueTotal
    };
  }, [data.projectMembers, activeProjectById, allWork, userByName]);

  const filteredPeople = useMemo(() => {
    const matches = (r: PersonRow) => {
      if (roleFilter !== "all" && !r.roles.some((x) => x.toLowerCase() === roleFilter.toLowerCase())) return false;
      if (!matchesSearch(search, [r.name, r.title, ...r.roles, ...r.staffing.map((s) => s.project.name)])) return false;
      return true;
    };
    return people.filter(matches);
  }, [people, roleFilter, search]);

  const timeline = useMemo(() => {
    if (roleFilter === "all" && !search.trim()) return capacityTimeline(allWork, today);
    const allowedNames = new Set(filteredPeople.map((p) => p.key));
    const scopedWork = allWork.filter((a) => a.owner && allowedNames.has(a.owner.trim().toLowerCase()));
    return capacityTimeline(scopedWork, today);
  }, [allWork, today, roleFilter, search, filteredPeople]);

  const activeInsp = inspectorOfRoute(ctx.route);
  const toggleRow = (key: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  // Group active exhibitions by site for the default "By exhibition" view.
  const siteGroups = useMemo(() => {
    const groups = new Map<string, { key: string; name: string; color?: string; projects: Project[] }>();
    for (const p of activeProjects) {
      const members = data.projectMembers.filter((m) => m.projectId === p.id);
      const work = openWorkByProject.get(p.id) ?? [];
      if (roleFilter !== "all" && !members.some((m) => m.role?.toLowerCase() === roleFilter.toLowerCase())) continue;
      const g = galleryById.get(p.galleryId);
      const s = g ? siteById.get(g.locationId) : undefined;
      if (!matchesSearch(search, [
        p.name, g?.name, s?.name,
        ...members.map((m) => m.name),
        ...members.map((m) => m.role),
        ...work.map((w) => w.owner),
        ...work.map((w) => w.name)
      ])) continue;
      const key = s?.id ?? "_other";
      const grp = groups.get(key) ?? { key, name: s?.name ?? "Other", color: s?.color, projects: [] };
      grp.projects.push(p);
      groups.set(key, grp);
    }
    for (const grp of groups.values()) {
      grp.projects.sort((a, b) => (a.opening ?? "9999").localeCompare(b.opening ?? "9999") || a.name.localeCompare(b.name));
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [activeProjects, data.projectMembers, openWorkByProject, galleryById, siteById, roleFilter, search]);

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Team</h1>
            <div className="gp-seg" role="group" aria-label="Team view">
              <button type="button" className="gp-seg-btn" aria-pressed={view === "projects"} onClick={() => setView("projects")}>
                By exhibition
              </button>
              <button type="button" className="gp-seg-btn" aria-pressed={view === "people"} onClick={() => setView("people")}>
                By person
              </button>
            </div>
          </header>
          <div className="gp-page-filters gp-commandbar">
            <Filters
              data={ctx.data}
              filter={ctx.filter}
              onChange={ctx.setFilter}
              ariaLabel="Filter team"
              extraFields={
                <div className="gp-filterpop-field">
                  <span className="gp-viewpop-label" id="gp-role-filter-label">Role</span>
                  <Dropdown size="small" className="gp-filter" aria-labelledby="gp-role-filter-label"
                    value={roleFilter === "all" ? "All roles" : roleFilter}
                    selectedOptions={[roleFilter]}
                    onOptionSelect={(_, d) => setRoleFilter(d.optionValue ?? "all")}>
                    <Option value="all" text="All roles">All roles</Option>
                    {availableRoles.map((r) => <Option key={r} value={r} text={r}>{r}</Option>)}
                  </Dropdown>
                </div>
              }
              extraChips={roleFilter !== "all" ? [{ key: "role", k: "Role", v: roleFilter, clear: () => setRoleFilter("all") }] : undefined}
              onClearExtra={() => setRoleFilter("all")}
            />
            <span className="gp-spacer" />
            <FindBox label="Find a person, role or exhibition" value={search} onChange={setSearch} />
          </div>
        </div>
      </div>

      <div className="gp-page gp-page-wide">
        <SaveErrorBar ctx={ctx} />

        {/* Quiet 3-stat capacity pulse */}
        <section className="gp-team-stats" aria-label="Team workload summary">
          <div className="gp-team-stat">
            <span className="gp-team-stat-k">Active team</span>
            <span className="gp-team-stat-v">{people.length}</span>
            <span className="gp-team-stat-sub">across {activeProjects.length} active {activeProjects.length === 1 ? "exhibition" : "exhibitions"}</span>
          </div>
          <div className="gp-team-stat">
            <span className="gp-team-stat-k">Open assigned work</span>
            <span className={"gp-team-stat-v" + (totalOverdue > 0 ? " is-bad" : "")}>{totalOpen}</span>
            <span className="gp-team-stat-sub">
              {totalOverdue > 0 ? `${totalOverdue} overdue` : "Nothing overdue"}
            </span>
          </div>
          {unassignedRow ? (
            <button type="button" className="gp-team-stat is-btn" onClick={() => { setView("people"); setRoleFilter("all"); setSearch(""); setExpanded((p) => new Set(p).add("__unassigned__")); }}>
              <span className="gp-team-stat-k">Unassigned work <ChevronRight12Regular aria-hidden="true" /></span>
              <span className="gp-team-stat-v is-warn">{unassignedRow.openItems.length}</span>
              <span className="gp-team-stat-sub">
                {unassignedRow.overdue > 0 ? `${unassignedRow.overdue} overdue · needs an owner` : "Needs an owner"}
              </span>
            </button>
          ) : (
            <div className="gp-team-stat">
              <span className="gp-team-stat-k">Unassigned work</span>
              <span className="gp-team-stat-v">0</span>
              <span className="gp-team-stat-sub">All open work has an owner</span>
            </div>
          )}
        </section>

        {/* 10-month delivery workload curve directly below KPIs */}
        <section className="gp-panel gp-cap-panel" aria-label="Portfolio workload over time">
          <header className="gp-capacity-head">
            <div className="gp-cap-headtitle">
              <h2>Workload by month</h2>
              <span className="gp-cap-tl-meta">
                {timeline.totalInWindow} {timeline.totalInWindow === 1 ? "item" : "items"} in 10-mo window · peak {timeline.peak}/mo
              </span>
            </div>
            <span className="gp-spacer" />
            <div className="gp-capacity-legend" aria-hidden="true">
              <span className="gp-cap-legitem"><i className="gp-cap-swatch is-req" />Requirements</span>
              <span className="gp-cap-legitem"><i className="gp-cap-swatch is-ms" />Milestones</span>
              <span className="gp-cap-legitem"><i className="gp-cap-swatch is-raid" />Project log</span>
              <span className="gp-cap-legitem"><i className="gp-cap-swatch is-reqst" />Spending</span>
            </div>
          </header>
          <CapacityCurve months={timeline.months} peak={timeline.peak} />
        </section>

        {/* Primary read: who is assigned to each exhibition & what they are working on (or pivoted by person) */}
        {view === "projects" ? (
          <section className="gp-team-projgrid" aria-label="Team by exhibition">
            {siteGroups.map((grp) => (
              <div key={grp.key} className="gp-panel gp-panel-flush">
                <div className="gp-tabletools">
                  <span className="gp-swatch" style={{ background: grp.color ?? "var(--gp-line)" }} aria-hidden="true" />
                  <h2>{grp.name}</h2>
                  <span className="gp-count">{grp.projects.length}</span>
                  <span className="gp-spacer" />
                  <span className="gp-muted gp-small">Click a person to inspect their open items</span>
                </div>
                <ul className="gp-staff-list">
                  {grp.projects.map((pr) => (
                    <ExhibitionStaffCard
                      key={pr.id}
                      ctx={ctx}
                      project={pr}
                      programme={programmeById.get(pr.id)}
                      galleryName={shortName(galleryById.get(pr.galleryId)?.name ?? "")}
                      members={data.projectMembers.filter((m) => m.projectId === pr.id).sort((a, b) => a.name.localeCompare(b.name))}
                      work={openWorkByProject.get(pr.id) ?? []}
                      expanded={expanded}
                      onToggle={toggleRow}
                      today={today}
                      activeInsp={activeInsp}
                      admin={admin}
                      onRemove={setRemoving}
                    />
                  ))}
                </ul>
              </div>
            ))}
            {siteGroups.length === 0 && (
              <section className="gp-panel gp-empty-panel">
                <p className="gp-muted">
                  {isFiltered(ctx.filter) || roleFilter !== "all" || search.trim()
                    ? "No active exhibitions match these filters."
                    : "No active exhibitions yet."}
                </p>
                {(isFiltered(ctx.filter) || roleFilter !== "all" || search.trim()) && (
                  <Button size="small" onClick={() => { ctx.setFilter({}); setRoleFilter("all"); setSearch(""); }}>Clear filters</Button>
                )}
              </section>
            )}
          </section>
        ) : (
          <section className="gp-panel" aria-label="People and workload">
            <header className="gp-capacity-head">
              <h2>People &amp; roles</h2>
              <span className="gp-count">{filteredPeople.length}</span>
              <span className="gp-spacer" />
              <span className="gp-muted gp-small">Click a person to inspect their exhibitions and open items</span>
            </header>

            <div className="gp-cap-cols" aria-hidden="true">
              <span>Person &amp; roles</span>
              <span>Open workload</span>
              <span className="gp-num">Items</span>
            </div>

            <ul className="gp-cap-list gp-team-list">
              {unassignedRow && roleFilter === "all" && !search.trim() && (
                <PersonCapacityItem
                  row={unassignedRow}
                  maxLoad={maxLoad}
                  expanded={expanded.has(unassignedRow.key)}
                  onToggle={() => toggleRow(unassignedRow.key)}
                  ctx={ctx}
                  today={today}
                  activeInsp={activeInsp}
                />
              )}
              {filteredPeople.map((r) => (
                <PersonCapacityItem
                  key={r.key}
                  row={r}
                  maxLoad={maxLoad}
                  expanded={expanded.has(r.key)}
                  onToggle={() => toggleRow(r.key)}
                  ctx={ctx}
                  today={today}
                  activeInsp={activeInsp}
                />
              ))}
            </ul>
            {filteredPeople.length === 0 && !(unassignedRow && roleFilter === "all" && !search.trim()) && (
              <div className="gp-empty-work" style={{ padding: "24px 16px" }}>
                <p className="gp-muted" style={{ margin: 0 }}>
                  {isFiltered(ctx.filter) || roleFilter !== "all" || search.trim()
                    ? "No team members match these filters."
                    : "No team members assigned to active exhibitions yet."}
                </p>
                {(isFiltered(ctx.filter) || roleFilter !== "all" || search.trim()) && (
                  <Button size="small" onClick={() => { ctx.setFilter({}); setRoleFilter("all"); setSearch(""); }}>Clear filters</Button>
                )}
              </div>
            )}
          </section>
        )}

        <SyncFooter ctx={ctx} />
      </div>

      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          action="Remove"
          body="They come off this exhibition's team; their past work stays."
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            const m = removing;
            setRemoving(undefined);
            ctx.apply(`${m.name} removed`, unassign(m));
          }}
        />
      )}
    </div>
  );
}

/** Reusable clickable list of open work items that open in the docked right-side Inspector rail. */
function WorkItemList({ items, ctx, today, activeInsp }: {
  items: Assignment[]; ctx: Ctx; today: string; activeInsp?: { type: string; id: string };
}) {
  return (
    <ul className="gp-cap-items">
      {items.map((a) => {
        const target = assignmentInspector(a.target);
        const isSel = activeInsp?.type === target.type && activeInsp.id === target.id;
        return (
          <li key={a.key}>
            <button type="button" className={"gp-cap-work" + (isSel ? " is-selected" : "")}
              onClick={() => ctx.open(target)}>
              <span className="gp-pill is-neutral">{KIND_LABEL[a.kind]}</span>
              <div className="gp-cap-workmain">
                <span className="gp-cap-workname">{a.name}</span>
                {a.partOf && <span className="gp-cap-workmeta">{a.partOf}</span>}
              </div>
              {a.due && (
                <span className={"gp-cap-workdue" + (a.overdue ? " is-overdue" : "")} title={fmtDay(a.due)}>
                  {dueText(a.due, today)}
                </span>
              )}
              <span className="gp-cap-open" aria-hidden="true"><ChevronRight12Regular /></span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Per-exhibition staffing card: who is assigned, their museum role, and what they are working on right now. */
function ExhibitionStaffCard({ ctx, project, programme, galleryName, members, work, expanded, onToggle, today, activeInsp, admin, onRemove }: {
  ctx: Ctx; project: Project; programme?: Programme; galleryName: string; members: ProjectMember[];
  work: Assignment[]; expanded: Set<string>; onToggle(key: string): void;
  today: string; activeInsp?: { type: string; id: string }; admin: boolean;
  onRemove(m: ProjectMember): void;
}) {
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState<string>();
  const [pickRole, setPickRole] = useState<string>("");

  const free = ctx.users.filter((u) => !members.some((m) => m.userId === u.id || (!m.userId && m.name.toLowerCase() === u.name.toLowerCase())));

  // Bucket open work on this exhibition by owner name (case-insensitive) + unassigned.
  const { workByOwner, unassignedWork, extraOwners, totalOverdue } = useMemo(() => {
    const byOwner = new Map<string, Assignment[]>();
    const unassigned: Assignment[] = [];
    let overdue = 0;
    for (const a of work) {
      if (a.overdue) overdue++;
      const k = a.owner?.trim().toLowerCase();
      if (!k) {
        unassigned.push(a);
      } else {
        const list = byOwner.get(k);
        if (list) list.push(a);
        else byOwner.set(k, [a]);
      }
    }
    const memberKeys = new Set(members.map((m) => m.name.trim().toLowerCase()));
    const extras: { key: string; name: string; items: Assignment[] }[] = [];
    for (const [k, items] of byOwner.entries()) {
      if (!memberKeys.has(k)) {
        extras.push({ key: k, name: items[0].owner!.trim(), items });
      }
    }
    extras.sort((a, b) => a.name.localeCompare(b.name));
    return { workByOwner: byOwner, unassignedWork: unassigned, extraOwners: extras, totalOverdue: overdue };
  }, [work, members]);

  const add = () => {
    const out = assignPerson(ctx.data, project.id, ctx.users.find((u) => u.id === pick), () => tempId("pm"), pickRole || undefined);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(out.summary[0], out);
    setPick(undefined);
    setPickRole("");
    setAdding(false);
  };

  const quickAddOwner = (ownerName: string) => {
    const user = ctx.users.find((u) => u.name.trim().toLowerCase() === ownerName.trim().toLowerCase());
    if (!user) {
      ctx.toast(ctx.users.length === 0 ? "Directory unavailable." : `${ownerName} isn't in the user directory.`, "info");
      if (free.length > 0) setAdding(true);
      return;
    }
    const out = assignPerson(ctx.data, project.id, user, () => tempId("pm"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(out.summary[0], out);
  };

  const stageName = programme?.currentGate?.phase.name;
  const subParts = [
    galleryName,
    project.opening ? `Opens ${fmtDay(project.opening, true)}` : undefined,
    stageName
  ].filter(Boolean);

  const hasAnyRows = members.length > 0 || extraOwners.length > 0 || unassignedWork.length > 0;

  return (
    <li className="gp-staff-item">
      <div className="gp-staff-head">
        <div className="gp-staff-titlewrap">
          <button type="button" className="gp-link-btn gp-staff-proj" onClick={() => ctx.open({ type: "project", id: project.id })}>
            <span>{project.name}</span>
          </button>
          {subParts.length > 0 && (
            <span className="gp-staff-meta">{subParts.join(" · ")}</span>
          )}
        </div>
        <span className="gp-spacer" />
        <div className="gp-staff-headend">
          <span className="gp-staff-counts">
            <span>{members.length} {members.length === 1 ? "person" : "people"}</span>
            <span aria-hidden="true">·</span>
            <span>{work.length} open</span>
            {totalOverdue > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="gp-staff-overdue">{totalOverdue} overdue</span>
              </>
            )}
          </span>
          {admin && !adding && (
            <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setAdding(true)}>Assign</Button>
          )}
        </div>
      </div>

      {!hasAnyRows && !adding ? (
        <p className="gp-staff-empty">No team members assigned yet.</p>
      ) : (
        <ul className="gp-staff-rows">
          {members.map((m) => {
            const items = workByOwner.get(m.name.trim().toLowerCase()) ?? [];
            const overdue = items.filter((a) => a.overdue).length;
            const rowKey = `proj:${project.id}:m:${m.id}`;
            const isOpen = expanded.has(rowKey);
            const hasWork = items.length > 0;
            return (
              <li key={m.id} className={"gp-staff-rowwrap" + (isOpen ? " is-expanded" : "")}>
                <div className="gp-staff-row">
                  <button
                    type="button"
                    className={"gp-staff-rowmain" + (hasWork ? "" : " is-static")}
                    aria-expanded={hasWork ? isOpen : undefined}
                    disabled={!hasWork}
                    onClick={() => hasWork && onToggle(rowKey)}
                  >
                    <span className="gp-staff-chev" aria-hidden="true">
                      {hasWork ? (isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />) : null}
                    </span>
                    <span className="gp-staff-avatar" aria-hidden="true">{initials(m.name)}</span>
                    <span className="gp-staff-mname">{m.name}</span>
                  </button>

                  <div className="gp-staff-rolecell">
                    {admin ? (
                      <Dropdown
                        size="small"
                        className={"gp-role-pill" + (m.role ? "" : " is-unset")}
                        aria-label={`Role for ${m.name} on ${project.name}`}
                        placeholder="Add role"
                        value={m.role ?? ""}
                        selectedOptions={m.role ? [m.role] : [""]}
                        onOptionSelect={(_, d) => {
                          const next = d.optionValue || undefined;
                          if ((m.role ?? "") === (next ?? "")) return;
                          const out = updateMemberRole(m, next);
                          ctx.apply(out.summary[0], out);
                        }}>
                        <Option value="" text="No role">No role</Option>
                        {m.role && !MUSEUM_ROLES.includes(m.role) && <Option value={m.role} text={m.role}>{m.role}</Option>}
                        {MUSEUM_ROLES.map((r) => <Option key={r} value={r} text={r}>{r}</Option>)}
                      </Dropdown>
                    ) : (
                      m.role ? <span className="gp-pill is-neutral">{m.role}</span> : <span className="gp-staff-norole">Team member</span>
                    )}
                  </div>

                  <button
                    type="button"
                    className={"gp-staff-workbtn" + (hasWork ? "" : " is-static")}
                    disabled={!hasWork}
                    tabIndex={-1}
                    aria-hidden="true"
                    onClick={() => hasWork && onToggle(rowKey)}
                  >
                    {hasWork ? (
                      <>
                        <span className="gp-staff-worksum">{summarizeWork(items)}</span>
                        {overdue > 0 && <><span className="gp-muted" aria-hidden="true">·</span><span className="gp-staff-overdue">{overdue} overdue</span></>}
                      </>
                    ) : (
                      <span className="gp-staff-clear">No open items</span>
                    )}
                  </button>

                  {admin && (
                    <div className="gp-staff-rm">
                      <Tooltip content={`Remove ${m.name}`} relationship="label">
                        <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Remove ${m.name}`}
                          onClick={() => onRemove(m)} />
                      </Tooltip>
                    </div>
                  )}
                </div>

                {isOpen && hasWork && (
                  <div className="gp-staff-detail">
                    <WorkItemList items={items} ctx={ctx} today={today} activeInsp={activeInsp} />
                  </div>
                )}
              </li>
            );
          })}

          {extraOwners.map((ex) => {
            const overdue = ex.items.filter((a) => a.overdue).length;
            const rowKey = `proj:${project.id}:ex:${ex.key}`;
            const isOpen = expanded.has(rowKey);
            return (
              <li key={ex.key} className={"gp-staff-rowwrap" + (isOpen ? " is-expanded" : "")}>
                <div className="gp-staff-row">
                  <button type="button" className="gp-staff-rowmain" aria-expanded={isOpen} onClick={() => onToggle(rowKey)}>
                    <span className="gp-staff-chev" aria-hidden="true">
                      {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                    </span>
                    <span className="gp-staff-avatar is-muted" aria-hidden="true">{initials(ex.name)}</span>
                    <span className="gp-staff-mname">{ex.name}</span>
                  </button>

                  <div className="gp-staff-rolecell">
                    {admin ? (
                      <Button size="small" appearance="subtle" icon={<Add16Regular />} className="gp-staff-quickadd"
                        onClick={() => quickAddOwner(ex.name)}>
                        Add to team
                      </Button>
                    ) : (
                      <span className="gp-staff-norole">Not on roster</span>
                    )}
                  </div>

                  <button type="button" className="gp-staff-workbtn" tabIndex={-1} aria-hidden="true" onClick={() => onToggle(rowKey)}>
                    <span className="gp-staff-worksum">{summarizeWork(ex.items)}</span>
                    {overdue > 0 && <><span className="gp-muted" aria-hidden="true">·</span><span className="gp-staff-overdue">{overdue} overdue</span></>}
                  </button>

                  {admin && <div className="gp-staff-rm" aria-hidden="true" />}
                </div>

                {isOpen && (
                  <div className="gp-staff-detail">
                    <WorkItemList items={ex.items} ctx={ctx} today={today} activeInsp={activeInsp} />
                  </div>
                )}
              </li>
            );
          })}

          {unassignedWork.length > 0 && (() => {
            const overdue = unassignedWork.filter((a) => a.overdue).length;
            const rowKey = `proj:${project.id}:unassigned`;
            const isOpen = expanded.has(rowKey);
            return (
              <li className={"gp-staff-rowwrap is-unassigned" + (isOpen ? " is-expanded" : "")}>
                <div className="gp-staff-row">
                  <button type="button" className="gp-staff-rowmain" aria-expanded={isOpen} onClick={() => onToggle(rowKey)}>
                    <span className="gp-staff-chev" aria-hidden="true">
                      {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                    </span>
                    <span className="gp-staff-avatar is-warn" aria-hidden="true"><Warning16Regular /></span>
                    <span className="gp-staff-mname">Unassigned</span>
                  </button>

                  <div className="gp-staff-rolecell">
                    <span className="gp-staff-norole">Needs an owner</span>
                  </div>

                  <button type="button" className="gp-staff-workbtn" tabIndex={-1} aria-hidden="true" onClick={() => onToggle(rowKey)}>
                    <span className="gp-staff-worksum">{summarizeWork(unassignedWork)}</span>
                    {overdue > 0 && <><span className="gp-muted" aria-hidden="true">·</span><span className="gp-staff-overdue">{overdue} overdue</span></>}
                  </button>

                  {admin && <div className="gp-staff-rm" aria-hidden="true" />}
                </div>

                {isOpen && (
                  <div className="gp-staff-detail">
                    <WorkItemList items={unassignedWork} ctx={ctx} today={today} activeInsp={activeInsp} />
                  </div>
                )}
              </li>
            );
          })()}
        </ul>
      )}

      {adding && admin && (
        <div className="gp-staff-add">
          {ctx.users.length === 0 ? (
            <span className="gp-muted gp-small">Directory unavailable.</span>
          ) : free.length === 0 ? (
            <span className="gp-muted gp-small">Everyone in the directory is already on this project.</span>
          ) : (
            <>
              <Dropdown size="small" aria-label="Person" placeholder="Pick person"
                value={ctx.users.find((u) => u.id === pick)?.name ?? ""}
                selectedOptions={pick ? [pick] : []}
                onOptionSelect={(_, d) => setPick(d.optionValue)}>
                {free.map((u) => <Option key={u.id} value={u.id} text={u.name}>{u.title ? `${u.name} · ${u.title}` : u.name}</Option>)}
              </Dropdown>
              <Dropdown size="small" aria-label="Role" placeholder="Role (optional)"
                value={pickRole}
                selectedOptions={pickRole ? [pickRole] : []}
                onOptionSelect={(_, d) => setPickRole(d.optionValue ?? "")}>
                <Option value="" text="No role">No role</Option>
                {MUSEUM_ROLES.map((r) => <Option key={r} value={r} text={r}>{r}</Option>)}
              </Dropdown>
              <Button size="small" appearance="primary" disabled={!pick} onClick={add}>Add</Button>
            </>
          )}
          <Button size="small" appearance="subtle" onClick={() => { setAdding(false); setPick(undefined); setPickRole(""); }}>Cancel</Button>
        </div>
      )}
    </li>
  );
}

const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function fullMonthName(ym: string): string {
  const mIdx = Number(ym.slice(5, 7)) - 1;
  return `${MONTH_FULL[mIdx] ?? ym} ${ym.slice(0, 4)}`;
}

/** Fritsch–Carlson monotone cubic Bezier path through sorted (x, y) points (never overshoots 0 or peaks). */
function monotoneCubicSegments(pts: [number, number][], moveTo = true): string {
  const n = pts.length;
  if (!n) return "";
  const f = (v: number) => v.toFixed(1);
  if (n === 1) return `${moveTo ? "M" : "L"}${f(pts[0][0])},${f(pts[0][1])}`;
  const d: number[] = [];
  const h: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    h.push(dx);
    d.push(dx === 0 ? 0 : (pts[i + 1][1] - pts[i][1]) / dx);
  }
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const sq = a * a + b * b;
      if (sq > 9) {
        const tau = 3 / Math.sqrt(sq);
        m[i] = tau * a * d[i];
        m[i + 1] = tau * b * d[i];
      }
    }
  }
  let path = `${moveTo ? "M" : "L"}${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const dx3 = h[i] / 3;
    path += ` C${f(x0 + dx3)},${f(y0 + m[i] * dx3)} ${f(x1 - dx3)},${f(y1 - m[i + 1] * dx3)} ${f(x1)},${f(y1)}`;
  }
  return path;
}

/** Smooth stacked 10-month workload area chart (Requirements, Milestones, RAID, Spending) with polished tooltips. */
function CapacityCurve({ months, peak }: { months: CapacityMonth[]; peak: number }) {
  const n = months.length;
  const W = 1000;
  const H = 112;
  const padTop = 24;
  const padBot = 6;
  const plotH = H - padTop - padBot;
  const xAt = (i: number) => ((i + 0.5) / n) * W;
  const yAt = (v: number) => H - padBot - (v / Math.max(1, peak)) * plotH;

  const series: { key: WorkKind; cls: string; label: string; color: string; gradId: string }[] = [
    { key: "requirement", cls: "is-req", label: "Requirements", color: "#2c6b9e", gradId: "gp-grad-req" },
    { key: "milestone", cls: "is-ms", label: "Milestones", color: "#3a7a72", gradId: "gp-grad-ms" },
    { key: "raid", cls: "is-raid", label: "Project log", color: "#c4723c", gradId: "gp-grad-raid" },
    { key: "request", cls: "is-reqst", label: "Spending", color: "#5c7a58", gradId: "gp-grad-reqst" }
  ];

  const bands = useMemo(() => {
    const base = months.map(() => 0);
    return series.map((s) => {
      const top = months.map((m, i) => base[i] + (m.counts[s.key] ?? 0));
      const upperPts: [number, number][] = top.map((v, i) => [xAt(i), yAt(v)]);
      const lowerPts: [number, number][] = [...base].reverse().map((v, ri) => [xAt(n - 1 - ri), yAt(v)]);
      for (let i = 0; i < n; i++) base[i] = top[i];
      const d = `${monotoneCubicSegments(upperPts, true)} ${monotoneCubicSegments(lowerPts, false)} Z`;
      return { ...s, d };
    });
  }, [months, peak]);

  const totalPath = useMemo(
    () => monotoneCubicSegments(months.map((m, i) => [xAt(i), yAt(m.total)] as [number, number]), true),
    [months, peak]
  );
  const curIdx = months.findIndex((m) => m.isCurrent);
  const midVal = Math.round(peak / 2);

  return (
    <div className="gp-cap-area-wrap">
      <svg className="gp-cap-area-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          {series.map((s) => (
            <linearGradient key={s.gradId} id={s.gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity="0.68" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0.24" />
            </linearGradient>
          ))}
        </defs>
        {curIdx > 0 && <rect className="gp-cap-pastwash" x={0} y={0} width={(curIdx / n) * W} height={H - padBot} />}
        <line className="gp-cap-gridline" x1={0} y1={yAt(peak)} x2={W} y2={yAt(peak)} />
        {midVal > 0 && midVal < peak && (
          <line className="gp-cap-gridline" x1={0} y1={yAt(midVal)} x2={W} y2={yAt(midVal)} />
        )}
        <line className="gp-cap-baseline" x1={0} y1={H - padBot} x2={W} y2={H - padBot} />
        {bands.map((b) => (
          <path key={b.key} className="gp-cap-areaband" fill={`url(#${b.gradId})`} d={b.d} />
        ))}
        <path className="gp-cap-totalline" d={totalPath} />
        {curIdx >= 0 && <line className="gp-cap-nowline" x1={xAt(curIdx)} y1={8} x2={xAt(curIdx)} y2={H - padBot} />}
      </svg>

      {/* Quiet Y-axis scale references */}
      <div className="gp-cap-yaxis" aria-hidden="true">
        <span style={{ top: `${yAt(peak)}px` }}>{peak}</span>
        {midVal > 0 && midVal < peak && <span style={{ top: `${yAt(midVal)}px` }}>{midVal}</span>}
      </div>

      <div className="gp-cap-area-cols">
        {months.map((m) => {
          const statusText = m.total === 0
            ? "No dated items due"
            : m.open === 0
              ? `All ${m.done} done`
              : m.done === 0
                ? `All ${m.open} open`
                : `${m.open} open · ${m.done} done`;

          return (
            <Tooltip
              key={m.month}
              withArrow
              positioning="above"
              relationship="description"
              content={{
                className: "gp-cap-tooltip",
                children: (
                  <div className="gp-cap-tip">
                    <div className="gp-cap-tip-head">
                      <div className="gp-cap-tip-title">
                        <b>{fullMonthName(m.month)}</b>
                        {m.isCurrent && <span className="gp-cap-tip-badge">This month</span>}
                      </div>
                      <span className="gp-cap-tip-total">{m.total} {m.total === 1 ? "item" : "items"}</span>
                    </div>

                    {m.total > 0 && (
                      <div className="gp-cap-tip-bar" aria-hidden="true">
                        {series.map((s) =>
                          m.counts[s.key] > 0
                            ? <span key={s.key} className={`gp-cap-seg ${s.cls}`} style={{ flex: m.counts[s.key] }} />
                            : null
                        )}
                      </div>
                    )}

                    <span className={m.total === 0 ? "gp-cap-tip-empty" : "gp-cap-tip-status"}>{statusText}</span>

                    {m.total > 0 && (
                      <>
                        <div className="gp-cap-tip-kinds">
                          {series.map((s) =>
                            m.counts[s.key] > 0 ? (
                              <span key={s.key} className="gp-cap-tip-kitem">
                                <i className={`gp-cap-swatch ${s.cls}`} />
                                <span>{s.label}</span>
                                <b>{m.counts[s.key]}</b>
                              </span>
                            ) : null
                          )}
                        </div>
                        {m.owners.length > 0 && (
                          <div className="gp-cap-tip-sec">
                            <span className="gp-cap-tip-label">Assigned to</span>
                            <ul className="gp-cap-tip-owners">
                              {m.owners.slice(0, 5).map((o) => (
                                <li key={o.name}>
                                  <span className="gp-cap-tip-oname">{o.name}</span>
                                  <b>{o.count}</b>
                                </li>
                              ))}
                              {m.owners.length > 5 && <li className="gp-cap-tip-more">+{m.owners.length - 5} more</li>}
                            </ul>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )
              }}
            >
              <div
                className={"gp-cap-acol" + (m.isCurrent ? " is-current" : "") + (m.isPast ? " is-past" : "")}
                tabIndex={0}
                role="group"
                aria-label={`${m.label}: ${m.total} ${m.total === 1 ? "item" : "items"}`}
              >
                <div className="gp-cap-aplot">
                  <span className="gp-cap-crosshair" aria-hidden="true" />
                  {m.total > 0 && (
                    <div className="gp-cap-apoint" style={{ top: `${yAt(m.total)}px` }}>
                      <span className="gp-cap-apcount">{m.total}</span>
                      <span className="gp-cap-adot" />
                    </div>
                  )}
                </div>
                <span className="gp-cap-mlabel">{m.label}</span>
              </div>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

/** Expandable per-person workload row with role summary, stacked bar, and clickable work items. */
function PersonCapacityItem({ row, maxLoad, expanded, onToggle, ctx, today, activeInsp }: {
  row: PersonRow; maxLoad: number; expanded: boolean; onToggle(): void;
  ctx: Ctx; today: string; activeInsp?: { type: string; id: string };
}) {
  const total = row.openItems.length;
  const barPct = total > 0 ? Math.max(8, (total / Math.max(1, maxLoad)) * 100) : 0;

  // Group open items by project so the expanded detail reads cleanly.
  const byProject = useMemo(() => {
    const map = new Map<string, { projectId: string; project: string; items: Assignment[] }>();
    for (const a of row.openItems) {
      let grp = map.get(a.projectId);
      if (!grp) {
        grp = { projectId: a.projectId, project: a.project, items: [] };
        map.set(a.projectId, grp);
      }
      grp.items.push(a);
    }
    return [...map.values()].sort((a, b) => a.project.localeCompare(b.project));
  }, [row.openItems]);

  const roleLine = row.unassigned
    ? "Open items without an owner"
    : [
        row.roles.length ? row.roles.join(", ") : row.title,
        row.staffing.length ? `${row.staffing.length} ${row.staffing.length === 1 ? "exhibition" : "exhibitions"}` : undefined
      ].filter(Boolean).join(" · ");

  return (
    <li className={"gp-cap-item" + (expanded ? " is-expanded" : "") + (row.unassigned ? " is-unassigned" : "")}>
      <button type="button" className="gp-cap-row" aria-expanded={expanded} onClick={onToggle}>
        <div className="gp-cap-who">
          {expanded ? <ChevronDown16Regular className="gp-muted" aria-hidden="true" /> : <ChevronRight16Regular className="gp-muted" aria-hidden="true" />}
          <span className={"gp-cap-avatar" + (row.unassigned ? " is-warn" : "")} aria-hidden="true">
            {row.unassigned ? <Warning16Regular /> : initials(row.name)}
          </span>
          <div className="gp-cap-id">
            <span className="gp-cap-name">{row.name}</span>
            {roleLine && <span className="gp-cap-proj" title={roleLine}>{roleLine}</span>}
          </div>
        </div>
        <div className="gp-cap-track" aria-hidden="true">
          {total > 0 && (
            <div className="gp-cap-bar" style={{ width: `${barPct}%` }}>
              {row.counts.requirement > 0 && <span className="gp-cap-seg is-req" style={{ flex: row.counts.requirement }} />}
              {row.counts.milestone > 0 && <span className="gp-cap-seg is-ms" style={{ flex: row.counts.milestone }} />}
              {row.counts.raid > 0 && <span className="gp-cap-seg is-raid" style={{ flex: row.counts.raid }} />}
              {row.counts.request > 0 && <span className="gp-cap-seg is-reqst" style={{ flex: row.counts.request }} />}
            </div>
          )}
        </div>
        <span className={"gp-num gp-cap-total" + (total === 0 ? " is-idle" : "")}>
          {total > 0 ? total : "Clear"}
          {row.overdue > 0 && <span className="gp-cap-overdue-dot" title={`${row.overdue} overdue`}> · {row.overdue}!</span>}
        </span>
      </button>

      {expanded && (
        <div className="gp-cap-detail">
          <div className="gp-cap-groups">
            <div className="gp-cap-summary">
              <span>{total} open {total === 1 ? "item" : "items"}</span>
              {row.overdue > 0 && <span className="gp-cap-sumwarn">{row.overdue} overdue</span>}
              {row.waiting > 0 && <span className="gp-muted">{row.waiting} awaiting approval</span>}
            </div>

            {row.staffing.length > 0 && (
              <div className="gp-team-exchips">
                {row.staffing.map(({ member, project, role }) => (
                  <button key={member.id} type="button" className="gp-team-exchip"
                    onClick={() => ctx.open({ type: "project", id: project.id })}>
                    <span className="gp-team-exchip-name">{project.name}</span>
                    {role && <span className="gp-team-exchip-role">{role}</span>}
                  </button>
                ))}
              </div>
            )}

            {byProject.length === 0 ? (
              <p className="gp-muted gp-small" style={{ margin: 0 }}>No open assigned requirements, milestones, or log items.</p>
            ) : (
              byProject.map((grp) => (
                <div key={grp.projectId} className="gp-cap-projgrp">
                  <div className="gp-cap-projhead">
                    <button type="button" className="gp-link-btn gp-cap-projlink"
                      onClick={() => ctx.open({ type: "project", id: grp.projectId })}>
                      {grp.project}
                    </button>
                    <span className="gp-cap-projcount">{grp.items.length}</span>
                  </div>
                  <WorkItemList items={grp.items} ctx={ctx} today={today} activeInsp={activeInsp} />
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </li>
  );
}
