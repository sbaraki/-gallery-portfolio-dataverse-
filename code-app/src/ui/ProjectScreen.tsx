/** Unified Project Sidebar body & 4 focused tabs: Overview, Schedule, Spending, Log — rendered inside the
 *  docked fixed-width Project Sidebar (540px) with high-density, function-first hairline layouts. */
import { Button, Dropdown, Input, Option, Tab, TabList } from "@fluentui/react-components";
import { Add16Regular, ArrowLeft16Regular, ChevronRight16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Priority, PROJECT_TYPE_LABEL,
  ProjectType, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType
} from "../domain/choices.ts";
import { tempId } from "../data/store.ts";
import { fmtDay, fmtRange, relDays, daysBetween } from "../domain/dates.ts";
import {
  isOpenRaid, nextReference, isRaidAlert, isOverdueRaid, projectView, saveRaid, spentOf,
  type ProjectView, type SpendFilter
} from "../domain/project.ts";
import {
  gateName, indexPortfolio, openingGap, openGateConditions, planProject, scheduleVariance,
  type PhasePlan, type Programme
} from "../domain/stageGate.ts";
import { filterPortfolio, galleryCollisions } from "../domain/roadmap.ts";
import { scrollBehavior } from "./keys.ts";
import type { Expense, ISODay, Project, RaidItem } from "../domain/types.ts";
import { FindBox, SaveErrorBar, ShowAll, useShowAll } from "./bits.tsx";
import { SEARCH_FROM, TABLE_PAGE, matchesSearch, pageOf } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { inspectorOfRoute, type ProjectTab } from "./route.ts";
import { PlanTab } from "./PlanTab.tsx";
import { SpendingTab, type LineEdit } from "./SpendingTab.tsx";
import { ProjectDetailsForm } from "./setupForms.tsx";
import { ProjectActionDrawer } from "./ProjectActionDrawer.tsx";

/** Ordered project list for stepping across projects inside the Project Sidebar without returning to Roadmap. */
export function useOrderedProjects(ctx: Ctx, id: string) {
  const orderedProjects = useMemo(() => {
    const filtered = filterPortfolio(ctx.data, ctx.filter, { me: ctx.me, today: ctx.today }).projects;
    const list = filtered.some((p) => p.id === id) ? filtered : ctx.data.projects;
    let sortByOpening = true;
    try { sortByOpening = localStorage.getItem("gp.roadmapSort") !== "timeline"; } catch { /* ignore */ }
    const key = sortByOpening ? (p: typeof list[number]) => p.opening ?? "9999" : (p: typeof list[number]) => p.start ?? "";
    return [...list].sort((a, b) => key(a).localeCompare(key(b)) || a.name.localeCompare(b.name));
  }, [ctx.data, ctx.filter, ctx.me, ctx.today, id]);

  const projIdx = orderedProjects.findIndex((p) => p.id === id);
  const prevProject = projIdx > 0 ? orderedProjects[projIdx - 1] : undefined;
  const nextProject = projIdx >= 0 && projIdx < orderedProjects.length - 1 ? orderedProjects[projIdx + 1] : undefined;
  return { orderedProjects, projIdx, prevProject, nextProject };
}

/** Concise subtitle for the Project Sidebar header: type, schedule span, run dates, and late flag. */
export function ProjectMetaLine({ project, programme, view, today }: {
  project: Project; programme: Programme; view: ProjectView; today: ISODay;
}) {
  return (
    <>
      {PROJECT_TYPE_LABEL[project.type ?? ProjectType.Traveller] ?? "Project"} · {project.start || programme?.start ? fmtRange(project.start ?? programme?.start, project.end ?? programme?.end) : "No dates yet"}
      {project.opening && !countsDown(programme.project, today) && <> · {project.type === ProjectType.Permanent ? `Opens ${fmtDay(project.opening)}`
        : project.closing && project.closing >= project.opening ? `Run ${fmtRange(project.opening, project.closing)}` : `Opens ${fmtDay(project.opening)}`}</>}
      {view.late && <span className="gp-rel is-overdue"> · past its end date</span>}
    </>
  );
}

