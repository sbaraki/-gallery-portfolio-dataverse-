/** Centered single-column Project Modal body:
 *  - Top tab bar: Plan | Spending | Log, plus a compact Team trigger (opens TeamTab in DetailsSheet).
 *  - Full-width workspace scroll area for each tab. */
import { Button, Dropdown, Field, Menu, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Option, Tab, TabList, Tooltip } from "@fluentui/react-components";
import { Add16Regular, ChevronDown16Regular, ChevronRight16Regular, ClipboardTask16Regular, Delete16Regular, Money16Regular, Note16Regular, Notepad16Regular, People16Regular, Person16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { FEATURES } from "../config/features.ts";
import { tempId } from "../data/store.ts";
import { assignPerson, MUSEUM_ROLES, teamOf, unassign, updateMemberRole } from "../domain/access.ts";
import {
  Priority, PROJECT_TYPE_LABEL, ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RECORD_STATUS_LABEL, RecordStatus
} from "../domain/choices.ts";
import { daysBetween, fmtDay, fmtRange } from "../domain/dates.ts";
import {
  canLogExpenses, isOpenRaid, isRaidAlert, isOverdueRaid, projectView,
  type ProjectView, type SpendFilter
} from "../domain/project.ts";
import { gateTiming, openingGap, type GateState, type GateTiming, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { scrollBehavior } from "./keys.ts";
import type { Expense, Gallery, ISODay, Location, Project } from "../domain/types.ts";
import { ItemLink, Person, SaveErrorBar, ShowAll, useShowAll, UserAvatar } from "./bits.tsx";
import { GATE_STATE_LABEL, GateMark } from "./GateMark.tsx";
import { TABLE_PAGE, matchesSearch, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { inspectorOfRoute, type ProjectTab } from "./route.ts";
import { PlanTab, type WorkplanStatusFilter } from "./PlanTab.tsx";
import { SpendingTab, type LineEdit } from "./SpendingTab.tsx";

/** Concise subtitle for the Project Modal header: open-to-public dates pill. */
export function ProjectMetaLine({ project }: { project: Project }) {
  if (!project.opening) return null;
  return (
    <span className="gp-pm-openpill">
      {project.type === ProjectType.Permanent || !project.closing || project.closing < project.opening
        ? `Opens ${fmtDay(project.opening)}`
        : `Open to public ${fmtRange(project.opening, project.closing)}`}
    </span>
  );
}

/** Compact read-only Exhibition Card shown to non-team members when clicking an institutional Roadmap project. */
export function ProjectOverviewCard({ ctx, project, gallery, site }: {
  ctx: Ctx;
  project: Project;
  gallery?: Gallery;
  site?: Location;
}) {
  const members = useMemo(() => teamOf(ctx.data, project.id), [ctx.data, project.id]);
  const typeLabel = (project.type !== undefined ? PROJECT_TYPE_LABEL[project.type] : undefined) ?? "Exhibition";
  const statusLabel = RECORD_STATUS_LABEL[project.status ?? RecordStatus.NotStarted] ?? "Not started";
  const locationLabel = [site?.name, gallery?.name].filter(Boolean).join(" · ") || "—";
  const runLabel = !project.opening
    ? "TBD"
    : project.type === ProjectType.Permanent || !project.closing || project.closing < project.opening
      ? `Opens ${fmtDay(project.opening)}`
      : fmtRange(project.opening, project.closing);

  return (
    <div className="gp-pm-overview">
      <dl className="gp-meta-grid">
        <div><dt>Type</dt><dd>{typeLabel}</dd></div>
        <div><dt>Status</dt><dd>{statusLabel}</dd></div>
        <div><dt>{project.type === ProjectType.Permanent ? "Opening" : "Public run"}</dt><dd>{runLabel}</dd></div>
        <div><dt>Location</dt><dd>{locationLabel}</dd></div>
      </dl>
      {members.length > 0 && (
        <section className="gp-sec">
          <h3>Team</h3>
          <ul className="gp-pm-overview-team">
            {members.map((m) => (
              <li key={m.id} className="gp-pm-overview-member">
                <Person name={m.name} users={ctx.users} size={20} />
                {m.role && <span className="gp-muted">{m.role}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export interface ProjectTabCounts {
  openScope: number;
  openRaid: number;
  raidAlerts: number;
  spending: number;
  waitingSpend: number;
}

/** Status pill tones for the overview header — the same semantics as the roadmap's status pills. */
const STATUS_PILL_TONE: Record<number, string> = {
  [RecordStatus.NotStarted]: "is-neutral",
  [RecordStatus.InProgress]: "is-info",
  [RecordStatus.AtRisk]: "is-warn",
  [RecordStatus.Complete]: "is-ok",
  [RecordStatus.Unconfirmed]: "is-neutral"
};

/** Alert gate states tint the current-gate card; upcoming gates keep the quiet canvas. */
const GATE_CARD_TONE: Partial<Record<GateState, string>> = {
  hold: "is-bad", failed: "is-bad", overdue: "is-bad", conditional: "is-warn"
};

/** The gate card's when-line: forecast-aware, in the words gateTiming chooses for each state. */
function gateWhenText(timing: GateTiming | undefined, state: GateState | undefined): string {
  if (!timing) return "";
  if (state === "overdue" || state === "failed") {
    return timing.date ? `${timing.dateLabel.toLowerCase()} ${fmtDay(timing.date, true)}` : timing.short;
  }
  return timing.short;
}

/** The panel's one warm note: the public run (or a permanent project's opening) with its countdown —
 *  the Opening Night Countdown, carried here and not on the record inspectors. */
function OpeningBand({ project, programme, today }: { project: Project; programme: Programme; today: ISODay }) {
  const permanent = project.type === ProjectType.Permanent;
  const label = permanent ? "Opening" : "Public run";
  if (!project.opening) {
    return (
      <section className="gp-opening-band is-unset" aria-label={`${label}: not scheduled`}>
        <div className="gp-opening-band-main">
          <span className="gp-opening-band-label">{label}</span>
          <span className="gp-opening-band-date">Not scheduled</span>
        </div>
      </section>
    );
  }
  const opening = project.opening;
  const runLabel = permanent || !project.closing || project.closing < opening
    ? `Opens ${fmtDay(opening)}`
    : fmtRange(opening, project.closing);
  const ended = !!project.closing && today > project.closing;
  const live = !ended && today >= opening;
  const days = daysBetween(today, opening);
  const count = ended ? "Run ended" : live ? (permanent ? "Open" : "Now open") : days === 1 ? "tomorrow" : `in ${days} days`;
  const gap = openingGap(programme);
  const note = !ended && !live && gap.days > 0 && gap.ready
    ? `Last gate forecast ${fmtDay(gap.ready, true)} · ${gap.days} ${gap.days === 1 ? "day" : "days"} after opening`
    : undefined;
  return (
    <section className={"gp-opening-band" + (ended ? " is-ended" : "")} aria-label={`${label}: ${runLabel}, ${count}`}>
      <div className="gp-opening-band-main">
        <span className="gp-opening-band-label">{label}</span>
        <span className="gp-opening-band-date">{runLabel}</span>
        {note && <span className="gp-opening-band-note">{note}</span>}
      </div>
      <span className="gp-opening-band-count">{count}</span>
    </section>
  );
}

/** Always-docked default right-sidebar overview shown on wide screens when no specific record is selected. */
export function ProjectOverviewSidebar({ ctx, project, programme, gallery, site, counts, onOpenGate, onSelectTab, onManageTeam }: {
  ctx: Ctx;
  project: Project;
  programme: Programme;
  gallery?: Gallery;
  site?: Location;
  counts: ProjectTabCounts;
  onOpenGate(pl: Programme["phases"][number]): void;
  onSelectTab(tab: ProjectTab): void;
  onManageTeam(): void;
}) {
  const members = useMemo(() => teamOf(ctx.data, project.id), [ctx.data, project.id]);
  const typeLabel = (project.type !== undefined ? PROJECT_TYPE_LABEL[project.type] : undefined) ?? "Exhibition";
  const statusLabel = RECORD_STATUS_LABEL[project.status ?? RecordStatus.NotStarted] ?? "Not started";
  const statusTone = STATUS_PILL_TONE[project.status ?? RecordStatus.NotStarted] ?? "is-neutral";
  const locationLabel = [site?.name, gallery?.name].filter(Boolean).join(" · ") || "—";
  const current = programme.currentGate;
  const timing = current?.gate && current.assessment ? gateTiming(current, ctx.today, programme) : undefined;
  const gateState = current?.assessment?.state;
  const gateWhen = gateWhenText(timing, gateState);
  const gateTone = (gateState && GATE_CARD_TONE[gateState]) || "";
  const gatePlans = programme.phases.filter((p) => p.gate);
  const gatesPassed = gatePlans.filter((p) => p.assessment?.open).length;
  const segTone = (p: PhasePlan): string => {
    const a = p.assessment;
    if (a?.open) return a.state === "conditional" ? "is-warn" : "is-ok";
    if (a && (a.state === "hold" || a.state === "failed" || a.state === "overdue")) return "is-bad";
    return p === current ? "is-brand" : "";
  };
  const gateMeter = gatePlans.length > 0 && (
    <>
      <div className="gp-gate-meter" role="img" aria-label={`${gatesPassed} of ${gatePlans.length} stage gates passed`}>
        {gatePlans.map((p) => {
          const tone = segTone(p);
          return <span key={p.phase.id} className={"gp-gate-meter-seg" + (tone ? " " + tone : "")} />;
        })}
      </div>
      <p className="gp-gate-meter-label">{gatesPassed} of {gatePlans.length} gates passed</p>
    </>
  );

  return (
    <aside className="gp-overview-sheet" role="region" aria-label="Project overview">
      <header className="gp-ds-head">
        <div className="gp-ds-hero">
          <div className="gp-ds-hero-row">
            <h2 className="gp-ds-title">Project overview</h2>
            <span className={"gp-pill " + statusTone}>{statusLabel}</span>
          </div>
          <p className="gp-inspector-meta">Select any row or phase to inspect details</p>
        </div>
      </header>
      <div className="gp-ds-body">
        <div className="gp-details">
          <OpeningBand project={project} programme={programme} today={ctx.today} />

          {current?.gate && current.assessment ? (
            <section className="gp-sec">
              <h3>Current gate</h3>
              <button type="button" className={"gp-overview-gate" + (gateTone ? " " + gateTone : "")} onClick={() => onOpenGate(current)}>
                <GateMark state={current.assessment.state} size={20} />
                <span className="gp-overview-gate-main">
                  <span className="gp-overview-gate-title">{current.phase.name}</span>
                  <span className="gp-muted">
                    {GATE_STATE_LABEL[current.assessment.state]}
                    {gateWhen ? ` · ${gateWhen}` : ""}
                  </span>
                </span>
                <ChevronRight16Regular className="gp-overview-go" aria-hidden="true" />
              </button>
              {gateMeter}
            </section>
          ) : gateMeter ? (
            <section className="gp-sec">
              <h3>Stage gates</h3>
              {gateMeter}
            </section>
          ) : null}

          <dl className="gp-meta-grid">
            <div><dt>Type</dt><dd>{typeLabel}</dd></div>
            <div><dt>Location</dt><dd>{locationLabel}</dd></div>
          </dl>

          <section className="gp-sec">
            <h3>Workspace</h3>
            <ul className="gp-overview-nav">
              <li>
                <button type="button" onClick={() => onSelectTab("plan")}>
                  <ClipboardTask16Regular className="gp-overview-nav-ic" aria-hidden="true" />
                  <span className="gp-overview-nav-label">Open scope</span>
                  <span className="gp-tabcount">{counts.openScope}</span>
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onSelectTab("raid")}>
                  <Notepad16Regular className="gp-overview-nav-ic" aria-hidden="true" />
                  <span className="gp-overview-nav-label">Open log items</span>
                  <span className={"gp-tabcount" + (counts.raidAlerts > 0 ? " is-bad" : "")}>{counts.openRaid}</span>
                </button>
              </li>
              {FEATURES.spending && (
                <li>
                  <button type="button" onClick={() => onSelectTab("spending")}>
                    <Money16Regular className="gp-overview-nav-ic" aria-hidden="true" />
                    <span className="gp-overview-nav-label">Budget items</span>
                    <span className={"gp-tabcount" + (counts.waitingSpend > 0 ? " is-due" : "")}>{counts.spending}</span>
                  </button>
                </li>
              )}
              <li>
                <button type="button" onClick={onManageTeam}>
                  <People16Regular className="gp-overview-nav-ic" aria-hidden="true" />
                  <span className="gp-overview-nav-label">Team members</span>
                  <span className="gp-overview-team-end">
                    {members.length > 0 && (
                      <span className="gp-pm-team-stack" aria-hidden="true">
                        {members.slice(0, 3).map((m) => (
                          <UserAvatar key={m.id} name={m.name} users={ctx.users} size={16} />
                        ))}
                      </span>
                    )}
                    <span className="gp-tabcount">{members.length}</span>
                  </span>
                </button>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </aside>
  );
}

const TAB_ITEMS: { value: ProjectTab; label: string }[] = [
  { value: "plan", label: "Scope" },
  ...(FEATURES.spending ? [{ value: "spending" as const, label: "Budget" }] : []),
  { value: "raid", label: "Log" }
];

/** Top horizontal tab bar inside the Project workspace. */
export function ProjectTabRail({ tab, counts, onSelect }: {
  tab: ProjectTab;
  counts: ProjectTabCounts;
  onSelect(t: ProjectTab): void;
}) {
  const selectedTab: ProjectTab = (FEATURES.spending && tab === "spending") || tab === "raid" ? tab : "plan";
  const badgeFor = (v: ProjectTab): { count: number; tone: "bad" | "due" | "muted" } | undefined => {
    if (v === "plan" && counts.openScope > 0) {
      return { count: counts.openScope, tone: "muted" };
    }
    if (v === "raid" && counts.openRaid > 0) {
      return { count: counts.openRaid, tone: counts.raidAlerts > 0 ? "bad" : "muted" };
    }
    if (FEATURES.spending && v === "spending") {
      if (counts.waitingSpend > 0) return { count: counts.waitingSpend, tone: "due" };
      if (counts.spending > 0) return { count: counts.spending, tone: "muted" };
    }
    return undefined;
  };

  return (
    <TabList size="small" selectedValue={selectedTab} onTabSelect={(_, d) => onSelect(d.value as ProjectTab)}>
      {TAB_ITEMS.map(({ value, label }) => {
        const badge = badgeFor(value);
        return (
          <Tab key={value} value={value}>
            {label}
            {badge && (
              <span className={"gp-tabcount" + (badge.tone !== "muted" ? ` is-${badge.tone}` : "")}>
                {badge.count}
              </span>
            )}
          </Tab>
        );
      })}
    </TabList>
  );
}

/** Main 2-column body for the centered Project Modal. */
export function ProjectBody({ ctx, project, programme, tab, item, counts, onTabChange, onManageTeam, onAddPhase, onNewWorkplan, onNewRaid, onNewExpense, onNewLine, onEditExpense, onEditLine }: {
  ctx: Ctx;
  project: Project;
  programme: Programme;
  tab: ProjectTab;
  item?: string;
  counts: ProjectTabCounts;
  onTabChange(t: ProjectTab): void;
  onManageTeam(): void;
  onAddPhase?(): void;
  onNewWorkplan?(defaultPhaseId?: string): void;
  onNewRaid(criterionId?: string): void;
  onNewExpense(): void;
  onNewLine(): void;
  onEditExpense(expense: Expense): void;
  onEditLine(edit: LineEdit): void;
}) {
  const { data, today } = ctx;
  const view = useMemo(() => projectView(data, project, today, programme.end), [data, project, today, programme.end]);
  const approvedRequests = useMemo(() => view.expenses.filter(canLogExpenses), [view.expenses]);
  const [planFilter, setPlanFilter] = useState<WorkplanStatusFilter>("all");
  const [planSearch, setPlanSearch] = useState("");
  const [raidFilter, setRaidFilter] = useState<RaidFilter>("open");
  const [raidSearch, setRaidSearch] = useState("");
  const [spendFilter, setSpendFilter] = useState<SpendFilter>("all");
  const [spendSearch, setSpendSearch] = useState("");
  const [spendYear, setSpendYear] = useState<number>();
  const [spendExpanded, setSpendExpanded] = useState<Set<string>>(() => new Set());
  const team = useMemo(() => teamOf(data, project.id), [data, project.id]);
  const activeTab: ProjectTab = (FEATURES.spending && tab === "spending") || tab === "raid" ? tab : "plan";

  useEffect(() => {
    setPlanFilter("all");
    setPlanSearch("");
    setRaidFilter("open");
    setRaidSearch("");
    setSpendFilter("all");
    setSpendSearch("");
    setSpendYear(undefined);
    setSpendExpanded(new Set());
  }, [project.id]);

  return (
    <div className="gp-pm-split">
      <div className="gp-pm-left">
        <div className="gp-pm-tabs">
          <ProjectTabRail tab={activeTab} counts={counts} onSelect={onTabChange} />
          <Button
            size="small"
            appearance="subtle"
            className="gp-pm-team-btn"
            aria-label={`Project team (${team.length})`}
            onClick={onManageTeam}
          >
            {team.length > 0 ? (
              <span className="gp-pm-team-stack" aria-hidden="true">
                {team.slice(0, 3).map((m) => (
                  <UserAvatar key={m.id} name={m.name} users={ctx.users} size={16} />
                ))}
              </span>
            ) : (
              <Person16Regular aria-hidden="true" />
            )}
            <span>Team</span>
            <span className="gp-tabcount">{team.length}</span>
          </Button>
        </div>
        <div className="gp-pm-left-scroll">
          <SaveErrorBar ctx={ctx} />
          <div className="gp-project-tab">
            {activeTab === "plan" && (
              <>
                <h2 className="gp-sr-only">Scope</h2>
                <ScheduleAndGatesTab
                  ctx={ctx} project={project} programme={programme} view={view}
                  filter={planFilter} onFilter={setPlanFilter}
                  search={planSearch} onSearch={setPlanSearch}
                  onAddPhase={onAddPhase} onNewItem={onNewWorkplan}
                />
              </>
            )}
            {FEATURES.spending && activeTab === "spending" && (
              <>
                <h2 className="gp-sr-only">Budget</h2>
                <SpendingTab ctx={ctx} view={view} item={item} filter={spendFilter} onFilter={setSpendFilter}
                  search={spendSearch} onSearch={setSpendSearch} year={spendYear} onYear={setSpendYear}
                  expanded={spendExpanded} onExpanded={setSpendExpanded}
                  onEdit={(e) => { if (e === "new") onNewExpense(); else onEditExpense(e); }}
                  onLog={onEditLine}
                  canLogExpense={approvedRequests.length > 0}
                  onLogNew={onNewLine} />
              </>
            )}
            {activeTab === "raid" && (
              <>
                <h2 className="gp-sr-only">Log</h2>
                <RaidTab ctx={ctx} view={view} filter={raidFilter} onFilter={setRaidFilter}
                  search={raidSearch} onSearch={setRaidSearch} onNew={() => onNewRaid()} spot={item} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------------------------- schedule & gates */

function ScheduleAndGatesTab({ ctx, project, programme, view, filter, onFilter, search, onSearch, onAddPhase, onNewItem }: {
  ctx: Ctx; project: Project; programme: Programme; view: ProjectView;
  filter: WorkplanStatusFilter; onFilter(f: WorkplanStatusFilter): void;
  search: string; onSearch(s: string): void;
  onAddPhase?(): void; onNewItem?(defaultPhaseId?: string): void;
}) {
  const alerts = view.late ? (
    <div className="gp-plan-exceptions" role="status">
      <span className="gp-plan-exc is-bad">
        Past end date ({fmtDay(programme.end ?? project.end, true)})
      </span>
    </div>
  ) : undefined;

  return (
    <PlanTab
      ctx={ctx} project={project} programme={programme} alerts={alerts}
      filter={filter} onFilter={onFilter}
      search={search} onSearch={onSearch}
      onAddPhase={onAddPhase} onNewItem={onNewItem}
    />
  );
}

/* -------------------------------------------------------------------- RAID */

type RaidFilter = "open" | "alerts" | "closed" | "all";
type RaidSort = "due" | "priority" | "name" | "type" | "status" | "owner";

function RaidTab({ ctx, view, filter, onFilter, search, onSearch, onNew, spot }: {
  ctx: Ctx; view: ProjectView; filter: RaidFilter; onFilter(f: RaidFilter): void;
  search: string; onSearch(s: string): void; onNew(): void; /** A RAID item to land on (a link from elsewhere). */ spot?: string;
}) {
  const { today } = ctx;
  const canEdit = ctx.can("member", view.project.id);
  const activeInsp = inspectorOfRoute(ctx.route);
  const openRaidId = activeInsp?.type === "raid" ? activeInsp.id : undefined;
  const [sort, setSort] = useState<RaidSort>("due");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const toggleColSort = (key: RaidSort) => {
    if (sort === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSort(key); setSortDir("asc"); }
  };
  const rows = useMemo(() => {
    const filtered = view.raid
      .filter((r) => filter === "all" ? true : filter === "closed" ? !isOpenRaid(r) : filter === "alerts" ? isRaidAlert(r, today) : isOpenRaid(r))
      .filter((r) => matchesSearch(search, [r.name, r.details, r.assignee, RAID_TYPE_LABEL[r.type ?? 100000000]]));
    const copy = [...filtered];
    const mult = sortDir === "asc" ? 1 : -1;
    if (sort === "due") {
      copy.sort((a, b) => mult * (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99") || a.name.localeCompare(b.name));
    } else if (sort === "priority") {
      const rank = (p?: number) => (p === Priority.High ? 0 : p === Priority.Medium ? 1 : 2);
      copy.sort((a, b) => mult * (rank(a.priority) - rank(b.priority)) || (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99") || a.name.localeCompare(b.name));
    } else if (sort === "type") {
      copy.sort((a, b) => mult * (RAID_TYPE_LABEL[a.type ?? 100000000] ?? "").localeCompare(RAID_TYPE_LABEL[b.type ?? 100000000] ?? "") || a.name.localeCompare(b.name));
    } else if (sort === "status") {
      const stName = (r: typeof view.raid[number]) => RAID_STATUS_LABEL[r.status ?? (isOpenRaid(r) ? RaidStatus.Open : RaidStatus.Closed)] ?? "Open";
      copy.sort((a, b) => mult * stName(a).localeCompare(stName(b)) || a.name.localeCompare(b.name));
    } else if (sort === "owner") {
      copy.sort((a, b) => mult * (a.assignee || "\uffff").localeCompare(b.assignee || "\uffff") || a.name.localeCompare(b.name));
    } else {
      copy.sort((a, b) => mult * a.name.localeCompare(b.name));
    }
    return copy;
  }, [view.raid, filter, search, today, sort, sortDir]);
  const [showAll, onShowAll] = useShowAll(filter, search, sort);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [spotted, setSpotted] = useState<string>();
  const spottedOnce = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!spot || spottedOnce.current === spot) return;
    if (shown.some((r) => r.id === spot)) {
      spottedOnce.current = spot;
      setSpotted(spot);
      const t = setTimeout(() => setSpotted(undefined), 1800);
      return () => clearTimeout(t);
    }
    if (rows.some((r) => r.id === spot)) onShowAll();
    else if (view.raid.some((r) => r.id === spot)) onFilter("all");
  }, [spot, shown, rows, view.raid, onFilter]);
  useEffect(() => {
    if (!spotted) return;
    const i = shown.findIndex((r) => r.id === spotted);
    const el = i >= 0 ? itemRefs.current[i] : undefined;
    if (!el) return;
    el.scrollIntoView?.({ block: "center", inline: "nearest", behavior: scrollBehavior() });
    el.focus({ preventScroll: true });
  }, [spotted, shown]);

  return (
    <section className="gp-sb-section">
      <div className="gp-tab-filters">
        <div className="gp-seg" role="group" aria-label="Filter log items">
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "all"} onClick={() => onFilter("all")}>
            All <span className="gp-count">{view.raid.length}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "open"} onClick={() => onFilter("open")}>
            Open <span className="gp-count">{view.counts.open}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "alerts"} onClick={() => onFilter("alerts")}>
            Flagged <span className="gp-count">{view.counts.alerts}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "closed"} onClick={() => onFilter("closed")}>
            Closed <span className="gp-count">{view.raid.length - view.counts.open}</span>
          </button>
        </div>
        {(rows.length > 1 || canEdit) && (
          <div className="gp-tab-head-acts gp-tab-filters-end">
            {rows.length > 1 && (
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Button size="small" appearance="subtle" icon={<ChevronDown16Regular />} iconPosition="after" className="gp-scope-menu-btn">
                    Sort: {sort === "due" ? "Due" : sort === "priority" ? "Priority" : sort === "type" ? "Type" : sort === "status" ? "Status" : sort === "owner" ? "Owner" : "Name (A–Z)"}
                  </Button>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList checkedValues={{ sort: [sort] }} onCheckedValueChange={(_, d) => { setSort(d.checkedItems[0] as RaidSort); setSortDir("asc"); }}>
                    <MenuItemRadio name="sort" value="due">Due date</MenuItemRadio>
                    <MenuItemRadio name="sort" value="priority">Priority</MenuItemRadio>
                    <MenuItemRadio name="sort" value="type">Type</MenuItemRadio>
                    <MenuItemRadio name="sort" value="status">Status</MenuItemRadio>
                    <MenuItemRadio name="sort" value="owner">Owner</MenuItemRadio>
                    <MenuItemRadio name="sort" value="name">Name (A–Z)</MenuItemRadio>
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
            {canEdit && (
              <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={() => onNew()}>New item</Button>
            )}
          </div>
        )}
      </div>

      {shown.length > 0 ? (
        <div className="gp-workplan-table-wrap">
          <table className="gp-ledger-table gp-log-list" aria-label="Log">
          <thead>
            <tr>
              <th aria-sort={sort === "name" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                <button type="button" className={"gp-bg-sortbtn" + (sort === "name" ? " is-active" : "")} onClick={() => toggleColSort("name")}>
                  <span>Item</span>
                  {sort === "name" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                </button>
              </th>
              <th className="gp-col-md" aria-sort={sort === "type" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                <button type="button" className={"gp-bg-sortbtn" + (sort === "type" ? " is-active" : "")} onClick={() => toggleColSort("type")}>
                  <span>Type</span>
                  {sort === "type" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                </button>
              </th>
              <th className="gp-col-md" aria-sort={sort === "status" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                <button type="button" className={"gp-bg-sortbtn" + (sort === "status" ? " is-active" : "")} onClick={() => toggleColSort("status")}>
                  <span>Status</span>
                  {sort === "status" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                </button>
              </th>
              <th className="gp-col-lg" aria-sort={sort === "owner" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                <button type="button" className={"gp-bg-sortbtn" + (sort === "owner" ? " is-active" : "")} onClick={() => toggleColSort("owner")}>
                  <span>Owner</span>
                  {sort === "owner" && <span className="gp-bg-sortind" aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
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
            {shown.map((r, i) => {
              const open = isOpenRaid(r);
              const alert = isRaidAlert(r, today);
              const overdue = isOverdueRaid(r, today);
              const openDetail = () => ctx.open({ type: "raid", id: r.id });
              const typeName = RAID_TYPE_LABEL[r.type ?? 100000000];
              const raidStatus = r.status ?? (open ? RaidStatus.Open : RaidStatus.Closed);
              const raidStatusLabel = RAID_STATUS_LABEL[raidStatus] ?? "Open";
              const raidStatusTone = raidStatus === RaidStatus.Closed ? "is-ok" : raidStatus === RaidStatus.InProgress ? "is-info" : "is-muted";
              const label = `${typeName}: ${r.name}${alert ? ", flagged" : ""}`;
              return (
                <tr
                  key={r.id}
                  className={"gp-ledger-row gp-log-row" + (alert ? " is-alert" : "") + (open ? "" : " is-closed")
                    + (spotted === r.id ? " is-spot" : "") + (openRaidId === r.id ? " is-selected" : "")}
                >
                  <td className="gp-td-main">
                    <div className="gp-wp-title-line">
                      <button type="button" ref={(el) => { itemRefs.current[i] = el; }} className="gp-sb-rowbtn gp-ledger-title-btn" onClick={openDetail} aria-label={label}>
                        <span className="gp-sb-title">{r.name}</span>
                      </button>
                      {!!r.details?.trim() && (
                        <button
                          type="button"
                          className="gp-wp-ind gp-wp-ind-btn"
                          onClick={openDetail}
                          aria-label={`Open notes for ${r.name}`}
                        >
                          <Note16Regular fontSize={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    <div className="gp-td-sub gp-only-sm">
                      <span className="gp-muted">{typeName}</span>
                      <span className={`gp-req-cat ${raidStatusTone}`}>{raidStatusLabel}</span>
                      {open && r.priority === Priority.High && <span className="gp-req-cat is-bad">High</span>}
                      {r.assignee && <span className="gp-muted">{r.assignee}</span>}
                    </div>
                  </td>
                  <td className="gp-col-md gp-muted">{typeName}</td>
                  <td className="gp-col-md">
                    <span className="gp-ledger-flags">
                      <span className={`gp-req-cat ${raidStatusTone}`}>{raidStatusLabel}</span>
                      {open && r.priority === Priority.High && <span className="gp-req-cat is-bad">High</span>}
                    </span>
                  </td>
                  <td className="gp-col-lg">
                    {r.assignee ? <Person name={r.assignee} users={ctx.users} size={16} className="gp-muted" /> : <span className="gp-muted">—</span>}
                  </td>
                  <td className={"gp-col-date gp-num" + (overdue ? " gp-cell-bad" : " gp-muted")}>
                    {r.due ? `${fmtDay(r.due, true)}${overdue ? " · late" : ""}` : "—"}
                  </td>
                  <td className="gp-col-act">
                    <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "raid", id: r.id }} label={r.name} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      ) : (
        <div className="gp-empty-state">
          <p className="gp-empty">{search ? "Nothing matches the current filters." : filter === "alerts" ? "No flagged items." : view.raid.length === 0 ? "No log items yet." : "Nothing matches the current filters."}</p>
          {(filter !== "open" || !!search) && (
            <Button size="small" appearance="subtle" onClick={() => { onFilter("open"); onSearch(""); }}>Clear filters</Button>
          )}
        </div>
      )}
      <ShowAll more={more} total={rows.length} onShow={onShowAll} />
    </section>
  );
}

/* ------------------------------------------------------------------- Team */

export function TeamTab({ ctx, project }: { ctx: Ctx; project: Project }) {
  const admin = ctx.can("admin");
  const members = useMemo(() => teamOf(ctx.data, project.id), [ctx.data, project.id]);
  const [adding, setAdding] = useState(false);
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState("");

  const availableUsers = useMemo(() => {
    const takenIds = new Set(members.map((m) => m.userId).filter(Boolean));
    const takenNames = new Set(members.map((m) => m.name.trim().toLowerCase()));
    return [...ctx.users]
      .filter((u) => !takenIds.has(u.id) && !takenNames.has(u.name.trim().toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [ctx.users, members]);

  const pickedUser = availableUsers.find((u) => u.id === userId);
  const add = () => {
    const out = assignPerson(ctx.data, project.id, pickedUser, () => tempId("pm"), role || undefined);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`${pickedUser!.name} added`, out, "admin");
    setUserId("");
    setRole("");
    setAdding(false);
  };

  return (
    <section className="gp-sb-section">
      <div className="gp-tab-head">
        <h3 className="gp-tab-head-title">
          Team{members.length > 0 && <span className="gp-tab-head-count">{members.length}</span>}
        </h3>
        {admin && !adding && availableUsers.length > 0 && (
          <div className="gp-tab-head-acts">
            <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={() => setAdding(true)}>
              Add member
            </Button>
          </div>
        )}
      </div>

      {admin && adding && (
        <form className="gp-team-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Field label="Person" size="small">
            <Dropdown
              size="small"
              placeholder="Select person"
              value={pickedUser?.name ?? ""}
              selectedOptions={userId ? [userId] : []}
              onOptionSelect={(_, d) => setUserId(d.optionValue ?? "")}
            >
              {availableUsers.map((u) => <Option key={u.id} value={u.id}>{u.name}</Option>)}
            </Dropdown>
          </Field>
          <Field label="Role" size="small">
            <Dropdown
              size="small"
              placeholder="Optional role"
              value={role}
              selectedOptions={role ? [role] : []}
              onOptionSelect={(_, d) => setRole(d.optionValue ?? "")}
            >
              <Option value="" text="No role">No role</Option>
              {MUSEUM_ROLES.map((r) => <Option key={r} value={r}>{r}</Option>)}
            </Dropdown>
          </Field>
          <div className="gp-team-add-acts">
            <Button size="small" appearance="subtle" onClick={() => { setAdding(false); setUserId(""); setRole(""); }}>Cancel</Button>
            <Button size="small" appearance="primary" type="submit" disabled={!pickedUser}>Add member</Button>
          </div>
        </form>
      )}

      {members.length > 0 ? (
        <ul className="gp-sb-list gp-team-list" aria-label="Project team">
          {members.map((m) => (
            <li key={m.id} className="gp-team-row">
              <span className="gp-team-name"><Person name={m.name} users={ctx.users} size={24} /></span>
              {admin ? (
                <div className="gp-team-controls">
                  <Dropdown
                    size="small"
                    className="gp-team-role"
                    aria-label={`Role for ${m.name}`}
                    value={m.role ?? "No role"}
                    selectedOptions={[m.role ?? ""]}
                    onOptionSelect={(_, d) => {
                      const next = d.optionValue ?? "";
                      if (next === (m.role ?? "")) return;
                      ctx.apply(`Updated ${m.name}'s role`, updateMemberRole(m, next || undefined), "admin");
                    }}
                  >
                    <Option value="" text="No role">No role</Option>
                    {MUSEUM_ROLES.map((r) => <Option key={r} value={r}>{r}</Option>)}
                    {m.role && !MUSEUM_ROLES.includes(m.role) && <Option value={m.role}>{m.role}</Option>}
                  </Dropdown>
                  <Tooltip content={`Remove ${m.name}`} relationship="label">
                    <Button
                      size="small"
                      appearance="subtle"
                      className="gp-team-rm"
                      icon={<Delete16Regular />}
                      aria-label={`Remove ${m.name}`}
                      onClick={() => ctx.apply(`Removed ${m.name}`, unassign(m), "admin")}
                    />
                  </Tooltip>
                </div>
              ) : (
                <span className="gp-team-role-ro">{m.role || "Member"}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="gp-empty">No team members yet.</p>
      )}
    </section>
  );
}
