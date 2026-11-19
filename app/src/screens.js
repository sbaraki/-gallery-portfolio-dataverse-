/* Drill-down screens: Board, Project workspace (overview · RAID log · budget & spend) and Gate
 * review. DOM only — every number comes from src/workspace.js, which the tests cover.
 * Read-only like the timeline: records are edited in the model-driven app. */

import { fmtFull } from "./timelineMath.js";
import {
  APPROVAL_STEPS, BUDGET_LINE, EXPENSE_STATUS, PRIORITY, RAID_STATUS, RAID_TYPE,
  gateDecisionLabel, gateStatus, recordStatus
} from "./choices.js";
import { galleryCode, relDays } from "./view.js";
import {
  DIRECTOR_THRESHOLD, approvalPipeline, boardColumns, budgetOf, criteriaSummary, daysUntil,
  expensesOf, formatRoute, galleryBriefing, gateContext, isDecided, isOverdue, linesOf, money,
  parseCriteria, portfolioTotals, projectContext, raidCounts, raidOf, stepIndex
} from "./workspace.js";

const GATE_CLS = { 100000000: "upcoming", 100000001: "inprogress", 100000002: "complete", 100000003: "atrisk" };

const DECISION_OPTIONS = [
  [100000000, "Approve", "Exit criteria met. Proceed as planned."],
  [100000001, "Conditional go", "Proceed with named conditions and a follow-up check."],
  [100000002, "Hold", "Stay in the current stage. Re-review within 30 days."],
  [100000003, "Recycle", "Return to a prior stage with a revised plan."]
];

/**
 * @param {{ h: Function, state: object, todayMs: () => number, setRaidFilter: (v?: number) => void,
 *   setBoardQuery: (q: string) => void }} ctx
 */