export interface ProjectTabCounts {
  openRaid: number;
  raidAlerts: number;
  spending: number;
  waitingSpend: number;
  team: number;
}

const TAB_ITEMS: { value: ProjectTab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "plan", label: "Schedule" },
  { value: "spending", label: "Spending" },
  { value: "raid", label: "Log" }
];

/** Top horizontal tab bar inside the Project Sidebar header. */
export function ProjectTabRail({ tab, counts, onSelect }: {
  tab: ProjectTab;
  counts: ProjectTabCounts;
  onSelect(t: ProjectTab): void;
}) {
  const selectedTab: ProjectTab = tab === "team" ? "overview" : tab;
  const badgeFor = (v: ProjectTab): { count: number; tone: "bad" | "due" | "muted" } | undefined => {
    if (v === "raid" && counts.openRaid > 0) {
      return { count: counts.openRaid, tone: counts.raidAlerts > 0 ? "bad" : "muted" };
    }
    if (v === "spending") {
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

/** Main body for the Project Sidebar across all 4 tabs + edit/create dialogs. */
export function ProjectBody({ ctx, project, programme, tab, item, editingProject, onCloseEdit, onDeleted, onTabChange, onDecide }: {
  ctx: Ctx;
  project: Project;
  programme: Programme;
  tab: ProjectTab;
  item?: string;
  editingProject: boolean;
  onCloseEdit(): void;
  onDeleted(): void;
  onTabChange(t: ProjectTab): void;
  onDecide(plan: PhasePlan, programme: Programme): void;
}) {
  const { data, today } = ctx;
  const view = useMemo(() => projectView(data, project, today, programme.end), [data, project, today, programme.end]);
  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [raidFilter, setRaidFilter] = useState<RaidFilter>("open");
  const [raidSearch, setRaidSearch] = useState("");
  const [spendFilter, setSpendFilter] = useState<SpendFilter>("all");
  const [spendSearch, setSpendSearch] = useState("");
  const [spendYear, setSpendYear] = useState<number>();
  const [spendExpanded, setSpendExpanded] = useState<Set<string>>(() => new Set());
  const activeTab: "overview" | "plan" | "spending" | "raid" = tab === "team" ? "overview" : tab;

  useEffect(() => {
    setRaidEdit(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
    setRaidFilter("open");
    setRaidSearch("");
    setSpendFilter("all");
    setSpendSearch("");
    setSpendYear(undefined);
    setSpendExpanded(new Set());
  }, [project.id]);

  return (
    <>
      <SaveErrorBar ctx={ctx} />
      <div className="gp-project-tab">
        {activeTab !== "overview" && (
          <div className="gp-drawer-backbar">
            <button type="button" className="gp-drawer-backbtn" onClick={() => onTabChange("overview")}>
              <ArrowLeft16Regular aria-hidden="true" /> Action drawer
            </button>
            <span className="gp-crumb-sep" aria-hidden="true">·</span>
            <span className="gp-drawer-backtitle">
              {activeTab === "plan" ? "Schedule" : activeTab === "spending" ? "Spending" : "Log & Team"}
            </span>
          </div>
        )}
        {activeTab === "overview" && (
          <ProjectActionDrawer ctx={ctx} view={view} programme={programme} onOpenTab={onTabChange} onDecide={onDecide} />
        )}
        {activeTab === "plan" && (
          <ScheduleAndGatesTab ctx={ctx} project={project} programme={programme} view={view} onOpenSpending={() => onTabChange("spending")} />
        )}
        {activeTab === "spending" && (
          <>
            <h2 className="gp-sr-only">Spending</h2>
            <SpendingTab ctx={ctx} view={view} item={item} filter={spendFilter} onFilter={setSpendFilter}
              search={spendSearch} onSearch={setSpendSearch} year={spendYear} onYear={setSpendYear}
              expanded={spendExpanded} onExpanded={setSpendExpanded} onEdit={setExpEdit} onLog={setLineEdit} />
          </>
        )}
        {activeTab === "raid" && (
          <>
            <h2 className="gp-sr-only">Project log</h2>
            <RaidTab ctx={ctx} view={view} filter={raidFilter} onFilter={setRaidFilter}
              search={raidSearch} onSearch={setRaidSearch} onNew={() => setRaidEdit("new")} spot={item} />
          </>
        )}
      </div>

      {editingProject && (
        <ProjectDetailsForm ctx={ctx} project={project} onCancel={onCloseEdit} onDeleted={onDeleted} />
      )}
      {raidEdit && (
        <RaidForm item={raidEdit === "new" ? undefined : raidEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setRaidEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setRaidEdit(undefined); } })} />
      )}
      {expEdit && (
        <ExpenseForm expense={expEdit === "new" ? undefined : expEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={view.budget.remaining - view.budget.inApproval} refFor={(fy) => nextReference(project, fy, data.expenses)}
          onCancel={() => setExpEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })} />
      )}
      {lineEdit && (
        <ExpenseLineForm expense={lineEdit.expense} line={lineEdit.line} today={today} users={ctx.users} me={ctx.user}
          committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setLineEdit(undefined); } })} />
      )}
    </>
  );
}

