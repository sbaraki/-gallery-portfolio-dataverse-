/** Portfolio: the rollups — money, health, approvals and RAID alerts, one line per row — and, on its second tab,
 *  everyone's assignments across projects (Assignments.tsx). Detail is a click away: a row opens its project (or its
 *  gallery) in the record modal, over this page.
 *  The scope (current projects, a fiscal year, or all) sets what the money and the tables count; the work queues
 *  (approvals, RAID, gates, openings) always show everything that still needs doing. Rules: domain/scope.ts. */
import { Button, Dropdown, Option, OptionGroup, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { Add20Regular, ArrowDownload16Regular, ArrowSortDown16Regular, ArrowSortUp16Regular } from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { PRIORITY_LABEL, Priority, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { portfolioProjectsCsv } from "../domain/exportCsv.ts";
import { rollup, type GalleryRollup, type PortfolioRollup, type SiteRollup } from "../domain/portfolio.ts";
import { filterPortfolio, isFiltered } from "../domain/roadmap.ts";
import { Filters } from "./Filters.tsx";
import { gateName, gateTiming, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { approvalActions, budgetOf, isOverdueRaid, nextReference, projectView, spentOf, type ProjectView } from "../domain/project.ts";
import type { Expense, ExpenseLine, ISODay, RaidItem } from "../domain/types.ts";
import {
  BudgetMeter, FindBox, HEALTH_RANK, HealthPill, ProjectHealthPill, SaveErrorBar, ShowAll, SyncFooter, worstHealth as worst, money, rowActivate, useShowAll
} from "./bits.tsx";
import { QUEUE_PAGE, SEARCH_FROM, TABLE_PAGE, isFinished, matchesSearch, pageOf } from "../domain/list.ts";
import { fiscalYearMoney, readScope, scopeLabel, scopeParam, scopePortfolio, scopeYears, type PortfolioScope } from "../domain/scope.ts";
import type { Ctx } from "./ctx.ts";
import { shortName } from "./DecisionsStrip.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import type { AssignmentsView, PortfolioTab } from "./route.ts";
import { AssignmentsTab, useAssignments } from "./Assignments.tsx";
import { downloadBytes } from "./files.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { RequestMenu } from "./RequestMenu.tsx";
import { category, DecisionDialogs, RequestPanel, StageCell } from "./SpendingTab.tsx";

/** Every column of both tables sorts. */
type Sort = "health" | "name" | "gallery" | "opening" | "budget" | "committed" | "spent" | "remaining" | "raid" | "gate";
type Dir = "asc" | "desc";
const DEFAULT_DIR: Record<Sort, Dir> = { health: "asc", opening: "asc", budget: "desc", name: "asc", gallery: "asc", committed: "desc", spent: "desc", remaining: "asc", raid: "desc", gate: "asc" };

export function PortfolioScreen({ ctx, tab, assignView, mine }: { ctx: Ctx; tab: PortfolioTab; assignView?: AssignmentsView; mine?: boolean }) {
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
  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return"; project: ProjectView }>();
  const [openReq, setOpenReq] = useState<{ expenseId: string; projectId: string }>();
  const [openRaid, setOpenRaid] = useState<{ item: RaidItem; projectId: string; projectName: string }>();
  const [expEdit, setExpEdit] = useState<{ expense: Expense; projectId: string }>();
  const [lineEdit, setLineEdit] = useState<{ expense: Expense; line?: ExpenseLine }>();
  const [raidAll, setRaidAll] = useState(false);
  const [queue, setQueue] = useState<"approvals" | "raid">("approvals");
  const [search, setSearch] = useState("");
  const t = r.totals;
  const work = useAssignments(ctx, data);
  const allWork = useAssignments(ctx, ctx.data);
  const needsApprovalRows = useMemo(() => allWork.filter((x) => x.kind === "request" && x.state === "review"), [allWork]);
  const needsApprovalAmount = useMemo(() => needsApprovalRows.reduce((s, x) => s + (x.amount ?? 0), 0), [needsApprovalRows]);
  // A fiscal year counts each cost by the year it's recorded in, across every project (budgets aren't split by year).
  const fyMoney = useMemo(() => (scope.kind === "fy" ? fiscalYearMoney(data, scope.year, today) : undefined), [scope, data, today]);
  const pct = t.budget > 0 ? (t.committed / t.budget) * 100 : 0;
  const isAdmin = ctx.can("admin");
  const raid = raidAll ? w.raid : w.raid.filter((x) => x.alert);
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
  // Queues: the oldest request first, so nothing waits forever; both show a few, then "Show all".
  const approvals = [...w.approvals].sort((a, b) => (a.expense.submittedOn ?? a.expense.date ?? "").localeCompare(b.expense.submittedOn ?? b.expense.date ?? ""));
  const [approvalsAll, onApprovalsAll] = useShowAll(ctx.filter);
  const approvalPage = pageOf(approvals, approvalsAll, QUEUE_PAGE);
  const [raidListAll, onRaidListAll] = useShowAll(raidAll, ctx.filter);
  const raidPage = pageOf(raid, raidListAll, QUEUE_PAGE);
  const openProject = (id: string, tab: "overview" | "spending" | "raid" = "overview") => ctx.open({ type: "project", id, tab });
  const head = (col: Sort, label: string, className?: string) => <SortHead col={col} sort={sort} dir={dir} onSort={sortBy(col)} className={className}>{label}</SortHead>;
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (pageRef.current) pageRef.current.scrollTop = 0; }, [tab]);

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader gp-pageheader-tabs">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Portfolio</h1>
            {tab === "overview" && isAdmin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject(ctx.filter.gallery)}>New project</Button>}
          </header>
          <div className="gp-page-filters gp-commandbar">
            <Filters data={ctx.data} filter={ctx.filter} onChange={ctx.setFilter} />
            {tab === "overview" && <ScopePicker scope={scope} onChange={setScope} years={scopeYears(ctx.data.projects, today)} />}
          </div>
          <TabList className="gp-page-tabs" selectedValue={tab} aria-label="Portfolio sections"
            onTabSelect={(_, d) => ctx.go({
              view: "portfolio",
              tab: d.value === "assignments" ? "assignments" : undefined,
              filter: isFiltered(ctx.filter) ? ctx.filter : undefined
            })}>
            <Tab value="overview">Overview</Tab>
            <Tab value="assignments">Assignments</Tab>
          </TabList>
        </div>
      </div>
      <div className="gp-page gp-page-wide">
      <SaveErrorBar ctx={ctx} />
      {tab === "assignments" ? <AssignmentsTab ctx={ctx} list={work} unfiltered={allWork} assignView={assignView} mine={mine} /> : <>

      <section className="gp-kpis" aria-label="Portfolio totals">
        {fyMoney ? (
          <div className="gp-kpi gp-kpi-money">
            <span className="gp-kpi-label">Committed in {scopeLabel(scope)}{isFiltered(ctx.filter) && <span className="gp-kpi-tag is-filtered">Filtered</span>}</span>
            <span className="gp-kpi-value">{money(fyMoney.committed)}</span>
            <span className="gp-kpi-sub">{money(fyMoney.spent)} spent · {money(fyMoney.inApproval)} in approval</span>
          </div>
        ) : (
          <div className="gp-kpi gp-kpi-money">
            <span className="gp-kpi-label">Committed of budget{isFiltered(ctx.filter) && <span className="gp-kpi-tag is-filtered">Filtered</span>}</span>
            <span className="gp-kpi-value">{money(t.committed)} <small>of {money(t.budget)}</small></span>
            <BudgetMeter pctCommitted={Math.min(100, pct)} pctInApproval={t.budget > 0 ? Math.min(100 - Math.min(100, pct), (t.inApproval / t.budget) * 100) : 0}
              pctSpent={t.budget > 0 ? Math.min(100, (t.spent / t.budget) * 100) : 0} health="ok" />
            <span className="gp-kpi-sub">{money(t.remaining)} left{t.unbudgetedCommitted > 0 ? ` · ${money(t.unbudgetedCommitted)} unbudgeted` : ""} · {scopeLabel(scope)}</span>
          </div>
        )}
        {isAdmin ? (
          <button className="gp-kpi" onClick={() => ctx.go({ view: "portfolio", tab: "assignments", assignView: "needs-approval", filter: isFiltered(ctx.filter) ? ctx.filter : undefined })}>
            <span className="gp-kpi-label">To approve{isFiltered(ctx.filter) && <span className="gp-kpi-tag">All portfolio</span>}</span>
            <span className="gp-kpi-value">{needsApprovalRows.length}</span>
            <span className="gp-kpi-sub">{money(needsApprovalAmount)}</span>
          </button>
        ) : (
          <div className="gp-kpi">
            <span className="gp-kpi-label">To approve{isFiltered(ctx.filter) && <span className="gp-kpi-tag">All portfolio</span>}</span>
            <span className="gp-kpi-value">{needsApprovalRows.length}</span>
            <span className="gp-kpi-sub">{money(needsApprovalAmount)}</span>
          </div>
        )}
        <button className="gp-kpi" onClick={() => ctx.go({ view: "roadmap" })}>
          <span className="gp-kpi-label">Gates in 30 days{isFiltered(ctx.filter) && <span className="gp-kpi-tag">All portfolio</span>}</span>
          <span className={"gp-kpi-value" + (w.decisions.some((d) => d.plan.assessment!.state === "overdue" || d.plan.assessment!.state === "hold") ? " is-bad" : "")}>{w.decisionsSoon}</span>
          {/* What makes it red, when something does; otherwise how many gates are still to come. */}
          <span className="gp-kpi-sub">{[
            w.decisions.filter((d) => d.plan.assessment!.state === "hold").length, w.decisions.filter((d) => d.plan.assessment!.state === "overdue").length
          ].map((n, i) => (n ? `${n} ${i ? "overdue" : "on hold"}` : "")).filter(Boolean).join(" · ") || `of ${w.decisions.length} to decide`}</span>
        </button>
        {/* The next opening in the run's violet (the one warm note), with its countdown; it opens that project. */}
        {nextOpening ? (
          <button className="gp-kpi" onClick={() => openProject(nextOpening.programme.project.id)}>
            <span className="gp-kpi-label">Next opening{isFiltered(ctx.filter) && <span className="gp-kpi-tag">All portfolio</span>}</span>
            <span className="gp-kpi-value gp-kpi-text is-run">{fmtDay(nextOpening.date, true)}</span>
            <span className="gp-kpi-sub">{nextOpening.programme.project.name} · {relDays(daysBetween(ctx.today, nextOpening.date), false)}</span>
          </button>
        ) : (
          <div className="gp-kpi">
            <span className="gp-kpi-label">Next opening{isFiltered(ctx.filter) && <span className="gp-kpi-tag">All portfolio</span>}</span>
            <span className="gp-kpi-value gp-kpi-text">—</span>
            <span className="gp-kpi-sub">None scheduled</span>
          </div>
        )}
      </section>

      <section className="gp-panel gp-panel-flush" aria-label={view === "projects" ? "Projects" : "Sites"}>
        <div className="gp-tabletools">
          <TabList size="small" selectedValue={view} onTabSelect={(_, d) => switchView(d.value as "projects" | "sites")} aria-label="Show">
            <Tab value="projects">Projects ({projects.length})</Tab>
            <Tab value="sites">Sites ({sites.length})</Tab>
          </TabList>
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
          <Table size="small" aria-label="Projects" className="gp-table gp-table-flat">
            <TableHeader><TableRow>
              {head("name", "Project")}
              {head("gate", "Upcoming gate", "gp-col-gate gp-wide-only")}
              {head("opening", "Opens", "gp-col-m")}
              {head("budget", "Budget", "gp-col-s gp-num")}
              {head("committed", "Committed", "gp-col-s gp-num")}
              {head("spent", "Spent", "gp-col-s gp-num")}
              {head("remaining", "Left", "gp-col-s gp-num")}
              {head("health", "Health", "gp-col-s")}
            </TableRow></TableHeader>
            <TableBody>
              {projectPage.shown.map((v) => {
                const pr = v.project;
                const b = v.budget;
                return (
                  <TableRow key={pr.id} className="gp-row-link" tabIndex={0} onClick={() => openProject(pr.id)} onKeyDown={rowActivate(() => openProject(pr.id))}>
                    <TableCell>
                      <span className="gp-cell-main gp-nowrap">{pr.name}</span>
                      {/* Narrower, the gate column folds in here, in place of the gallery. */}
                      <span className="gp-cell-sub gp-wide-only">{shortName(galleryOf(pr.galleryId)) || "—"}</span>
                      <span className="gp-cell-sub gp-narrow-only"><GateCell plan={v.programme.currentGate} programme={v.programme} today={ctx.today} /></span>
                    </TableCell>
                    <TableCell className="gp-nowrap gp-wide-only"><GateCell plan={v.programme.currentGate} programme={v.programme} today={ctx.today} /></TableCell>
                    <TableCell className="gp-nowrap">{pr.opening ? fmtDay(pr.opening, true) : <span className="gp-muted">—</span>}</TableCell>
                    <TableCell className="gp-num">{b.budget ? money(b.budget) : <span className="gp-muted">—</span>}</TableCell>
                    <TableCell className="gp-num">{money(b.committed)}</TableCell>
                    <TableCell className="gp-num">{money(b.spent)}</TableCell>
                    <TableCell className={"gp-num" + (b.remaining < 0 ? " gp-cell-bad" : "")}>{b.budget ? money(b.remaining) : <span className="gp-muted">—</span>}</TableCell>
                    <TableCell>
                      <ProjectHealthPill view={v} />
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
              {head("remaining", "Left", "gp-col-s gp-num")}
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
        {(view === "projects" ? projects : sites).length === 0 && (
          <p className="gp-empty">
            {search ? "Nothing matches."
              : scope.kind === "fy" ? `Nothing runs in ${scopeLabel(scope)}.`
              : scope.kind === "current" && data.projects.some(isFinished) ? "All finished. Choose All projects."
              : "Nothing here."}
          </p>
        )}
        {view === "projects"
          ? <ShowAll more={projectPage.more} total={projects.length} onShow={onTableAll} />
          : <ShowAll more={sitePage.more} total={sites.length} onShow={onTableAll} />}
      </section>

      {/* Explicit scope boundary when a Site/Gallery/Project filter is active so unfiltered queues are unmistakable. */}
      {isFiltered(ctx.filter) && (
        <div className="gp-scope-banner" role="note">
          <span><b>All-portfolio action queues (unfiltered)</b> — showing pending approvals and RAID alerts across every site so your filter never hides waiting work.</span>
          <Button size="small" appearance="subtle" onClick={() => ctx.setFilter({})}>Clear filter</Button>
        </div>
      )}
      {/* The two work queues share one full-width panel, a tab each. */}
      <section className="gp-panel gp-panel-flush" id="gp-queues" aria-label={queue === "approvals" ? "Approvals" : "RAID"}>
        <div className="gp-tabletools gp-queue-head">
          <TabList size="small" selectedValue={queue} onTabSelect={(_, d) => setQueue(d.value as "approvals" | "raid")} aria-label="Work queues">
            <Tab value="approvals">Approvals ({approvals.length})</Tab>
            <Tab value="raid">RAID ({raid.length})</Tab>
          </TabList>
          <span className="gp-spacer" />
          {queue === "raid" && (
            <Dropdown size="small" className="gp-raid-filter" aria-label="RAID filter"
              value={raidAll ? `All open (${w.totals.openRaid})` : `Alerts (${w.totals.raidAlerts})`}
              selectedOptions={[raidAll ? "all" : "alerts"]} onOptionSelect={(_, d) => setRaidAll(d.optionValue === "all")}>
              <Option value="alerts" text={`Alerts (${w.totals.raidAlerts})`}>Alerts ({w.totals.raidAlerts})</Option>
              <Option value="all" text={`All open (${w.totals.openRaid})`}>All open ({w.totals.openRaid})</Option>
            </Dropdown>
          )}
        </div>
        {queue === "approvals" ? <>
          {!approvals.length && <p className="gp-empty">Nothing to approve.</p>}
          {approvals.length > 0 && (
          <Table size="small" aria-label="Approvals" className="gp-table gp-table-flat gp-table-queue">
            <TableHeader><TableRow>
              <TableHeaderCell>Request</TableHeaderCell>
              <TableHeaderCell className="gp-q-owner">Owner</TableHeaderCell>
              <TableHeaderCell className="gp-q-kind">Category</TableHeaderCell>
              <TableHeaderCell className="gp-q-val">Commitment</TableHeaderCell>
              <TableHeaderCell className="gp-q-status">Status</TableHeaderCell>
              <TableHeaderCell className="gp-q-end"><span className="gp-sr-only">Actions</span></TableHeaderCell>
            </TableRow></TableHeader>
            <TableBody>
              {approvalPage.shown.map(({ expense: e, project }) => {
                // The queue's one button per request: draft the EO email (new intake), or approve (the approval is in hand).
                const acts = isAdmin ? approvalActions(e).filter((a) => a.key === "draft" || a.key === "approve") : [];
                const pb = budgetOf(project.project.budget, project.expenses);
                const over = (e.amount ?? 0) > pb.remaining;
                const lines = data.expenseLines.filter((l) => l.expenseId === e.id).length;
                const open = () => setOpenReq({ expenseId: e.id, projectId: project.project.id });
                return (
                  <TableRow key={e.id} className="gp-row-link" tabIndex={0} onClick={open} onKeyDown={rowActivate(open)}>
                    <TableCell className="gp-q-name">
                      <span className="gp-cell-main">{e.name}</span>
                      <span className="gp-cell-sub">{e.assignee && <span className="gp-q-who">{e.assignee} · </span>}{[project.project.name, e.vendor, lines ? `${lines} expense${lines === 1 ? "" : "s"}` : undefined, e.justification].filter(Boolean).join(" · ")}</span>
                    </TableCell>
                    <TableCell className="gp-q-owner">{e.assignee || <span className="gp-muted">—</span>}</TableCell>
                    <TableCell className="gp-q-kind">{category(e) || "—"}</TableCell>
                    <TableCell className={"gp-q-val gp-num" + (over ? " gp-cell-bad" : "")}>{money(e.amount ?? 0)}</TableCell>
                    <TableCell className="gp-q-status"><StageCell e={e} today={today} /></TableCell>
                    <TableCell className="gp-q-end">
                      <span className="gp-queue-acts" onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
                        {acts.map((a) => (
                          <Button key={a.key} size="small" appearance="primary"
                            onClick={() => setDeciding({ expense: e, kind: a.key as "draft" | "approve", project })}>{a.label}</Button>
                        ))}
                        <RequestMenu ctx={ctx} view={project} e={e} onOpen={open} />
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          )}
          <ShowAll more={approvalPage.more} total={approvals.length} onShow={onApprovalsAll} />
        </> : <>
          {!raid.length && <p className="gp-empty">{raidAll ? "Nothing open." : "No alerts."}</p>}
          {raid.length > 0 && (
          <Table size="small" aria-label="RAID" className="gp-table gp-table-flat gp-table-queue">
            <TableHeader><TableRow>
              <TableHeaderCell>Item</TableHeaderCell>
              <TableHeaderCell className="gp-q-owner">Owner</TableHeaderCell>
              <TableHeaderCell className="gp-q-kind">Type</TableHeaderCell>
              <TableHeaderCell className="gp-q-val">Priority</TableHeaderCell>
              <TableHeaderCell className="gp-q-status">Status</TableHeaderCell>
              <TableHeaderCell className="gp-q-end">Due</TableHeaderCell>
            </TableRow></TableHeader>
            <TableBody>
              {raidPage.shown.map(({ item, project }) => {
                const open = () => setOpenRaid({ item, projectId: project.project.id, projectName: project.project.name });
                return (
                  <TableRow key={item.id} className="gp-row-link" tabIndex={0} onClick={open} onKeyDown={rowActivate(open)}>
                    <TableCell className="gp-q-name">
                      <span className="gp-cell-main">{item.name}</span>
                      <span className="gp-cell-sub">{item.assignee && <span className="gp-q-who">{item.assignee} · </span>}{[project.project.name, item.details].filter(Boolean).join(" · ")}</span>
                    </TableCell>
                    <TableCell className="gp-q-owner">{item.assignee || <span className="gp-muted">—</span>}</TableCell>
                    <TableCell className="gp-q-kind">{RAID_TYPE_LABEL[item.type ?? 100000000]}</TableCell>
                    <TableCell className="gp-q-val"><span className={"gp-pill " + (item.priority === Priority.High ? "is-bad" : item.priority === Priority.Medium ? "is-warn" : "is-neutral")}>{PRIORITY_LABEL[item.priority ?? 0] ?? "—"}</span></TableCell>
                    <TableCell className="gp-q-status">{RAID_STATUS_LABEL[item.status ?? RaidStatus.Open]}</TableCell>
                    <TableCell className={"gp-q-end gp-num" + (isOverdueRaid(item, today) ? " gp-cell-bad" : "")}>{item.due ? fmtDay(item.due, true) : <span className="gp-muted">No date</span>}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          )}
          <ShowAll more={raidPage.more} total={raid.length} onShow={onRaidListAll} />
        </>}
      </section>
      </>}
      <SyncFooter ctx={ctx} />
      {deciding && (
          <DecisionDialogs ctx={ctx} view={deciding.project} d={{ expense: deciding.expense, kind: deciding.kind }}
            budget={budgetOf(deciding.project.project.budget, deciding.project.expenses)} onClose={() => setDeciding(undefined)} />
        )}
        {(() => {
          const reqProj = openReq && ctx.data.projects.find((p) => p.id === openReq.projectId);
          const reqExp = openReq && ctx.data.expenses.find((e) => e.id === openReq.expenseId);
          const reqView = reqProj && projectView(ctx.data, reqProj, today);
          if (!reqProj || !reqExp || !reqView) return null;
          return (
            <RequestPanel ctx={ctx} view={reqView} e={reqExp} onClose={() => setOpenReq(undefined)}
              onDecide={(kind) => setDeciding({ expense: reqExp, kind, project: reqView })}
              onEdit={() => { setOpenReq(undefined); setExpEdit({ expense: reqExp, projectId: reqProj.id }); }}
              onLog={(line) => setLineEdit({ expense: reqExp, line })}
              onOpenProject={() => { setOpenReq(undefined); ctx.open({ type: "project", id: reqProj.id, tab: "spending", item: reqExp.id }); }} />
          );
        })()}
        {openRaid && (
          <RaidForm item={openRaid.item} projectId={openRaid.projectId} projectName={openRaid.projectName} today={today} users={ctx.users} me={ctx.user}
            onCancel={() => setOpenRaid(undefined)}
            onOpenProject={() => { const r = openRaid; setOpenRaid(undefined); ctx.open({ type: "project", id: r.projectId, tab: "raid", item: r.item.id }); }}
            onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setOpenRaid(undefined); } })} />
        )}
        {(() => {
          const editProj = expEdit && ctx.data.projects.find((p) => p.id === expEdit.projectId);
          const editView = editProj && projectView(ctx.data, editProj, today);
          if (!expEdit || !editProj || !editView) return null;
          return (
            <ExpenseForm expense={expEdit.expense} projectId={editProj.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
              remaining={editView.budget.remaining - editView.budget.inApproval} refFor={(fy) => nextReference(editProj, fy, ctx.data.expenses)}
              onCancel={() => setExpEdit(undefined)}
              onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })} />
          );
        })()}
        {lineEdit && (
          <ExpenseLineForm expense={lineEdit.expense} line={lineEdit.line} today={today} users={ctx.users} me={ctx.user}
            committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, ctx.data.expenseLines).spent}
            onCancel={() => setLineEdit(undefined)}
            onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setLineEdit(undefined); } })} />
        )}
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