export function createScreens(ctx) {
  const { h, state } = ctx;

  const link = (route, props, ...kids) => h("a", { href: formatRoute(route), ...props }, ...kids);
  const pill = (value) => {
    const st = recordStatus(value);
    return st ? h("span", { class: "gt-pill " + st.cls, text: st.label }) : null;
  };
  const tag = (meta, extra = "") => meta ? h("span", { class: "gt-tag " + meta.cls + extra, text: meta.label }) : null;
  const kpi = (label, value, sub, cls = "") =>
    h("div", { class: "gt-card gt-kpi " + cls },
      h("div", { class: "gt-kpi-l", text: label }),
      h("div", { class: "gt-kpi-v", text: value }),
      sub ? h("div", { class: "gt-kpi-s", text: sub }) : null);
  const section = (title, note, ...kids) =>
    h("section", { class: "gt-sect" },
      h("div", { class: "gt-sect-h" }, h("h2", { text: title }), note ? h("span", { class: "gt-note", text: note }) : null),
      ...kids);
  const fact = (k, v) => h("div", { class: "gt-fact" }, h("dt", { text: k }), h("dd", {}, v));
  const meter = (pct, label, cls = "") => h("div", {
    class: "gt-progress " + cls, role: "progressbar", "aria-label": label,
    "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(pct))
  }, h("span", { style: { width: pct + "%" } }));
  const budgetMeter = (b, label) => h("div", {
    class: "gt-budgetbar", role: "img",
    "aria-label": label + ": " + money(b.spent) + " spent, " + money(b.pending) + " awaiting approval, " +
      money(b.approved) + " approved"
  },
    h("span", { class: "spent", style: { width: b.pctSpent + "%" } }),
    h("span", { class: "pending", style: { width: b.pctPending + "%" } }));
  const back = () => link({ screen: state.lastTop ?? "timeline" }, { class: "gt-back", "data-key": "back" },
    h("span", { class: "gt-back-icon", "aria-hidden": "true" }),
    h("span", { text: state.lastTop === "board" ? "Board" : "Timeline" }));
  const crumbs = (...parts) => h("nav", { class: "gt-crumbs", "aria-label": "Breadcrumb" },
    h("ol", {}, parts.filter(Boolean).map((p, i, arr) =>
      h("li", { "aria-current": i === arr.length - 1 ? "page" : undefined }, p))));
  const pageTitle = (text) => h("h1", { class: "gt-page-title", tabindex: "-1", text });
  const notFound = (what) => h("div", { class: "gt-page" },
    h("div", { class: "gt-page-head" }, back()),
    h("div", { class: "gt-empty", role: "alert" },
      h("div", { class: "gt-empty-title", text: what + " not found" }),
      h("p", { class: "gt-empty-body", text: "The link may be out of date, or the record isn't in this portfolio." }),
      link({ screen: "timeline" }, { class: "gt-btn", text: "Back to the timeline" })));
  const due = (iso, open = true) => {
    const d = daysUntil(iso, ctx.todayMs());
    if (d === undefined) return "—";
    return fmtFull(iso) + (open ? " · " + relDays(d) : "");
  };

  /* ================= Board ================= */

  function board() {
    const today = ctx.todayMs();
    const t = portfolioTotals(state.data, today);
    const cols = boardColumns(state.data, today, state.boardQ ?? "");
    const shown = cols.reduce((s, c) => s + c.cards.length, 0);
    return h("div", { class: "gt-page gt-boardpage" },
      h("div", { class: "gt-page-head" },
        h("div", { class: "gt-hero" },
          h("div", {}, pageTitle("Portfolio board"),
            h("p", { class: "gt-page-sub", text: "Delivery projects by status · open a card for its RAID log and budget" })),
          h("input", {
            class: "gt-search", type: "search", "data-key": "board-q", placeholder: "Filter projects",
            "aria-label": "Filter projects by name, gallery or location", value: state.boardQ ?? "",
            oninput: (e) => ctx.setBoardQuery(e.target.value)
          })
        ),
        h("div", { class: "gt-kpis" },
          kpi("Approved budget", money(t.approved), state.data.projects.length + " projects"),
          kpi("Spent to date", money(t.spent), t.approved ? Math.round(t.spent / t.approved * 100) + "% of approved" : ""),
          kpi("Awaiting approval", money(t.pending), t.awaitingCount + " requests in flight", t.awaitingCount ? "warn" : ""),
          kpi("Open RAID items", String(t.openRaid),
            t.openHigh + " high priority" + (t.overdueRaid ? " · " + t.overdueRaid + " overdue" : ""), t.overdueRaid ? "bad" : ""),
          kpi("Gates in review", String(t.gatesInReview), "Awaiting a committee decision")
        )
      ),
      shown === 0
        ? h("div", { class: "gt-empty" },
            h("div", { class: "gt-empty-title", text: "No projects match" }),
            h("button", { class: "gt-btn", "data-key": "board-clear", onclick: () => ctx.setBoardQuery(""), text: "Clear filter" }))
        : h("div", { class: "gt-board" },
            cols.map((c) => h("section", { class: "gt-col " + c.cls, "aria-label": c.label + ", " + c.cards.length + " projects" },
              h("h2", { class: "gt-col-h" },
                h("span", { class: "gt-dot", "aria-hidden": "true" }),
                h("span", { text: c.label }),
                h("span", { class: "gt-count", text: String(c.cards.length) })),
              c.cards.length
                ? h("ul", { class: "gt-cards" }, c.cards.map((card) => h("li", {}, boardCard(card))))
                : h("p", { class: "gt-col-empty", text: "None" })
            ))
          )
    );
  }

  function boardCard({ project: p, gallery, location, gate, raid, budget }) {
    const gs = gate ? gateStatus(gate.status) : undefined;
    return link({ screen: "project", id: p.id }, {
      class: "gt-pcard", "data-key": "card-" + p.id,
      "aria-label": p.name + ", " + (gallery ? gallery.name : "") + ", " + (recordStatus(p.status)?.label ?? "") +
        ", " + (p.progress ?? 0) + " percent complete, finishes " + (p.end ? fmtFull(p.end) : "unknown")
    },
      h("div", { class: "gt-pcard-top" },
        h("span", { class: "gt-pcard-loc" },
          h("span", { class: "gt-locdot", "aria-hidden": "true", style: { background: location?.color ?? "var(--fg3)" } }),
          h("span", { text: (location?.code ?? "") + " · " + galleryCode(gallery) })),
        h("span", { class: "gt-pcard-when", text: p.end ? "Ends " + fmtFull(p.end) : "" })),
      h("div", { class: "gt-pcard-name", text: p.name }),
      h("div", { class: "gt-progress-row" },
        meter(p.progress ?? 0, "Progress"),
        h("span", { class: "gt-progress-val", text: (p.progress ?? 0) + "%" })),
      h("div", { class: "gt-pcard-meta" },
        raid.open ? h("span", { class: "gt-mini" + (raid.overdue || raid.openHigh ? " bad" : "") },
          String(raid.open) + " open RAID" + (raid.overdue ? " · " + raid.overdue + " overdue" : "")) : null,
        budget.pending ? h("span", { class: "gt-mini warn", text: money(budget.pending) + " awaiting" }) : null,
        budget.approved ? h("span", { class: "gt-mini", text: Math.round(budget.pctSpent) + "% of " + money(budget.approved) + " spent" }) : null,
        gate && !isDecided(gate) ? h("span", { class: "gt-mini gate " + (GATE_CLS[gate.status] ?? ""), text: (gate.label ?? "Gate") + " " + (gs ? gs.label.toLowerCase() : "") }) : null
      )
    );
  }

  /* ================= Project workspace ================= */

  function project(route) {
    const c = projectContext(state.data, route.id);
    if (!c) return notFound("Project");
    const { project: p, gallery, location, gate } = c;
    const raid = raidOf(state.data, p.id);
    const exps = expensesOf(state.data, p.id);
    const b = budgetOf(p, exps);
    const counts = raidCounts(raid, ctx.todayMs());
    const tab = route.tab ?? "overview";
    const tabs = [["overview", "Overview"], ["raid", "RAID log", counts.open], ["budget", "Budget & spend", exps.length]];
    return h("div", { class: "gt-page" },
      h("div", { class: "gt-page-head" },
        h("div", { class: "gt-topline" }, back(),
          crumbs(location?.name, gallery?.name, p.name)),
        h("div", { class: "gt-hero" },
          h("div", { class: "gt-hero-main" },
            pageTitle(p.name),
            h("p", { class: "gt-page-sub" },
              "Project · " + (p.start && p.end ? fmtFull(p.start) + " to " + fmtFull(p.end) : "dates not set") +
              " · " + (p.progress ?? 0) + "% complete")),
          h("div", { class: "gt-hero-side" }, pill(p.status))
        ),
        h("nav", { class: "gt-tabs", "aria-label": "Project sections" },
          tabs.map(([k, label, n]) => link({ screen: "project", id: p.id, tab: k }, {
            class: "gt-tab" + (tab === k ? " active" : ""), "data-key": "tab-" + k,
            "aria-current": tab === k ? "page" : undefined
          }, h("span", { text: label }), n !== undefined ? h("span", { class: "gt-count", text: String(n) }) : null)))
      ),
      h("div", { class: "gt-page-body" },
        tab === "raid" ? raidTab(raid, counts)
          : tab === "budget" ? budgetTab(p, exps, b)
            : overviewTab(c, raid, exps, b, counts))
    );
  }

  function overviewTab({ project: p, gallery, location, gate }, raid, exps, b, counts) {
    const today = ctx.todayMs();
    const attention = [
      ...raid.filter((r) => isOverdue(r, today)).map((r) => ({ r, why: "Overdue" })),
      ...raid.filter((r) => !isOverdue(r, today) && r.status !== 100000002 && r.priority === 100000000).map((r) => ({ r, why: "High priority" }))
    ];
    const awaiting = exps.filter((e) => e.status === 100000000 || e.status === 100000001);
    const baseline = p.baselineEnd ? fmtFull(p.baselineEnd) : undefined;
    return h("div", { class: "gt-stack" },
      h("div", { class: "gt-kpis" },
        kpi("Approved budget", money(b.approved), gallery ? "Gallery programme · " + galleryCode(gallery) : ""),
        kpi("Spent to date", money(b.spent), b.approved ? Math.round(b.pctSpent) + "% of approved" : ""),
        kpi("Awaiting approval", money(b.pending), awaiting.length + " requests in flight", awaiting.length ? "warn" : ""),
        kpi("Open RAID items", String(counts.open), counts.openRisks + " open risks" + (counts.overdue ? " · " + counts.overdue + " overdue" : ""), counts.overdue ? "bad" : "")
      ),
      h("div", { class: "gt-card" },
        h("div", { class: "gt-progress-row big" },
          meter(p.progress ?? 0, "Project progress"),
          h("span", { class: "gt-progress-val", text: (p.progress ?? 0) + "%" })),
        h("dl", { class: "gt-facts" },
          fact("Location", location?.name ?? "—"),
          fact("Gallery", gallery?.name ?? "—"),
          fact("Start", p.start ? fmtFull(p.start) : "—"),
          fact("Finish", p.end ? fmtFull(p.end) : "—"),
          baseline ? fact("Baseline finish", baseline) : null,
          fact("Gallery gate", gate
            ? link({ screen: "gate", id: gate.id }, { class: "gt-link", "data-key": "gate-link" },
                (gate.label ? gate.label + " · " : "") + gate.name + " · " + fmtFull(gate.due))
            : "None")
        )
      ),
      section("Needs attention", attention.length + awaiting.length ? undefined : "Nothing flagged",
        attention.length + awaiting.length
          ? h("ul", { class: "gt-attn" },
              attention.map(({ r, why }) => h("li", {},
                link({ screen: "project", id: p.id, tab: "raid" }, { class: "gt-attn-item" },
                  tag(RAID_TYPE[r.type]),
                  h("span", { class: "gt-attn-text", text: r.name }),
                  h("span", { class: "gt-attn-why" + (why === "Overdue" ? " bad" : ""), text: why === "Overdue" ? relDays(daysUntil(r.due, today)) : why })))),
              awaiting.map((e) => h("li", {},
                link({ screen: "project", id: p.id, tab: "budget" }, { class: "gt-attn-item" },
                  tag(EXPENSE_STATUS[e.status]),
                  h("span", { class: "gt-attn-text", text: e.name + " · " + money(e.amount) }),
                  h("span", { class: "gt-attn-why", text: stepIndex(e) >= 0 ? APPROVAL_STEPS[stepIndex(e)] : "" })))))
          : h("p", { class: "gt-muted", text: "No overdue or high-priority RAID items and no expenses waiting for approval." })
      )
    );
  }

  function raidTab(raid, counts) {
    const F = state.raidFilter;
    const rows = F === undefined ? raid : raid.filter((r) => r.type === F);
    const today = ctx.todayMs();
    const chip = (value, label, n) => h("button", {
      class: "gt-chipbtn" + (F === value ? " active" : ""), "data-key": "raidf-" + (value ?? "all"),
      "aria-pressed": F === value ? "true" : "false", onclick: () => ctx.setRaidFilter(value)
    }, h("span", { class: "gt-chiplabel", text: label }), h("span", { class: "gt-count", text: String(n) }));
    return h("div", { class: "gt-stack" },
      h("div", { class: "gt-chips gt-wrapchips", role: "group", "aria-label": "Filter RAID by type" },
        chip(undefined, "All", counts.all),
        Object.entries(RAID_TYPE).map(([v, m]) => chip(Number(v), m.plural, counts.byType[v] ?? 0))),
      raid.length === 0
        ? h("div", { class: "gt-card gt-muted", text: "No RAID items are logged for this project yet." })
        : rows.length === 0
          ? h("div", { class: "gt-card gt-muted", text: "No items of this type." })
          : h("div", { class: "gt-tablewrap" },
              h("table", { class: "gt-table gt-raid" },
                h("thead", {}, h("tr", {},
                  h("th", { scope: "col", text: "Type" }), h("th", { scope: "col", text: "Item" }),
                  h("th", { scope: "col", text: "Priority" }), h("th", { scope: "col", text: "Due" }),
                  h("th", { scope: "col", text: "Status" }))),
                h("tbody", {}, rows.map((r) => {
                  const over = isOverdue(r, today);
                  const pr = PRIORITY[r.priority];
                  return h("tr", { class: r.status === 100000002 ? "closed" : "" },
                    h("td", { "data-label": "Type" }, tag(RAID_TYPE[r.type])),
                    h("td", { class: "gt-cell-main" },
                      h("div", { text: r.name }),
                      r.details ? h("div", { class: "gt-cell-sub", text: r.details }) : null),
                    h("td", { "data-label": "Priority" }, pr ? h("span", { class: "gt-prio " + pr.cls, text: pr.label }) : "—"),
                    h("td", { "data-label": "Due", class: over ? "bad" : "" },
                      r.due ? fmtFull(r.due) : "—",
                      over ? h("div", { class: "gt-cell-sub bad", text: relDays(daysUntil(r.due, today)) }) : null),
                    h("td", { "data-label": "Status" }, tag(RAID_STATUS[r.status])));
                }))
              )),
      h("p", { class: "gt-readonly", text: "Read-only view. Add or close RAID items on the project in the Gallery Portfolio model-driven app." })
    );
  }

  function budgetTab(p, exps, b) {
    const pipe = approvalPipeline(exps);
    const live = exps.filter((e) => e.status !== 100000003);
    const total = live.reduce((s, e) => s + (e.amount ?? 0), 0);
    return h("div", { class: "gt-stack" },
      h("div", { class: "gt-kpis" },
        kpi("Approved", money(b.approved), "Signed off with the gallery gate"),
        kpi("Spent to date", money(b.spent), pipe.steps[3].count + " expenses posted"),
        kpi("Awaiting approval", money(b.pending), (pipe.steps[0].count + pipe.steps[1].count + pipe.steps[2].count) + " requests in the process", b.pending ? "warn" : ""),
        kpi("Remaining", money(b.remaining), b.overCommitted ? "Over-committed against budget" : "Available to commit", b.overCommitted ? "bad" : "ok")
      ),
      section("Budget", "Every expense is approved before it posts",
        h("div", { class: "gt-card" },
          budgetMeter(b, "Budget use"),
          h("ul", { class: "gt-budgetkey" },
            h("li", {}, h("i", { class: "spent" }), "Spent " + money(b.spent)),
            h("li", {}, h("i", { class: "pending" }), "Awaiting approval " + money(b.pending)),
            h("li", {}, h("i", {}), "Remaining " + money(b.remaining))))),
      section("Spending approval process", "Up to " + money(DIRECTOR_THRESHOLD) + ": curator approves · above: Director sign-off",
        h("ol", { class: "gt-card gt-steps" },
          APPROVAL_STEPS.map((label, i) => {
            const s = pipe.steps[i];
            const cls = !s.count ? "" : i < 3 ? "cur" : "done";
            return h("li", { class: "gt-step " + cls, "aria-current": pipe.current === i ? "step" : undefined },
              h("span", { class: "gt-step-n", "aria-hidden": "true", text: String(i + 1) }),
              h("span", { class: "gt-step-l", text: label }),
              h("span", { class: "gt-step-c", text: s.count + (i === 3 ? " posted" : " waiting") + (s.count ? " · " + money(s.amount) : "") }));
          }))),
      section("Expenses against approved budget", exps.length + " requests",
        exps.length === 0
          ? h("div", { class: "gt-card gt-muted", text: "No expenses have been requested against this project yet." })
          : h("div", { class: "gt-card gt-ledger" },
              h("div", { class: "gt-ledger-head", "aria-hidden": "true" },
                h("span", { text: "Date" }), h("span", { text: "Expense" }), h("span", { class: "amt", text: "Amount" }), h("span", { text: "Status" })),
              h("ul", {}, exps.map((e) => ledgerRow(e))),
              h("div", { class: "gt-ledger-total" },
                h("span", { text: "Total against budget (excluding returned)" }),
                h("b", { class: "amt", text: money(total) })))),
      h("p", { class: "gt-readonly", text: "Read-only view. Expense requests and approvals run in the model-driven app and its approval flow." })
    );
  }

  function ledgerRow(e) {
    const lines = linesOf(state.data, e.id);
    const st = EXPENSE_STATUS[e.status];
    const si = stepIndex(e);
    const cells = () => [
      h("span", { class: "gt-ledger-date", text: e.date ? fmtFull(e.date) : "—" }),
      h("span", { class: "gt-ledger-name" },
        h("b", { text: e.name }),
        h("span", { class: "gt-cell-sub", text: [e.vendor, BUDGET_LINE[e.budgetLine]].filter(Boolean).join(" · ") })),
      h("span", { class: "amt", text: money(e.amount) }),
      h("span", { class: "gt-ledger-st" }, tag(st),
        si >= 0 && si < 3 ? h("span", { class: "gt-cell-sub", text: "Step " + (si + 1) + " · " + APPROVAL_STEPS[si] }) : null)];
    if (!lines.length && !e.justification) return h("li", { class: "gt-ledger-item" }, h("div", { class: "gt-ledger-row static" }, cells()));
    const summary = h("summary", { class: "gt-ledger-row", "data-key": "exp-" + e.id }, cells());
    return h("li", { class: "gt-ledger-item" },
      h("details", {},
        summary,
        h("div", { class: "gt-ledger-detail" },
          e.justification ? h("p", { class: "gt-just", text: e.justification }) : null,
          lines.length ? h("table", { class: "gt-table gt-lines" },
            h("caption", { class: "gt-sr", text: "Line items for " + e.name }),
            h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Line item" }), h("th", { scope: "col", class: "amt", text: "Amount" }))),
            h("tbody", {}, lines.map((l) => h("tr", {}, h("td", { text: l.name }), h("td", { class: "amt", text: money(l.amount) }))))) : null)));
  }

  /* ================= Gate review ================= */

  function gate(route) {
    const c = gateContext(state.data, route.id);
    if (!c) return notFound("Gate");
    const { gate: g, gallery, location } = c;
    const gs = gateStatus(g.status);
    const decided = isDecided(g);
    const today = ctx.todayMs();
    const criteria = parseCriteria(g.criteriaNote, g.status);
    const cs = criteriaSummary(criteria);
    const brief = galleryBriefing(state.data, g.galleryId, today);
    const d = daysUntil(g.due, today);
    return h("div", { class: "gt-page" },
      h("div", { class: "gt-page-head" },
        h("div", { class: "gt-topline" }, back(),
          crumbs(location?.name, gallery?.name, (g.label ?? "Gate") + " decision")),
        h("div", { class: "gt-hero" },
          h("div", { class: "gt-hero-main gt-hero-gate" },
            h("span", { class: "gt-badge " + (GATE_CLS[g.status] ?? "upcoming"), "aria-hidden": "true", text: g.label ?? "G" }),
            h("div", {},
              pageTitle(g.name),
              h("p", { class: "gt-page-sub", text: "Stage gate · " + (gallery?.name ?? "") + " · decision " +
                (decided ? "recorded" : "due " + fmtFull(g.due) + (d !== undefined ? " (" + relDays(d) + ")" : "")) }))),
          h("div", { class: "gt-hero-side" },
            gs ? h("span", { class: "gt-pill " + (GATE_CLS[g.status] ?? ""), text: gs.label }) : null,
            g.forum ? h("div", { class: "gt-forum" }, h("span", { class: "gt-kpi-l", text: "Review forum" }), h("span", { text: g.forum })) : null)
        )
      ),
      h("div", { class: "gt-page-body" },
        h("div", { class: "gt-gatecols" },
          h("div", { class: "gt-stack" },
            decided
              ? h("div", { class: "gt-card" },
                  h("div", { class: "gt-sect-h" }, h("h2", { text: "Recorded decision" })),
                  h("dl", { class: "gt-facts" },
                    fact("Outcome", h("b", { class: g.status === 100000003 ? "bad" : "ok", text: gateDecisionLabel(g.decision) ?? gs?.label ?? "—" })),
                    fact("Decision date", g.decisionDate ? fmtFull(g.decisionDate) : "—"),
                    fact("Recorded by", g.decisionBy ?? "—")))
              : h("div", { class: "gt-card" },
                  h("div", { class: "gt-sect-h" }, h("h2", { text: "Gate readiness" }), h("b", { class: "gt-big", text: g.readiness !== undefined ? g.readiness + "%" : "—" })),
                  meter(g.readiness ?? 0, "Gate readiness"),
                  h("p", { class: "gt-muted", text: criteria.length
                    ? cs.pass + " of " + criteria.length + " exit criteria met" + (cs.fail ? " · " + cs.fail + " failing" : "") + (cs.pending ? " · " + cs.pending + " pending" : "")
                    : "No exit criteria recorded yet." })),
            criteria.length ? section("Exit criteria", undefined,
              h("ul", { class: "gt-card gt-crit" }, criteria.map((it) => h("li", { class: "gt-crit-item " + it.state },
                h("span", { class: "gt-crit-ic", "aria-hidden": "true" }),
                h("span", { class: "gt-crit-t" },
                  h("span", { text: it.text }),
                  it.evidence ? h("span", { class: "gt-cell-sub", text: it.evidence }) : null),
                h("span", { class: "gt-crit-st", text: it.state === "pass" ? "Met" : it.state === "fail" ? "Not met" : "Pending" }))))) : null,
            section("Committee briefing · " + (gallery?.name ?? ""), brief.rows.length + " projects · " + brief.totals.openRaid + " open RAID items",
              h("div", { class: "gt-card gt-brief" },
                brief.rows.length === 0 ? h("p", { class: "gt-muted", text: "No delivery projects in this gallery." }) : null,
                h("ul", {}, brief.rows.map(({ project: p, raid, budget }) => h("li", {},
                  link({ screen: "project", id: p.id }, { class: "gt-brief-row", "data-key": "brief-" + p.id },
                    h("div", { class: "gt-brief-name" },
                      h("b", { text: p.name }),
                      h("div", { class: "gt-brief-meta" }, pill(p.status),
                        h("span", { class: "gt-cell-sub" + (raid.overdue ? " bad" : ""), text: raid.open + " open RAID" + (raid.overdue ? " · " + raid.overdue + " overdue" : "") }))),
                    h("div", { class: "gt-brief-money" },
                      budgetMeter(budget, p.name + " budget"),
                      h("span", { class: "gt-cell-sub", text: money(budget.spent) + " spent · " + money(budget.pending) + " awaiting · " + money(budget.approved) + " approved" })))))),
                brief.rows.length ? h("div", { class: "gt-brief-total" },
                  h("span", { text: "Gallery totals" }),
                  h("span", { text: money(brief.totals.spent) + " spent · " + money(brief.totals.pending) + " awaiting · " + money(brief.totals.approved) + " approved" })) : null))
          ),
          h("aside", { class: "gt-stack" },
            h("div", { class: "gt-card" },
              h("div", { class: "gt-sect-h" }, h("h2", { text: "Decision" })),
              decided
                ? h("p", { class: "gt-muted", text: "The committee recorded " + (gateDecisionLabel(g.decision) ?? "a decision") + " for this gate." })
                : h("div", {},
                    h("p", { class: "gt-muted", text: "Outcomes the committee can record at the review:" }),
                    h("ul", { class: "gt-options" }, DECISION_OPTIONS.map(([, t, desc]) =>
                      h("li", {}, h("b", { text: t }), h("span", { text: desc })))),
                    h("p", { class: "gt-readonly", text: "Record the decision on the gate in the model-driven app; it appears here on the next refresh." }))
            ),
            h("div", { class: "gt-card" },
              h("div", { class: "gt-sect-h" }, h("h2", { text: "At a glance" })),
              h("dl", { class: "gt-facts one" },
                fact("Decision due", fmtFull(g.due)),
                fact("Location", location?.name ?? "—"),
                fact("Gallery progress", gallery?.progress !== undefined ? gallery.progress + "%" : "—"),
                gallery?.baselineEnd ? fact("Gallery finish vs baseline", (gallery.end ? fmtFull(gallery.end) : "—") + " (baseline " + fmtFull(gallery.baselineEnd) + ")") : null,
                fact("Open high-priority RAID", String(brief.totals.openHigh))))
          )
        )
      )
    );
  }

  return { board, project, gate };
}