/* ----------------------------------------------------- schedule & gates */

function ScheduleAndGatesTab({ ctx, project, programme, view, onOpenSpending: _onOpenSpending }: {
  ctx: Ctx; project: Project; programme: Programme; view: ProjectView; onOpenSpending?(): void;
}) {
  const { data, today } = ctx;
  const openConditions = openGateConditions(programme);
  const sv = scheduleVariance(programme);
  const roomConflicts = useMemo(() => {
    const gid = project.galleryId;
    if (!gid) return [];
    const ix = indexPortfolio(data);
    const siblings = data.projects
      .filter((p) => p.galleryId === gid)
      .map((p) => (p.id === project.id ? programme : planProject(p, ix, today)));
    return (galleryCollisions(siblings).get(gid) ?? [])
      .filter((c) => c.a.id === project.id || c.b.id === project.id);
  }, [data, programme, today, project.galleryId, project.id]);

  const hasBaselineSlip = (sv.maxBaselineSlip ?? 0) > 0;
  const hasExceptions = roomConflicts.length > 0 || view.late || openConditions.length > 0 || hasBaselineSlip;

  return (
    <>
      {hasExceptions && (
        <div className="gp-plan-exceptions" role="status">
          {roomConflicts.map((c) => {
            const other = c.a.id === project.id ? c.b : c.a;
            return (
              <button key={`rc:${c.a.id}:${c.b.id}`} type="button" className="gp-plan-exc is-warn"
                onClick={() => ctx.open({ type: "project", id: other.id })}>
                Gallery conflict with {other.name} ({fmtRange(c.start, c.end)})
              </button>
            );
          })}
          {view.late && (
            <span className="gp-plan-exc is-bad">
              Past end date ({fmtDay(programme.end ?? project.end, true)})
            </span>
          )}
          {openConditions.map((pl) => (
            <button key={`cond:${pl.gate!.id}`} type="button" className="gp-plan-exc is-warn"
              onClick={() => ctx.open({ type: "gate", id: pl.gate!.id })}>
              {gateName(pl.gate!)}: {pl.assessment!.blockers.length} open condition{pl.assessment!.blockers.length === 1 ? "" : "s"}
            </button>
          ))}
          {hasBaselineSlip && (
            <span className="gp-plan-exc is-bad">
              +{sv.maxBaselineSlip}d behind baseline
            </span>
          )}
        </div>
      )}
      <PlanTab ctx={ctx} project={project} programme={programme} />
    </>
  );
}

