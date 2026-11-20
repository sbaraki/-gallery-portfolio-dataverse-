/** Portfolio: the rollup of every gallery and project — money, gates, openings, approvals and RAID. */
import { Button, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { Add20Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { PRIORITY_LABEL, Priority, ProjectType, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { rollup, type GalleryRollup } from "../domain/portfolio.ts";
import { gateTiming } from "../domain/stageGate.ts";
import { applyApproval, approvalActions, budgetOf, stageOf, STAGE_LABEL, type Budget, type ProjectView } from "../domain/project.ts";
import { BudgetMeter, HealthPill, UndoLink, approveImpact, money, rowActivate } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { shortName } from "./DecisionsStrip.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";

/** Every column of both tables sorts. */
type Sort = "health" | "name" | "opening" | "budget" | "committed" | "remaining" | "raid" | "gate";
type Dir = "asc" | "desc";
const HEALTH_RANK: Record<string, number> = { off: 0, risk: 1, ok: 2, none: 3, done: 4 };
const DEFAULT_DIR: Record<Sort, Dir> = { health: "asc", opening: "asc", budget: "desc", name: "asc", committed: "desc", remaining: "asc", raid: "desc", gate: "asc" };

export function PortfolioScreen({ ctx }: { ctx: Ctx }) {
  const { data, today } = ctx;
  const r = useMemo(() => rollup(data, today), [data, today]);
  const [sort, setSort] = useState<Sort>("health");
  const [dir, setDir] = useState<Dir>("asc");
  const [psort, setPsort] = useState<Sort>("health");
  const [pdir, setPdir] = useState<Dir>("asc");
  const [confirming, setConfirming] = useState<string>();
  const [raidAll, setRaidAll] = useState(false);
  const t = r.totals;
  const pct = t.budget > 0 ? (t.committed / t.budget) * 100 : 0;
  const galleries = [...r.galleries].sort(sorter(sort, dir));
  const isAdmin = ctx.can("admin");
  const raid = raidAll ? r.raid : r.raid.filter((x) => x.alert);
  const nextOpening = r.openings[0];
  const attention = r.galleries.filter((g) => g.health === "off" || g.health === "risk").length;
  const sortBy = (c: Sort) => () => {
    if (sort === c) setDir(dir === "asc" ? "desc" : "asc");
    else { setSort(c); setDir(DEFAULT_DIR[c]); }
  };
  const psortBy = (c: Sort) => () => {
    if (psort === c) setPdir(pdir === "asc" ? "desc" : "asc");
    else { setPsort(c); setPdir(DEFAULT_DIR[c]); }
  };
  const projects = [...r.projects].sort(projectSorter(psort, pdir));
  const galleryOf = (id: string) => data.galleries.find((g) => g.id === id)?.name ?? "";
  const openProject = (id: string) => ctx.go({ view: "project", id, tab: "overview" });
  const decide = (e: typeof r.approvals[number]["expense"], a: ReturnType<typeof approvalActions>[number], b: Budget) => {
    const out = applyApproval(e, a, b, { today, by: ctx.user ?? "Admin" });
    if (out.ok) ctx.apply(`${e.name}: ${a.label}`, out, "admin");
  };

  return (
    <div className="gp-page gp-page-wide">
      <header className="gp-page-head">
        <div>
          <h1 className="gp-page-title">Portfolio</h1>
          <p className="gp-page-meta">
            {data.galleries.length} galleries · {data.projects.length} projects · as of {fmtDay(today)}
            {attention > 0 && <span className="gp-rel is-overdue"> · {attention} need{attention === 1 ? "s" : ""} attention</span>}
          </p>
        </div>
        {isAdmin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => ctx.newProject()}>New project</Button>}
      </header>

      <section className="gp-kpis" aria-label="Portfolio totals">
        <div className="gp-kpi gp-kpi-money">
          <span className="gp-kpi-label">Committed of budget</span>
          <span className="gp-kpi-value">{money(t.committed)} <small>of {money(t.budget)}</small></span>
          <BudgetMeter pctCommitted={Math.min(100, pct)} pctInApproval={t.budget > 0 ? Math.min(100 - Math.min(100, pct), (t.inApproval / t.budget) * 100) : 0}
            pctSpent={t.budget > 0 ? Math.min(100, (t.spent / t.budget) * 100) : 0} health="ok" />
          <span className="gp-kpi-sub">{Math.round(pct)}% committed · {money(t.remaining)} left</span>
        </div>
        <button className="gp-kpi" onClick={() => document.getElementById("gp-approvals")?.scrollIntoView({ behavior: "smooth" })}>
          <span className="gp-kpi-label">To approve</span>
          <span className="gp-kpi-value">{t.awaiting}</span>
          <span className="gp-kpi-sub">{money(t.awaitingAmount)}</span>
        </button>
        <button className="gp-kpi" onClick={() => ctx.go({ view: "roadmap" })}>
          <span className="gp-kpi-label">Gates due in 30 days</span>
          <span className={"gp-kpi-value" + (r.decisions.some((d) => d.plan.assessment!.state === "overdue" || d.plan.assessment!.state === "hold") ? " is-bad" : "")}>{r.decisionsSoon}</span>
          <span className="gp-kpi-sub">{r.decisions.length} open</span>
        </button>
        <button className="gp-kpi" onClick={() => document.getElementById("gp-raid")?.scrollIntoView({ behavior: "smooth" })}>
          <span className="gp-kpi-label">RAID alerts</span>
          <span className={"gp-kpi-value" + (t.raidAlerts ? " is-bad" : "")}>{t.raidAlerts}</span>
          <span className="gp-kpi-sub">{t.openRaid} open items</span>
        </button>
        <div className="gp-kpi">
          <span className="gp-kpi-label">Next opening</span>
          <span className="gp-kpi-value gp-kpi-text">{nextOpening ? fmtDay(nextOpening.date, true) : "—"}</span>
          <span className="gp-kpi-sub">{nextOpening ? `${nextOpening.programme.project.name} · ${relDays(daysBetween(today, nextOpening.date))}` : "None scheduled"}</span>
        </div>
      </section>

      <section className="gp-panel gp-panel-flush" aria-labelledby="gp-projects-h">
        <div className="gp-tabletools">
          <h2 id="gp-projects-h">Projects</h2><span className="gp-count">{projects.length}</span>
        </div>
        <Table size="small" aria-label="Projects" className="gp-table">
          <TableHeader><TableRow>
            <SortHead col="name" sort={psort} dir={pdir} onSort={psortBy("name")}>Project</SortHead>
            <SortHead col="opening" sort={psort} dir={pdir} onSort={psortBy("opening")} className="gp-col-m">Opening</SortHead>
            <SortHead col="budget" sort={psort} dir={pdir} onSort={psortBy("budget")} className="gp-col-s gp-num">Budget</SortHead>
            <SortHead col="committed" sort={psort} dir={pdir} onSort={psortBy("committed")} className="gp-col-s gp-num">Committed</SortHead>
            <SortHead col="remaining" sort={psort} dir={pdir} onSort={psortBy("remaining")} className="gp-col-s gp-num">Remaining</SortHead>
            <SortHead col="raid" sort={psort} dir={pdir} onSort={psortBy("raid")} className="gp-col-s">RAID</SortHead>
            <SortHead col="health" sort={psort} dir={pdir} onSort={psortBy("health")} className="gp-col-l">Health</SortHead>
          </TableRow></TableHeader>
          <TableBody>
            {projects.map((v) => {
              const pr = v.project;
              const permanent = pr.type === ProjectType.Permanent;
              return (
                <TableRow key={pr.id} className="gp-row-link" tabIndex={0} onClick={() => openProject(pr.id)} onKeyDown={rowActivate(() => openProject(pr.id))}>
                  <TableCell>
                    <span className="gp-cell-main">{pr.name}</span>
                    <span className="gp-cell-sub">{shortName(galleryOf(pr.galleryId)) || "No gallery"}{permanent ? " · permanent" : ""}</span>
                  </TableCell>
                  <TableCell>
                    {pr.opening ? (<>
                      <span className="gp-cell-main">{fmtDay(pr.opening, true)}</span>
                      <span className="gp-cell-sub">{pr.opening <= today ? (pr.closing && pr.closing < today ? "Closed" : "Open now") : relDays(daysBetween(today, pr.opening))}</span>
                    </>) : <span className="gp-cell-sub">—</span>}
                  </TableCell>
                  <TableCell className="gp-num">{v.budget.budget ? money(v.budget.budget) : "—"}</TableCell>
                  <TableCell className="gp-num">
                    {money(v.budget.committed)}
                    {v.budget.spent > 0 && <span className="gp-cell-sub">{money(v.budget.spent)} spent</span>}
                  </TableCell>
                  <TableCell className={"gp-num" + (v.budget.remaining < 0 ? " gp-cell-bad" : "")}>{v.budget.budget ? money(v.budget.remaining) : "—"}</TableCell>
                  <TableCell>{v.counts.open}{v.counts.alerts > 0 && <span className="gp-pill is-bad gp-ml">{v.counts.alerts}</span>}</TableCell>
                  <TableCell><span className="gp-pills"><HealthPill health={v.schedule} label="Sched" /><HealthPill health={v.budget.health} label="Budget" /></span></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </section>

      <section className="gp-panel gp-panel-flush" aria-labelledby="gp-galleries-h">
        <div className="gp-tabletools">
          <h2 id="gp-galleries-h">Galleries</h2><span className="gp-count">{galleries.length}</span>
        </div>
        <Table size="small" aria-label="Galleries" className="gp-table">
          <TableHeader><TableRow>
            <SortHead col="name" sort={sort} dir={dir} onSort={sortBy("name")}>Gallery</SortHead>
            <SortHead col="gate" sort={sort} dir={dir} onSort={sortBy("gate")} className="gp-col-gate">Next gate · stage</SortHead>
            <SortHead col="opening" sort={sort} dir={dir} onSort={sortBy("opening")} className="gp-col-m">Opening</SortHead>
            <SortHead col="budget" sort={sort} dir={dir} onSort={sortBy("budget")} className="gp-col-l">Budget</SortHead>
            <SortHead col="raid" sort={sort} dir={dir} onSort={sortBy("raid")} className="gp-col-s">RAID</SortHead>
            <SortHead col="health" sort={sort} dir={dir} onSort={sortBy("health")} className="gp-col-s">Health</SortHead>
          </TableRow></TableHeader>
          <TableBody>
            {galleries.map((g) => <GalleryRow key={g.gallery.id} g={g} ctx={ctx} />)}
          </TableBody>
        </Table>
      </section>

      <div className="gp-cols">
        <section className="gp-panel gp-panel-flush" id="gp-approvals">
          <div className="gp-tabletools gp-queue-head"><h2>Approvals</h2><span className="gp-count">{r.approvals.length}</span></div>
          {!r.approvals.length && <p className="gp-empty">Nothing to approve.</p>}
          <ul className="gp-queue">
            {r.approvals.map(({ expense: e, project, gallery }) => {
              const st = stageOf(e);
              const acts = isAdmin ? approvalActions(e) : [];
              const pb = budgetOf(project.project.budget, project.expenses);
              const over = (e.amount ?? 0) > pb.remaining;
              return (
                <li key={e.id} className={confirming === e.id ? "is-confirming" : undefined}>
                  <div className="gp-queue-main">
                    <span className="gp-queue-tags"><span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>{e.assignee && <span className="gp-assignee" title={`Requested by ${e.assignee}`}>{e.assignee}</span>}</span>
                    <button className="gp-link-btn gp-cell-main" onClick={() => ctx.go({ view: "project", id: project.project.id, tab: "spending" })}>{e.name}</button>
                    <span className="gp-cell-sub">{[project.project.name, shortName(gallery), e.date && "requested " + fmtDay(e.date, true)].filter(Boolean).join(" · ")}</span>
                    {e.justification && <span className="gp-cell-sub gp-queue-why" title={e.justification}>{e.justification}</span>}
                  </div>
                  <span className="gp-num gp-queue-side">
                    <b>{money(e.amount ?? 0)}</b>
                    <span className={"gp-cell-sub" + (over ? " gp-cell-bad" : "")}>{pb.budget > 0 ? `${money(pb.remaining)} left` : "No budget"}</span>
                    {pb.budget > 0 && <BudgetMeter pctCommitted={pb.pctCommitted} pctInApproval={pb.pctInApproval} health={pb.health} />}
                  </span>
                  {confirming === e.id ? (
                    <div className="gp-queue-confirm">
                      <span className={"gp-cell-sub gp-impact" + (over ? " is-over" : "")}>{approveImpact(e.amount ?? 0, pb.remaining, pb.budget)}</span>
                      <Button size="small" appearance="subtle" onClick={() => setConfirming(undefined)}>Cancel</Button>
                      {acts.filter((a) => a.key === "approve").map((a) => (
                        <Button key={a.key} size="small" appearance="primary" autoFocus onClick={() => { setConfirming(undefined); decide(e, a, pb); }}>Approve {money(e.amount ?? 0)}</Button>
                      ))}
                    </div>
                  ) : (
                    <span className="gp-queue-acts">
                      {acts.map((a) => (
                        <Button key={a.key} size="small" appearance={a.key === "approve" ? "primary" : "secondary"}
                          onClick={() => a.key === "approve" ? setConfirming(e.id) : decide(e, a, pb)}>{a.label}</Button>
                      ))}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section className="gp-panel gp-panel-flush" id="gp-raid">
          <div className="gp-tabletools gp-queue-head">
            <h2>RAID</h2><span className="gp-count">{raid.length}</span>
            <span className="gp-spacer" />
            <TabList size="small" selectedValue={raidAll ? "all" : "alerts"} onTabSelect={(_, d) => setRaidAll(d.value === "all")} aria-label="RAID filter">
              <Tab value="alerts">Alerts ({t.raidAlerts})</Tab><Tab value="all">All open ({t.openRaid})</Tab>
            </TabList>
          </div>
          {!raid.length && <p className="gp-empty">{raidAll ? "Nothing open." : "No alerts."}</p>}
          <ul className="gp-queue">
            {raid.map(({ item, project, gallery, alert }) => {
              const late = !!item.due && item.due < today;
              return (
                <li key={item.id} className={alert ? "is-alert" : undefined}>
                  <div className="gp-queue-main">
                    <span className="gp-queue-tags"><span className={"gp-pill " + (item.priority === Priority.High ? "is-bad" : item.priority === Priority.Medium ? "is-warn" : "is-neutral")}>{RAID_TYPE_LABEL[item.type ?? 100000000]} · {PRIORITY_LABEL[item.priority ?? 0]}</span>
                      {item.assignee && <span className="gp-assignee" title={`Owner: ${item.assignee}`}>{item.assignee}</span>}</span>
                    <button className="gp-link-btn gp-cell-main" onClick={() => ctx.go({ view: "project", id: project.project.id, tab: "raid" })}>{item.name}</button>
                    <span className="gp-cell-sub">{[project.project.name, shortName(gallery)].filter(Boolean).join(" · ")}</span>
                  </div>
                  <span className="gp-num gp-queue-side">
                    <b className={late ? "gp-cell-bad" : undefined}>{item.due ? fmtDay(item.due, true) : "No due date"}</b>
                    <span className={"gp-cell-sub" + (late ? " gp-cell-bad" : "")}>{item.due ? (late ? relDays(daysBetween(today, item.due)) : "due " + relDays(daysBetween(today, item.due))) : "—"}</span>
                  </span>
                  <span className="gp-queue-acts">
                    <Button size="small" appearance="secondary" onClick={() => ctx.go({ view: "project", id: project.project.id, tab: "raid" })}>Open</Button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
      <footer className="gp-page-foot">
        <span>{saveText(ctx.save)}</span>
        <UndoLink ctx={ctx} />
      </footer>
    </div>
  );
}

function GalleryRow({ g, ctx }: { g: GalleryRollup; ctx: Ctx }) {
  // The room aggregates its projects; the next gate due and the earliest opening are what a committee reads.
  const gates = g.projects.map((p) => ({ plan: p.programme.currentGate, project: p }))
    .filter((x) => x.plan?.gate && x.plan.assessment);
  gates.sort((a, b) => (a.plan!.gate!.due ?? "9999").localeCompare(b.plan!.gate!.due ?? "9999"));
  const next = gates[0]?.plan;
  const a = next?.assessment;
  const opens = g.projects.filter((p) => p.programme.opening)
    .sort((x, y) => x.programme.opening!.date.localeCompare(y.programme.opening!.date));
  const o = opens[0]?.programme.opening;
  const permanent = opens[0]?.project.type === ProjectType.Permanent;
  return (
    <TableRow className="gp-row-link" tabIndex={0} onClick={() => ctx.go({ view: "roadmap", select: { type: "gallery", id: g.gallery.id } })}
      onKeyDown={rowActivate(() => ctx.go({ view: "roadmap", select: { type: "gallery", id: g.gallery.id } }))}>
      <TableCell>
        <span className="gp-cell-main">{shortName(g.gallery.name)}</span>
        <span className="gp-cell-sub">{g.gallery.siteName && g.gallery.siteName !== shortName(g.gallery.name) ? g.gallery.siteName + " · " : ""}{g.projects.length} project{g.projects.length === 1 ? "" : "s"}</span>
      </TableCell>
      <TableCell>
        {next?.gate && a ? (
          <button className="gp-link-btn gp-gatecell" onClick={(e) => { e.stopPropagation(); ctx.go({ view: "roadmap", select: { type: "gate", id: next.gate!.id } }); }}>
            <GateMark state={a.state} readiness={a.readiness} size={14} />
            <span><span className="gp-cell-main gp-nowrap">{next.gate.label} · {g.stage ?? next.phase.name}</span>
              <span className={"gp-cell-sub is-" + a.state}>{GATE_STATE_LABEL[a.state]} · {gateTiming(next, ctx.today, gates[0].project.programme)!.short}{a.total ? ` · ${a.met + a.waived}/${a.total}` : ""}</span></span>
          </button>
        ) : <span className="gp-cell-sub">All gates passed</span>}
      </TableCell>
      <TableCell>
        {o ? (<>
          <span className="gp-cell-main">{fmtDay(o.date, true)}{permanent ? " · permanent" : ""}</span>
          <span className="gp-cell-sub">{o.date <= ctx.today ? "Open now" : relDays(daysBetween(ctx.today, o.date))}</span>
        </>) : <span className="gp-cell-sub">—</span>}
      </TableCell>
      <TableCell>
        <BudgetMeter pctCommitted={g.budget.pctCommitted} pctInApproval={g.budget.pctInApproval} pctSpent={g.budget.pctSpent} health={g.budget.health} />
        <span className="gp-cell-sub">{money(g.budget.committed)} of {money(g.budget.budget)} committed</span>
        {g.budget.spent > 0 && <span className="gp-cell-sub">{money(g.budget.spent)} spent of committed{g.budget.spent > g.budget.committed ? " · over" : ""}</span>}
      </TableCell>
      <TableCell>{g.openRaid}{g.raidAlerts > 0 && <span className="gp-pill is-bad gp-ml">{g.raidAlerts}</span>}</TableCell>
      <TableCell><HealthPill health={g.health} /></TableCell>
    </TableRow>
  );
}

const worst = (a: string, b: string) => (HEALTH_RANK[a] <= HEALTH_RANK[b] ? a : b);

/** A column heading that sorts the table it heads; state shows through the caret and aria-sort. */
function SortHead({ col, sort, dir, onSort, children, className }: { col: Sort; sort: Sort; dir: Dir; onSort(): void; children: React.ReactNode; className?: string }) {
  const active = sort === col;
  return (
    <TableHeaderCell className={className} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" className="gp-sortbtn" onClick={onSort} aria-label={active ? `Sorted by ${children}, ${dir === "asc" ? "ascending" : "descending"}. Select to reverse.` : `Sort by ${children}`}>
        {children}
        <i className={"gp-sortcaret" + (active ? " is-active" : "")} aria-hidden="true">{active ? (dir === "asc" ? "▴" : "▾") : "▴"}</i>
      </button>
    </TableHeaderCell>
  );
}

/** Projects: health puts schedule or budget trouble first; ties settle by opening, then name. */
function projectSorter(s: Sort, dir: Dir) {
  const flip = (v: number) => (dir === "asc" ? v : -v);
  const opening = (v: ProjectView) => v.project.opening ?? "9999";
  const health = (v: ProjectView) => HEALTH_RANK[worst(v.schedule, v.budget.health)];
  return (a: ProjectView, b: ProjectView) => {
    if (s === "name") return flip(a.project.name.localeCompare(b.project.name));
    if (s === "opening") return flip(opening(a).localeCompare(opening(b))) || a.project.name.localeCompare(b.project.name);
    if (s === "budget") return flip(a.budget.budget - b.budget.budget) || a.project.name.localeCompare(b.project.name);
    if (s === "committed") return flip(a.budget.committed - b.budget.committed) || a.project.name.localeCompare(b.project.name);
    if (s === "remaining") return flip(a.budget.remaining - b.budget.remaining) || a.project.name.localeCompare(b.project.name);
    if (s === "raid") return flip(a.counts.alerts - b.counts.alerts || a.counts.open - b.counts.open) || a.project.name.localeCompare(b.project.name);
    return flip(health(a) - health(b)) || opening(a).localeCompare(opening(b)) || a.project.name.localeCompare(b.project.name);
  };
}

function sorter(s: Sort, dir: Dir) {
  const flip = (v: number) => (dir === "asc" ? v : -v);
  const nextDue = (g: GalleryRollup) => {
    const dues = g.projects.map((p) => p.programme.currentGate?.gate?.due).filter((d): d is string => !!d);
    return dues.sort()[0] ?? "9999";
  };
  const opening = (g: GalleryRollup) => g.projects.map((p) => p.project.opening).filter((d): d is string => !!d).sort()[0] ?? "9999";
  return (a: GalleryRollup, b: GalleryRollup) => {
    if (s === "name") return flip(a.gallery.name.localeCompare(b.gallery.name)) || HEALTH_RANK[a.health] - HEALTH_RANK[b.health];
    if (s === "opening") return flip(opening(a).localeCompare(opening(b))) || HEALTH_RANK[a.health] - HEALTH_RANK[b.health];
    if (s === "budget") return flip(a.budget.budget - b.budget.budget) || a.gallery.name.localeCompare(b.gallery.name);
    if (s === "gate") return flip(nextDue(a).localeCompare(nextDue(b))) || a.gallery.name.localeCompare(b.gallery.name);
    if (s === "raid") return flip(a.raidAlerts - b.raidAlerts || a.openRaid - b.openRaid) || a.gallery.name.localeCompare(b.gallery.name);
    // Health: attention first ascending; a due gate then name settle ties in both directions.
    const rank = flip(HEALTH_RANK[a.health] - HEALTH_RANK[b.health]);
    return rank || nextDue(a).localeCompare(nextDue(b)) || a.gallery.name.localeCompare(b.gallery.name);
  };
}

