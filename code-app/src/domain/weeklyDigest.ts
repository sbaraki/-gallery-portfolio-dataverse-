/** Weekly portfolio digest for the PM: summarizes active exhibitions, upcoming/overdue gates,
 *  flagged RAID items, and pending spending approvals into one Outlook-safe HTML email sent
 *  to the PM only, so the PM can review and forward it wider at their discretion. Pure. */
import type { Me } from "./access.ts";
import { BODY, CLASSIFICATION, recordDay } from "./approvalRecord.ts";
import { BRAND } from "./brand.ts";
import { Priority, RAID_TYPE_LABEL, RaidType } from "./choices.ts";
import { buildNonWorkingSet, daysBetween } from "./dates.ts";
import { isStale, SETTING, settingOf, waitingDays } from "./emailApproval.ts";
import { isFinished } from "./list.ts";
import { isAwaiting, isOverdueRaid, isRaidAlert, projectView, stageOf } from "./project.ts";
import {
  decisionsDue, gateName, indexPortfolio, openingGap, planProject, programmeHealth,
  type GateAssessment
} from "./stageGate.ts";
import type { ISODay, Portfolio, Setting, User } from "./types.ts";

const APP = "Exhibitions Roadmap";
const DEFAULT_LOOKAHEAD_DAYS = 21;
const BLUE = "#0F6CBD";
const GREY = "#5E5B57";
const LINE = "#E1DFDD";
const SURFACE = "#FAF9F8";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const cad = (n: number) =>
  Math.round(n).toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });

/** Build a direct deep link (query + hash, without forcing My Hub) when appUrl is configured. */
function deepLink(appUrl: string | undefined, params: Record<string, string>): string | undefined {
  const base = appUrl?.trim().replace(/\/+$/, "");
  if (!base) return undefined;
  const qs = new URLSearchParams(params).toString();
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}${qs}#/?${qs}`;
}

export interface DigestGate {
  gateId: string;
  gateName: string;
  projectId: string;
  projectName: string;
  phaseName: string;
  due?: ISODay;
  relLabel: string;
  overdue: boolean;
  state: GateAssessment["state"];
  readiness: string;
  url?: string;
}

export interface DigestProject {
  id: string;
  name: string;
  site?: string;
  gallery?: string;
  currentPhase?: string;
  opening?: ISODay;
  slipDays: number;
  health: "ok" | "watch" | "risk";
  healthLabel: string;
  budget?: number;
  committed: number;
  spent: number;
  openAlerts: number;
  url?: string;
}

export interface DigestRaid {
  id: string;
  name: string;
  typeLabel: string;
  projectId: string;
  projectName: string;
  due?: ISODay;
  overdue: boolean;
  highPriority: boolean;
  assignee?: string;
  waitingOnExternal?: boolean;
  url?: string;
}

export interface DigestSpend {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  amount: number;
  stage: "submitted" | "witheo";
  stageLabel: string;
  waitingDays?: number;
  stale: boolean;
  url?: string;
}

export interface WeeklyDigest {
  asOf: ISODay;
  scopeLabel?: string;
  summary: {
    activeProjects: number;
    needsAttention: number;
    gatesDueCount: number;
    flaggedRaidCount: number;
    pendingSpendCount: number;
    pendingSpendAmount: number;
    totalBudget: number;
    totalCommitted: number;
    totalSpent: number;
  };
  gates: DigestGate[];
  projects: DigestProject[];
  flaggedRaid: DigestRaid[];
  pendingSpend: DigestSpend[];
}

function gateRelLabel(due: ISODay | undefined, today: ISODay): { label: string; overdue: boolean; delta: number } {
  if (!due) return { label: "Unscheduled", overdue: false, delta: 9999 };
  const d = daysBetween(today, due);
  if (d < 0) return { label: `${-d}d late`, overdue: true, delta: d };
  if (d === 0) return { label: "Due today", overdue: false, delta: 0 };
  if (d === 1) return { label: "Tomorrow", overdue: false, delta: 1 };
  return { label: `In ${d}d`, overdue: false, delta: d };
}