/** Whether the header's countdown shows (it then carries the opening and run dates). */
const countsDown = (pr: Programme["project"], today: string) => !!pr.opening && (daysBetween(today, pr.opening) > 0
  || (pr.type !== ProjectType.Permanent && !!pr.closing && daysBetween(today, pr.closing) >= 0));

/** The header's countdown: days to opening as the project's headline figure, in the run's violet (the opening is the
 *  one warm note); red, with the date the work is ready, when that falls after opening. While the run is on, the days left in it. Nothing once it has closed, or with no opening set. */
export function OpeningCountdown({ programme, today }: { programme: Programme; today: string }) {
  const pr = programme.project;
  if (!pr.opening) return null;
  const permanent = pr.type === ProjectType.Permanent;
  const toOpen = daysBetween(today, pr.opening);
  const { days: risk } = openingGap(programme);
  if (toOpen > 0) {
    return (
      <p className={"gp-countdown" + (risk > 0 ? " is-risk" : "")}>
        <span className="gp-countdown-num">{toOpen}</span>
        <span className="gp-countdown-label">
          <span className="gp-sc-strong">{toOpen === 1 ? "day" : "days"} to opening</span>
          {risk > 0 && <span className="gp-countdown-risk">{risk}d late</span>}
        </span>
      </p>
    );
  }
  if (permanent || !pr.closing) return null;
  const toClose = daysBetween(today, pr.closing);
  if (toClose < 0) return null;
  return (
    <p className="gp-countdown is-open">
      <span className="gp-countdown-num">{toClose}</span>
      <span className="gp-countdown-label"><span className="gp-sc-strong">{toClose === 1 ? "day" : "days"} to close</span></span>
    </p>
  );
}

/* -------------------------------------------------------------------- RAID */

type RaidFilter = "open" | "alerts" | "closed" | "all";

