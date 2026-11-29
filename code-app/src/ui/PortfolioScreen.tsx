/** Portfolio: the rollups — money, health, projects and sites — and, on its second tab,
 *  everyone's assignments across projects (Assignments.tsx). Detail is a click away: a row opens its project (or its
 *  gallery) in the record modal, over this page.
 *  The scope (current projects, a fiscal year, or all) sets what the money and the tables count. Rules: domain/scope.ts. */
import { Button, Dropdown, Option, OptionGroup, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { Add20Regular, ArrowDownload16Regular, ArrowSortDown16Regular, ArrowSortUp16Regular, ChevronDown16Regular, ChevronRight12Regular, ChevronRight16Regular } from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { dueText, filterAssignments, KIND_LABEL, type Assignment, type AssignmentKind } from "../domain/assignments.ts";
import { addDays, daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { portfolioProjectsCsv } from "../domain/exportCsv.ts";
import { rollup, type GalleryRollup, type PortfolioRollup, type SiteRollup } from "../domain/portfolio.ts";
import { filterPortfolio, isFiltered } from "../domain/roadmap.ts";
import { Filters } from "./Filters.tsx";
import { gateName, gateTiming, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { ISODay } from "../domain/types.ts";
import {
  BudgetMeter, FindBox, HEALTH_RANK, HealthPill, ProjectHealthPill, SaveErrorBar, ShowAll, SyncFooter, worstHealth as worst, money, rowActivate, useShowAll
} from "./bits.tsx";
import { SEARCH_FROM, TABLE_PAGE, isFinished, matchesSearch, pageOf } from "../domain/list.ts";
import { fiscalYearMoney, readScope, scopeLabel, scopeParam, scopePortfolio, scopeYears, type PortfolioScope } from "../domain/scope.ts";
import type { Ctx } from "./ctx.ts";
import { shortName } from "./DecisionsStrip.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { AssignmentsView, PortfolioTab } from "./route.ts";
import { useAssignments } from "./Assignments.tsx";
import { myName } from "./Requirements.tsx";
import { downloadBytes } from "./files.ts";

/** Every column of both tables sorts. */
type Sort = "health" | "name" | "gallery" | "opening" | "budget" | "committed" | "spent" | "remaining" | "raid" | "gate";
type Dir = "asc" | "desc";
const DEFAULT_DIR: Record<Sort, Dir> = { health: "asc", opening: "asc", budget: "desc", name: "asc", gallery: "asc", committed: "desc", spent: "desc", remaining: "asc", raid: "desc", gate: "asc" };

export function PortfolioScreen({ ctx, tab, mine }: { ctx: Ctx; tab: PortfolioTab; assignView?: AssignmentsView; mine?: boolean }) {
  const { today } = ctx;
  // The same Site / Gallery / Project filter as the roadmap: totals and tables narrow with it.
  const data = useMemo(() => filterPortfolio(ctx.data, ctx.filter, { me: ctx.me, today }), [ctx.data, ctx.filter, ctx.me, today]);
  const [scope, setScope] = useScope();
  const scoped = useMemo(() => scopePortfolio(data, scope), [data, scope]);
  // r: what the scope and filter count (money, tables). w: all the work still to do — queues, gates, openings —
  // reads the whole portfolio: a filter inherited from the roadmap must not quietly hide pending work.
  const r = useMemo(() => rollup(scoped, today), [scoped, today]);
  const w = useMemo(() => rollup(ctx.data, today), [ctx.data, today]);
  // One table, two views: the projects (default), or the sites with their galleries. Detail lives a click away.
  const [view, setView] = useState<"projects" | "sites">("projects");
  const [sort, setSort] = useState<Sort>("health");
  const [dir, setDir] = useState<Dir>("asc");
  const [search, setSearch] = useState("");
  const t = r.totals;
  const work = useAssignments(ctx, data);
  const allWork = useAssignments(ctx, ctx.data);
  const needsApprovalRows = useMemo(() => allWork.filter((x) => x.kind === "request" && x.state === "review"), [allWork]);
  const needsApprovalAmount = useMemo(() => needsApprovalRows.reduce((s, x) => s + (x.amount ?? 0), 0), [needsApprovalRows]);
  // The member's tile reads their own open work from the whole portfolio — the same number the Portfolio badge
  // carries, so a roadmap filter never hides it.
  const me = myName(ctx);
  const myTodoRows = useMemo(() => (me ? filterAssignments(allWork, { status: "todo", owner: { kind: "person", name: me } }) : []), [allWork, me]);
  const myOverdue = myTodoRows.filter((x) => x.overdue).length;
  // A fiscal year counts each cost by the year it's recorded in, across every project (budgets aren't split by year).
  const fyMoney = useMemo(() => (scope.kind === "fy" ? fiscalYearMoney(data, scope.year, today) : undefined), [scope, data, today]);
  const pct = t.budget > 0 ? (t.committed / t.budget) * 100 : 0;
  const isAdmin = ctx.can("admin");
  const filtered = isFiltered(ctx.filter);
  const nextOpening = w.openings[0];
  const sortBy = (c: Sort) => () => {
    if (sort === c) setDir(dir === "asc" ? "desc" : "asc");
    else { setSort(c); setDir(DEFAULT_DIR[c]); }
  };
  const switchView = (v: "projects" | "sites") => { setView(v); setSort("health"); setDir("asc"); };
  const galleryOf = (id: string) => data.galleries.find((g) => g.id === id)?.name ?? "";
  const siteOf = (galleryId: string) => data.locations.find((l) => l.id === data.galleries.find((g) => g.id === galleryId)?.locationId)?.name;
  const projects = r.projects
    .filter((v) => matchesSearch(search, [v.project.name, galleryOf(v.project.galleryId), siteOf(v.project.galleryId)]))
    .sort(projectSorter(sort, dir, (v) => shortName(galleryOf(v.project.galleryId))));
  // A site found by name shows all its galleries; otherwise only the galleries that match.
  const sites = r.sites.map((x) => matchesSearch(search, [x.site.name]) ? x
    : { ...x, galleries: x.galleries.filter((g) => matchesSearch(search, [g.gallery.name])) })
    .filter((x) => x.galleries.length)
    .map((x) => ({ ...x, galleries: [...x.galleries].sort(sorter<GalleryRollup>(sort, dir, (g) => g.gallery.name)) }))
    .sort(sorter<SiteRollup>(sort, dir, (x) => x.site.name));
  const searchable = (view === "projects" ? r.projects.length : r.galleries.length) > SEARCH_FROM;
  const [tableAll, onTableAll] = useShowAll(view, search, scopeParam(scope), sort, dir, ctx.filter);
  const projectPage = pageOf(projects, tableAll, TABLE_PAGE);
  const sitePage = pageOf(sites, tableAll, TABLE_PAGE);
  const openProject = (id: string, tab: "overview" | "spending" | "raid" = "overview") => ctx.open({ type: "project", id, tab });
  const head = (col: Sort, label: string, className?: string) => <SortHead col={col} sort={sort} dir={dir} onSort={sortBy(col)} className={className}>{label}</SortHead>;
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (pageRef.current) pageRef.current.scrollTop = 0; }, [tab]);

  const [focusOwner, setFocusOwner] = useState<string | undefined>(() => (mine && me ? me : undefined));
  useEffect(() => { if (mine && me) setFocusOwner(me); }, [mine, me]);
  const jumpToMyCapacity = () => {
    if (me) setFocusOwner(me);
    document.getElementById("gp-capacity")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Portfolio</h1>
            {isAdmin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject(ctx.filter.gallery)}>New project</Button>}
          </header>
          <div className="gp-page-filters gp-commandbar">
            <Filters data={ctx.data} filter={ctx.filter} onChange={ctx.setFilter} />
            <ScopePicker scope={scope} onChange={setScope} years={scopeYears(ctx.data.projects, today)} />
          </div>
        </div>
      </div>
      <div className="gp-page gp-page-wide">
      <SaveErrorBar ctx={ctx} />

      <section className="gp-kpis" aria-label="Portfolio totals">
        {fyMoney ? (
          <div className="gp-kpi gp-kpi-money">
            <span className="gp-kpi-label">Committed in {scopeLabel(scope)}</span>
            <span className="gp-kpi-value">{money(fyMoney.committed)}</span>
            <span className="gp-kpi-sub">{money(fyMoney.spent)} spent · {money(fyMoney.inApproval)} pending approval</span>
          </div>
        ) : (
          <div className="gp-kpi gp-kpi-money">
            <span className="gp-kpi-label">Committed of budget</span>
            <span className="gp-kpi-value">{money(t.committed)} <small>of {money(t.budget)}</small></span>
            <BudgetMeter pctCommitted={Math.min(100, pct)} pctInApproval={t.budget > 0 ? Math.min(100 - Math.min(100, pct), (t.inApproval / t.budget) * 100) : 0}
              pctSpent={t.budget > 0 ? Math.min(100, (t.spent / t.budget) * 100) : 0} health="ok" />
            <span className="gp-kpi-sub">{money(t.remaining)} remaining{t.unbudgetedCommitted > 0 ? ` · ${money(t.unbudgetedCommitted)} unbudgeted` : ""} · {scopeLabel(scope)}</span>
          </div>
        )}
        {isAdmin ? (
          <button className="gp-kpi" onClick={() => ctx.go({ view: "roadmap", filter: isFiltered(ctx.filter) ? ctx.filter : undefined })}>
            <span className="gp-kpi-label">To approve <ChevronRight12Regular className="gp-kpi-go" aria-hidden="true" /></span>
            <span className="gp-kpi-value">{needsApprovalRows.length}</span>
            <span className="gp-kpi-sub">{money(needsApprovalAmount)}{filtered ? " · All sites" : ""}</span>
          </button>
        ) : (
          <button className="gp-kpi" onClick={jumpToMyCapacity}>
            {/* A member cannot approve: their tile counts their own work and jumps to their capacity row. */}
            <span className="gp-kpi-label">My to do <ChevronRight12Regular className="gp-kpi-go" aria-hidden="true" /></span>
            <span className="gp-kpi-value">{myTodoRows.length}</span>
            <span className="gp-kpi-sub">{myOverdue ? `${myOverdue} overdue` : "Nothing overdue"}{filtered ? " · All sites" : ""}</span>
          </button>
        )}
        <button className="gp-kpi" onClick={() => ctx.go({ view: "roadmap" })}>
          <span className="gp-kpi-label">Gates in 30 days <ChevronRight12Regular className="gp-kpi-go" aria-hidden="true" /></span>
          <span className={"gp-kpi-value" + (w.decisions.some((d) => d.plan.assessment!.state === "overdue" || d.plan.assessment!.state === "hold") ? " is-bad" : "")}>{w.decisionsSoon}</span>
          {/* What makes it red, when something does; otherwise how many gates are still to come. */}
          <span className="gp-kpi-sub">{[
            w.decisions.filter((d) => d.plan.assessment!.state === "hold").length, w.decisions.filter((d) => d.plan.assessment!.state === "overdue").length
          ].map((n, i) => (n ? `${n} ${i ? "overdue" : "on hold"}` : "")).filter(Boolean).join(" · ") || `of ${w.decisions.length} to decide`}{filtered ? " · All sites" : ""}</span>
        </button>
        {/* The next opening in the run's violet (the one warm note), with its countdown; it opens that project. */}
        {nextOpening ? (
          <button className="gp-kpi" onClick={() => openProject(nextOpening.programme.project.id)}>
            <span className="gp-kpi-label">Next opening <ChevronRight12Regular className="gp-kpi-go" aria-hidden="true" /></span>
            <span className="gp-kpi-value gp-kpi-text is-run">{fmtDay(nextOpening.date, true)}</span>
            <span className="gp-kpi-sub">{nextOpening.programme.project.name} · {relDays(daysBetween(ctx.today, nextOpening.date), false)}{filtered ? " · All sites" : ""}</span>
          </button>
        ) : (
          <div className="gp-kpi">
            <span className="gp-kpi-label">Next opening</span>
            <span className="gp-kpi-value gp-kpi-text">—</span>
            <span className="gp-kpi-sub">None scheduled{filtered ? " · All sites" : ""}</span>
          </div>
        )}
      </section>

      <section className="gp-panel gp-panel-flush" aria-label={view === "projects" ? "Projects" : "Sites"}>
        <div className="gp-tabletools">
          <TabList size="small" selectedValue={view} onTabSelect={(_, d) => switchView(d.value as "projects" | "sites")} aria-label="Show">
            <Tab value="projects">Projects ({projects.length})</Tab>
            <Tab value="sites">Sites ({sites.length})</Tab>
          </TabList>
          {view === "projects" && projects.length > 0 && (() => {
            const onTrack = projects.filter((v) => worst(v.schedule, v.budget.health) === "ok").length;
            const atRisk = projects.filter((v) => { const h = worst(v.schedule, v.budget.health); return h === "risk" || h === "off"; }).length;
            const done = projects.filter((v) => worst(v.schedule, v.budget.health) === "done").length;
            return (
              <div className="gp-proj-pulse" aria-label="Portfolio health summary">
                {onTrack > 0 && <span className="gp-pill is-ok">{onTrack} On track</span>}
                {atRisk > 0 && <span className="gp-pill is-bad">{atRisk} At risk</span>}
                {done > 0 && <span className="gp-pill is-neutral">{done} Done</span>}
              </div>
            );
          })()}
          <span className="gp-spacer" />
          {(searchable || search) && <FindBox label={view === "projects" ? "Find a project" : "Find a site or gallery"} value={search} onChange={setSearch} />}
          {view === "projects" && projects.length > 0 && (
            <Button appearance="subtle" size="small" icon={<ArrowDownload16Regular />} onClick={() => {
              const csv = portfolioProjectsCsv(projects, { galleryOf, siteOf: (id) => siteOf(id) ?? "" }, today);
              downloadBytes(new TextEncoder().encode(csv), `exhibitions-portfolio-${scopeParam(scope) ?? "current"}-${today}.csv`, "text/csv;charset=utf-8");
            }}>Export CSV</Button>
          )}
        </div>
        {view === "projects" ? (
          <Table size="small" aria-label="Projects" className="gp-table gp-table-flat gp-table-proj">
            <TableHeader><TableRow>
              {head("name", "Project")}
              {head("gate", "Stage & gate", "gp-col-gate")}
              {head("budget", "Budget & spending", "gp-col-spend")}
              {head("health", "Health & attention", "gp-col-health")}
            </TableRow></TableHeader>
            <TableBody>
              {projectPage.shown.map((v) => {
                const pr = v.project;
                const b = v.budget;
                const h = worst(v.schedule, b.health);
                const commPct = b.budget > 0 ? Math.min(100, (b.committed / b.budget) * 100) : 0;
                const inAppPct = b.budget > 0 ? Math.min(100 - commPct, (b.inApproval / b.budget) * 100) : 0;
                const spentPct = b.budget > 0 ? Math.min(100, (b.spent / b.budget) * 100) : 0;
                const site = siteOf(pr.galleryId);
                const gal = shortName(galleryOf(pr.galleryId));
                const place = [site, gal].filter(Boolean).join(" · ") || "—";
                const drivers = [
                  v.schedule === "off" || v.schedule === "risk" ? "Schedule behind" : undefined,
                  b.health === "off" || b.health === "risk" ? "Over budget" : undefined,
                  v.counts.alerts > 0 ? `${v.counts.alerts} RAID ${v.counts.alerts === 1 ? "alert" : "alerts"}` : undefined,
                  b.inApproval > 0 ? `${money(b.inApproval)} pending` : undefined,
                ].filter(Boolean).join(" · ");
                const cg = v.programme.currentGate;
                const cga = cg?.assessment;
                const cgt = cg?.gate && cga ? gateTiming(cg, ctx.today, v.programme) : undefined;
                const gName = cg?.gate ? gateName(cg.gate) : undefined;
                const gateSub = cg?.gate && cga
                  ? [
                      cgt ? (cga.state === "hold" ? `On hold ${cgt.short}` : cgt.short) : undefined,
                      cg.phase.name && gName && !gName.toLowerCase().startsWith(cg.phase.name.toLowerCase()) ? cg.phase.name : undefined,
                      cga.total ? `${cga.met + cga.waived}/${cga.total} deliverables` : undefined,
                    ].filter(Boolean).join(" · ")
                  : "Ready for opening";
                return (
                  <TableRow key={pr.id} className={`gp-row-link gp-proj-row is-health-${h}`} tabIndex={0} onClick={() => openProject(pr.id)} onKeyDown={rowActivate(() => openProject(pr.id))}>
                    <TableCell>
                      <span className="gp-cell-main">{pr.name}</span>
                      <span className="gp-cell-sub">{place}</span>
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
                    <TableCell>
                      <div className="gp-proj-health">
                        <ProjectHealthPill view={v} />
                        {drivers && <span className="gp-proj-why">{drivers}</span>}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <Table size="small" aria-label="Sites and their galleries" className="gp-table gp-table-flat">
            <TableHeader><TableRow>
              {head("name", "Site / gallery")}
              {head("gate", "Upcoming gate", "gp-col-gate gp-wide-only")}
              {head("opening", "Opens", "gp-col-m")}
              {head("budget", "Budget", "gp-col-s gp-num")}
              {head("committed", "Committed", "gp-col-s gp-num")}
              {head("remaining", "Remaining", "gp-col-s gp-num")}
              {head("health", "Health", "gp-col-s")}
            </TableRow></TableHeader>
            <TableBody>
              {sitePage.shown.map((x) => (
                <Fragment key={x.site.id}>
                  <GroupRow g={x} ctx={ctx} name={x.site.name} site
                    onGo={() => ctx.go({ view: "roadmap", filter: { site: x.site.id } })} />
                  {x.galleries.map((g) => (
                    <GroupRow key={g.gallery.id} g={g} ctx={ctx} name={shortName(g.gallery.name)}
                      onGo={() => ctx.open({ type: "gallery", id: g.gallery.id })} />
                  ))}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
        {/* Each empty names its own state and the way out: the search, the scope, or the filter. */}
        {(view === "projects" ? projects : sites).length === 0 && (
          <p className="gp-empty">
            {search ? `No ${view === "projects" ? "projects" : "sites or galleries"} match this search.`
              : scope.kind === "fy" ? `No projects run in ${scopeLabel(scope)}.`
              : scope.kind === "current" && data.projects.some(isFinished) ? "Every current project is finished — switch the scope to All projects."
              : filtered ? `No ${view === "projects" ? "projects" : "sites or galleries"} match these filters.`
              : view === "projects" ? "No projects yet." : "No sites or galleries yet."}
          </p>
        )}
        {view === "projects"
          ? <ShowAll more={projectPage.more} total={projects.length} onShow={onTableAll} />
          : <ShowAll more={sitePage.more} total={sites.length} onShow={onTableAll} />}
      </section>

      <TeamWorkload ctx={ctx} list={work} expandedOwner={focusOwner} onToggleOwner={(name) => setFocusOwner((cur) => (cur === name ? undefined : name))} />

      <SyncFooter ctx={ctx} />
      </div>
    </div>
  );
}

/** Team capacity & workload matrix across the portfolio: consolidated by type (Deliverables / Milestones / RAID / Spending)
 *  with Next 14d, Overdue, and Total columns, plus an actionable per-project drill-down for each person. */
const WORKLOAD_KINDS: { key: AssignmentKind; label: string; cls: string }[] = [
  { key: "requirement", label: "Deliverables", cls: "is-req" },
  { key: "milestone", label: "Milestones", cls: "is-ms" },
  { key: "raid", label: "RAID", cls: "is-raid" },
  { key: "request", label: "Spending", cls: "is-reqst" },
];

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";

function TeamWorkload({ ctx, list, expandedOwner, onToggleOwner }: {
  ctx: Ctx; list: Assignment[]; expandedOwner?: string; onToggleOwner(name: string): void;
}) {
  const { today } = ctx;
  const d14 = addDays(today, 14);

  const rows = useMemo(() => {
    const open = list.filter((a) => !a.approver && (a.state === "todo" || a.state === "returned") && a.owner?.trim());
    const byPerson = new Map<string, Assignment[]>();
    for (const u of ctx.users) byPerson.set(u.name, []);
    for (const a of open) {
      const name = a.owner!.trim();
      const arr = byPerson.get(name) ?? [];
      arr.push(a);
      byPerson.set(name, arr);
    }
    return [...byPerson.entries()]
      .map(([name, items]) => {
        const counts: Record<AssignmentKind, number> = { gate: 0, requirement: 0, milestone: 0, raid: 0, request: 0 };
        const byProject = new Map<string, { projectId: string; project: string; items: Assignment[] }>();
        let overdue = 0;
        let soon = 0;
        for (const it of items) {
          counts[it.kind] = (counts[it.kind] ?? 0) + 1;
          if (it.overdue) overdue++;
          else if (it.due && it.due <= d14) soon++;
          const grp = byProject.get(it.projectId) ?? { projectId: it.projectId, project: it.project, items: [] };
          grp.items.push(it);
          byProject.set(it.projectId, grp);
        }
        return {
          name, items, counts,
          total: items.length,
          overdue,
          soon,
          projects: [...byProject.values()],
        };
      })
      .sort((a, b) => b.overdue - a.overdue || b.soon - a.soon || b.total - a.total || a.name.localeCompare(b.name));
  }, [list, ctx.users, d14]);

  const maxTotal = Math.max(1, ...rows.map((r) => r.total));
  const activeCount = rows.filter((r) => r.total > 0).length;

  const openTarget = (a: Assignment) => {
    const t = a.target;
    if (t.type === "project") ctx.open({ type: "project", id: t.id, tab: t.tab, item: t.item });
    else ctx.open({ type: t.type, id: t.id });
  };

  return (
    <section id="gp-capacity" className="gp-panel gp-capacity" aria-label="Assignments">
      <header className="gp-capacity-head">
        <h2>Assignments</h2>
        <span className="gp-count">{activeCount} of {rows.length} active</span>
        <span className="gp-spacer" />
        <div className="gp-capacity-legend" aria-hidden="true">
          {WORKLOAD_KINDS.map((k) => (
            <span key={k.key} className="gp-cap-legitem">
              <span className={"gp-cap-swatch " + k.cls} />
              {k.label}
            </span>
          ))}
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="gp-muted">No team members found.</p>
      ) : (
        <>
          <div className="gp-cap-cols" aria-hidden="true">
            <span>Person</span>
            <span>Workload</span>
            <span className="gp-num">Next 14d</span>
            <span className="gp-num">Overdue</span>
            <span className="gp-num">Total</span>
          </div>
          <ul className="gp-cap-list">
            {rows.map((r) => {
              const isExp = expandedOwner === r.name;
              const barWidth = r.total > 0 ? Math.max(5, (r.total / maxTotal) * 100) : 0;
              const summaryParts = WORKLOAD_KINDS
                .filter((k) => r.counts[k.key] > 0)
                .map((k) => `${r.counts[k.key]} ${k.label.toLowerCase()}`);
              return (
                <li key={r.name} className={"gp-cap-item" + (isExp ? " is-expanded" : "")}>
                  <button type="button" className="gp-cap-row" aria-expanded={isExp} onClick={() => onToggleOwner(r.name)}>
                    <span className="gp-cap-who">
                      <span className="gp-expand-chevron" aria-hidden="true">
                        {isExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                      </span>
                      <span className="gp-cap-avatar" aria-hidden="true">{initials(r.name)}</span>
                      <span className="gp-cap-id">
                        <span className="gp-cap-name">{r.name}</span>
                        <span className="gp-cap-proj">
                          {r.projects.length > 0 ? `${r.projects.length} ${r.projects.length === 1 ? "project" : "projects"}` : "No active projects"}
                        </span>
                      </span>
                    </span>
                    <span className="gp-cap-track" aria-hidden="true">
                      {r.total > 0 && (
                        <span className="gp-cap-bar" style={{ width: `${barWidth}%` }}>
                          {WORKLOAD_KINDS.map((k) => {
                            const n = r.counts[k.key];
                            if (!n) return null;
                            return <span key={k.key} className={"gp-cap-seg " + k.cls} style={{ flexGrow: n }} title={`${k.label}: ${n}`} />;
                          })}
                        </span>
                      )}
                    </span>
                    <span className={"gp-cap-stat gp-num" + (r.soon > 0 ? " is-soon" : "")}>
                      {r.soon > 0 ? r.soon : "—"}
                    </span>
                    <span className="gp-cap-stat gp-num">
                      {r.overdue > 0 ? <span className="gp-pill is-bad">{r.overdue}</span> : <span className="gp-muted">—</span>}
                    </span>
                    <span className={"gp-cap-total gp-num" + (r.total === 0 ? " is-idle" : "")}>
                      {r.total === 0 ? "Available" : r.total}
                    </span>
                  </button>
                  {isExp && (
                    <div className="gp-cap-detail">
                      {r.projects.length === 0 ? (
                        <p className="gp-muted gp-small">No open assignments — available for new work.</p>
                      ) : (
                        <div className="gp-cap-groups">
                          <div className="gp-cap-summary">
                            <span>{summaryParts.join(" · ")}</span>
                            {r.overdue > 0 && <span className="gp-cap-sumwarn">{r.overdue} overdue</span>}
                          </div>
                          {r.projects.map((grp) => (
                            <div key={grp.projectId} className="gp-cap-projgrp">
                              <div className="gp-cap-projhead">
                                <button type="button" className="gp-link-btn gp-cap-projlink" onClick={() => ctx.open({ type: "project", id: grp.projectId })}>
                                  {grp.project}
                                </button>
                                <span className="gp-cap-projcount">{grp.items.length} {grp.items.length === 1 ? "item" : "items"}</span>
                              </div>
                              <ul className="gp-cap-items">
                                {grp.items.map((it) => {
                                  const due = dueText(it.due, today);
                                  const meta = [
                                    it.partOf,
                                    it.progress,
                                    it.amount !== undefined ? money(it.amount, true) : undefined,
                                    it.status && it.status !== "Open" ? it.status : undefined,
                                  ].filter(Boolean).join(" · ");
                                  return (
                                    <li key={it.key} className="gp-cap-work">
                                      <span className={"gp-pill " + (it.overdue ? "is-bad" : it.state === "returned" ? "is-warn" : "is-neutral")}>{KIND_LABEL[it.kind]}</span>
                                      <span className="gp-cap-workmain">
                                        <button type="button" className="gp-link-btn gp-cap-workname" onClick={() => openTarget(it)}>{it.name}</button>
                                        {meta && <span className="gp-cap-workmeta">{meta}</span>}
                                      </span>
                                      {due && <span className={"gp-cap-workdue" + (it.overdue ? " is-overdue" : "")}>{due}</span>}
                                      <Button size="small" appearance="subtle" className="gp-cap-open" icon={<ChevronRight12Regular />} iconPosition="after"
                                        onClick={() => openTarget(it)}>Open</Button>
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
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

/** A site, or a gallery under it: either aggregates its projects. */
function GroupRow({ g, ctx, name, site, onGo }: { g: Omit<GalleryRollup, "gallery">; ctx: Ctx; name: string; site?: boolean; onGo(): void }) {
  // The group aggregates its projects: the next gate due and the earliest opening are what a committee reads.
  const gates = g.projects.map((p) => ({ plan: p.programme.currentGate, project: p }))
    .filter((x) => x.plan?.gate && x.plan.assessment);
  gates.sort((a, b) => (a.plan!.gate!.due ?? "9999").localeCompare(b.plan!.gate!.due ?? "9999"));
  const next = gates[0]?.plan;
  const opens = g.projects.filter((p) => p.programme.opening)
    .sort((x, y) => x.programme.opening!.date.localeCompare(y.programme.opening!.date));
  const o = opens[0]?.programme.opening;
  const left = g.budget.budget - g.budget.committed;
  return (
    <TableRow className={"gp-row-link" + (site ? " gp-site-row" : " gp-gallery-row")} tabIndex={0} onClick={onGo} onKeyDown={rowActivate(onGo)}>
      <TableCell>
        <span className="gp-cell-main gp-nowrap">{name}</span>
        <span className="gp-cell-sub gp-narrow-only"><GateCell plan={next} programme={gates[0]?.project.programme} today={ctx.today} /></span>
      </TableCell>
      <TableCell className="gp-nowrap gp-wide-only">
        <GateCell plan={next} programme={gates[0]?.project.programme} today={ctx.today} />
      </TableCell>
      <TableCell className="gp-nowrap">{o ? fmtDay(o.date, true) : <span className="gp-muted">—</span>}</TableCell>
      <TableCell className="gp-num">{money(g.budget.budget)}</TableCell>
      <TableCell className="gp-num">{money(g.budget.committed)}</TableCell>
      <TableCell className={"gp-num" + (left < 0 ? " gp-cell-bad" : "")}>{money(left)}</TableCell>
      <TableCell><HealthPill health={g.health} /></TableCell>
    </TableRow>
  );
}

/** The gate a project (or group) waits on: its mark, its name and when, in its state's colour when it holds the work. */
function GateCell({ plan, programme, today }: { plan?: PhasePlan; programme?: Programme; today: ISODay }) {
  const a = plan?.assessment;
  if (!plan?.gate || !a || !programme) return <span className="gp-muted">All passed</span>;
  const t = gateTiming(plan, today, programme)!;
  return (
    <span className={"gp-gatecell is-" + a.state} title={`${GATE_STATE_LABEL[a.state]} · ${t.short}`}>
      <GateMark state={a.state} readiness={a.readiness} size={14} />
      <span className="gp-gatecell-name">{gateName(plan.gate)}</span>
      <span className="gp-gatecell-when">{t.short}</span>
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

/** Projects: health puts schedule or budget trouble first; ties settle by opening, then name. */
type ProjectRow = PortfolioRollup["projects"][number];
function projectSorter(s: Sort, dir: Dir, galleryName: (v: ProjectRow) => string) {
  const flip = (v: number) => (dir === "asc" ? v : -v);
  const opening = (v: ProjectRow) => v.project.opening ?? "9999";
  const health = (v: ProjectRow) => HEALTH_RANK[worst(v.schedule, v.budget.health)];
  const gateDue = (v: ProjectRow) => v.programme.currentGate?.gate?.due ?? "9999";
  return (a: ProjectRow, b: ProjectRow) => {
    if (s === "gate") return flip(gateDue(a).localeCompare(gateDue(b))) || a.project.name.localeCompare(b.project.name);
    if (s === "name") return flip(a.project.name.localeCompare(b.project.name));
    if (s === "opening") return flip(opening(a).localeCompare(opening(b))) || a.project.name.localeCompare(b.project.name);
    if (s === "budget") return flip(a.budget.budget - b.budget.budget) || a.project.name.localeCompare(b.project.name);
    if (s === "committed") return flip(a.budget.committed - b.budget.committed) || a.project.name.localeCompare(b.project.name);
    if (s === "spent") return flip(a.budget.spent - b.budget.spent) || a.project.name.localeCompare(b.project.name);
    if (s === "gallery") return flip(galleryName(a).localeCompare(galleryName(b))) || a.project.name.localeCompare(b.project.name);
    if (s === "remaining") return flip(a.budget.remaining - b.budget.remaining) || a.project.name.localeCompare(b.project.name);
    if (s === "raid") return flip(a.counts.alerts - b.counts.alerts || a.counts.open - b.counts.open) || a.project.name.localeCompare(b.project.name);
    return flip(health(a) - health(b)) || opening(a).localeCompare(opening(b)) || a.project.name.localeCompare(b.project.name);
  };
}

function sorter<T extends Omit<GalleryRollup, "gallery">>(s: Sort, dir: Dir, nameOf: (g: T) => string) {
  const flip = (v: number) => (dir === "asc" ? v : -v);
  const nextDue = (g: T) => {
    const dues = g.projects.map((p) => p.programme.currentGate?.gate?.due).filter((d): d is string => !!d);
    return dues.sort()[0] ?? "9999";
  };
  const opening = (g: T) => g.projects.map((p) => p.project.opening).filter((d): d is string => !!d).sort()[0] ?? "9999";
  return (a: T, b: T) => {
    if (s === "name") return flip(nameOf(a).localeCompare(nameOf(b))) || HEALTH_RANK[a.health] - HEALTH_RANK[b.health];
    if (s === "opening") return flip(opening(a).localeCompare(opening(b))) || HEALTH_RANK[a.health] - HEALTH_RANK[b.health];
    if (s === "budget") return flip(a.budget.budget - b.budget.budget) || nameOf(a).localeCompare(nameOf(b));
    if (s === "committed") return flip(a.budget.committed - b.budget.committed) || nameOf(a).localeCompare(nameOf(b));
    if (s === "remaining") return flip((a.budget.budget - a.budget.committed) - (b.budget.budget - b.budget.committed)) || nameOf(a).localeCompare(nameOf(b));
    if (s === "gate") return flip(nextDue(a).localeCompare(nextDue(b))) || nameOf(a).localeCompare(nameOf(b));
    if (s === "raid") return flip(a.raidAlerts - b.raidAlerts || a.openRaid - b.openRaid) || nameOf(a).localeCompare(nameOf(b));
    // Health: attention first ascending; a due gate then name settle ties in both directions.
    const rank = flip(HEALTH_RANK[a.health] - HEALTH_RANK[b.health]);
    return rank || nextDue(a).localeCompare(nextDue(b)) || nameOf(a).localeCompare(nameOf(b));
  };
}

