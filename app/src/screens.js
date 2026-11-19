/* Drill-down screens: Board, Project workspace (overview · RAID log · budget & spend) and Gate
 * review. DOM only — numbers come from src/workspace.js, writes go through the app's
 * update/create/openForm (src/app.js), which save via the active adapter. */

import { fmtFull } from "./timelineMath.js";
import {
  APPROVAL_STEPS, BUDGET_LINE, EXPENSE_STATUS, GATE_DECISION, PRIORITY, RAID_STATUS, RAID_TYPE, RECORD_STATUS,
  gateDecisionLabel, gateStatus, recordStatus
} from "./choices.js";
import { galleryCode, relDays } from "./view.js";
import {
  BOARD_COLUMNS, DIRECTOR_THRESHOLD, approvalPipeline, boardColumns, budgetOf, criteriaReadiness, criteriaSummary, daysUntil,
  decisionPatch, expenseActions, expensesOf, formatRoute, galleryBriefing, gateContext, isDecided, isOverdue,
  linesOf, money, parseCriteria, portfolioTotals, projectContext, raidCounts, raidOf, reopenPatch,
  serializeCriteria, stepIndex
} from "./workspace.js";
import { todayIso } from "./store.js";

const GATE_CLS = { 100000000: "upcoming", 100000001: "inprogress", 100000002: "complete", 100000003: "atrisk" };

const DECISION_OPTIONS = [
  [100000000, "Approve", "Exit criteria met. Proceed as planned."],
  [100000001, "Conditional go", "Proceed with named conditions and a follow-up check."],
  [100000002, "Hold", "Stay in the current stage. Re-review within 30 days."],
  [100000003, "Recycle", "Return to a prior stage with a revised plan."]
];
const CRIT_STATES = [["pass", "Met"], ["pending", "Pending"], ["fail", "Not met"]];

/**
 * @param {{ h: Function, state: object, todayMs: () => number, canEdit: () => boolean,
 *   openForm: Function, askDelete: Function, update: Function, create: Function, render: Function,
 *   focusKey: Function, user: () => string|undefined,
 *   setRaidFilter: (v?: number) => void, setBoardQuery: (q: string) => void }} ctx
 */
