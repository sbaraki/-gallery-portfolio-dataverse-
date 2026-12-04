/** Portfolio (admin-only): unified portfolio hub — Overview (budget, gates, log & team pulse, projects by site),
 *  Log (consolidated RAID items across all projects), and Team (staffing by project, by person, and monthly workload).
 *  Detail is a click away: a project row opens the docked Project Sidebar; log or team items open the Inspector rail.
 *  The scope (current projects, a fiscal year, or all) sets what Overview counts. Rules: domain/scope.ts. */
import { Button, Dropdown, Option, OptionGroup, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { Add20Regular, ArrowDownload16Regular, ArrowRight12Regular, ArrowSortDown16Regular, ArrowSortUp16Regular, ChevronRight12Regular } from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { assignments } from "../domain/assignments.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { portfolioProjectsCsv } from "../domain/exportCsv.ts";
import { buildConsolidatedLog, consolidatedLogCounts, type LogStatusFilter } from "../domain/log.ts";
import { rollup, type PortfolioRollup } from "../domain/portfolio.ts";
import { filterPortfolio, isFiltered } from "../domain/roadmap.ts";
import { Filters } from "./Filters.tsx";
import { gateName, gateTiming, indexPortfolio, planProject } from "../domain/stageGate.ts";
import {
  BudgetMeter, FindBox, SaveErrorBar, ShowAll, SyncFooter, money, rowActivate, useShowAll
} from "./bits.tsx";
import { SEARCH_FROM, TABLE_PAGE, isFinished, matchesSearch, pageOf } from "../domain/list.ts";
import { fiscalYearMoney, readScope, scopeLabel, scopeParam, scopePortfolio, scopeYears, type PortfolioScope } from "../domain/scope.ts";
import type { Ctx } from "./ctx.ts";
import { shortName } from "./DecisionsStrip.tsx";
import { GateMark } from "./GateMark.tsx";
import { downloadBytes } from "./files.ts";
import { PortfolioLogTab } from "./LogScreen.tsx";
import { PortfolioTeamTab } from "./TeamScreen.tsx";
import type { PortfolioTab } from "./route.ts";

/** Every column of the projects table sorts. */
type Sort = "name" | "gallery" | "opening" | "budget" | "committed" | "spent" | "remaining" | "raid" | "gate" | "team";
type Dir = "asc" | "desc";
const DEFAULT_DIR: Record<Sort, Dir> = { opening: "asc", budget: "desc", name: "asc", gallery: "asc", committed: "desc", spent: "desc", remaining: "asc", raid: "desc", gate: "asc", team: "desc" };

export function PortfolioScreen({ ctx, tab, onTabChange }: {
  ctx: Ctx;
  tab: PortfolioTab;
  onTabChange(t: PortfolioTab): void;
}) {
  const { today } = ctx;
  // The same Site / Gallery / Project filter as the roadmap: totals, tables, and log narrow with it.
  const data = useMemo(() => filterPortfolio(ctx.data, ctx.filter, { me: ctx.me, today }), [ctx.data, ctx.filter, ctx.me, today]);
  const [scope, setScope] = useScope();
  const scoped = useMemo(() => scopePortfolio(data, scope), [data, scope]);
  // r: what the scope and filter count (money, tables). w: all the work still to do — queues, gates, openings —
  // reads the whole portfolio: a filter inherited from the roadmap must not quietly hide pending work.
  const r = useMemo(() => rollup(scoped, today), [scoped, today]);
  const w = useMemo(() => rollup(ctx.data, today), [ctx.data, today]);
  const logCounts = useMemo(() => consolidatedLogCounts(buildConsolidatedLog(data, today)), [data, today]);
  const teamPulse = useMemo(() => {
    const active = data.projects.filter((p) => !isFinished(p));
    const activeIds = new Set(active.map((p) => p.id));
    const ix = indexPortfolio(data);
    const progs = active.map((p) => planProject(p, ix, today));
    const work = assignments(data, progs, today);
    const peopleSet = new Set<string>();
    const staffedProjects = new Set<string>();
    for (const m of data.projectMembers) {
      if (!activeIds.has(m.projectId) || !m.name?.trim()) continue;
      peopleSet.add(m.name.trim().toLowerCase());
      staffedProjects.add(m.projectId);
    }
    let openWork = 0;
    let overdueWork = 0;
    for (const a of work) {
      if (a.approver || a.kind === "gate" || a.state === "done" || a.state === "review") continue;
      const owner = a.owner?.trim();
      if (!owner) continue;
      peopleSet.add(owner.toLowerCase());
      openWork++;
      if (a.overdue) overdueWork++;
    }
    return {
      people: peopleSet.size,
      activeProjects: active.length,
      staffedProjects: staffedProjects.size,
      unstaffedProjects: Math.max(0, active.length - staffedProjects.size),
      openWork,
      overdueWork
    };
  }, [data, today]);
  const [logStatus, setLogStatus] = useState<LogStatusFilter>("open");
  const [creatingLog, setCreatingLog] = useState(false);
  const [sort, setSort] = useState<Sort>("gate");
  const [dir, setDir] = useState<Dir>("asc");
  const [search, setSearch] = useState("");
  const t = r.totals;
  // A fiscal year counts each cost by the year it's recorded in, across every project (budgets aren't split by year).
  const fyMoney = useMemo(() => (scope.kind === "fy" ? fiscalYearMoney(data, scope.year, today) : undefined), [scope, data, today]);
  const pct = t.budget > 0 ? (t.committed / t.budget) * 100 : 0;
  const isAdmin = ctx.can("admin");
  const filtered = isFiltered(ctx.filter);
  const nextOpening = filtered ? r.openings[0] : w.openings[0];
  const sortBy = (c: Sort) => () => {
    if (sort === c) setDir(dir === "asc" ? "desc" : "asc");
    else { setSort(c); setDir(DEFAULT_DIR[c]); }
  };
  const galleryOf = (id: string) => data.galleries.find((g) => g.id === id)?.name ?? "";
  const siteObjOf = (galleryId: string) => data.locations.find((l) => l.id === data.galleries.find((g) => g.id === galleryId)?.locationId);
  const siteOf = (galleryId: string) => siteObjOf(galleryId)?.name;
  const membersByProject = useMemo(() => {
    const map = new Map<string, typeof data.projectMembers>();
    for (const m of data.projectMembers) {
      const list = map.get(m.projectId);
      if (list) list.push(m);
      else map.set(m.projectId, [m]);
    }
    return map;
  }, [data.projectMembers]);
  const projects = r.projects
    .filter((v) => matchesSearch(search, [v.project.name, galleryOf(v.project.galleryId), siteOf(v.project.galleryId)]))
    .sort(projectSorter(sort, dir, (v) => shortName(galleryOf(v.project.galleryId)), (id) => membersByProject.get(id)?.length ?? 0));
  const searchable = r.projects.length > SEARCH_FROM;
  const [tableAll, onTableAll] = useShowAll(search, scopeParam(scope), sort, dir, ctx.filter);
  const projectPage = pageOf(projects, tableAll, TABLE_PAGE);
  const siteGroups = useMemo(() => {
    const groups = new Map<string, { key: string; name: string; rows: ProjectRow[]; budget: number; committed: number }>();
    for (const v of projectPage.shown) {
      const s = siteObjOf(v.project.galleryId);
      const key = s?.id ?? "_none";
      const name = s?.name ?? "Other";
      const g = groups.get(key) ?? { key, name, rows: [], budget: 0, committed: 0 };
      g.rows.push(v);
      g.budget += v.budget.budget;
      g.committed += v.budget.committed;
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [projectPage.shown, data.galleries, data.locations]);
  const openProject = (id: string, pTab: "overview" | "spending" | "raid" | "team" = "overview") => ctx.open({ type: "project", id, tab: pTab });
  const head = (col: Sort, label: string, className?: string) => <SortHead col={col} sort={sort} dir={dir} onSort={sortBy(col)} className={className}>{label}</SortHead>;
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (pageRef.current) pageRef.current.scrollTop = 0;
  }, [tab]);

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader gp-pageheader-tabs">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Portfolio</h1>
            {tab === "overview" && isAdmin && (
              <Button appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject(ctx.filter.gallery)}>New project</Button>
            )}
            {tab === "log" && data.projects.length > 0 && (
              <Button appearance="primary" icon={<Add20Regular />} onClick={() => setCreatingLog(true)}>New item</Button>
            )}
          </header>
          <TabList className="gp-page-tabs" selectedValue={tab} aria-label="Portfolio sections"
            onTabSelect={(_, d) => onTabChange(d.value as PortfolioTab)}>
            <Tab value="overview">Overview</Tab>
            <Tab value="log">
              Log
              {logCounts.open > 0 && (
                <span className={"gp-tabcount" + (logCounts.alerts > 0 ? " is-bad" : "")}>{logCounts.open}</span>
              )}
            </Tab>
            <Tab value="team">
              Team
              {teamPulse.people > 0 && <span className="gp-tabcount">{teamPulse.people}</span>}
            </Tab>
          </TabList>
        </div>
      </div>

      <div className="gp-page gp-page-wide gp-page-portfolio">
        <SaveErrorBar ctx={ctx} />

        {tab === "log" ? (
          <PortfolioLogTab
            ctx={ctx}
            status={logStatus}
            onStatus={setLogStatus}
            creating={creatingLog}
            onCloseCreate={() => setCreatingLog(false)}
          />
        ) : tab === "team" ? (
          <PortfolioTeamTab ctx={ctx} />
        ) : (
          <>
            <div className="gp-port-toolbar" role="toolbar" aria-label="Portfolio overview controls">
              <Filters data={ctx.data} filter={ctx.filter} onChange={ctx.setFilter} ariaLabel="Filter portfolio" />
              <span className="gp-filter-sep" aria-hidden="true" />
              <ScopePicker scope={scope} onChange={setScope} years={scopeYears(ctx.data.projects, today)} />
              <span className="gp-spacer" />
              {nextOpening && (
                <button type="button" className="gp-port-nextopen" onClick={() => openProject(nextOpening.programme.project.id)}>
                  <span className="gp-port-nextopen-k">Next opening</span>
                  <span className="gp-port-nextopen-date">{fmtDay(nextOpening.date, true)}</span>
                  <span className="gp-port-nextopen-name">{nextOpening.programme.project.name}</span>
                  <span className="gp-port-nextopen-rel">{relDays(daysBetween(ctx.today, nextOpening.date), false)}</span>
                  <ChevronRight12Regular aria-hidden="true" />
                </button>
              )}
            </div>

            <section className="gp-kpis gp-kpis-4" aria-label="Portfolio totals">
              {fyMoney ? (
                <div className="gp-kpi gp-kpi-money">
                  <span className="gp-kpi-label">Committed in {scopeLabel(scope)}</span>
                  <span className="gp-kpi-value">{money(fyMoney.committed)}</span>
                  <span className="gp-kpi-sub">{money(fyMoney.spent)} spent · {money(fyMoney.inApproval)} pending approval</span>
                </div>
              ) : (
                <div className="gp-kpi gp-kpi-money">
                  <span className="gp-kpi-label">Portfolio budget</span>
                  <span className="gp-kpi-value">{money(t.committed)} <small>committed of {money(t.budget)}</small></span>
                  <BudgetMeter pctCommitted={Math.min(100, pct)} pctInApproval={t.budget > 0 ? Math.min(100 - Math.min(100, pct), (t.inApproval / t.budget) * 100) : 0}
                    pctSpent={t.budget > 0 ? Math.min(100, (t.spent / t.budget) * 100) : 0} health="ok" />
                  <span className="gp-kpi-sub">
                    {money(t.spent)} spent · {t.inApproval > 0 ? `${money(t.inApproval)} pending · ` : ""}{money(t.remaining)} left
                  </span>
                </div>
              )}
              {(() => {
                let pastDue = 0;
                let upcoming = 0;
                let allPassed = 0;
                for (const v of r.projects) {
                  const st = v.programme.currentGate?.assessment?.state;
                  if (!st) allPassed++;
                  else if (st === "overdue" || st === "hold" || st === "failed") pastDue++;
                  else upcoming++;
                }
                const totalP = Math.max(1, r.projects.length);
                const gateInner = (
                  <>
                    <span className="gp-kpi-label">
                      Gate status
                      {pastDue > 0 && <ChevronRight12Regular className="gp-kpi-go" aria-hidden="true" />}
                    </span>
                    <div className="gp-kpi-healthrow">
                      <span className={"gp-kpi-value" + (pastDue > 0 ? " is-bad" : "")}>
                        {pastDue > 0 ? `${pastDue} past due` : r.projects.length > 0 ? `${r.projects.length} ${r.projects.length === 1 ? "project" : "projects"}` : "No projects"}
                      </span>
                    </div>
                    <div className="gp-kpi-hbar" aria-hidden="true">
                      {upcoming > 0 && <span className="gp-kpi-hseg is-ok" style={{ width: `${(upcoming / totalP) * 100}%` }} title={`${upcoming} upcoming`} />}
                      {pastDue > 0 && <span className="gp-kpi-hseg is-bad" style={{ width: `${(pastDue / totalP) * 100}%` }} title={`${pastDue} past due`} />}
                      {allPassed > 0 && <span className="gp-kpi-hseg is-done" style={{ width: `${(allPassed / totalP) * 100}%` }} title={`${allPassed} all passed`} />}
                    </div>
                    <span className="gp-kpi-sub">
                      {[upcoming && `${upcoming} upcoming`, pastDue && `${pastDue} past due`, allPassed && `${allPassed} all passed`].filter(Boolean).join(" · ") || "No projects"}
                    </span>
                  </>
                );
                return pastDue > 0 ? (
                  <button
                    type="button"
                    className="gp-kpi"
                    title="Show projects needing gate attention on Roadmap"
                    onClick={() => ctx.go({ view: "roadmap", filter: { ...ctx.filter, attention: true } })}
                  >
                    {gateInner}
                  </button>
                ) : (
                  <div className="gp-kpi">{gateInner}</div>
                );
              })()}
              <button
                type="button"
                className="gp-kpi"
                onClick={() => {
                  setLogStatus(logCounts.alerts > 0 ? "alerts" : "open");
                  onTabChange("log");
                }}
              >
                <span className="gp-kpi-label">Portfolio log <ChevronRight12Regular className="gp-kpi-go" aria-hidden="true" /></span>
                <div className="gp-kpi-healthrow">
                  <span className="gp-kpi-value">{logCounts.open} <small>open</small></span>
                  {logCounts.alerts > 0 && (
                    <span className="gp-pill is-bad">{logCounts.alerts} {logCounts.alerts === 1 ? "alert" : "alerts"}</span>
                  )}
                </div>
                <span className="gp-kpi-sub">
                  {logCounts.overdue > 0 ? `${logCounts.overdue} overdue across ${logCounts.projectsWithAlerts} projects` : "No overdue log items"}
                </span>
              </button>
              <button type="button" className="gp-kpi" onClick={() => onTabChange("team")}>
                <span className="gp-kpi-label">Active team <ChevronRight12Regular className="gp-kpi-go" aria-hidden="true" /></span>
                <div className="gp-kpi-healthrow">
                  <span className="gp-kpi-value">{teamPulse.people} <small>{teamPulse.people === 1 ? "person" : "people"}</small></span>
                  {teamPulse.overdueWork > 0 && (
                    <span className="gp-pill is-warn">{teamPulse.overdueWork} overdue</span>
                  )}
                </div>
                <span className="gp-kpi-sub">
                  {teamPulse.openWork} open work items · {teamPulse.staffedProjects}/{teamPulse.activeProjects} projects staffed
                </span>
              </button>
            </section>

            <section className="gp-panel gp-panel-flush gp-proj-panel" aria-label="Projects">
              <div className="gp-tabletools">
                <h2>Projects</h2>
                <span className="gp-count">{projects.length}</span>
                <span className="gp-spacer" />
                {(searchable || search) && <FindBox label="Find a project, site or gallery" value={search} onChange={setSearch} />}
                {projects.length > 0 && (
                  <Button appearance="subtle" size="small" icon={<ArrowDownload16Regular />} onClick={() => {
                    const csv = portfolioProjectsCsv(projects, { galleryOf, siteOf: (id) => siteOf(id) ?? "" }, today);
                    downloadBytes(new TextEncoder().encode(csv), `exhibitions-portfolio-${scopeParam(scope) ?? "current"}-${today}.csv`, "text/csv;charset=utf-8");
                  }}>Export CSV</Button>
                )}
              </div>
              <Table size="small" aria-label="Projects" className="gp-table gp-table-flat gp-table-proj">
                <TableHeader><TableRow>
                  {head("name", "Project")}
                  {head("gate", "Phase & gate", "gp-col-gate")}
                  {head("team", "Team", "gp-col-team")}
                  {head("budget", "Budget & spending", "gp-col-spend")}
                </TableRow></TableHeader>
                <TableBody>
                  {siteGroups.map((grp) => (
                    <Fragment key={grp.key}>
                      {siteGroups.length > 1 && (
                        <TableRow className="gp-proj-sitehead">
                          <TableCell colSpan={4}>
                            <div className="gp-proj-sitebar">
                              <span className="gp-proj-sitename">{grp.name}</span>
                              <span className="gp-proj-sitemeta">
                                {grp.rows.length} {grp.rows.length === 1 ? "project" : "projects"}
                                {grp.budget > 0 && ` · ${money(grp.committed)} of ${money(grp.budget)}`}
                              </span>
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                      {grp.rows.map((v) => {
                        const pr = v.project;
                        const b = v.budget;
                        const commPct = b.budget > 0 ? Math.min(100, (b.committed / b.budget) * 100) : 0;
                        const inAppPct = b.budget > 0 ? Math.min(100 - commPct, (b.inApproval / b.budget) * 100) : 0;
                        const spentPct = b.budget > 0 ? Math.min(100, (b.spent / b.budget) * 100) : 0;
                        const gal = shortName(galleryOf(pr.galleryId)) || "—";
                        const cg = v.programme.currentGate;
                        const cga = cg?.assessment;
                        const cgt = cg?.gate && cga ? gateTiming(cg, ctx.today, v.programme) : undefined;
                        const gName = cg?.gate ? gateName(cg.gate) : undefined;
                        const gateSub = cg?.gate && cga
                          ? [
                              cgt ? (cga.state === "hold" ? `On hold ${cgt.short}` : cgt.short) : undefined,
                              cg.phase.name && gName && !gName.toLowerCase().startsWith(cg.phase.name.toLowerCase()) ? cg.phase.name : undefined,
                              cga.total ? `${cga.met + cga.waived}/${cga.total} requirements` : undefined,
                            ].filter(Boolean).join(" · ")
                          : "Ready for opening";
                        const members = membersByProject.get(pr.id) ?? [];
                        const leadNames = members.slice(0, 2).map((m) => m.name).join(", ") + (members.length > 2 ? ` +${members.length - 2}` : "");
                        return (
                          <TableRow key={pr.id} className="gp-row-link gp-proj-row" tabIndex={0} onClick={() => openProject(pr.id)} onKeyDown={rowActivate(() => openProject(pr.id))}>
                            <TableCell>
                              <span className="gp-cell-main gp-proj-cellname">
                                <span>{pr.name}</span>
                                {v.counts.alerts > 0 && (
                                  <button
                                    type="button"
                                    className="gp-pill is-bad gp-pill-btn gp-proj-alertpill"
                                    title={`Open ${pr.name} project log`}
                                    onClick={(ev) => { ev.stopPropagation(); openProject(pr.id, "raid"); }}
                                  >
                                    {v.counts.alerts} {v.counts.alerts === 1 ? "alert" : "alerts"}
                                  </button>
                                )}
                                <ArrowRight12Regular className="gp-proj-arrow" aria-hidden="true" />
                              </span>
                              <span className="gp-cell-sub">{gal}</span>
                            </TableCell>
                            <TableCell>
                              {cg?.gate && cga ? (
                                <div className="gp-proj-stage">
                                  <span className="gp-gatecell">
                                    <GateMark state={cga.state} readiness={cga.readiness} size={14} />
                                    <span className="gp-gatecell-name">{gName}</span>
                                  </span>
                                  <span className={"gp-cell-sub" + (cga.state === "hold" || cga.state === "overdue" ? " is-overdue" : "")}>{gateSub}</span>
                                </div>
                              ) : (
                                <>
                                  <span className="gp-muted">All passed</span>
                                  <span className="gp-cell-sub">{gateSub}</span>
                                </>
                              )}
                            </TableCell>
                            <TableCell>
                              {members.length > 0 ? (
                                <button
                                  type="button"
                                  className="gp-proj-teambtn"
                                  title={`Open ${pr.name} team`}
                                  onClick={(ev) => { ev.stopPropagation(); openProject(pr.id, "team"); }}
                                >
                                  <span className="gp-cell-main">{members.length} {members.length === 1 ? "person" : "people"}</span>
                                  <span className="gp-cell-sub">{leadNames}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="gp-proj-teambtn"
                                  title={`Assign team to ${pr.name}`}
                                  onClick={(ev) => { ev.stopPropagation(); openProject(pr.id, "team"); }}
                                >
                                  <span className="gp-muted">Unstaffed</span>
                                </button>
                              )}
                            </TableCell>
                            <TableCell>
                              {b.budget > 0 ? (
                                <div className="gp-proj-spend">
                                  <div className="gp-proj-spendtop">
                                    <span><b>{money(b.committed)}</b> <span className="gp-muted">of {money(b.budget)}</span></span>
                                    <span className={b.remaining < 0 ? "gp-cell-bad" : "gp-muted"}>
                                      {b.remaining < 0 ? `${money(-b.remaining)} over` : `${money(b.remaining)} left`}
                                    </span>
                                  </div>
                                  <BudgetMeter ariaLabel={`${money(b.committed)} committed of ${money(b.budget)}, ${money(b.spent)} spent`}
                                    pctCommitted={commPct} pctInApproval={inAppPct} pctSpent={spentPct} health={b.health} />
                                  <div className="gp-proj-spendsub">
                                    <span>{money(b.spent)} spent</span>
                                    {b.inApproval > 0 && <span> · {money(b.inApproval)} pending</span>}
                                  </div>
                                </div>
                              ) : (
                                <span className="gp-muted">{b.committed > 0 ? `${money(b.committed)} committed (no budget)` : "No budget set"}</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
              {/* Each empty names its own state and the way out: the search, the scope, or the filter. */}
              {projects.length === 0 && (
                <p className="gp-empty">
                  {search ? "No projects match this search."
                    : scope.kind === "fy" ? `No projects run in ${scopeLabel(scope)}.`
                    : scope.kind === "current" && data.projects.some(isFinished) ? "Every current project is finished — switch the scope to All projects."
                    : filtered ? "No projects match these filters."
                    : "No projects yet."}
                </p>
              )}
              <ShowAll more={projectPage.more} total={projects.length} onShow={onTableAll} />
            </section>
          </>
        )}

        <SyncFooter ctx={ctx} />
      </div>
    </div>
  );
}

/** The scope, remembered for the browser session so it holds while you open a project and come back. */
const SCOPE_KEY = "gp.portfolioScope";
function useScope(): [PortfolioScope, (s: PortfolioScope) => void] {
  const [scope, setScope] = useState<PortfolioScope>(() => {
    try { return readScope(sessionStorage.getItem(SCOPE_KEY)); } catch { return { kind: "current" }; }
  });
  useEffect(() => {
    try {
      const v = scopeParam(scope);
      if (v) sessionStorage.setItem(SCOPE_KEY, v); else sessionStorage.removeItem(SCOPE_KEY);
    } catch { /* storage off: not remembered */ }
  }, [scope]);
  return [scope, setScope];
}

/** Show: current projects (default), all projects, or the projects running in a fiscal year. */
function ScopePicker({ scope, onChange, years }: { scope: PortfolioScope; onChange(s: PortfolioScope): void; years: number[] }) {
  const value = scopeParam(scope) ?? "current";
  const list = scope.kind === "fy" && !years.includes(scope.year) ? [scope.year, ...years] : years;
  const text = scopeLabel(scope);
  return (
    <span className="gp-scope">
      <span className="gp-scope-label" id="gp-scope-label">Show</span>
      <Dropdown size="small" className="gp-filter" aria-labelledby="gp-scope-label" value={text}
        button={{ children: <span className="gp-filter-value">{text}</span> }}
        selectedOptions={[value]} onOptionSelect={(_, d) => onChange(readScope(d.optionValue))}>
        <Option value="current" text="Current projects">Current projects</Option>
        <Option value="all" text="All projects">All projects</Option>
        <OptionGroup label="Running in fiscal year">
          {list.map((y) => <Option key={y} value={`fy${y}`} text={scopeLabel({ kind: "fy", year: y })}>{scopeLabel({ kind: "fy", year: y })}</Option>)}
        </OptionGroup>
      </Dropdown>
    </span>
  );
}

/** A column heading that sorts the table it heads; state shows through a Fluent 2 sort icon and aria-sort. */
function SortHead({ col, sort, dir, onSort, children, className }: { col: Sort; sort: Sort; dir: Dir; onSort(): void; children: React.ReactNode; className?: string }) {
  const active = sort === col;
  return (
    <TableHeaderCell className={className} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" className="gp-sortbtn" onClick={onSort} aria-label={active ? `Sorted by ${children}, ${dir === "asc" ? "ascending" : "descending"}. Select to reverse.` : `Sort by ${children}`}>
        {children}
        <span className={"gp-sortcaret" + (active ? " is-active" : "")} aria-hidden="true">
          {active && dir === "desc" ? <ArrowSortDown16Regular /> : <ArrowSortUp16Regular />}
        </span>
      </button>
    </TableHeaderCell>
  );
}

/** Projects: gate due puts soonest/overdue gates first; ties settle by name. */
type ProjectRow = PortfolioRollup["projects"][number];
function projectSorter(s: Sort, dir: Dir, galleryName: (v: ProjectRow) => string, teamCount: (id: string) => number) {
  const flip = (v: number) => (dir === "asc" ? v : -v);
  const opening = (v: ProjectRow) => v.project.opening ?? "9999";
  const gateDue = (v: ProjectRow) => v.programme.currentGate?.gate?.due ?? "9999";
  return (a: ProjectRow, b: ProjectRow) => {
    if (s === "name") return flip(a.project.name.localeCompare(b.project.name));
    if (s === "opening") return flip(opening(a).localeCompare(opening(b))) || a.project.name.localeCompare(b.project.name);
    if (s === "budget") return flip(a.budget.budget - b.budget.budget) || a.project.name.localeCompare(b.project.name);
    if (s === "committed") return flip(a.budget.committed - b.budget.committed) || a.project.name.localeCompare(b.project.name);
    if (s === "spent") return flip(a.budget.spent - b.budget.spent) || a.project.name.localeCompare(b.project.name);
    if (s === "gallery") return flip(galleryName(a).localeCompare(galleryName(b))) || a.project.name.localeCompare(b.project.name);
    if (s === "remaining") return flip(a.budget.remaining - b.budget.remaining) || a.project.name.localeCompare(b.project.name);
    if (s === "raid") return flip(a.counts.alerts - b.counts.alerts || a.counts.open - b.counts.open) || a.project.name.localeCompare(b.project.name);
    if (s === "team") return flip(teamCount(a.project.id) - teamCount(b.project.id)) || a.project.name.localeCompare(b.project.name);
    return flip(gateDue(a).localeCompare(gateDue(b))) || a.project.name.localeCompare(b.project.name);
  };
}

