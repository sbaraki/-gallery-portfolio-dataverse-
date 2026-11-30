/** Portfolio: the rollups — money, health, projects and sites — and, on its second tab,
 *  everyone's assignments across projects (Assignments.tsx). Detail is a click away: a row opens its project (or its
 *  gallery) in the record modal, over this page.
 *  The scope (current projects, a fiscal year, or all) sets what the money and the tables count. Rules: domain/scope.ts. */
import { Button, Dropdown, Option, OptionGroup, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip } from "@fluentui/react-components";
import { Add20Regular, ArrowDownload16Regular, ArrowRight12Regular, ArrowSortDown16Regular, ArrowSortUp16Regular, ChevronDown16Regular, ChevronRight12Regular, ChevronRight16Regular } from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { capacityTimeline, dueText, KIND_LABEL, type Assignment, type AssignmentKind } from "../domain/assignments.ts";
import { addDays, daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { portfolioProjectsCsv } from "../domain/exportCsv.ts";
import { rollup, type PortfolioRollup } from "../domain/portfolio.ts";
import { filterPortfolio, isFiltered } from "../domain/roadmap.ts";
import { Filters } from "./Filters.tsx";
import { gateName, gateTiming } from "../domain/stageGate.ts";
import {
  BudgetMeter, FindBox, HEALTH_RANK, ProjectHealthPill, SaveErrorBar, ShowAll, SyncFooter, worstHealth as worst, money, rowActivate, useShowAll
} from "./bits.tsx";
import { SEARCH_FROM, TABLE_PAGE, isFinished, matchesSearch, pageOf } from "../domain/list.ts";
import { fiscalYearMoney, readScope, scopeLabel, scopeParam, scopePortfolio, scopeYears, type PortfolioScope } from "../domain/scope.ts";
import type { Ctx } from "./ctx.ts";
import { shortName } from "./DecisionsStrip.tsx";
import { GateMark } from "./GateMark.tsx";
import { scrollBehavior } from "./keys.ts";
import { assignmentInspector, inspectorOfRoute, type AssignmentsView, type PortfolioTab } from "./route.ts";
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
  const [sort, setSort] = useState<Sort>("health");
  const [dir, setDir] = useState<Dir>("asc");
  const [search, setSearch] = useState("");
  const t = r.totals;
  const work = useAssignments(ctx, data);
  // The member's tile reads their own open work from the whole portfolio — the same number the Portfolio badge
  // carries, so a roadmap filter never hides it.
  const me = myName(ctx);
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
  const galleryOf = (id: string) => data.galleries.find((g) => g.id === id)?.name ?? "";
  const siteObjOf = (galleryId: string) => data.locations.find((l) => l.id === data.galleries.find((g) => g.id === galleryId)?.locationId);
  const siteOf = (galleryId: string) => siteObjOf(galleryId)?.name;
  const projects = r.projects
    .filter((v) => matchesSearch(search, [v.project.name, galleryOf(v.project.galleryId), siteOf(v.project.galleryId)]))
    .sort(projectSorter(sort, dir, (v) => shortName(galleryOf(v.project.galleryId))));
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
  const openProject = (id: string, tab: "overview" | "spending" | "raid" = "overview") => ctx.open({ type: "project", id, tab });
  const head = (col: Sort, label: string, className?: string) => <SortHead col={col} sort={sort} dir={dir} onSort={sortBy(col)} className={className}>{label}</SortHead>;
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tab === "assignments") {
      document.getElementById("gp-capacity")?.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
    } else if (pageRef.current) {
      pageRef.current.scrollTop = 0;
    }
  }, [tab]);

  const [focusOwner, setFocusOwner] = useState<string | undefined>(() => (mine && me ? me : undefined));
  useEffect(() => { if (mine && me) setFocusOwner(me); }, [mine, me]);

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Portfolio</h1>
            {isAdmin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject(ctx.filter.gallery)}>New project</Button>}
          </header>
          <div className="gp-page-filters gp-commandbar">
            <Filters data={ctx.data} filter={ctx.filter} onChange={ctx.setFilter} compact />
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
            <span className="gp-kpi-label">Portfolio budget</span>
            <span className="gp-kpi-value">{money(t.committed)} <small>of {money(t.budget)}</small></span>
            <BudgetMeter pctCommitted={Math.min(100, pct)} pctInApproval={t.budget > 0 ? Math.min(100 - Math.min(100, pct), (t.inApproval / t.budget) * 100) : 0}
              pctSpent={t.budget > 0 ? Math.min(100, (t.spent / t.budget) * 100) : 0} health="ok" />
            <span className="gp-kpi-sub">
              {money(t.spent)} spent · {t.inApproval > 0 ? `${money(t.inApproval)} pending · ` : ""}{money(t.remaining)} left
            </span>
          </div>
        )}
        {(() => {
          const onTrack = r.projects.filter((v) => worst(v.schedule, v.budget.health) === "ok").length;
          const atRisk = r.projects.filter((v) => { const h = worst(v.schedule, v.budget.health); return h === "risk" || h === "off"; }).length;
          const done = r.projects.filter((v) => worst(v.schedule, v.budget.health) === "done").length;
          const totalP = Math.max(1, r.projects.length);
          const raidAlerts = r.projects.reduce((s, v) => s + v.counts.alerts, 0);
          return (
            <div className="gp-kpi">
              <span className="gp-kpi-label">Portfolio health</span>
              <div className="gp-kpi-healthrow">
                <span className={"gp-kpi-value" + (atRisk > 0 ? " is-bad" : "")}>{atRisk > 0 ? `${atRisk} at risk` : `${onTrack} on track`}</span>
                {raidAlerts > 0 && <span className="gp-pill is-bad">{raidAlerts} RAID</span>}
              </div>
              <div className="gp-kpi-hbar" aria-hidden="true">
                {onTrack > 0 && <span className="gp-kpi-hseg is-ok" style={{ width: `${(onTrack / totalP) * 100}%` }} title={`${onTrack} On track`} />}
                {atRisk > 0 && <span className="gp-kpi-hseg is-bad" style={{ width: `${(atRisk / totalP) * 100}%` }} title={`${atRisk} At risk`} />}
                {done > 0 && <span className="gp-kpi-hseg is-done" style={{ width: `${(done / totalP) * 100}%` }} title={`${done} Done`} />}
              </div>
              <span className="gp-kpi-sub">
                {[onTrack && `${onTrack} on track`, atRisk && `${atRisk} at risk`, done && `${done} done`].filter(Boolean).join(" · ") || "No projects"}
              </span>
            </div>
          );
        })()}
        {/* The next opening in the run's violet (the one warm note), with its countdown; it opens that project. */}
        {nextOpening ? (
          <button className="gp-kpi" onClick={() => openProject(nextOpening.programme.project.id)}>
            <span className="gp-kpi-label">Next opening <ChevronRight12Regular className="gp-kpi-go" aria-hidden="true" /></span>
            <span className="gp-kpi-value gp-kpi-text is-run">{fmtDay(nextOpening.date, true)}</span>
            <span className="gp-kpi-sub">{nextOpening.programme.project.name} · {relDays(daysBetween(ctx.today, nextOpening.date), false)}</span>
          </button>
        ) : (
          <div className="gp-kpi">
            <span className="gp-kpi-label">Next opening</span>
            <span className="gp-kpi-value gp-kpi-text">—</span>
            <span className="gp-kpi-sub">None scheduled</span>
          </div>
        )}
      </section>

      <section className="gp-panel gp-panel-flush" aria-label="Projects">
        <div className="gp-tabletools">
          <h2>Projects</h2>
          <span className="gp-count">{projects.length}</span>
          {projects.length > 0 && (() => {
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
            {head("gate", "Stage & gate", "gp-col-gate")}
            {head("budget", "Budget & spending", "gp-col-spend")}
            {head("health", "Health & attention", "gp-col-health")}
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
                  const h = worst(v.schedule, b.health);
                  const commPct = b.budget > 0 ? Math.min(100, (b.committed / b.budget) * 100) : 0;
                  const inAppPct = b.budget > 0 ? Math.min(100 - commPct, (b.inApproval / b.budget) * 100) : 0;
                  const spentPct = b.budget > 0 ? Math.min(100, (b.spent / b.budget) * 100) : 0;
                  const gal = shortName(galleryOf(pr.galleryId)) || "—";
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
                        <span className="gp-cell-main gp-proj-cellname">
                          <span>{pr.name}</span>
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
  const timeline = useMemo(() => capacityTimeline(list, today, 3, 6), [list, today]);
  const activeInsp = inspectorOfRoute(ctx.route);

  const openTarget = (a: Assignment) => ctx.open(assignmentInspector(a.target));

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
            <span>Team Member</span>
            <span>Workload</span>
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
                                <button type="button" className="gp-link-btn gp-cap-projlink gp-inline-gate" onClick={() => ctx.open({ type: "project", id: grp.projectId })}>
                                  <span>{grp.project}</span>
                                  <ArrowRight12Regular aria-hidden="true" />
                                </button>
                                <span className="gp-cap-projcount">{grp.items.length} {grp.items.length === 1 ? "item" : "items"}</span>
                              </div>
                              <ul className="gp-cap-items">
                                {grp.items.map((it) => {
                                  const due = dueText(it.due, today);
                                  const inspTarget = assignmentInspector(it.target);
                                  const isSelected = activeInsp?.type === inspTarget.type && activeInsp.id === inspTarget.id;
                                  const meta = [
                                    it.partOf,
                                    it.progress,
                                    it.amount !== undefined ? money(it.amount, true) : undefined,
                                    it.status && it.status !== "Open" ? it.status : undefined,
                                  ].filter(Boolean).join(" · ");
                                  return (
                                    <li key={it.key}>
                                      <button type="button" className={"gp-cap-work" + (isSelected ? " is-selected" : "")} onClick={() => openTarget(it)}>
                                        <span className={"gp-pill " + (it.overdue ? "is-bad" : it.state === "returned" ? "is-warn" : "is-neutral")}>{KIND_LABEL[it.kind]}</span>
                                        <span className="gp-cap-workmain">
                                          <span className="gp-cap-workname">{it.name}</span>
                                          {meta && <span className="gp-cap-workmeta">{meta}</span>}
                                        </span>
                                        {due && <span className={"gp-cap-workdue" + (it.overdue ? " is-overdue" : "")}>{due}</span>}
                                        <span className="gp-cap-open" aria-hidden="true"><ChevronRight12Regular /></span>
                                      </button>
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
      <CapacityAreaChart timeline={timeline} />
    </section>
  );
}

/** Smooth stacked area chart of team assignment load (-3..+6 months) at the foot of Assignments. */
function CapacityAreaChart({ timeline }: {
  timeline: ReturnType<typeof capacityTimeline>;
}) {
  const { months, peak } = timeline;
  const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const fullMonth = (ym: string) => `${MONTH_LONG[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
  const n = months.length;
  const W = 900, H = 124, PAD_TOP = 20, BASE_Y = 116, PLOT_H = BASE_Y - PAD_TOP;
  const xs = months.map((_, i) => ((i + 0.5) / n) * W);
  const smooth = (pts: [number, number][]) => {
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const cx = ((pts[i - 1][0] + pts[i][0]) / 2).toFixed(1);
      d += ` C${cx},${pts[i - 1][1].toFixed(1)} ${cx},${pts[i][1].toFixed(1)} ${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)}`;
    }
    return d;
  };
  const stackedBand = (y0: number[], y1: number[]) => {
    const topPts = xs.map((x, i): [number, number] => [x, y1[i]]);
    const botPts = xs.map((x, i): [number, number] => [x, y0[i]]).reverse();
    const back = botPts.slice(1).map((p, i) => {
      const prev = botPts[i];
      const cx = ((prev[0] + p[0]) / 2).toFixed(1);
      return `C${cx},${prev[1].toFixed(1)} ${cx},${p[1].toFixed(1)} ${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    }).join(" ");
    return `${smooth(topPts)} L${botPts[0][0].toFixed(1)},${botPts[0][1].toFixed(1)} ${back} Z`;
  };

  let cum = new Array<number>(n).fill(0);
  const layers = WORKLOAD_KINDS.map((k) => {
    const prev = [...cum];
    const next = months.map((m, i) => prev[i] + (m.counts[k.key] ?? 0));
    cum = next;
    const y0 = prev.map((v) => BASE_Y - (v / peak) * PLOT_H);
    const y1 = next.map((v) => BASE_Y - (v / peak) * PLOT_H);
    return { kind: k, path: stackedBand(y0, y1) };
  });
  const totalLine = smooth(xs.map((x, i) => [x, BASE_Y - (months[i].total / peak) * PLOT_H]));
  const curIdx = months.findIndex((m) => m.isCurrent);

  return (
    <div className="gp-cap-timeline" aria-label="Capacity load over time: 3 months back to 6 months ahead">
      <div className="gp-cap-area-wrap">
        <svg className="gp-cap-area-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {/* Subtle horizontal reference lines at 50% and 100% */}
          <line x1={0} y1={PAD_TOP} x2={W} y2={PAD_TOP} className="gp-cap-gridline" />
          <line x1={0} y1={PAD_TOP + PLOT_H / 2} x2={W} y2={PAD_TOP + PLOT_H / 2} className="gp-cap-gridline" />
          <line x1={0} y1={BASE_Y} x2={W} y2={BASE_Y} className="gp-cap-baseline" />
          {curIdx >= 0 && (
            <>
              <rect x={0} y={0} width={(curIdx / n) * W} height={BASE_Y} className="gp-cap-pastwash" />
              <line x1={xs[curIdx]} y1={4} x2={xs[curIdx]} y2={BASE_Y} className="gp-cap-nowline" />
            </>
          )}
          {layers.map((l) => (
            <path key={l.kind.key} d={l.path} className={"gp-cap-areaband " + l.kind.cls} />
          ))}
          <path d={totalLine} className="gp-cap-totalline" />
        </svg>
        <div className="gp-cap-area-cols">
          {months.map((m) => {
            const topPct = Math.round(((BASE_Y - (m.total / peak) * PLOT_H) / H) * 100);
            const monthTitle = fullMonth(m.month);
            const kinds = WORKLOAD_KINDS.filter((k) => m.counts[k.key] > 0);
            const topOwners = m.owners.slice(0, 5);
            const extraOwners = m.owners.length - topOwners.length;
            const aria = m.total > 0
              ? `${monthTitle}: ${m.total} assignments (${m.open} open, ${m.done} done)`
              : `${monthTitle}: No scheduled assignments`;
            const tip = (
              <div className="gp-cap-tip">
                <div className="gp-cap-tip-head">
                  <strong>{monthTitle}</strong>
                  <span className="gp-cap-tip-total">
                    {m.total > 0 ? `${m.total} total` : "Empty"}
                  </span>
                </div>
                {m.total === 0 ? (
                  <div className="gp-cap-tip-empty">No scheduled assignments</div>
                ) : (
                  <>
                    <div className="gp-cap-tip-status">
                      {m.open} open{m.done > 0 ? ` · ${m.done} done` : ""}
                    </div>
                    {kinds.length > 0 && (
                      <div className="gp-cap-tip-kinds">
                        {kinds.map((k) => (
                          <span key={k.key} className="gp-cap-tip-kitem">
                            <span className={"gp-cap-swatch " + k.cls} />
                            <span>{k.label}</span>
                            <b>{m.counts[k.key]}</b>
                          </span>
                        ))}
                      </div>
                    )}
                    {topOwners.length > 0 && (
                      <ul className="gp-cap-tip-owners">
                        {topOwners.map((o) => (
                          <li key={o.name}>
                            <span>{o.name}</span>
                            <b>{o.count}</b>
                          </li>
                        ))}
                        {extraOwners > 0 && (
                          <li className="gp-cap-tip-more">+{extraOwners} more</li>
                        )}
                      </ul>
                    )}
                  </>
                )}
              </div>
            );
            return (
              <Tooltip key={m.month} content={tip} relationship="label" positioning="above">
                <div className={"gp-cap-acol" + (m.isCurrent ? " is-current" : m.isPast ? " is-past" : "")} tabIndex={0} aria-label={aria}>
                  <div className="gp-cap-aplot">
                    {m.total > 0 && (
                      <span className="gp-cap-apoint" style={{ top: `${topPct}%` }}>
                        <span className="gp-cap-apcount">{m.total}</span>
                        <span className="gp-cap-adot" aria-hidden="true" />
                      </span>
                    )}
                  </div>
                  <span className="gp-cap-mlabel">
                    {m.label}
                  </span>
                </div>
              </Tooltip>
            );
          })}
        </div>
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

