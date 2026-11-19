/* Pure logic behind the drill-down screens (project workspace, gate review, board) and the
 * hash router. No DOM here, so Node tests exercise exactly what the screens render. */

import { DAY, dt } from "./timelineMath.js";
import { PRIORITY } from "./choices.js";

const ST = { submitted: 100000000, review: 100000001, approved: 100000002, returned: 100000003 };
const RAID_CLOSED = 100000002;
const GATE_PASSED = 100000002;
const GATE_FAILED = 100000003;
/** Expenses above this amount need Director sign-off (approval step 3). */
export const DIRECTOR_THRESHOLD = 5000;

/* ---------------- routing ---------------- */

const TABS = new Set(["overview", "raid", "budget"]);

/**
 * "#/project/prj-408-install/budget" -> { screen: "project", id: "prj-408-install", tab: "budget" }.
 * Anything unrecognised falls back to the timeline, so stale links never strand the user.
 */
export function parseRoute(hash) {
  const parts = String(hash || "").replace(/^#\/?/, "").split("/").filter(Boolean).map(safeDecode);
  if (parts[0] === "board") return { screen: "board" };
  if (parts[0] === "project" && parts[1]) {
    return { screen: "project", id: parts[1], tab: TABS.has(parts[2]) ? parts[2] : "overview" };
  }
  if (parts[0] === "gate" && parts[1]) return { screen: "gate", id: parts[1] };
  return { screen: "timeline" };
}

export function formatRoute(route) {
  if (!route || route.screen === "timeline") return "#/";
  if (route.screen === "board") return "#/board";
  if (route.screen === "project") {
    const tab = route.tab && route.tab !== "overview" ? "/" + route.tab : "";
    return "#/project/" + encodeURIComponent(route.id) + tab;
  }
  if (route.screen === "gate") return "#/gate/" + encodeURIComponent(route.id);
  return "#/";
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

/* ---------------- formatting ---------------- */

/** Whole-dollar currency: 142000 -> "$142,000". */
export function money(n) {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US");
}

/** Days from todayMs to an ISO date (negative = past). */
export function daysUntil(iso, todayMs) {
  const t = dt(iso);
  return t === undefined ? undefined : Math.round((t - todayMs) / DAY);
}

/* ---------------- context ---------------- */

/** A project with its gallery, location and the gallery's gates (date order). */
export function projectContext(data, projectId) {
  const project = data.projects.find((p) => p.id === projectId);
  if (!project) return null;
  const gallery = data.galleries.find((g) => g.id === project.galleryId);
  const location = gallery ? data.locations.find((l) => l.id === gallery.locationId) : undefined;
  const gates = gatesOfProject(data, project.id);
  return { project, gallery, location, gates, gate: currentGate(gates) };
}

/** A gate with its project, gallery and site. */
export function gateContext(data, gateId) {
  const gate = data.gates.find((g) => g.id === gateId);
  if (!gate) return null;
  const project = data.projects.find((p) => p.id === gate.projectId);
  const gallery = project ? data.galleries.find((g) => g.id === project.galleryId) : undefined;
  const location = gallery ? data.locations.find((l) => l.id === gallery.locationId) : undefined;
  const projects = gallery ? data.projects.filter((p) => p.galleryId === gallery.id) : [];
  return { gate, project, gallery, location, projects };
}

export function gatesOfProject(data, projectId) {
  return data.gates.filter((g) => g.projectId === projectId).sort((a, b) => (dt(a.due) ?? 0) - (dt(b.due) ?? 0));
}

export function isDecided(gate) {
  return gate.status === GATE_PASSED || gate.status === GATE_FAILED;
}

/** The gate that matters now: the earliest undecided one, else the latest decided one. */
export function currentGate(gates) {
  return gates.find((g) => !isDecided(g)) ?? gates[gates.length - 1];
}

/* ---------------- RAID ---------------- */

export function raidOf(data, projectId) {
  return sortRaid(data.raidItems.filter((r) => r.projectId === projectId));
}

export function isOpenRaid(r) {
  return r.status !== RAID_CLOSED;
}

export function isOverdue(r, todayMs) {
  const d = daysUntil(r.due, todayMs);
  return isOpenRaid(r) && d !== undefined && d < 0;
}

/** Open before closed, then priority (High first), then soonest due. */
export function sortRaid(items) {
  const rank = (r) => PRIORITY[r.priority]?.rank ?? 3;
  return [...items].sort((a, b) =>
    Number(!isOpenRaid(a)) - Number(!isOpenRaid(b)) ||
    rank(a) - rank(b) ||
    (dt(a.due) ?? Infinity) - (dt(b.due) ?? Infinity) ||
    a.name.localeCompare(b.name));
}

export function raidCounts(items, todayMs) {
  const byType = {};
  for (const r of items) byType[r.type] = (byType[r.type] ?? 0) + 1;
  const open = items.filter(isOpenRaid);
  return {
    all: items.length,
    byType,
    open: open.length,
    openRisks: open.filter((r) => r.type === 100000000).length,
    openHigh: open.filter((r) => r.priority === 100000000).length,
    overdue: todayMs === undefined ? 0 : items.filter((r) => isOverdue(r, todayMs)).length
  };
}

/* ---------------- budget & approvals ---------------- */

export function expensesOf(data, projectId) {
  return data.expenses.filter((e) => e.projectId === projectId)
    .sort((a, b) => (dt(a.date) ?? 0) - (dt(b.date) ?? 0) || a.name.localeCompare(b.name));
}

export function linesOf(data, expenseId) {
  return data.expenseLines.filter((l) => l.expenseId === expenseId);
}

export function isAwaiting(e) {
  return e.status === ST.submitted || e.status === ST.review;
}

/**
 * Budget posture: approved draws down by approved spend (posted) and pending requests (committed).
 * Returned requests do not count against the budget.
 */
export function budgetOf(project, expenses) {
  const approved = project?.budget ?? 0;
  const sum = (pred) => expenses.filter(pred).reduce((s, e) => s + (e.amount ?? 0), 0);
  const spent = sum((e) => e.status === ST.approved);
  const pending = sum(isAwaiting);
  const remaining = approved - spent - pending;
  const pct = (v) => (approved > 0 ? Math.min(100, (v / approved) * 100) : 0);
  const pctSpent = pct(spent);
  return {
    approved, spent, pending, remaining,
    returned: sum((e) => e.status === ST.returned),
    pctSpent, pctPending: Math.min(100 - pctSpent, pct(pending)),
    overCommitted: remaining < 0
  };
}

/**
 * Where requests sit in the four-step approval process.
 * Step 1 Submitted · 2 Curator review · 3 Director approval · 4 Posted.
 * `current` is the earliest step with work waiting (0-2), or -1 when nothing is in flight.
 */
export function approvalPipeline(expenses) {
  const at = (pred) => {
    const list = expenses.filter(pred);
    return { count: list.length, amount: list.reduce((s, e) => s + (e.amount ?? 0), 0) };
  };
  const steps = [
    at((e) => e.status === ST.submitted),
    at((e) => e.status === ST.review && (e.step ?? 2) <= 2),
    at((e) => e.status === ST.review && (e.step ?? 2) >= 3),
    at((e) => e.status === ST.approved)
  ];
  const current = steps.findIndex((s, i) => i < 3 && s.count > 0);
  return { steps, current };
}

/** The approval step a request is waiting at, as a 0-based index into APPROVAL_STEPS (-1 = none). */
export function stepIndex(e) {
  if (e.status === ST.approved) return 3;
  if (e.status === ST.returned) return -1;
  if (e.status === ST.submitted) return 0;
  return (e.step ?? 2) >= 3 ? 2 : 1;
}

/* ---------------- gate review ---------------- */

const CRIT_STATES = new Set(["pass", "fail", "pending"]);

/**
 * Exit criteria memo -> checklist. Items are separated by " · "; a trailing "(pass, NPS 48)"
 * carries the state and evidence. Items without a state inherit one from the gate: passed
 * gates read as met, open gates as pending.
 */
export function parseCriteria(note, gateStatus) {
  if (!note) return [];
  const fallback = gateStatus === GATE_PASSED ? "pass" : "pending";
  return String(note).split(/\s+·\s+/).map((raw) => raw.trim()).filter(Boolean).map((raw) => {
    const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(raw);
    if (!m) return { text: raw, state: fallback, evidence: undefined };
    const [head, ...rest] = m[2].split(",").map((s) => s.trim());
    const key = head.toLowerCase();
    if (CRIT_STATES.has(key)) return { text: m[1], state: key, evidence: rest.join(", ") || undefined };
    return { text: m[1], state: fallback, evidence: m[2] };
  });
}

export function criteriaSummary(items) {
  const c = { pass: 0, fail: 0, pending: 0 };
  for (const it of items) c[it.state]++;
  return c;
}

/** Committee briefing: delivery, RAID and budget posture of every project in the gate's gallery. */
export function galleryBriefing(data, galleryId, todayMs) {
  const rows = data.projects.filter((p) => p.galleryId === galleryId).map((project) => {
    const raid = raidOf(data, project.id);
    return { project, raid: raidCounts(raid, todayMs), budget: budgetOf(project, expensesOf(data, project.id)) };
  });
  const totals = rows.reduce((t, r) => ({
    approved: t.approved + r.budget.approved,
    spent: t.spent + r.budget.spent,
    pending: t.pending + r.budget.pending,
    openRaid: t.openRaid + r.raid.open,
    openHigh: t.openHigh + r.raid.openHigh
  }), { approved: 0, spent: 0, pending: 0, openRaid: 0, openHigh: 0 });
  return { rows, totals };
}

/* ---------------- board ---------------- */

/** Board columns in lifecycle order; "Not started" and "Upcoming" share the first column. */
export const BOARD_COLUMNS = [
  { key: "upcoming", label: "Not started", statuses: [100000000, 100000004], cls: "upcoming" },
  { key: "inprogress", label: "In progress", statuses: [100000001], cls: "inprogress" },
  { key: "atrisk", label: "At risk", statuses: [100000002], cls: "atrisk" },
  { key: "complete", label: "Complete", statuses: [100000003], cls: "complete" }
];

/** Project cards grouped into board columns, soonest finish first, with their posture. */
export function boardColumns(data, todayMs, q = "") {
  const needle = q.trim().toLowerCase();
  const cards = data.projects.map((p) => {
    const ctx = projectContext(data, p.id);
    const raid = raidCounts(raidOf(data, p.id), todayMs);
    const budget = budgetOf(p, expensesOf(data, p.id));
    return { project: p, gallery: ctx.gallery, location: ctx.location, gate: ctx.gate, raid, budget };
  }).filter((c) => !needle || [c.project.name, c.gallery?.name, c.location?.name]
    .some((s) => (s ?? "").toLowerCase().includes(needle)));
  return BOARD_COLUMNS.map((col) => ({
    ...col,
    cards: cards.filter((c) => col.statuses.includes(c.project.status))
      .sort((a, b) => (dt(a.project.end) ?? 0) - (dt(b.project.end) ?? 0))
  }));
}

/** Portfolio-wide headline numbers for the board. */
export function portfolioTotals(data, todayMs) {
  let approved = 0, spent = 0, pending = 0, awaitingCount = 0;
  for (const p of data.projects) {
    const ex = expensesOf(data, p.id);
    const b = budgetOf(p, ex);
    approved += b.approved; spent += b.spent; pending += b.pending;
    awaitingCount += ex.filter(isAwaiting).length;
  }
  const raid = raidCounts(data.raidItems, todayMs);
  return {
    approved, spent, pending, awaitingCount,
    openRaid: raid.open, openHigh: raid.openHigh, overdueRaid: raid.overdue,
    gatesInReview: data.gates.filter((g) => g.status === 100000001).length
  };
}

/* ---------------- record actions (pure: return the patch the UI saves) ---------------- */

/** Checklist -> exit-criteria memo, the inverse of parseCriteria. */
export function serializeCriteria(items) {
  return items.filter((it) => it.text && it.text.trim()).map((it) => {
    const text = it.text.trim().replace(/\s+·\s+/g, " - ").replace(/[()]/g, "");
    const ev = it.evidence ? ", " + String(it.evidence).replace(/[()]/g, "").replace(/\s+·\s+/g, " - ") : "";
    return text + " (" + it.state + ev + ")";
  }).join(" · ");
}

/** Readiness suggested by the checklist: share of criteria met, rounded. */
export function criteriaReadiness(items) {
  return items.length ? Math.round((items.filter((i) => i.state === "pass").length / items.length) * 100) : undefined;
}

/** Gate decision -> gate patch. Approve / Conditional go pass the gate, Hold keeps it in review, Recycle fails it. */
export function decisionPatch(decision, { today, by } = {}) {
  const status = decision === 100000003 ? 100000003 : decision === 100000002 ? 100000001 : 100000002;
  return { decision, status, decisionDate: today, decisionBy: (by ?? "Exhibitions committee").slice(0, 200) };
}

/** Reopen a decided gate for review. */
export function reopenPatch() {
  return { decision: null, decisionDate: null, decisionBy: null, status: 100000001 };
}

/**
 * The approval actions available on an expense, each with the patch it saves.
 * Up to DIRECTOR_THRESHOLD the curator's approval posts it; above, it goes on to the Director.
 */
export function expenseActions(e) {
  const out = [];
  const big = (e.amount ?? 0) > DIRECTOR_THRESHOLD;
  if (e.status === ST.submitted || (e.status === ST.review && (e.step ?? 2) <= 2)) {
    out.push(big
      ? { key: "approve", label: "Approve, send to Director", patch: { status: ST.review, step: 3 } }
      : { key: "approve", label: "Approve and post", patch: { status: ST.approved, step: 4 } });
  } else if (e.status === ST.review) {
    out.push({ key: "approve", label: "Director approve and post", patch: { status: ST.approved, step: 4 } });
  }
  if (e.status === ST.submitted || e.status === ST.review) {
    out.push({ key: "return", label: "Return to requester", patch: { status: ST.returned, step: 0 } });
  }
  if (e.status === ST.returned) out.push({ key: "resubmit", label: "Resubmit", patch: { status: ST.submitted, step: 1 } });
  return out;
}

/** Total of an expense's line items, or undefined when it has none. */
export function linesTotal(lines) {
  return lines.length ? lines.reduce((s, l) => s + (Number(l.amount) || 0), 0) : undefined;
}