function RaidTab({ ctx, view, filter, onFilter, search, onSearch, onNew, spot }: {
  ctx: Ctx; view: ProjectView; filter: RaidFilter; onFilter(f: RaidFilter): void;
  search: string; onSearch(s: string): void; onNew(): void; /** A RAID item to land on (a link from elsewhere). */ spot?: string;
}) {
  const { today } = ctx;
  const canEdit = ctx.can("member", view.project.id);
  const [quickTitle, setQuickTitle] = useState("");
  const [quickType, setQuickType] = useState<number>(RaidType.Risk);
  const quickAdd = () => {
    if (!quickTitle.trim()) return;
    const out = saveRaid(undefined, view.project.id, {
      name: quickTitle.trim(),
      type: quickType,
      priority: Priority.Medium,
      status: RaidStatus.Open,
      assignee: ctx.user ?? ctx.me.name ?? ""
    }, () => tempId("raid"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply("Log item added", out, "member");
    setQuickTitle("");
  };
  const activeInsp = inspectorOfRoute(ctx.route);
  const openRaidId = activeInsp?.type === "raid" ? activeInsp.id : undefined;
  const rows = useMemo(() => view.raid
    .filter((r) => filter === "all" ? true : filter === "closed" ? !isOpenRaid(r) : filter === "alerts" ? isRaidAlert(r, today) : isOpenRaid(r))
    .filter((r) => matchesSearch(search, [r.name, r.details, r.assignee, RAID_TYPE_LABEL[r.type ?? 100000000]])),
  [view.raid, filter, search, today]);
  const [showAll, onShowAll] = useShowAll(filter, search);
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
      <div className="gp-tabletools gp-sb-tools">
        <div className="gp-seg" role="group" aria-label="Filter log items">
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "open"} onClick={() => onFilter("open")}>
            Open <span className="gp-count">{view.counts.open}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "alerts"} onClick={() => onFilter("alerts")}>
            Alerts <span className="gp-count">{view.counts.alerts}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "closed"} onClick={() => onFilter("closed")}>
            Closed <span className="gp-count">{view.raid.length - view.counts.open}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "all"} onClick={() => onFilter("all")}>
            All
          </button>
        </div>
        <span className="gp-spacer" />
        {(view.raid.length > SEARCH_FROM || search) && <FindBox label="Find an item" value={search} onChange={onSearch} />}
        {canEdit && <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={onNew}>New item</Button>}
      </div>

      {canEdit && (
        <form className="gp-log-quick" onSubmit={(e) => { e.preventDefault(); quickAdd(); }}>
          <Dropdown size="small" className="gp-log-quick-type" aria-label="Log item type"
            value={RAID_TYPE_LABEL[quickType]} selectedOptions={[String(quickType)]}
            onOptionSelect={(_, d) => d.optionValue && setQuickType(Number(d.optionValue))}>
            {[RaidType.Risk, RaidType.Issue, RaidType.Decision, RaidType.Action].map((t) => (
              <Option key={t} value={String(t)}>{RAID_TYPE_LABEL[t]}</Option>
            ))}
          </Dropdown>
          <Input size="small" className="gp-log-quick-input" placeholder="Add a risk, issue, or decision…"
            aria-label="New log item title" value={quickTitle} onChange={(_, d) => setQuickTitle(d.value)} />
          <Button size="small" appearance="primary" type="submit" disabled={!quickTitle.trim()}>Add</Button>
        </form>
      )}

      {shown.length > 0 ? (
        <ul className="gp-sb-list gp-log-list" aria-label="Project log">
          {shown.map((r, i) => {
            const open = isOpenRaid(r);
            const alert = isRaidAlert(r, today);
            const overdue = isOverdueRaid(r, today);
            const openDetail = () => ctx.open({ type: "raid", id: r.id });
            const typeName = RAID_TYPE_LABEL[r.type ?? 100000000];
            const kindTone = r.type === RaidType.Risk || r.type === RaidType.Issue ? "is-bad"
              : r.type === RaidType.Action ? "is-warn" : "";
            const label = `${typeName}: ${r.name}${alert ? ", alert" : ""}`;
            const metaParts = [
              r.assignee || "Unassigned",
              r.priority === Priority.High ? "High priority" : undefined,
              !open ? RAID_STATUS_LABEL[r.status ?? RaidStatus.Closed] : undefined
            ].filter(Boolean);
            return (
              <li
                key={r.id}
                className={"gp-sb-row gp-log-row" + (alert ? " is-alert" : "") + (open ? "" : " is-closed")
                  + (spotted === r.id ? " is-spot" : "") + (openRaidId === r.id ? " is-selected" : "")}
              >
                <span className={"gp-attn-kind gp-log-kind " + kindTone}>{typeName}</span>
                <div className="gp-log-body">
                  <button type="button" ref={(el) => { itemRefs.current[i] = el; }} className="gp-sb-rowbtn" onClick={openDetail} aria-label={label}>
                    <span className="gp-sb-title">{r.name}</span>
                  </button>
                  <div className="gp-log-meta">
                    <span className={r.priority === Priority.High && open ? "gp-log-meta-hi" : undefined}>{metaParts.join(" · ")}</span>
                    {r.details && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="gp-log-snip">{r.details}</span>
                      </>
                    )}
                  </div>
                </div>
                <span className="gp-log-end">
                  {r.due ? (
                    <span className={(overdue ? "gp-cell-bad " : "gp-muted ") + "gp-small gp-num"}>
                      {overdue ? relDays(daysBetween(today, r.due)) : fmtDay(r.due, true)}
                    </span>
                  ) : null}
                  <ChevronRight16Regular className="gp-sb-chev" aria-hidden="true" />
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="gp-empty">{search ? "Nothing matches." : filter === "alerts" ? "No alerts." : "Nothing here."}</p>
      )}
      <ShowAll more={more} total={rows.length} onShow={onShowAll} />
    </section>
  );
}
