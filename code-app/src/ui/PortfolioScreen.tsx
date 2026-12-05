/** Portfolio (admin-only): 4-view Spreadsheet-First management & reconciliation hub:
 *  Projects (#/portfolio) | Budget & spending (#/portfolio/spending) | Log (#/portfolio/log) | Team (#/portfolio/team).
 *  ScopePicker governs Projects and Budget & spending; Log & Team tab badges stay tied to live filtered data. */
import { Button, Dropdown, Input, Option, OptionGroup, Tab, TabList, ToggleButton } from "@fluentui/react-components";
import {
  Add20Regular, ArrowDownload16Regular, ArrowSortDown16Regular, ArrowSortUp16Regular,
  Checkmark16Regular, ChevronRight12Regular, Color16Regular, Dismiss16Regular, Open16Regular
} from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { assignments } from "../domain/assignments.ts";
import { ProjectType } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { portfolioProjectsCsv } from "../domain/exportCsv.ts";
import { TABLE_PAGE, isFinished, matchesSearch, pageOf } from "../domain/list.ts";
import { buildConsolidatedLog, consolidatedLogCounts, type LogStatusFilter } from "../domain/log.ts";
import { portfolioBudgetHealth, portfolioGateCounts, rollup, type PortfolioRollup } from "../domain/portfolio.ts";
import { filterPortfolio, isFiltered } from "../domain/roadmap.ts";
import { fiscalYearMoney, readScope, scopeLabel, scopeParam, scopePortfolio, scopeYears, type PortfolioScope } from "../domain/scope.ts";
import { saveProjectDetails } from "../domain/setup.ts";
import { gateName, gateTiming, indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { ISODay, Project } from "../domain/types.ts";
import { FindBox, HealthPill, SaveErrorBar, ShowAll, SyncFooter, money, useShowAll } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { shortName } from "./DecisionsStrip.tsx";
import { downloadBytes } from "./files.ts";
import { Filters } from "./Filters.tsx";
import { GateMark } from "./GateMark.tsx";
import { useInPlaceDraft } from "./InlineEdit.tsx";
import { PortfolioLogTab } from "./LogScreen.tsx";
import { PortfolioSpendingSheet } from "./PortfolioSpendingSheet.tsx";
import type { PortfolioTab } from "./route.ts";
import { PortfolioTeamTab } from "./TeamScreen.tsx";

type Sort = "name" | "gallery" | "opening" | "budget" | "committed" | "spent" | "remaining" | "raid" | "gate" | "team";
type Dir = "asc" | "desc";
const DEFAULT_DIR: Record<Sort, Dir> = {
  opening: "asc", budget: "desc", name: "asc", gallery: "asc", committed: "desc",
  spent: "desc", remaining: "asc", raid: "desc", gate: "asc", team: "desc"
};

export function PortfolioScreen({ ctx, tab, onTabChange }: {
  ctx: Ctx;
  tab: PortfolioTab;
  onTabChange(t: PortfolioTab): void;
}) {
  const { today } = ctx;
  const data = useMemo(() => filterPortfolio(ctx.data, ctx.filter, { me: ctx.me, today }), [ctx.data, ctx.filter, ctx.me, today]);
  const [scope, setScope] = useScope();
  const scoped = useMemo(() => scopePortfolio(data, scope), [data, scope]);
  const r = useMemo(() => rollup(scoped, today), [scoped, today]);
  const logCounts = useMemo(() => consolidatedLogCounts(buildConsolidatedLog(data, today)), [data, today]);
  const teamPulse = useMemo(() => {
    const active = data.projects.filter((p) => !isFinished(p));
    const activeIds = new Set(active.map((p) => p.id));
    const ix = indexPortfolio(data);
    const progs = active.map((p) => planProject(p, ix, today));
    const work = assignments(data, progs, today);
    const peopleSet = new Set<string>();
    for (const m of data.projectMembers) {
      if (!activeIds.has(m.projectId) || !m.name?.trim()) continue;
      peopleSet.add(m.name.trim().toLowerCase());
    }
    for (const a of work) {
      if (a.approver || a.kind === "gate" || a.state === "done" || a.state === "review") continue;
      const owner = a.owner?.trim();
      if (owner) peopleSet.add(owner.toLowerCase());
    }
    return { people: peopleSet.size };
  }, [data, today]);

  const [logStatus, setLogStatus] = useState<LogStatusFilter>("open");
  const [creatingLog, setCreatingLog] = useState(false);

  // Projects register view controls
  const [groupBySite, setGroupBySite] = useState(true);
  const [dense, setDense] = useState(true);
  const [condFmt, setCondFmt] = useState(true);
  const [sort, setSort] = useState<Sort>("gate");
  const [dir, setDir] = useState<Dir>("asc");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>();
  const [savedId, setSavedId] = useState<string>();

  // Inline editing state (Budget or Opening) — never saves on blur
  const [editCell, setEditCell] = useState<{ id: string; field: "budget" | "opening" }>();
  const [draftVal, setDraftVal] = useState("");
  const [draftErr, setDraftErr] = useState<string>();
  useInPlaceDraft(!!editCell);

  const rowRefs = useRef<Map<string, HTMLTableRowElement | null>>(new Map());
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (pageRef.current) pageRef.current.scrollTop = 0;
  }, [tab]);

  const t = r.totals;
  const fyMoney = useMemo(() => (scope.kind === "fy" ? fiscalYearMoney(data, scope.year, today) : undefined), [scope, data, today]);
  const budgetHealth = useMemo(() => portfolioBudgetHealth(t, r.projects), [t, r.projects]);
  const gateCounts = useMemo(() => portfolioGateCounts(r.projects), [r.projects]);
  const isAdmin = ctx.can("admin");
  const filtered = isFiltered(ctx.filter);
  const nextOpening = r.openings[0];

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

  const sortBy = (c: Sort) => () => {
    // Clicking any cross-project sort header auto-switches By site -> Flat so sort order is obvious
    if (groupBySite) setGroupBySite(false);
    if (sort === c) setDir(dir === "asc" ? "desc" : "asc");
    else { setSort(c); setDir(DEFAULT_DIR[c]); }
  };

  const projects = useMemo(() =>
    r.projects
      .filter((v) => matchesSearch(search, [v.project.name, galleryOf(v.project.galleryId), siteOf(v.project.galleryId)]))
      .sort(projectSorter(sort, dir, (v) => shortName(galleryOf(v.project.galleryId)), (id) => membersByProject.get(id)?.length ?? 0)),
    [r.projects, search, sort, dir, membersByProject, data.galleries, data.locations]
  );

  const [tableAll, onTableAll] = useShowAll(search, scopeParam(scope), sort, dir, ctx.filter);
  const projectPage = pageOf(projects, tableAll, TABLE_PAGE);

  const siteGroups = useMemo(() => {
    if (!groupBySite) return [{ key: "_flat", name: "", rows: projectPage.shown, budget: 0, committed: 0 }];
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
  }, [groupBySite, projectPage.shown, data.galleries, data.locations]);

  const visibleIds = useMemo(() => siteGroups.flatMap((g) => g.rows.map((v) => v.project.id)), [siteGroups]);

  const openProject = (id: string, pTab: "overview" | "spending" | "raid" | "team" = "overview") => {
    setSelectedId(id);
    ctx.open({ type: "project", id, tab: pTab });
  };

  const flashSaved = (id: string) => {
    setSavedId(id);
    setTimeout(() => setSavedId((cur) => (cur === id ? undefined : cur)), 900);
  };
  const restoreRowFocus = (id?: string) => {
    if (!id) return;
    setTimeout(() => rowRefs.current.get(id)?.focus(), 0);
  };

  const startEdit = (p: Project, field: "budget" | "opening") => {
    setSelectedId(p.id);
    setEditCell({ id: p.id, field });
    setDraftVal(field === "budget" ? (p.budget ? String(p.budget) : "") : (p.opening ?? ""));
    setDraftErr(undefined);
  };

  const cancelEdit = () => {
    const id = editCell?.id;
    setEditCell(undefined);
    setDraftErr(undefined);
    restoreRowFocus(id);
  };

  const commitEdit = (p: Project, field: "budget" | "opening") => {
    if (field === "budget") {
      const raw = draftVal.replace(/[$,\s]/g, "");
      let budget: number | undefined;
      if (raw !== "") {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
          setDraftErr("Enter a whole dollar amount.");
          return;
        }
        budget = n || undefined;
      }
      const out = saveProjectDetails(p, {
        name: p.name, galleryId: p.galleryId, type: p.type ?? ProjectType.Traveller, status: p.status,
        opening: p.opening, closing: p.closing, budget
      }, ctx.data);
      if (!out.ok) { setDraftErr(out.reason); return; }
      ctx.apply(`Update ${p.name} budget`, out, "admin");
    } else {
      const val = draftVal.trim();
      if (val && !/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        setDraftErr("Use YYYY-MM-DD.");
        return;
      }
      const out = saveProjectDetails(p, {
        name: p.name, galleryId: p.galleryId, type: p.type ?? ProjectType.Traveller, status: p.status,
        budget: p.budget, closing: p.closing, opening: (val || undefined) as ISODay | undefined
      }, ctx.data);
      if (!out.ok) { setDraftErr(out.reason); return; }
      ctx.apply(`Update ${p.name} opening`, out, "admin");
    }
    setEditCell(undefined);
    setDraftErr(undefined);
    flashSaved(p.id);
    restoreRowFocus(p.id);
  };

  const onRowKeyDown = (e: KeyboardEvent<HTMLTableRowElement>, p: Project) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const idx = visibleIds.indexOf(p.id);
      const next = visibleIds[idx + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        setSelectedId(next);
        rowRefs.current.get(next)?.focus();
      }
    } else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      startEdit(p, "budget");
    } else if (e.key === "o" || e.key === "O") {
      e.preventDefault();
      startEdit(p, "opening");
    }
  };

  const head = (col: Sort, label: string, className?: string) => (
    <SortHead col={col} sort={sort} dir={dir} onSort={sortBy(col)} className={className}>{label}</SortHead>
  );

  const scopePickerEl = <ScopePicker scope={scope} onChange={setScope} years={scopeYears(ctx.data.projects, today)} />;
  const resetScope = () => setScope({ kind: "current" });

  // Totals for currently visible filtered projects
  const tableTotals = useMemo(() => ({
    budget: projects.reduce((s, v) => s + v.budget.budget, 0),
    committed: projects.reduce((s, v) => s + v.budget.committed, 0),
    spent: projects.reduce((s, v) => s + v.budget.spent, 0),
    remaining: projects.reduce((s, v) => s + v.budget.remaining, 0),
    alerts: projects.reduce((s, v) => s + v.counts.alerts, 0),
  }), [projects]);

  let rowNum = 0;

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader gp-pageheader-tabs">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Portfolio</h1>
            <div className="gp-page-head-end">
              {(tab === "overview" || tab === "spending") && nextOpening && (
                <button type="button" className="gp-port-nextopen" onClick={() => openProject(nextOpening.programme.project.id)}>
                  <span className="gp-port-nextopen-k">Next opening</span>
                  <span className="gp-port-nextopen-date">{fmtDay(nextOpening.date, true)}</span>
                  <span className="gp-port-nextopen-name">{nextOpening.programme.project.name}</span>
                  <span className="gp-port-nextopen-rel">{relDays(daysBetween(today, nextOpening.date), false)}</span>
                  <ChevronRight12Regular aria-hidden="true" />
                </button>
              )}
              {(tab === "overview" || tab === "spending") && isAdmin && (
                <Button appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject(ctx.filter.gallery)}>
                  New project
                </Button>
              )}
              {tab === "log" && data.projects.length > 0 && (
                <Button appearance="primary" icon={<Add20Regular />} onClick={() => setCreatingLog(true)}>
                  New item
                </Button>
              )}
            </div>
          </header>
          <TabList
            className="gp-page-tabs"
            selectedValue={tab}
            aria-label="Portfolio sections"
            onTabSelect={(_, d) => onTabChange(d.value as PortfolioTab)}
          >
            <Tab value="overview">
              Projects
              {r.projects.length > 0 && <span className="gp-tabcount">{r.projects.length}</span>}
            </Tab>
            <Tab value="spending">
              Budget &amp; spending
              {t.awaiting > 0 && <span className="gp-tabcount is-warn">{t.awaiting}</span>}
            </Tab>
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
        ) : tab === "spending" ? (
          <PortfolioSpendingSheet
            ctx={ctx}
            rollup={r}
            scope={scope}
            scopePicker={scopePickerEl}
            onResetScope={resetScope}
            condFmt={condFmt}
            onToggleCondFmt={() => setCondFmt((v) => !v)}
            dense={dense}
            onToggleDense={() => setDense((v) => !v)}
            onInspectProject={(id) => openProject(id, "spending")}
          />
        ) : (
          <>
            <div className="gp-port-toolbar gp-sheet-viewbar" role="toolbar" aria-label="Projects register controls">
              <Filters data={ctx.data} filter={ctx.filter} onChange={ctx.setFilter} ariaLabel="Filter portfolio" />
              <span className="gp-filter-sep" aria-hidden="true" />
              {scopePickerEl}
              <span className="gp-filter-sep" aria-hidden="true" />
              <div className="gp-seg" role="group" aria-label="Grouping">
                <button type="button" className={"gp-seg-btn" + (groupBySite ? " is-active" : "")} onClick={() => setGroupBySite(true)}>By site</button>
                <button type="button" className={"gp-seg-btn" + (!groupBySite ? " is-active" : "")} onClick={() => setGroupBySite(false)}>Flat</button>
              </div>
              <div className="gp-seg" role="group" aria-label="Row density">
                <button type="button" className={"gp-seg-btn" + (dense ? " is-active" : "")} onClick={() => setDense(true)}>Compact</button>
                <button type="button" className={"gp-seg-btn" + (!dense ? " is-active" : "")} onClick={() => setDense(false)}>Roomy</button>
              </div>
              <ToggleButton size="small" appearance="subtle" icon={<Color16Regular />} checked={condFmt} onClick={() => setCondFmt((v) => !v)}>
                Highlights
              </ToggleButton>
              <span className="gp-spacer" />
              <FindBox label="Find a project, site or gallery" value={search} onChange={setSearch} />
              {projects.length > 0 && (
                <Button appearance="subtle" size="small" icon={<ArrowDownload16Regular />} onClick={() => {
                  const csv = portfolioProjectsCsv(projects, { galleryOf, siteOf: (id) => siteOf(id) ?? "" }, today);
                  downloadBytes(new TextEncoder().encode(csv), `exhibitions-portfolio-${scopeParam(scope) ?? "current"}-${today}.csv`, "text/csv;charset=utf-8");
                }}>Export CSV</Button>
              )}
            </div>

            {scope.kind !== "current" && (
              <div className="gp-scope-banner" role="status">
                <span>
                  Showing <span className="gp-sc-strong">{scopeLabel(scope)}</span> ({r.projects.length} {r.projects.length === 1 ? "project" : "projects"}).
                  {fyMoney ? ` ${money(fyMoney.committed)} committed · ${money(fyMoney.spent)} spent in ${scopeLabel(scope)}.` : ""}
                </span>
                <button type="button" className="gp-link-btn" onClick={resetScope}>Reset to current</button>
              </div>
            )}

            <div className="gp-sheet-summary" role="region" aria-label="Portfolio summary">
              <div className="gp-sheet-summary-metrics">
                <span><span className="gp-sc-strong">{projects.length}</span> {projects.length === 1 ? "project" : "projects"}</span>
                <span className="gp-essence-sep" aria-hidden="true">·</span>
                <span>
                  Budget <span className="gp-sc-strong">{money(t.committed)}</span> / {money(t.budget)}
                  {t.inApproval > 0 && <span className="gp-muted"> (+{money(t.inApproval)} pending)</span>}
                </span>
                <HealthPill health={budgetHealth} />
                <span className="gp-essence-sep" aria-hidden="true">·</span>
                <span>
                  Gates:{" "}
                  {gateCounts.blocked > 0 && <span className="gp-cell-bad"><span className="gp-sc-strong">{gateCounts.blocked}</span> blocked</span>}
                  {gateCounts.blocked > 0 && gateCounts.overdue > 0 && ", "}
                  {gateCounts.overdue > 0 && <span className="gp-cell-bad"><span className="gp-sc-strong">{gateCounts.overdue}</span> overdue</span>}
                  {gateCounts.attention === 0 && <span><span className="gp-sc-strong">{gateCounts.upcoming}</span> upcoming</span>}
                  {gateCounts.allPassed > 0 && <span className="gp-muted"> · {gateCounts.allPassed} passed</span>}
                </span>
                {t.raidAlerts > 0 && (
                  <>
                    <span className="gp-essence-sep" aria-hidden="true">·</span>
                    <button type="button" className="gp-link-btn gp-cell-bad" onClick={() => { setLogStatus("alerts"); onTabChange("log"); }}>
                      {t.raidAlerts} {t.raidAlerts === 1 ? "alert" : "alerts"}
                    </button>
                  </>
                )}
              </div>
              <div className="gp-sheet-kbd" aria-hidden="true">
                <kbd>↑↓</kbd> Move · <kbd>Enter</kbd> Edit budget · <kbd>O</kbd> Opening · <kbd>Esc</kbd> Cancel
              </div>
            </div>

            <section className={"gp-sheet-frame" + (condFmt ? " has-condfmt" : "") + (dense ? " is-dense" : "")} aria-label="Projects register">
              <div className="gp-sheet-scroll">
                <table className="gp-sheet-table gp-sheet-projects">
                  <thead>
                    <tr>
                      <th className="gp-col-idx">#</th>
                      {head("name", "Project", "gp-col-proj")}
                      {head("gallery", "Site & gallery", "gp-col-gal")}
                      {head("opening", "Opening ✎", "gp-col-open")}
                      {head("gate", "Phase & gate", "gp-col-gate")}
                      {head("budget", "Budget ✎", "gp-col-num")}
                      {head("committed", "Committed", "gp-col-num")}
                      {head("spent", "Spent", "gp-col-num")}
                      {head("remaining", "Remaining", "gp-col-num")}
                      {head("team", "Team", "gp-col-team")}
                      {head("raid", "Alerts", "gp-col-alerts")}
                      <th className="gp-col-act">Inspect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {siteGroups.map((grp) => (
                      <Fragment key={grp.key}>
                        {groupBySite && siteGroups.length > 1 && (
                          <tr className="gp-sheet-grouphead">
                            <td colSpan={12}>
                              <span className="gp-sc-strong">{grp.name}</span>
                              <span className="gp-sheet-sub">
                                {" "}· {grp.rows.length} {grp.rows.length === 1 ? "project" : "projects"}
                                {grp.budget > 0 && ` · ${money(grp.committed)} of ${money(grp.budget)}`}
                              </span>
                            </td>
                          </tr>
                        )}
                        {grp.rows.map((v) => {
                          rowNum++;
                          const pr = v.project;
                          const b = v.budget;
                          const gal = shortName(galleryOf(pr.galleryId)) || "—";
                          const site = siteOf(pr.galleryId) ?? "";
                          const cg = v.programme.currentGate;
                          const cga = cg?.assessment;
                          const cgt = cg?.gate && cga ? gateTiming(cg, today, v.programme) : undefined;
                          const gName = cg?.gate ? gateName(cg.gate) : undefined;
                          const members = membersByProject.get(pr.id) ?? [];
                          const daysToOpen = pr.opening ? daysBetween(today, pr.opening) : undefined;
                          const openingSoon = daysToOpen !== undefined && daysToOpen >= 0 && daysToOpen <= 30;
                          const openingOverrun = !!v.programme.opening?.atRisk;
                          const gateBad = cga?.state === "hold" || cga?.state === "failed" || cga?.state === "overdue";
                          const overBudget = b.remaining < 0;
                          const rowCf =
                            openingOverrun || gateBad || overBudget ? " is-cf-bad" :
                            v.counts.alerts > 0 || b.health === "risk" ? " is-cf-warn" : "";
                          const editingBudget = editCell?.id === pr.id && editCell.field === "budget";
                          const editingOpening = editCell?.id === pr.id && editCell.field === "opening";

                          return (
                            <tr
                              key={pr.id}
                              ref={(el) => { rowRefs.current.set(pr.id, el); }}
                              tabIndex={0}
                              className={
                                "gp-sheet-row" + rowCf +
                                (selectedId === pr.id ? " is-selected" : "") +
                                (savedId === pr.id ? " is-saved" : "")
                              }
                              onClick={() => setSelectedId(pr.id)}
                              onDoubleClick={() => openProject(pr.id)}
                              onKeyDown={(e) => onRowKeyDown(e, pr)}
                            >
                              <td className="gp-col-idx gp-muted">{rowNum}</td>
                              <td className="gp-col-proj">
                                <button
                                  type="button"
                                  className="gp-sheet-projlink"
                                  onClick={(ev) => { ev.stopPropagation(); openProject(pr.id); }}
                                >
                                  <span className="gp-sc-strong">{pr.name}</span>
                                </button>
                              </td>
                              <td className="gp-col-gal">
                                <div className="gp-sheet-namecell">
                                  <span>{gal}</span>
                                  {!groupBySite && site && <span className="gp-sheet-sub">{site}</span>}
                                </div>
                              </td>
                              <td
                                className={
                                  "gp-col-open gp-cell-editable" +
                                  (editingOpening ? " is-editing" : "") +
                                  (openingOverrun ? " is-cf-bad-cell" : openingSoon ? " is-cf-run-cell" : "")
                                }
                                onClick={(ev) => { if (!editingOpening) { ev.stopPropagation(); startEdit(pr, "opening"); } }}
                              >
                                {editingOpening ? (
                                  <div className="gp-cell-editor" onClick={(ev) => ev.stopPropagation()}>
                                    <div className="gp-cell-editor-row">
                                      <Input
                                        size="small"
                                        type="date"
                                        autoFocus
                                        aria-label={`Opening date for ${pr.name}`}
                                        value={draftVal}
                                        onChange={(_, d) => { setDraftVal(d.value); setDraftErr(undefined); }}
                                        onKeyDown={(ev) => {
                                          if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); commitEdit(pr, "opening"); }
                                          else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelEdit(); }
                                        }}
                                      />
                                      <button type="button" className="gp-cell-btn is-ok" aria-label="Save opening date" onClick={() => commitEdit(pr, "opening")}>
                                        <Checkmark16Regular />
                                      </button>
                                      <button type="button" className="gp-cell-btn" aria-label="Cancel opening edit" onClick={cancelEdit}>
                                        <Dismiss16Regular />
                                      </button>
                                    </div>
                                    {draftErr && <span className="gp-cell-err">{draftErr}</span>}
                                  </div>
                                ) : (
                                  <button type="button" className="gp-cell-trigger" onClick={(ev) => { ev.stopPropagation(); startEdit(pr, "opening"); }}>
                                    {pr.opening ? (
                                      <div className="gp-sheet-namecell">
                                        <span className="gp-sc-strong">{fmtDay(pr.opening, true)}</span>
                                        {openingOverrun ? (
                                          <span className="gp-sheet-sub gp-cell-bad">Overrun</span>
                                        ) : openingSoon ? (
                                          <span className="gp-sheet-sub gp-run-ink">{relDays(daysToOpen!, false)}</span>
                                        ) : null}
                                      </div>
                                    ) : <span className="gp-muted">—</span>}
                                  </button>
                                )}
                              </td>
                              <td className={"gp-col-gate" + (gateBad ? " is-cf-bad-cell" : "")}>
                                {cg?.gate && cga ? (
                                  <div className="gp-sheet-namecell">
                                    <span className="gp-gatecell">
                                      <GateMark state={cga.state} readiness={cga.readiness} size={13} />
                                      <span className="gp-gatecell-name">{gName}</span>
                                    </span>
                                    <span className={"gp-sheet-sub" + (gateBad ? " gp-cell-bad" : "")}>
                                      {[
                                        cgt ? (cga.state === "hold" ? `On hold · ${cgt.short}` : cgt.short) : undefined,
                                        cga.total ? `${cga.met + cga.waived}/${cga.total}` : undefined
                                      ].filter(Boolean).join(" · ")}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="gp-muted">All passed</span>
                                )}
                              </td>
                              <td
                                className={"gp-col-num gp-cell-editable" + (editingBudget ? " is-editing" : "")}
                                onClick={(ev) => { if (!editingBudget) { ev.stopPropagation(); startEdit(pr, "budget"); } }}
                              >
                                {editingBudget ? (
                                  <div className="gp-cell-editor" onClick={(ev) => ev.stopPropagation()}>
                                    <div className="gp-cell-editor-row">
                                      <Input
                                        size="small"
                                        autoFocus
                                        aria-label={`Budget for ${pr.name}`}
                                        value={draftVal}
                                        onChange={(_, d) => { setDraftVal(d.value); setDraftErr(undefined); }}
                                        onKeyDown={(ev) => {
                                          if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); commitEdit(pr, "budget"); }
                                          else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelEdit(); }
                                        }}
                                      />
                                      <button type="button" className="gp-cell-btn is-ok" aria-label="Save budget" onClick={() => commitEdit(pr, "budget")}>
                                        <Checkmark16Regular />
                                      </button>
                                      <button type="button" className="gp-cell-btn" aria-label="Cancel budget edit" onClick={cancelEdit}>
                                        <Dismiss16Regular />
                                      </button>
                                    </div>
                                    {draftErr && <span className="gp-cell-err">{draftErr}</span>}
                                  </div>
                                ) : (
                                  <button type="button" className="gp-cell-trigger" onClick={(ev) => { ev.stopPropagation(); startEdit(pr, "budget"); }}>
                                    {b.budget > 0 ? money(b.budget) : <span className="gp-muted">—</span>}
                                  </button>
                                )}
                              </td>
                              <td className="gp-col-num">
                                {b.committed > 0 ? money(b.committed) : <span className="gp-muted">—</span>}
                              </td>
                              <td className="gp-col-num">
                                {b.spent > 0 ? money(b.spent) : <span className="gp-muted">—</span>}
                              </td>
                              <td className={"gp-col-num" + (overBudget ? " is-cf-bad-cell gp-cell-bad" : b.remaining === 0 && b.budget > 0 ? " is-cf-ok-cell" : "")}>
                                <span className="gp-sc-strong">{b.budget > 0 ? money(b.remaining) : "—"}</span>
                              </td>
                              <td className="gp-col-team">
                                <button
                                  type="button"
                                  className="gp-cell-trigger"
                                  title={`Open ${pr.name} team`}
                                  onClick={(ev) => { ev.stopPropagation(); openProject(pr.id, "team"); }}
                                >
                                  {members.length > 0 ? `${members.length}` : <span className="gp-muted">0</span>}
                                </button>
                              </td>
                              <td className={"gp-col-alerts" + (v.counts.alerts > 0 ? " is-cf-bad-cell" : "")}>
                                {v.counts.alerts > 0 ? (
                                  <button
                                    type="button"
                                    className="gp-pill is-bad gp-pill-btn"
                                    title={`Open ${pr.name} log`}
                                    onClick={(ev) => { ev.stopPropagation(); openProject(pr.id, "raid"); }}
                                  >
                                    {v.counts.alerts}
                                  </button>
                                ) : <span className="gp-muted">0</span>}
                              </td>
                              <td className="gp-col-act">
                                <button
                                  type="button"
                                  className="gp-icon-link"
                                  title={`Open ${pr.name}`}
                                  aria-label={`Open ${pr.name}`}
                                  onClick={(ev) => { ev.stopPropagation(); openProject(pr.id); }}
                                >
                                  <Open16Regular />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                  {projects.length > 0 && (
                    <tfoot>
                      <tr className="gp-sheet-totals">
                        <td />
                        <td colSpan={4}>
                          <span className="gp-sc-strong">Totals ({projects.length} {projects.length === 1 ? "project" : "projects"})</span>
                        </td>
                        <td className="gp-col-num"><span className="gp-sc-strong">{money(tableTotals.budget)}</span></td>
                        <td className="gp-col-num"><span className="gp-sc-strong">{money(tableTotals.committed)}</span></td>
                        <td className="gp-col-num"><span className="gp-sc-strong">{money(tableTotals.spent)}</span></td>
                        <td className={"gp-col-num" + (tableTotals.remaining < 0 ? " gp-cell-bad" : "")}>
                          <span className="gp-sc-strong">{money(tableTotals.remaining)}</span>
                        </td>
                        <td />
                        <td className="gp-col-alerts">
                          <span className={"gp-sc-strong" + (tableTotals.alerts > 0 ? " gp-cell-bad" : "")}>{tableTotals.alerts}</span>
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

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

const SCOPE_KEY = "gp.portfolioScope";
function useScope(): [PortfolioScope, (s: PortfolioScope) => void] {
  const [scope, setScope] = useState<PortfolioScope>(() => {
    try { return readScope(sessionStorage.getItem(SCOPE_KEY)); } catch { return { kind: "current" }; }
  });
  useEffect(() => {
    try {
      const v = scopeParam(scope);
      if (v) sessionStorage.setItem(SCOPE_KEY, v); else sessionStorage.removeItem(SCOPE_KEY);
    } catch { /* storage off */ }
  }, [scope]);
  return [scope, setScope];
}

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

function SortHead({ col, sort, dir, onSort, children, className }: {
  col: Sort; sort: Sort; dir: Dir; onSort(): void; children: React.ReactNode; className?: string;
}) {
  const active = sort === col;
  return (
    <th className={className} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" className="gp-sortbtn" onClick={onSort}
        aria-label={active ? `Sorted by ${children}, ${dir === "asc" ? "ascending" : "descending"}. Select to reverse.` : `Sort by ${children}`}>
        {children}
        <span className={"gp-sortcaret" + (active ? " is-active" : "")} aria-hidden="true">
          {active && dir === "desc" ? <ArrowSortDown16Regular /> : <ArrowSortUp16Regular />}
        </span>
      </button>
    </th>
  );
}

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