/** Resolve the PM's own email address (signed-in directory entry first, falling back to spending.pmEmail). */
export function pmRecipient(settings: Setting[], me: Me, users: User[]): { email?: string; name?: string } {
  const byId = me.id ? users.find((u) => u.id === me.id) : undefined;
  const byName = !byId && me.name
    ? users.find((u) => u.name.trim().toLowerCase() === me.name!.trim().toLowerCase())
    : undefined;
  const pmSetting = settingOf(settings, SETTING.pmEmail);
  const bySetting = pmSetting
    ? users.find((u) => u.email?.trim().toLowerCase() === pmSetting.toLowerCase())
    : undefined;
  const email = byId?.email?.trim() || byName?.email?.trim() || pmSetting || undefined;
  const name = byId?.name || byName?.name || me.name || bySetting?.name || undefined;
  return { email, name };
}

/** Build the structured weekly portfolio summary from the current portfolio data. */
export function buildWeeklyDigest(
  data: Portfolio,
  opts: { today: ISODay; appUrl?: string; lookaheadDays?: number; scopeLabel?: string }
): WeeklyDigest {
  const { today, appUrl, scopeLabel } = opts;
  const lookahead = opts.lookaheadDays ?? DEFAULT_LOOKAHEAD_DAYS;
  const ix = indexPortfolio(data);
  const nonWorking = buildNonWorkingSet(data.keyDates);
  const activeProjects = data.projects.filter((p) => !isFinished(p));
  const activeIds = new Set(activeProjects.map((p) => p.id));
  const programmes = activeProjects.map((p) => planProject(p, ix, today, nonWorking));
  const projectById = new Map(activeProjects.map((p) => [p.id, p]));
  const galleryById = new Map(data.galleries.map((g) => [g.id, g]));
  const locationById = new Map(data.locations.map((l) => [l.id, l]));

  // 1) Active projects overview
  const projects: DigestProject[] = programmes
    .map((prog) => {
      const p = prog.project;
      const view = projectView(data, p, today, prog.end);
      const gal = p.galleryId ? galleryById.get(p.galleryId) : undefined;
      const loc = gal?.locationId ? locationById.get(gal.locationId) : undefined;
      const gap = openingGap(prog);
      const ph = programmeHealth(prog);
      const health: DigestProject["health"] =
        ph === "risk" || view.budget.health === "off" ? "risk"
        : ph === "watch" || view.budget.health === "risk" || view.counts.alerts > 0 ? "watch"
        : "ok";
      const healthLabel = health === "risk" ? "At risk" : health === "watch" ? "Watch" : "On track";
      const activePhase = prog.currentGate?.phase.name
        ?? prog.phases.find((pl) => pl.phase.end && pl.phase.end >= today)?.phase.name
        ?? prog.phases[prog.phases.length - 1]?.phase.name;
      return {
        id: p.id,
        name: p.name,
        site: loc?.name,
        gallery: gal?.name,
        currentPhase: activePhase,
        opening: p.opening,
        slipDays: Math.max(0, gap.days),
        health,
        healthLabel,
        budget: p.budget,
        committed: view.budget.committed,
        spent: view.budget.spent,
        openAlerts: view.counts.alerts,
        url: deepLink(appUrl, { project: p.id })
      };
    })
    .sort((a, b) => (a.opening ?? "9999-12-31").localeCompare(b.opening ?? "9999-12-31") || a.name.localeCompare(b.name));

  // 2) Upcoming, overdue, or failed gates
  const gates: DigestGate[] = decisionsDue(programmes)
    .filter(({ plan }) => {
      const a = plan.assessment;
      const due = plan.gate?.due;
      if (!a || !plan.gate) return false;
      if (a.state === "failed" || a.state === "overdue") return true;
      if (!due) return false;
      return daysBetween(today, due) <= lookahead;
    })
    .map(({ project, plan }) => {
      const g = plan.gate!;
      const a = plan.assessment!;
      const rel = gateRelLabel(g.due, today);
      const readiness = a.state === "failed"
        ? "Needs rework"
        : a.total > 0
          ? `${a.met + a.waived}/${a.total} met`
          : "Ready";
      return {
        gateId: g.id,
        gateName: gateName(g),
        projectId: project.id,
        projectName: project.name,
        phaseName: plan.phase.name,
        due: g.due,
        relLabel: rel.label,
        overdue: rel.overdue || a.state === "failed" || a.state === "overdue",
        state: a.state,
        readiness,
        url: deepLink(appUrl, { gate: g.id })
      };
    });

  // 3) Flagged RAID items (high priority or overdue on active projects)
  const flaggedRaid: DigestRaid[] = data.raidItems
    .filter((r) => activeIds.has(r.projectId) && isRaidAlert(r, today))
    .sort((a, b) => {
      const oa = isOverdueRaid(a, today) ? 0 : 1;
      const ob = isOverdueRaid(b, today) ? 0 : 1;
      return oa - ob || (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31") || a.name.localeCompare(b.name);
    })
    .map((r) => ({
      id: r.id,
      name: r.name,
      typeLabel: RAID_TYPE_LABEL[r.type ?? RaidType.Risk] ?? "Log item",
      projectId: r.projectId,
      projectName: projectById.get(r.projectId)?.name ?? "Project",
      due: r.due,
      overdue: isOverdueRaid(r, today),
      highPriority: r.priority === Priority.High,
      assignee: r.assignee?.trim() || undefined,
      waitingOnExternal: !!r.waitingOnExternal,
      url: deepLink(appUrl, { raid: r.id })
    }));

  // 4) Pending spending approvals (Submitted or With EO on active projects)
  const pendingSpend: DigestSpend[] = data.expenses
    .filter((e) => activeIds.has(e.projectId) && isAwaiting(e))
    .sort((a, b) => {
      const sa = stageOf(a) === "submitted" ? 0 : 1;
      const sb = stageOf(b) === "submitted" ? 0 : 1;
      return sa - sb
        || (a.sentToEoAt ?? a.submittedOn ?? "9999").localeCompare(b.sentToEoAt ?? b.submittedOn ?? "9999")
        || a.name.localeCompare(b.name);
    })
    .map((e) => {
      const st = stageOf(e) === "witheo" ? "witheo" : "submitted";
      const days = st === "witheo" ? waitingDays(e, today) : undefined;
      return {
        id: e.id,
        name: e.name,
        projectId: e.projectId,
        projectName: projectById.get(e.projectId)?.name ?? "Project",
        amount: e.amount ?? 0,
        stage: st,
        stageLabel: st === "submitted" ? "To triage" : "With EO",
        waitingDays: days,
        stale: st === "witheo" && isStale(e, today),
        url: deepLink(appUrl, { request: e.id })
      };
    });

  const totalBudget = projects.reduce((s, p) => s + (p.budget ?? 0), 0);
  const totalCommitted = projects.reduce((s, p) => s + p.committed, 0);
  const totalSpent = projects.reduce((s, p) => s + p.spent, 0);
  const pendingSpendAmount = pendingSpend.reduce((s, e) => s + e.amount, 0);

  return {
    asOf: today,
    scopeLabel,
    summary: {
      activeProjects: projects.length,
      needsAttention: projects.filter((p) => p.health !== "ok").length,
      gatesDueCount: gates.length,
      flaggedRaidCount: flaggedRaid.length,
      pendingSpendCount: pendingSpend.length,
      pendingSpendAmount,
      totalBudget,
      totalCommitted,
      totalSpent
    },
    gates,
    projects,
    flaggedRaid,
    pendingSpend
  };
}

export function digestSubject(d: WeeklyDigest, opts?: { dev?: boolean }): string {
  return `${opts?.dev ? "[DEV] " : ""}Weekly Portfolio Digest — ${recordDay(d.asOf)}`;
}

const linkOrText = (text: string, url?: string) =>
  url
    ? `<a href="${esc(url)}" style="color:${BLUE};text-decoration:none;font-weight:600">${esc(text)}</a>`
    : `<span style="font-weight:600;color:${BRAND.black}">${esc(text)}</span>`;

const pill = (text: string, fg: string, bg: string) =>
  `<span style="display:inline-block;padding:2px 7px;border-radius:10px;font-size:8.5pt;font-weight:600;color:${fg};background:${bg};white-space:nowrap">${esc(text)}</span>`;

const sectionHead = (title: string, count?: number) =>
  `<p style="margin:24px 0 8px;font-size:11pt;font-weight:700;color:${BRAND.black};border-bottom:1px solid ${LINE};padding-bottom:4px">`
  + esc(title)
  + (count !== undefined ? ` <span style="font-weight:400;color:${GREY};font-size:9.5pt">(${count})</span>` : "")
  + `</p>`;

const kpiCell = (label: string, value: string, sub: string, accent?: string) =>
  `<td style="width:25%;padding:10px 12px;background:${SURFACE};border:1px solid ${LINE};vertical-align:top">`
  + `<div style="font-size:8.5pt;color:${GREY};text-transform:uppercase;letter-spacing:0.3px">${esc(label)}</div>`
  + `<div style="font-size:15pt;font-weight:700;color:${accent ?? BRAND.black};margin:2px 0">${esc(value)}</div>`
  + `<div style="font-size:8.5pt;color:${GREY}">${esc(sub)}</div>`
  + `</td>`;

/** Outlook-safe, scannable HTML email for the weekly portfolio digest. */
export function digestHtml(d: WeeklyDigest, opts?: { note?: string; appUrl?: string; dev?: boolean }): string {
  const s = d.summary;
  const baseUrl = opts?.appUrl?.trim().replace(/\/+$/, "");
  const note = opts?.note?.trim();

  const noteBlock = note
    ? `<div style="margin:16px 0 0;padding:12px 14px;background:${SURFACE};border-left:3px solid ${BRAND.indigo};font-size:10.5pt;line-height:1.45">`
      + esc(note).replace(/\r?\n/g, "<br>")
      + `</div>`
    : "";

  const kpiStrip = `<table role="presentation" cellpadding="0" cellspacing="6" style="width:100%;border-collapse:separate;margin:16px -6px 0">`
    + `<tr>`
    + kpiCell("Active", String(s.activeProjects), s.needsAttention ? `${s.needsAttention} need attention` : "All on track", s.needsAttention ? "#B45309" : BRAND.black)
    + kpiCell("Gates due", String(s.gatesDueCount), s.gatesDueCount ? "Decisions upcoming" : "None in 3 wks", d.gates.some((g) => g.overdue) ? BRAND.red : BRAND.black)
    + kpiCell("Flagged log", String(s.flaggedRaidCount), s.flaggedRaidCount ? "High / overdue" : "None flagged", s.flaggedRaidCount ? BRAND.red : BRAND.black)
    + kpiCell("Approvals", String(s.pendingSpendCount), s.pendingSpendCount ? cad(s.pendingSpendAmount) : "None waiting", s.pendingSpendCount ? BLUE : BRAND.black)
    + `</tr></table>`;

  const gatesSection = d.gates.length > 0
    ? sectionHead("Upcoming & overdue gates", d.gates.length)
      + `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:9.5pt">`
      + `<thead><tr style="text-align:left;color:${GREY};font-size:8.5pt;border-bottom:1px solid ${LINE}">`
      + `<th style="padding:6px 8px 6px 0;font-weight:600">Gate</th>`
      + `<th style="padding:6px 8px;font-weight:600">Exhibition</th>`
      + `<th style="padding:6px 8px;font-weight:600">Due</th>`
      + `<th style="padding:6px 0 6px 8px;font-weight:600;text-align:right">Readiness</th>`
      + `</tr></thead><tbody>`
      + d.gates.map((g) =>
        `<tr style="border-bottom:1px solid #F0EEEC">`
        + `<td style="padding:7px 8px 7px 0;vertical-align:top">${linkOrText(g.gateName, g.url)}</td>`
        + `<td style="padding:7px 8px;vertical-align:top;color:${GREY}">${esc(g.projectName)}</td>`
        + `<td style="padding:7px 8px;vertical-align:top;white-space:nowrap">`
        + (g.due ? `${esc(recordDay(g.due))} ` : "")
        + `<span style="color:${g.overdue ? BRAND.red : GREY};${g.overdue ? "font-weight:600;" : ""}">(${esc(g.relLabel)})</span>`
        + `</td>`
        + `<td style="padding:7px 0 7px 8px;vertical-align:top;text-align:right;white-space:nowrap">`
        + pill(g.readiness, g.state === "failed" ? BRAND.red : GREY, g.state === "failed" ? "#FDE7E9" : "#F3F2F1")
        + `</td></tr>`
      ).join("")
      + `</tbody></table>`
    : "";

  const projectsSection = sectionHead("Active exhibitions", d.projects.length)
    + (d.projects.length === 0
      ? `<p style="margin:6px 0;color:${GREY};font-size:9.5pt">No active exhibitions in this view.</p>`
      : `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:9.5pt">`
        + `<thead><tr style="text-align:left;color:${GREY};font-size:8.5pt;border-bottom:1px solid ${LINE}">`
        + `<th style="padding:6px 8px 6px 0;font-weight:600">Exhibition</th>`
        + `<th style="padding:6px 8px;font-weight:600">Stage</th>`
        + `<th style="padding:6px 8px;font-weight:600">Opening</th>`
        + `<th style="padding:6px 8px;font-weight:600;text-align:right">Budget</th>`
        + `<th style="padding:6px 0 6px 8px;font-weight:600;text-align:right">Status</th>`
        + `</tr></thead><tbody>`
        + d.projects.map((p) => {
          const where = [p.site, p.gallery].filter(Boolean).join(" · ");
          const healthColors = p.health === "risk"
            ? { fg: BRAND.red, bg: "#FDE7E9" }
            : p.health === "watch"
              ? { fg: "#9A6700", bg: "#FFF8E1" }
              : { fg: "#107C10", bg: "#E6F4EA" };
          const budgetText = p.budget ? `${cad(p.committed)} / ${cad(p.budget)}` : p.committed ? cad(p.committed) : "—";
          return `<tr style="border-bottom:1px solid #F0EEEC">`
            + `<td style="padding:7px 8px 7px 0;vertical-align:top">${linkOrText(p.name, p.url)}`
            + (where ? `<div style="font-size:8.5pt;color:${GREY};margin-top:2px">${esc(where)}</div>` : "")
            + `</td>`
            + `<td style="padding:7px 8px;vertical-align:top;color:${GREY}">${esc(p.currentPhase ?? "—")}</td>`
            + `<td style="padding:7px 8px;vertical-align:top;white-space:nowrap">`
            + (p.opening ? esc(recordDay(p.opening)) : "—")
            + (p.slipDays > 0 ? `<div style="font-size:8.5pt;color:${BRAND.red};font-weight:600">+${p.slipDays}d slip</div>` : "")
            + `</td>`
            + `<td style="padding:7px 8px;vertical-align:top;text-align:right;white-space:nowrap;color:${GREY}">${esc(budgetText)}</td>`
            + `<td style="padding:7px 0 7px 8px;vertical-align:top;text-align:right;white-space:nowrap">${pill(p.healthLabel, healthColors.fg, healthColors.bg)}</td>`
            + `</tr>`;
        }).join("")
        + `</tbody></table>`
        + (s.totalBudget > 0
          ? `<p style="margin:8px 0 0;font-size:9pt;color:${GREY};text-align:right">Portfolio budget: <b style="color:${BRAND.black}">${esc(cad(s.totalCommitted))}</b> committed (${esc(cad(s.totalSpent))} spent) of <b style="color:${BRAND.black}">${esc(cad(s.totalBudget))}</b></p>`
          : ""));

  const raidSection = d.flaggedRaid.length > 0
    ? sectionHead("Flagged risks & issues", d.flaggedRaid.length)
      + `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:9.5pt">`
      + d.flaggedRaid.map((r) => {
        const meta = [r.typeLabel, r.projectName, r.assignee, r.waitingOnExternal ? "Waiting on external" : undefined]
          .filter((x): x is string => !!x).map(esc).join(" · ");
        const duePart = r.due
          ? `<span style="color:${r.overdue ? BRAND.red : GREY};${r.overdue ? "font-weight:600;" : ""}white-space:nowrap">${esc(recordDay(r.due))}${r.overdue ? " (late)" : ""}</span>`
          : r.highPriority
            ? pill("High", BRAND.red, "#FDE7E9")
            : "";
        return `<tr style="border-bottom:1px solid #F0EEEC">`
          + `<td style="padding:7px 8px 7px 0;vertical-align:top">${linkOrText(r.name, r.url)}`
          + `<div style="font-size:8.5pt;color:${GREY};margin-top:2px">${meta}</div></td>`
          + `<td style="padding:7px 0 7px 8px;vertical-align:top;text-align:right">${duePart}</td>`
          + `</tr>`;
      }).join("")
      + `</table>`
    : "";

  const spendSection = d.pendingSpend.length > 0
    ? sectionHead("Spending approvals waiting", d.pendingSpend.length)
      + `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:9.5pt">`
      + d.pendingSpend.map((e) => {
        const wait = e.stage === "witheo" && e.waitingDays !== undefined
          ? ` · ${e.waitingDays === 0 ? "sent today" : `${e.waitingDays}d waiting`}`
          : "";
        const badge = e.stage === "submitted"
          ? pill("To triage", BLUE, "#EBF3FC")
          : pill(`With EO${wait}`, e.stale ? BRAND.red : "#9A6700", e.stale ? "#FDE7E9" : "#FFF8E1");
        return `<tr style="border-bottom:1px solid #F0EEEC">`
          + `<td style="padding:7px 8px 7px 0;vertical-align:top">${linkOrText(e.name, e.url)}`
          + `<div style="font-size:8.5pt;color:${GREY};margin-top:2px">${esc(e.projectName)}</div></td>`
          + `<td style="padding:7px 8px;vertical-align:top;text-align:right;white-space:nowrap;font-weight:600">${esc(cad(e.amount))}</td>`
          + `<td style="padding:7px 0 7px 8px;vertical-align:top;text-align:right;white-space:nowrap">${badge}</td>`
          + `</tr>`;
      }).join("")
      + `</table>`
    : "";

  const openBtn = baseUrl
    ? `<p style="margin:24px 0 0"><a href="${esc(baseUrl)}" style="display:inline-block;background:${BLUE};color:#fff;text-decoration:none;font-weight:600;padding:8px 18px;border-radius:4px;font-size:10pt">Open ${APP}</a></p>`
    : "";

  const subLine = [recordDay(d.asOf), d.scopeLabel].filter((x): x is string => !!x).map(esc).join(" · ");

  return `<div style="${BODY};max-width:640px;margin:0 auto">`
    + `<div style="border-top:3px solid ${BRAND.red};padding-top:14px">`
    + `<p style="margin:0;font-size:14pt;font-weight:700;color:${BRAND.black}">Weekly Portfolio Digest</p>`
    + `<p style="margin:3px 0 0;font-size:9.5pt;color:${GREY}">${subLine}</p>`
    + `</div>`
    + noteBlock
    + kpiStrip
    + gatesSection
    + projectsSection
    + raidSection
    + spendSection
    + openBtn
    + `<hr style="border:none;border-top:1px solid ${LINE};margin:24px 0 0">`
    + `<p style="margin:8px 0 0;color:#666;font-size:8.5pt">Classification: ${esc(CLASSIFICATION)} · ${APP}</p>`
    + `</div>`;
}