export function createScreens(ctx) {
  const { h, state } = ctx;
  const editable = () => ctx.canEdit();

  const link = (route, props, ...kids) => h("a", { href: formatRoute(route), ...props }, ...kids);
  const btn = (label, onclick, props = {}) => h("button", { type: "button", class: "gt-btn", onclick, ...props }, label);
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
      h("div", { class: "gt-sect-h" }, h("h2", { text: title }), note ? (typeof note === "string" ? h("span", { class: "gt-note", text: note }) : note) : null),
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
      h("p", { class: "gt-empty-body", text: "It may have been deleted, or the link is out of date." }),
      link({ screen: "timeline" }, { class: "gt-btn", text: "Back to the timeline" })));
  /** Inline choice editor: a labelled select that saves on change. */
  const choiceSelect = (key, label, map, value, onchange, cls = "") => h("select", {
    class: "gt-inline-select " + cls, "data-key": key, "aria-label": label, disabled: !editable(),
    onchange: (e) => onchange(Number(e.target.value))
  }, Object.entries(map).map(([v, m]) => h("option", { value: v, selected: Number(v) === value, text: typeof m === "string" ? m : m.label })));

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
            h("p", { class: "gt-page-sub", text: editable()
              ? "Drag a card to another column to change its status · open a card for its RAID log and budget"
              : "Delivery projects by status · open a card for its RAID log and budget" })),
          h("div", { class: "gt-hero-side" },
            h("input", {
              class: "gt-search", type: "search", "data-key": "board-q", placeholder: "Filter projects",
              "aria-label": "Filter projects by name, gallery or location", value: state.boardQ ?? "",
              oninput: (e) => ctx.setBoardQuery(e.target.value)
            }))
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
      shown === 0 && state.boardQ
        ? h("div", { class: "gt-empty" },
            h("div", { class: "gt-empty-title", text: "No projects match" }),
            h("button", { class: "gt-btn", "data-key": "board-clear", onclick: () => ctx.setBoardQuery(""), text: "Clear filter" }))
        : h("div", { class: "gt-board" }, cols.map((c) => boardColumn(c)))
    );
  }

  function boardColumn(c) {
    const drop = editable() ? {
      ondragover: (e) => { e.preventDefault(); e.currentTarget.classList?.add("over"); },
      ondragleave: (e) => e.currentTarget.classList?.remove("over"),
      ondrop: (e) => {
        e.preventDefault();
        e.currentTarget.classList?.remove("over");
        const id = e.dataTransfer?.getData("text/plain");
        if (id) moveCard(id, c);
      }
    } : {};
    return h("section", { class: "gt-col " + c.cls, "aria-label": c.label + ", " + c.cards.length + " projects", ...drop },
      h("h2", { class: "gt-col-h" },
        h("span", { class: "gt-dot", "aria-hidden": "true" }),
        h("span", { text: c.label }),
        h("span", { class: "gt-count", text: String(c.cards.length) })),
      c.cards.length
        ? h("ul", { class: "gt-cards" }, c.cards.map((card) => h("li", {}, boardCard(card, c))))
        : h("p", { class: "gt-col-empty", text: editable() ? "Drop a card here" : "None" }),
      editable() ? h("button", {
        type: "button", class: "gt-addcard", "data-key": "add-" + c.key,
        onclick: () => ctx.openForm("projects", { defaults: { status: c.statuses[0], progress: c.key === "complete" ? 100 : 0, start: todayIso() } })
      }, "+ Add project") : null);
  }

  function moveCard(id, col) {
    const p = state.data.projects.find((x) => x.id === id);
    if (!p || col.statuses.includes(p.status)) return;
    const patch = { status: col.statuses[0] };
    if (col.key === "complete") patch.progress = 100;
    ctx.update("projects", id, patch, p.name + " moved to " + col.label);
  }

  function boardCard({ project: p, gallery, location, gate, raid, budget }, col) {
    const gs = gate ? gateStatus(gate.status) : undefined;
    const idx = BOARD_COLUMNS.findIndex((c) => c.key === col.key);
    return link({ screen: "project", id: p.id }, {
      class: "gt-pcard", "data-key": "card-" + p.id, draggable: editable() ? "true" : undefined,
      ondragstart: (e) => { e.dataTransfer?.setData("text/plain", p.id); e.currentTarget.classList?.add("dragging"); },
      ondragend: (e) => e.currentTarget.classList?.remove("dragging"),
      onkeydown: (e) => {
        if (!editable() || !e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
        e.preventDefault();
        const next = idx + (e.key === "ArrowRight" ? 1 : -1);
        const target = BOARD_COLUMNS[next];
        if (target) { moveCard(p.id, target); ctx.focusKey("card-" + p.id); }
      },
      "aria-label": p.name + ", " + (gallery ? gallery.name : "") + ", " + (recordStatus(p.status)?.label ?? "") +
        ", " + (p.progress ?? 0) + " percent complete, finishes " + (p.end ? fmtFull(p.end) : "unknown") +
        (editable() ? ". Alt plus left or right arrow moves it to the previous or next column" : "")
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
    const { project: p, gallery, location } = c;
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
          h("div", { class: "gt-hero-side" },
            editable()
              ? choiceSelect("proj-status", "Project status", RECORD_STATUS, p.status,
                  (v) => ctx.update("projects", p.id, { status: v }, "Status changed to " + RECORD_STATUS[v].label), "status " + (recordStatus(p.status)?.cls ?? ""))
              : pill(p.status),
            editable() ? btn("Edit project", () => ctx.openForm("projects", { id: p.id }), { "data-key": "proj-edit" }) : null)
        ),
        h("nav", { class: "gt-tabs", "aria-label": "Project sections" },
          tabs.map(([k, label, n]) => link({ screen: "project", id: p.id, tab: k }, {
            class: "gt-tab" + (tab === k ? " active" : ""), "data-key": "tab-" + k,
            "aria-current": tab === k ? "page" : undefined
          }, h("span", { text: label }), n !== undefined ? h("span", { class: "gt-count", text: String(n) }) : null)))
      ),
      h("div", { class: "gt-page-body" },
        tab === "raid" ? raidTab(p, raid, counts)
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
          editable()
            ? h("input", {
                class: "gt-input gt-pct", type: "number", min: "0", max: "100", step: "5", "data-key": "proj-progress",
                "aria-label": "Progress percent", value: String(p.progress ?? 0),
                onchange: (e) => {
                  const v = Math.max(0, Math.min(100, Math.round(Number(e.target.value))));
                  if (Number.isFinite(v)) ctx.update("projects", p.id, { progress: v }, "Progress set to " + v + "%");
                }
              })
            : h("span", { class: "gt-progress-val", text: (p.progress ?? 0) + "%" })),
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

  function newRaid(p) {
    ctx.openForm("raidItems", { defaults: { projectId: p.id, type: state.raidFilter ?? 100000000, priority: 100000001, status: 100000000 }, hide: ["projectId"], subtitle: p.name });
  }

  function raidTab(p, raid, counts) {
    const F = state.raidFilter;
    const rows = F === undefined ? raid : raid.filter((r) => r.type === F);
    const today = ctx.todayMs();
    const chip = (value, label, n) => h("button", {
      class: "gt-chipbtn" + (F === value ? " active" : ""), "data-key": "raidf-" + (value ?? "all"),
      "aria-pressed": F === value ? "true" : "false", onclick: () => ctx.setRaidFilter(value)
    }, h("span", { class: "gt-chiplabel", text: label }), h("span", { class: "gt-count", text: String(n) }));
    return h("div", { class: "gt-stack" },
      h("div", { class: "gt-bar-row" },
        h("div", { class: "gt-chips gt-wrapchips", role: "group", "aria-label": "Filter RAID by type" },
          chip(undefined, "All", counts.all),
          Object.entries(RAID_TYPE).map(([v, m]) => chip(Number(v), m.plural, counts.byType[v] ?? 0))),
        editable() ? btn("New RAID item", () => newRaid(p), { class: "gt-btn primary", "data-key": "raid-new" }) : null),
      raid.length === 0
        ? h("div", { class: "gt-card gt-emptycard" },
            h("p", { text: "No risks, actions, issues or decisions logged yet." }),
            editable() ? btn("Log the first item", () => newRaid(p), { "data-key": "raid-first" }) : null)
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
                      editable()
                        ? h("button", { type: "button", class: "gt-rowlink", "data-key": "raid-" + r.id, onclick: () => ctx.openForm("raidItems", { id: r.id, hide: ["projectId"], subtitle: p.name }) }, r.name)
                        : h("div", { text: r.name }),
                      r.details ? h("div", { class: "gt-cell-sub", text: r.details }) : null),
                    h("td", { "data-label": "Priority" },
                      editable()
                        ? choiceSelect("raid-prio-" + r.id, "Priority of " + r.name, PRIORITY, r.priority, (v) => ctx.update("raidItems", r.id, { priority: v }, "Priority changed"), "prio " + (pr?.cls ?? ""))
                        : pr ? h("span", { class: "gt-prio " + pr.cls, text: pr.label }) : "—"),
                    h("td", { "data-label": "Due", class: over ? "bad" : "" },
                      r.due ? fmtFull(r.due) : "—",
                      over ? h("div", { class: "gt-cell-sub bad", text: relDays(daysUntil(r.due, today)) }) : null),
                    h("td", { "data-label": "Status" },
                      editable()
                        ? choiceSelect("raid-st-" + r.id, "Status of " + r.name, RAID_STATUS, r.status, (v) => ctx.update("raidItems", r.id, { status: v }, r.name + ": " + RAID_STATUS[v].label), "tagsel " + (RAID_STATUS[r.status]?.cls ?? ""))
                        : tag(RAID_STATUS[r.status])));
                }))
              ))
    );
  }

  function newExpense(p) {
    ctx.openForm("expenses", {
      defaults: { projectId: p.id, status: 100000000, step: 1, date: todayIso(), budgetLine: 100000000 },
      hide: ["projectId"], title: "New expense request", subtitle: p.name + " · submitted for approval", submitLabel: "Submit for approval"
    });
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
      section("Budget", editable() ? btn("Edit budget", () => ctx.openForm("projects", { id: p.id }), { class: "gt-btn sm", "data-key": "budget-edit" }) : "Every expense is approved before it posts",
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
      section("Expenses against approved budget",
        editable() ? btn("New expense request", () => newExpense(p), { class: "gt-btn primary sm", "data-key": "exp-new" }) : exps.length + " requests",
        exps.length === 0
          ? h("div", { class: "gt-card gt-emptycard" },
              h("p", { text: "No expenses requested against this project yet." }),
              editable() ? btn("Request the first expense", () => newExpense(p), { "data-key": "exp-first" }) : null)
          : h("div", { class: "gt-card gt-ledger" },
              h("div", { class: "gt-ledger-head", "aria-hidden": "true" },
                h("span", { text: "Date" }), h("span", { text: "Expense" }), h("span", { class: "amt", text: "Amount" }), h("span", { text: "Status" })),
              h("ul", {}, exps.map((e) => ledgerRow(e, p))),
              h("div", { class: "gt-ledger-total" },
                h("span", { text: "Total against budget (excluding returned)" }),
                h("b", { class: "amt", text: money(total) }))))
    );
  }

  function ledgerRow(e, p) {
    const lines = linesOf(state.data, e.id);
    const st = EXPENSE_STATUS[e.status];
    const si = stepIndex(e);
    const actions = editable() ? expenseActions(e) : [];
    const cells = () => [
      h("span", { class: "gt-ledger-date", text: e.date ? fmtFull(e.date) : "—" }),
      h("span", { class: "gt-ledger-name" },
        h("b", { text: e.name }),
        h("span", { class: "gt-cell-sub", text: [e.vendor, BUDGET_LINE[e.budgetLine]].filter(Boolean).join(" · ") })),
      h("span", { class: "amt", text: money(e.amount) }),
      h("span", { class: "gt-ledger-st" }, tag(st),
        si >= 0 && si < 3 ? h("span", { class: "gt-cell-sub", text: "Step " + (si + 1) + " · " + APPROVAL_STEPS[si] }) : null)];
    const act = actions.length || editable()
      ? h("div", { class: "gt-ledger-acts" },
          actions.map((a, i) => h("button", {
            type: "button", class: "gt-btn sm" + (i === 0 && a.key === "approve" ? " primary" : a.key === "return" ? " subtle" : ""),
            "data-key": "exp-" + a.key + "-" + e.id,
            onclick: () => ctx.update("expenses", e.id, a.patch, e.name + ": " + (a.key === "return" ? "returned" : a.key === "resubmit" ? "resubmitted" : a.patch.step === 4 ? "approved and posted" : "sent to the Director"))
          }, a.label)),
          editable() && (e.status === 100000000 || e.status === 100000003)
            ? h("button", { type: "button", class: "gt-btn sm subtle", "data-key": "exp-edit-" + e.id, onclick: () => ctx.openForm("expenses", { id: e.id, hide: ["projectId"], subtitle: p.name }) }, "Edit")
            : null)
      : null;
    if (!lines.length && !e.justification) {
      return h("li", { class: "gt-ledger-item" }, h("div", { class: "gt-ledger-row static" }, cells()), act);
    }
    return h("li", { class: "gt-ledger-item" },
      h("details", {},
        h("summary", { class: "gt-ledger-row", "data-key": "exp-" + e.id }, cells()),
        h("div", { class: "gt-ledger-detail" },
          e.justification ? h("p", { class: "gt-just", text: e.justification }) : null,
          lines.length ? h("table", { class: "gt-table gt-lines" },
            h("caption", { class: "gt-sr", text: "Line items for " + e.name }),
            h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Line item" }), h("th", { scope: "col", class: "amt", text: "Amount" }))),
            h("tbody", {}, lines.map((l) => h("tr", {}, h("td", { text: l.name }), h("td", { class: "amt", text: money(l.amount) }))))) : null)),
      act);
  }

  /* ================= Gate review ================= */

  function gate(route) {
    const c = gateContext(state.data, route.id);
    if (!c) return notFound("Gate");
    const { gate: g, gallery, location } = c;
    const gs = gateStatus(g.status);
    const decided = isDecided(g) || (g.decision !== undefined && g.status !== 100000000);
    const today = ctx.todayMs();
    const criteria = parseCriteria(g.criteriaNote, g.status);
    const cs = criteriaSummary(criteria);
    const brief = galleryBriefing(state.data,
      (state.data.projects.find((p) => p.id === g.projectId)?.galleryId) ?? g.projectId, today);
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
                (isDecided(g) ? "recorded" : "due " + fmtFull(g.due) + (d !== undefined ? " (" + relDays(d) + ")" : "")) }))),
          h("div", { class: "gt-hero-side" },
            gs ? h("span", { class: "gt-pill " + (GATE_CLS[g.status] ?? ""), text: gs.label }) : null,
            g.forum ? h("div", { class: "gt-forum" }, h("span", { class: "gt-kpi-l", text: "Review forum" }), h("span", { text: g.forum })) : null,
            editable() ? btn("Edit gate", () => ctx.openForm("gates", { id: g.id }), { "data-key": "gate-edit" }) : null)
        )
      ),
      h("div", { class: "gt-page-body" },
        h("div", { class: "gt-gatecols" },
          h("div", { class: "gt-stack" },
            h("div", { class: "gt-card" },
              h("div", { class: "gt-sect-h" }, h("h2", { text: "Gate readiness" }), h("b", { class: "gt-big", text: g.readiness !== undefined ? g.readiness + "%" : "—" })),
              meter(g.readiness ?? 0, "Gate readiness"),
              h("div", { class: "gt-readyrow" },
                h("p", { class: "gt-muted", text: criteria.length
                  ? cs.pass + " of " + criteria.length + " exit criteria met" + (cs.fail ? " · " + cs.fail + " not met" : "") + (cs.pending ? " · " + cs.pending + " pending" : "")
                  : "No exit criteria recorded yet." }),
                editable() && criteria.length && criteriaReadiness(criteria) !== g.readiness
                  ? h("button", { type: "button", class: "gt-linkbtn", "data-key": "ready-sync",
                      onclick: () => ctx.update("gates", g.id, { readiness: criteriaReadiness(criteria) }, "Readiness set to " + criteriaReadiness(criteria) + "%") },
                      "Set readiness to " + criteriaReadiness(criteria) + "% from criteria")
                  : null)),
            criteriaSection(g, criteria),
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
            decisionCard(g, decided),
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

  function decisionCard(g, decided) {
    const draft = state.gateDraft[g.id] ?? { decision: 100000000 };
    if (decided) {
      return h("div", { class: "gt-card" },
        h("div", { class: "gt-sect-h" }, h("h2", { text: "Decision" })),
        h("dl", { class: "gt-facts one" },
          fact("Outcome", h("b", { class: g.status === 100000003 ? "bad" : g.status === 100000002 ? "ok" : "", text: gateDecisionLabel(g.decision) ?? gateStatus(g.status)?.label ?? "—" })),
          fact("Decision date", g.decisionDate ? fmtFull(g.decisionDate) : "—"),
          fact("Recorded by", g.decisionBy ?? "—")),
        editable() ? h("div", { class: "gt-card-acts" },
          btn("Reopen for review", () => ctx.update("gates", g.id, reopenPatch(), g.name + " reopened for review"), { "data-key": "gate-reopen" })) : null);
    }
    if (!editable()) {
      return h("div", { class: "gt-card" },
        h("div", { class: "gt-sect-h" }, h("h2", { text: "Decision" })),
        h("p", { class: "gt-muted", text: "No decision recorded yet." }));
    }
    const by = () => {
      const who = ctx.user();
      return fmtFull(todayIso()) + " · " + (who ? who + " for the " : "") + (g.forum ? g.forum.split(" · ")[0] : "Exhibitions committee");
    };
    return h("form", {
      class: "gt-card gt-decide", "aria-labelledby": "decide-h",
      onsubmit: (e) => {
        e.preventDefault?.();
        const patch = decisionPatch(draft.decision, { today: todayIso(), by: by() });
        delete state.gateDraft[g.id];
        ctx.update("gates", g.id, patch, (g.label ?? "Gate") + " decision recorded: " + GATE_DECISION[draft.decision]);
      }
    },
      h("div", { class: "gt-sect-h" }, h("h2", { id: "decide-h", text: "Record decision" })),
      h("fieldset", { class: "gt-options" },
        h("legend", { class: "gt-sr", text: "Outcome" }),
        DECISION_OPTIONS.map(([v, t, desc]) => h("label", { class: "gt-opt" + (draft.decision === v ? " sel" : "") },
          h("input", {
            type: "radio", name: "decision-" + g.id, value: String(v), checked: draft.decision === v, "data-key": "dec-" + v,
            onchange: () => { state.gateDraft[g.id] = { decision: v }; ctx.render(); ctx.focusKey("dec-" + v); }
          }),
          h("span", {}, h("b", { text: t }), h("span", { text: desc }))))),
      h("p", { class: "gt-cell-sub", text: draft.decision === 100000002 ? "Hold keeps the gate in review." : draft.decision === 100000003 ? "Recycle marks the gate failed." : "The gate will be marked passed." }),
      h("div", { class: "gt-card-acts" },
        h("button", { type: "submit", class: "gt-btn primary", "data-key": "gate-decide" }, "Confirm decision")));
  }

  function criteriaSection(g, criteria) {
    if (!criteria.length && !editable()) return null;
    const save = (items, msg) => ctx.update("gates", g.id, { criteriaNote: serializeCriteria(items) || null }, msg);
    const draftKey = "crit-new-" + g.id;
    return section("Exit criteria", criteria.length ? criteriaSummary(criteria).pass + " / " + criteria.length + " met" : undefined,
      h("div", { class: "gt-card gt-crit-card" },
        criteria.length ? h("ul", { class: "gt-crit" }, criteria.map((it, i) => h("li", { class: "gt-crit-item " + it.state },
          h("span", { class: "gt-crit-ic", "aria-hidden": "true" }),
          h("span", { class: "gt-crit-t" },
            h("span", { text: it.text }),
            it.evidence ? h("span", { class: "gt-cell-sub", text: it.evidence }) : null),
          editable()
            ? h("span", { class: "gt-crit-edit" },
                h("span", { class: "gt-seg sm", role: "group", "aria-label": "Status of " + it.text },
                  CRIT_STATES.map(([k, label]) => h("button", {
                    type: "button", class: it.state === k ? "active " + k : "", "aria-pressed": it.state === k ? "true" : "false",
                    "data-key": "crit-" + i + "-" + k,
                    onclick: () => { if (it.state !== k) save(criteria.map((c, j) => (j === i ? { ...c, state: k } : c)), "Criterion marked " + label.toLowerCase()); }
                  }, label))),
                h("button", {
                  type: "button", class: "gt-iconbtn", "aria-label": "Remove criterion: " + it.text, "data-key": "crit-x-" + i,
                  onclick: () => save(criteria.filter((_, j) => j !== i), "Criterion removed")
                }, h("span", { class: "gt-x", "aria-hidden": "true" })))
            : h("span", { class: "gt-crit-st", text: it.state === "pass" ? "Met" : it.state === "fail" ? "Not met" : "Pending" }))))
          : h("p", { class: "gt-muted", text: "Add the criteria the committee will check at this gate." }),
        editable() ? h("form", {
          class: "gt-crit-add",
          onsubmit: (e) => {
            e.preventDefault?.();
            const input = e.target?.querySelector?.("input");
            const text = (input ? input.value : state[draftKey] ?? "").trim();
            if (!text) return;
            state[draftKey] = "";
            save([...criteria, { text, state: "pending" }], "Criterion added");
            ctx.focusKey(draftKey);
          }
        },
          h("input", { class: "gt-input", type: "text", "data-key": draftKey, placeholder: "Add a criterion, e.g. Snag list closed", "aria-label": "New exit criterion", maxlength: "200", oninput: (e) => { state[draftKey] = e.target.value; } }),
          h("button", { type: "submit", class: "gt-btn", "data-key": "crit-add" }, "Add")) : null));
  }

  return { board, project, gate };
}
