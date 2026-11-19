/** Portfolio: the rollup of every gallery and project — money, gates, openings, approvals and RAID. */
import { Button, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { useMemo, useState } from "react";
import { PRIORITY_LABEL, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { rollup, type GalleryRollup } from "../domain/portfolio.ts";
import { applyApproval, approvalActions, budgetOf, stageOf, STAGE_LABEL } from "../domain/project.ts";
import { BudgetMeter, HealthPill, money } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { shortName } from "./DecisionsStrip.tsx";
import { GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";

type Sort = "health" | "name" | "opening" | "budget";
const HEALTH_RANK: Record<string, number> = { off: 0, risk: 1, ok: 2, none: 3, done: 4 };

export function PortfolioScreen({ ctx }: { ctx: Ctx }) {
  const { data, today } = ctx;
  const r = useMemo(() => rollup(data, today), [data, today]);
  const [sort, setSort] = useState<Sort>("health");
  const [raidAll, setRaidAll] = useState(false);
  const t = r.totals;
  const pct = t.budget > 0 ? (t.committed / t.budget) * 100 : 0;
  const galleries = [...r.galleries].sort(sorter(sort));
  const isAdmin = ctx.can("admin");
  const raid = raidAll ? r.raid : r.raid.filter((x) => x.alert);
  const nextOpening = r.openings[0];

  return (
    <div className="gp-page gp-page-wide">
      <header className="gp-page-head">
        <div>
          <h1 className="gp-page-title">Portfolio</h1>
          <p className="gp-page-meta">{data.galleries.length} galleries · {data.projects.length} projects · as of {fmtDay(today)}</p>
        </div>
      </header>

      <section className="gp-kpis" aria-label="Portfolio totals">
        <div className="gp-kpi gp-kpi-money">
          <span className="gp-kpi-label">Committed of budget</span>
          <span className="gp-kpi-value">{money(t.committed)} <small>of {money(t.budget)}</small></span>
          <BudgetMeter pctCommitted={Math.min(100, pct)} pctInApproval={t.budget > 0 ? Math.min(100 - Math.min(100, pct), (t.inApproval / t.budget) * 100) : 0} health="ok" />
          <span className="gp-kpi-sub">{Math.round(pct)}% committed · {money(t.inApproval)} in approval · {money(t.remaining)} remaining</span>
        </div>
        <button className="gp-kpi" onClick={() => document.getElementById("gp-approvals")?.scrollIntoView({ behavior: "smooth" })}>
          <span className="gp-kpi-label">Awaiting approval</span>
          <span className="gp-kpi-value">{t.awaiting}</span>
          <span className="gp-kpi-sub">{money(t.awaitingAmount)}</span>
        </button>
        <button className="gp-kpi" onClick={() => ctx.go({ view: "roadmap" })}>
          <span className="gp-kpi-label">Gate decisions in 30 days</span>
          <span className={"gp-kpi-value" + (r.decisions.some((d) => d.plan.assessment!.state === "overdue" || d.plan.assessment!.state === "hold") ? " is-bad" : "")}>{r.decisionsSoon}</span>
          <span className="gp-kpi-sub">{r.decisions.length} open in all</span>
        </button>
        <button className="gp-kpi" onClick={() => document.getElementById("gp-raid")?.scrollIntoView({ behavior: "smooth" })}>
          <span className="gp-kpi-label">RAID alerts</span>
          <span className={"gp-kpi-value" + (t.raidAlerts ? " is-bad" : "")}>{t.raidAlerts}</span>
          <span className="gp-kpi-sub">{t.openRaid} open items</span>
        </button>
        <div className="gp-kpi">
          <span className="gp-kpi-label">Next opening</span>
          <span className="gp-kpi-value gp-kpi-text">{nextOpening ? fmtDay(nextOpening.date, true) : "—"}</span>
          <span className="gp-kpi-sub">{nextOpening ? `${shortName(nextOpening.programme.gallery.name)} · ${relDays(daysBetween(today, nextOpening.date))}` : "None scheduled"}</span>
        </div>
      </section>

      <section className="gp-panel gp-panel-flush">
        <div className="gp-tabletools">
          <h2>Galleries</h2>
          <span className="gp-spacer" />
          <TabList size="small" selectedValue={sort} onTabSelect={(_, d) => setSort(d.value as Sort)} aria-label="Sort galleries">
            <Tab value="health">Needs attention</Tab><Tab value="opening">Opening</Tab><Tab value="budget">Budget</Tab><Tab value="name">Name</Tab>
          </TabList>
        </div>
        <Table size="small" aria-label="Galleries" className="gp-table">
          <TableHeader><TableRow>
            <TableHeaderCell>Gallery</TableHeaderCell>
            <TableHeaderCell className="gp-col-m">Stage · next gate</TableHeaderCell>
            <TableHeaderCell className="gp-col-m">Opening</TableHeaderCell>
            <TableHeaderCell className="gp-col-l">Budget</TableHeaderCell>
            <TableHeaderCell className="gp-col-s">RAID</TableHeaderCell>
            <TableHeaderCell className="gp-col-s">Health</TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {galleries.map((g) => <GalleryRow key={g.programme.gallery.id} g={g} ctx={ctx} />)}
          </TableBody>
        </Table>
      </section>

      <section className="gp-panel gp-panel-flush">
        <div className="gp-tabletools"><h2>Projects</h2></div>
        <Table size="small" aria-label="Projects" className="gp-table">
          <TableHeader><TableRow>
            <TableHeaderCell>Project</TableHeaderCell>
            <TableHeaderCell className="gp-col-m">Gallery</TableHeaderCell>
            <TableHeaderCell className="gp-col-s gp-num">Budget</TableHeaderCell>
            <TableHeaderCell className="gp-col-s gp-num">Committed</TableHeaderCell>
            <TableHeaderCell className="gp-col-s gp-num">Remaining</TableHeaderCell>
            <TableHeaderCell className="gp-col-s">RAID</TableHeaderCell>
            <TableHeaderCell className="gp-col-l">Health</TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {[...r.projects].sort((a, b) => HEALTH_RANK[worst(a.schedule, a.budget.health)] - HEALTH_RANK[worst(b.schedule, b.budget.health)] || a.project.name.localeCompare(b.project.name)).map((v) => (
              <TableRow key={v.project.id} className="gp-row-link" tabIndex={0} onClick={() => ctx.go({ view: "project", id: v.project.id, tab: "overview" })}
                onKeyDown={(e) => { if (e.key === "Enter") ctx.go({ view: "project", id: v.project.id, tab: "overview" }); }}>
                <TableCell><span className="gp-cell-main">{v.project.name}</span></TableCell>
                <TableCell>{shortName(data.galleries.find((g) => g.id === v.project.galleryId)?.name ?? "")}</TableCell>
                <TableCell className="gp-num">{v.budget.budget ? money(v.budget.budget) : "—"}</TableCell>
                <TableCell className="gp-num">{money(v.budget.committed)}</TableCell>
                <TableCell className={"gp-num" + (v.budget.remaining < 0 ? " gp-cell-bad" : "")}>{v.budget.budget ? money(v.budget.remaining) : "—"}</TableCell>
                <TableCell>{v.counts.open}{v.counts.alerts > 0 && <span className="gp-pill is-bad gp-ml">{v.counts.alerts}</span>}</TableCell>
                <TableCell><span className="gp-pills"><HealthPill health={v.schedule} label="Sched" /><HealthPill health={v.budget.health} label="Budget" /></span></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>

      <div className="gp-cols">
        <section className="gp-panel gp-panel-flush" id="gp-approvals">
          <div className="gp-tabletools"><h2>Approvals</h2><span className="gp-count">{r.approvals.length}</span></div>
          {!r.approvals.length && <p className="gp-empty">Nothing awaiting approval.</p>}
          <ul className="gp-queue">
            {r.approvals.map(({ expense: e, project, gallery }) => {
              const st = stageOf(e);
              const acts = isAdmin ? approvalActions(e) : [];
              return (
                <li key={e.id}>
                  <div className="gp-queue-main">
                    <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                    <button className="gp-link-btn gp-cell-main" onClick={() => ctx.go({ view: "project", id: project.project.id, tab: "spending" })}>{e.name}</button>
                    <span className="gp-cell-sub">{project.project.name} · {shortName(gallery)} · {fmtDay(e.date, true)}</span>
                  </div>
                  <span className="gp-num gp-queue-amt">{money(e.amount ?? 0)}</span>
                  <span className="gp-queue-acts">
                    {acts.map((a) => (
                      <Button key={a.key} size="small" appearance={a.key === "approve" ? "primary" : "secondary"}
                        onClick={() => { const out = applyApproval(e, a, budgetOf(project.project.budget, project.expenses)); if (out.ok) ctx.apply(`${e.name}: ${a.label}`, out, "admin"); }}>
                        {a.key === "approve" ? (st === "director" ? "Approve" : a.label.replace("Approve, send to Director", "To Director")) : a.label}
                      </Button>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="gp-panel gp-panel-flush" id="gp-raid">
          <div className="gp-tabletools">
            <h2>RAID</h2>
            <span className="gp-spacer" />
            <TabList size="small" selectedValue={raidAll ? "all" : "alerts"} onTabSelect={(_, d) => setRaidAll(d.value === "all")} aria-label="RAID filter">
              <Tab value="alerts">Alerts ({t.raidAlerts})</Tab><Tab value="all">All open ({t.openRaid})</Tab>
            </TabList>
          </div>
          {!raid.length && <p className="gp-empty">No alerts.</p>}
          <ul className="gp-queue">
            {raid.map(({ item, project, gallery, alert }) => (
              <li key={item.id} className={alert ? "is-alert" : undefined}>
                <div className="gp-queue-main">
                  <span className={"gp-pill " + (item.priority === Priority.High ? "is-bad" : item.priority === Priority.Medium ? "is-warn" : "is-neutral")}>{RAID_TYPE_LABEL[item.type ?? 100000000]} · {PRIORITY_LABEL[item.priority ?? 0]}</span>
                  <button className="gp-link-btn gp-cell-main" onClick={() => ctx.go({ view: "project", id: project.project.id, tab: "raid" })}>{item.name}</button>
                  <span className="gp-cell-sub">{project.project.name} · {shortName(gallery)}{item.due ? ` · ${item.due < today ? relDays(daysBetween(today, item.due)) : "due " + fmtDay(item.due, true)}` : ""}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <footer className="gp-page-foot">{saveText(ctx.save)}</footer>
    </div>
  );
}

function GalleryRow({ g, ctx }: { g: GalleryRollup; ctx: Ctx }) {
  const p = g.programme;
  const cg = p.currentGate;
  const a = cg?.assessment;
  const o = p.opening;
  return (
    <TableRow className="gp-row-link" tabIndex={0} onClick={() => ctx.go({ view: "roadmap", select: { type: "gallery", id: p.gallery.id } })}
      onKeyDown={(e) => { if (e.key === "Enter") ctx.go({ view: "roadmap", select: { type: "gallery", id: p.gallery.id } }); }}>
      <TableCell>
        <span className="gp-cell-main">{p.gallery.name}</span>
        <span className="gp-cell-sub">{g.projects.length} project{g.projects.length === 1 ? "" : "s"}</span>
      </TableCell>
      <TableCell>
        {cg?.gate && a ? (
          <button className="gp-link-btn gp-gatecell" onClick={(e) => { e.stopPropagation(); ctx.go({ view: "roadmap", select: { type: "gate", id: cg.gate!.id } }); }}>
            <GateMark state={a.state} readiness={a.readiness} size={14} />
            <span><span className="gp-cell-main">{g.stage} · {cg.gate.label}</span>
              <span className={"gp-cell-sub is-" + a.state}>{GATE_STATE_LABEL[a.state]} · {fmtDay(cg.gateForecast ?? cg.gate.due, true)}{a.total ? ` · ${a.met + a.waived}/${a.total}` : ""}</span></span>
          </button>
        ) : <span className="gp-cell-sub">All gates passed</span>}
      </TableCell>
      <TableCell>
        {o ? (<>
          <span className={"gp-cell-main" + (o.atRisk ? " gp-cell-bad" : "")}>{fmtDay(o.date, true)}{p.gallery.closing ? "" : " · permanent"}</span>
          <span className={"gp-cell-sub" + (o.atRisk ? " gp-cell-bad" : "")}>{o.atRisk ? "At risk" : o.date <= ctx.today ? "Open now" : o.floatDays !== undefined && cg ? `${o.floatDays} working days float` : relDays(daysBetween(ctx.today, o.date))}</span>
        </>) : <span className="gp-cell-sub">—</span>}
      </TableCell>
      <TableCell>
        <BudgetMeter pctCommitted={g.budget.pctCommitted} pctInApproval={g.budget.pctInApproval} health={g.budget.health} />
        <span className="gp-cell-sub">{money(g.budget.committed)} of {money(g.budget.budget)}</span>
      </TableCell>
      <TableCell>{g.openRaid}{g.raidAlerts > 0 && <span className="gp-pill is-bad gp-ml">{g.raidAlerts}</span>}</TableCell>
      <TableCell><HealthPill health={g.health} /></TableCell>
    </TableRow>
  );
}

const worst = (a: string, b: string) => (HEALTH_RANK[a] <= HEALTH_RANK[b] ? a : b);

function sorter(s: Sort) {
  return (a: GalleryRollup, b: GalleryRollup) => {
    if (s === "name") return a.programme.gallery.name.localeCompare(b.programme.gallery.name);
    if (s === "opening") return (a.programme.gallery.opening ?? "9999").localeCompare(b.programme.gallery.opening ?? "9999");
    if (s === "budget") return b.budget.budget - a.budget.budget;
    return HEALTH_RANK[a.health] - HEALTH_RANK[b.health] || (a.programme.currentGate?.gate?.due ?? "9999").localeCompare(b.programme.currentGate?.gate?.due ?? "9999");
  };
}
