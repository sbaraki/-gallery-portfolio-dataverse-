/* Standalone Gantt roadmap renderer. Vanilla ES modules, no build step, no Dataverse:
 * data comes from data/portfolio.json (see scripts/from-seed.mjs), read-only in the UI —
 * to change the roadmap, edit the JSON (or the seed) and press Refresh. */

import { DAY, HEAD_H, LANE_H, LEVELS, ROW_H, dt, fmtFull, unitCells, widthOf, xOf } from "./timelineMath.js";
import { gateDecisionLabel, gateStatus, recordStatus } from "./choices.js";
import { EMPTY_DATA, buildRows, computeRange, normalizeData, rowDates, validateData } from "./model.js";
import {
  agenda, applyFilters, decodeState, encodeState, galleryCode, matchingIds, relDays,
  stackTiers, statusesInUse, toCSV
} from "./view.js";
import { formatRoute, parseRoute, projectContext } from "./workspace.js";
import { createScreens } from "./screens.js";

export const NAME_W = 300;
export const NAME_W_PHONE = 148;
const PHONE_QUERY = "(max-width: 640px)";
const ZOOM_LABELS = { quarters: "Quarters", months: "Months", weeks: "Weeks" };
const ZOOM_KEYS = { 1: "quarters", 2: "months", 3: "weeks" };
const CHIP_H = 24;
const px = (n) => n + "px";

/** Gate status -> pill class, so gates and rows share one status vocabulary. */
const GATE_CLS = { 100000000: "upcoming", 100000001: "inprogress", 100000002: "complete", 100000003: "atrisk" };

function attrOf(el, name) {
  if (!el) return undefined;
  if (typeof el.getAttribute === "function") return el.getAttribute(name) ?? undefined;
  return el.attrs ? el.attrs[name] : undefined;
}

export function createApp(root, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? ((u) => fetch(u));
  const dataUrl = opts.dataUrl ?? "./data/portfolio.json";
  const state = {
    data: EMPTY_DATA, loading: true, error: undefined,
    zoom: "quarters", collapsed: new Set(), selected: null, lastFocusKey: null,
    q: "", status: undefined, phoneView: "agenda", notice: "",
    route: { screen: "timeline" }, lastTop: "timeline", raidFilter: undefined, boardQ: ""
  };
  let view = null;
  let noticeTimer = null;

  if (typeof location !== "undefined" && location.search) {
    const d = decodeState(location.search);
    if (d.zoom) state.zoom = d.zoom;
    if (d.q) state.q = d.q;
    if (d.status !== undefined) state.status = d.status;
    if (d.collapsed) state.collapsed = d.collapsed;
  }

  if (typeof location !== "undefined" && location.hash) setRoute(parseRoute(location.hash), { quiet: true });
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("hashchange", () => setRoute(parseRoute(location.hash)));
  }

  const mq = typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(PHONE_QUERY) : null;
  if (mq && typeof mq.addEventListener === "function") mq.addEventListener("change", () => render());
  const isPhone = () => !!(mq && mq.matches);
  const nameW = () => (isPhone() ? NAME_W_PHONE : NAME_W);

  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("keydown", onKey);
  }

  function onKey(e) {
    if (e.key === "Escape" && state.selected) { closeDrawer(); return; }
    if (state.selected || e.ctrlKey || e.metaKey || e.altKey) return;
    if (state.route.screen !== "timeline") return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "/") {
      const s = view && findByClass(view.el, "gt-search");
      if (s && typeof s.focus === "function") { e.preventDefault(); s.focus(); }
    } else if (ZOOM_KEYS[e.key]) {
      setZoom(ZOOM_KEYS[e.key]);
    } else if (e.key === "t" || e.key === "T") {
      goToday();
    }
  }

  async function load(opt = {}) {
    state.loading = true; state.error = undefined;
    render();
    try {
      const res = await fetchImpl(dataUrl);
      if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "?") + " loading " + dataUrl);
      const data = validateData(normalizeData(await res.json()));
      state.data = data; state.loading = false;
      if (opt.manual) notify("Roadmap refreshed");
    } catch (e) {
      state.error = String(e && e.message ? e.message : e);
      state.loading = false;
    }
    render();
  }

  function notify(msg) {
    state.notice = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { state.notice = ""; noticeTimer = null; render(); }, 3500);
    if (noticeTimer && typeof noticeTimer.unref === "function") noticeTimer.unref();
    render();
  }

  function toggle(id) {
    const next = new Set(state.collapsed);
    if (next.has(id)) next.delete(id); else next.add(id);
    state.collapsed = next;
    render();
  }

  function setZoom(z) { state.zoom = z; render(); }

  /** Show a screen. Updates the hash (so Back works and links can be shared) and renders now. */
  function navigate(route) {
    const hash = formatRoute(route);
    if (typeof location !== "undefined" && location.hash !== hash && !(hash === "#/" && !location.hash)) {
      location.hash = hash; // hashchange re-enters setRoute; the same-route guard makes it a no-op
    }
    setRoute(route);
  }

  function setRoute(route, opt = {}) {
    const same = formatRoute(route) === formatRoute(state.route);
    if (same && !opt.quiet) return;
    const prev = state.route;
    if (route.screen === "timeline" || route.screen === "board") state.lastTop = route.screen;
    if (route.screen !== "project" || prev.id !== route.id) state.raidFilter = undefined;
    state.route = route;
    state.selected = null;
    state.lastFocusKey = null;
    if (opt.quiet) return;
    render();
    if (view && typeof view.el.querySelector === "function") {
      const sameScreen = prev.screen === route.screen && prev.id === route.id;
      const target = sameScreen ? null : view.el.querySelector(".gt-page-title");
      if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
      const page = view.el.querySelector(".gt-page");
      if (page && !sameScreen) page.scrollTop = 0;
    }
  }

  function setRaidFilter(v) { state.raidFilter = v; render(); }
  function setBoardQuery(q) { state.boardQ = q; render(); }
  function setPhoneView(v) {
    state.phoneView = v;
    render();
    if (v === "timeline") goToday();
  }
  function setQuery(q) { state.q = q; render(); }
  function setStatusFilter(status) {
    state.status = state.status === status ? undefined : status;
    render();
  }
  function clearFilters() { state.q = ""; state.status = undefined; render(); }

  function select(sel) {
    state.lastFocusKey = typeof document !== "undefined" ? attrOf(document.activeElement, "data-key") ?? null : null;
    state.selected = sel;
    render();
    if (view && view.drawerEl && typeof view.drawerEl.focus === "function") view.drawerEl.focus();
  }

  function closeDrawer() {
    const key = state.lastFocusKey;
    state.selected = null;
    state.lastFocusKey = null;
    render();
    if (key) focusKey(key);
  }

  function focusKey(key) {
    const el = view && findByAttr(view.el, "data-key", key);
    if (el && typeof el.focus === "function") el.focus();
    return el;
  }

  function goToday() {
    if (!view || !view.scrollEl || view.todayX === undefined) return;
    const cw = view.scrollEl.clientWidth || 800;
    view.scrollEl.scrollLeft = Math.max(0, view.todayX - (cw - nameW()) / 2);
  }

  function exportCSV() { return toCSV(state.data); }
  function exportJSON() { return JSON.stringify(state.data, null, 2) + "\n"; }

  function download(name, text, type) {
    if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL || !document.body) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
    notify("Downloaded " + name);
  }

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style") Object.assign(el.style, v);
      else if (k === "text") el.textContent = v;
      else if (k === "value") el.value = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    }
    return el;
  }

  function syncUrl() {
    if (typeof history === "undefined" || !history.replaceState || typeof location === "undefined") return;
    const qs = encodeState({ zoom: state.zoom, q: state.q, status: state.status, collapsed: state.collapsed });
    history.replaceState(null, "", location.pathname + qs + (location.hash || ""));
  }

  function render() {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    const activeKey = attrOf(active, "data-key");
    const selStart = active && typeof active.selectionStart === "number" ? active.selectionStart : undefined;
    const selEnd = active && typeof active.selectionEnd === "number" ? active.selectionEnd : undefined;
    const sx = view && view.scrollEl ? view.scrollEl.scrollLeft : 0;
    const sy = view && view.scrollEl ? view.scrollEl.scrollTop : 0;
    view = buildView();
    root.replaceChildren(view.el);
    if (view.scrollEl) { view.scrollEl.scrollLeft = sx; view.scrollEl.scrollTop = sy; }
    if (activeKey && !state.selected) {
      const el = focusKey(activeKey);
      if (el && selStart !== undefined && typeof el.setSelectionRange === "function") {
        try { el.setSelectionRange(selStart, selEnd ?? selStart); } catch { /* not a text input */ }
      }
    }
    syncUrl();
  }

  function findByAttr(el, name, value) {
    if (attrOf(el, name) === value) return el;
    for (const kid of el.children || []) {
      const found = findByAttr(kid, name, value);
      if (found) return found;
    }
    return null;
  }

  function findByClass(el, cls) {
    if (typeof el.className === "string" && el.className.split(" ").includes(cls)) return el;
    for (const kid of el.children || []) {
      const found = findByClass(kid, cls);
      if (found) return found;
    }
    return null;
  }

  function showAgenda() {
    return isPhone() && state.phoneView === "agenda" && !state.error && !(state.loading && !state.data.gates.length);
  }

  function buildView() {
    const modal = !!state.selected;
    const app = h("div", { class: "gt-app" },
      h("header", { class: "gt-appbar", inert: modal },
        h("div", { class: "gt-appicon", "aria-hidden": "true" },
          h("span", { class: "gt-appicon-bar a" }), h("span", { class: "gt-appicon-bar b" }), h("span", { class: "gt-appicon-bar c" })
        ),
        h("div", { class: "gt-apptitles" },
          h("div", { class: "gt-apptitle", text: "Gallery Portfolio" }),
          h("div", { class: "gt-appsub", text: "Read-only" })
        ),
        buildNav(),
        h("div", { class: "gt-summary", text: datasetSummary() })
      ),
      h("main", { class: "gt-root", inert: modal }, ...buildMain()),
      buildDrawer(),
      h("div", { class: "gt-notice" + (state.notice ? " show" : ""), role: "status", "aria-live": "polite", text: state.notice })
    );
    const out = { el: app, scrollEl: null, drawerEl: null, todayX: undefined };
    const sc = findByClass(app, "gt-scroll");
    if (sc) out.scrollEl = sc;
    const dr = findByClass(app, "gt-drawer");
    if (dr) out.drawerEl = dr;
    const today = findByClass(app, "gt-today");
    if (today) out.todayX = parseFloat(today.style.left) || 0;
    return out;
  }

  function buildNav() {
    const top = state.route.screen === "timeline" || state.route.screen === "board" ? state.route.screen : state.lastTop;
    return h("nav", { class: "gt-views", "aria-label": "Views" },
      [["timeline", "Timeline"], ["board", "Board"]].map(([k, label]) =>
        h("a", {
          href: formatRoute({ screen: k }), class: "gt-view" + (top === k ? " active" : ""), "data-key": "nav-" + k,
          "aria-current": state.route.screen === k ? "page" : undefined,
          onclick: (e) => { if (e && typeof e.preventDefault === "function") e.preventDefault(); navigate({ screen: k }); },
          text: label
        })));
  }

  function buildMain() {
    const r = state.route;
    if (typeof document !== "undefined" && "title" in document) document.title = pageTitleFor(r);
    if (r.screen === "timeline" || state.error || (state.loading && !state.data.projects.length)) {
      return r.screen === "timeline" ? [buildToolbar(), buildBody(), buildLegend()] : [buildBody()];
    }
    return [r.screen === "board" ? screens.board() : r.screen === "project" ? screens.project(r) : screens.gate(r)];
  }

  function pageTitleFor(r) {
    const base = "Gallery Portfolio";
    if (r.screen === "board") return "Board · " + base;
    if (r.screen === "project") {
      const p = state.data.projects.find((x) => x.id === r.id);
      return (p ? p.name + " · " : "") + base;
    }
    if (r.screen === "gate") {
      const g = state.data.gates.find((x) => x.id === r.id);
      return (g ? (g.label ? g.label + " " : "") + g.name + " · " : "") + base;
    }
    return "Timeline · " + base;
  }

  const screens = createScreens({
    h, state, setRaidFilter, setBoardQuery,
    todayMs: () => dt(new Date().toISOString().slice(0, 10))
  });

  function datasetSummary() {
    const d = state.data;
    if (state.loading && !d.locations.length) return "Loading…";
    if (state.error) return "";
    return d.locations.length + " locations · " + d.galleries.length + " galleries · " +
      d.projects.length + " projects · " + d.gates.length + " gates";
  }

  function buildToolbar() {
    const d = state.data;
    const allRows = buildRows(d, new Set());
    const filtering = !!state.q.trim() || state.status !== undefined;
    const visible = filtering ? applyFilters(allRows, { q: state.q, status: state.status }) : allRows;
    const summary = filtering && !state.error ? "Showing " + visible.length + " of " + allRows.length + " rows" : "";
    const agendaMode = showAgenda();
    return h("div", { class: "gt-toolbar", role: "toolbar", "aria-label": "Roadmap controls" },
      isPhone()
        ? h("div", { class: "gt-seg gt-viewswitch", role: "group", "aria-label": "View" },
            [["agenda", "Gates"], ["timeline", "Timeline"]].map(([k, label]) =>
              h("button", {
                class: state.phoneView === k ? "active" : "", "data-key": "view-" + k,
                "aria-pressed": state.phoneView === k ? "true" : "false",
                onclick: () => setPhoneView(k), text: label
              })))
        : null,
      agendaMode ? null : h("div", { class: "gt-navgroup" },
        h("div", { class: "gt-seg", role: "group", "aria-label": "Zoom level" },
          Object.keys(LEVELS).map((k, i) =>
            h("button", {
              class: state.zoom === k ? "active" : "", "data-key": "zoom-" + k,
              "aria-pressed": state.zoom === k ? "true" : "false",
              "aria-keyshortcuts": String(i + 1), title: ZOOM_LABELS[k] + " (" + (i + 1) + ")",
              onclick: () => setZoom(k), text: ZOOM_LABELS[k]
            })
          )
        ),
        h("button", { class: "gt-btn", "data-key": "today", onclick: goToday, "aria-keyshortcuts": "T", title: "Scroll to today (T)", text: "Today" })
      ),
      h("input", {
        class: "gt-search", type: "search", "data-key": "q",
        placeholder: "Filter by name", "aria-label": "Filter rows by name", "aria-keyshortcuts": "/",
        value: state.q,
        oninput: (e) => setQuery(e.target.value)
      }),
      h("div", { class: "gt-chips", role: "group", "aria-label": "Filter by status" },
        h("button", {
          class: "gt-chipbtn" + (state.status === undefined ? " active" : ""), "data-key": "chip-all",
          "aria-pressed": state.status === undefined ? "true" : "false",
          onclick: () => { state.status = undefined; render(); }
        }, h("span", { class: "gt-chiplabel", text: "All" }), h("span", { class: "gt-count", text: String(allRows.length) })),
        statusesInUse(allRows).map((s) =>
          h("button", {
            class: "gt-chipbtn " + s.cls + (state.status === s.value ? " active" : ""), "data-key": "chip-" + s.value,
            "aria-pressed": state.status === s.value ? "true" : "false",
            "aria-label": s.label + ", " + s.count + " rows",
            onclick: () => setStatusFilter(s.value)
          }, h("span", { class: "gt-dot", "aria-hidden": "true" }), h("span", { class: "gt-chiplabel", text: s.label }),
             h("span", { class: "gt-count", "aria-hidden": "true", text: String(s.count) }))
        )
      ),
      h("span", { class: "gt-status", role: "status", text: summary }),
      h("div", { class: "gt-actions" },
        h("button", { class: "gt-btn", "data-key": "refresh", onclick: () => load({ manual: true }), "aria-label": "Reload portfolio data", text: "Refresh" }),
        h("details", { class: "gt-menu" },
          h("summary", { class: "gt-btn", "data-key": "export" }, h("span", { text: "Export" }), h("span", { class: "gt-caret", "aria-hidden": "true" })),
          h("div", { class: "gt-menu-pop", role: "group", "aria-label": "Export" },
            h("button", { class: "gt-menu-item", onclick: () => download("portfolio.csv", exportCSV(), "text/csv"), text: "CSV spreadsheet" }),
            h("button", { class: "gt-menu-item", onclick: () => download("portfolio.json", exportJSON(), "application/json"), text: "JSON data" })
          )
        )
      )
    );
  }

  function filteredRows() {
    return applyFilters(buildRows(state.data, state.collapsed), { q: state.q, status: state.status });
  }

  function filteredGates() {
    const q = state.q.trim().toLowerCase();
    const gates = !q ? state.data.gates : state.data.gates.filter((g) => {
      const gal = state.data.galleries.find((x) => x.id === g.galleryId);
      return g.name.toLowerCase().includes(q) || (g.label ?? "").toLowerCase().includes(q) ||
        (gal ? gal.name.toLowerCase().includes(q) : false);
    });
    return [...gates].sort((a, b) => (dt(a.due) ?? 0) - (dt(b.due) ?? 0));
  }

  function buildBody() {
    if (state.error) {
      return h("div", { class: "gt-empty", role: "alert" },
        h("div", { class: "gt-empty-title", text: "Couldn't load the roadmap" }),
        h("p", { class: "gt-empty-body", text: "The portfolio data didn't arrive. Try again; if it keeps failing, the data file may be missing from this deployment." }),
        h("button", { class: "gt-btn primary", "data-key": "retry", onclick: () => load({ manual: true }), text: "Try again" }),
        h("p", { class: "gt-empty-detail", text: "Details: " + state.error })
      );
    }
    const allRows = buildRows(state.data, state.collapsed);
    const rows = filteredRows();
    const hasData = allRows.length > 0 || state.data.gates.length > 0;
    if (state.loading && !hasData) {
      return h("div", { class: "gt-empty" }, h("div", { class: "gt-empty-title", text: "Loading the roadmap…" }));
    }
    if (!hasData) {
      return h("div", { class: "gt-empty" },
        h("div", { class: "gt-empty-title", text: "No portfolio rows yet" }),
        h("p", { class: "gt-empty-body", text: "The data file has no locations, galleries or projects to show." })
      );
    }
    if (showAgenda()) return buildAgenda(rows);
    if (rows.length === 0) {
      return h("div", { class: "gt-empty" },
        h("div", { class: "gt-empty-title", text: "No rows match the current filter" }),
        h("button", { class: "gt-btn", "data-key": "clear", onclick: clearFilters, text: "Clear filter" })
      );
    }
    return buildGrid(rows);
  }

  /* ---------- phone agenda: what's next and what's at risk ---------- */
  function buildAgenda(rows) {
    const todayMs = dt(new Date().toISOString().slice(0, 10));
    const a = agenda(state.data, filteredGates(), rows, todayMs);
    const gateItem = (x, decided) => {
      const g = x.gate;
      const gs = gateStatus(g.status);
      const code = (g.label ?? "G") + " · " + galleryCode(x.gallery);
      return h("li", {},
        h("button", {
          class: "gt-agitem", "data-key": "ag-" + g.id,
          onclick: () => select({ type: "gate", id: g.id }),
          "aria-label": code + ", " + g.name + ", " + (gs ? gs.label + ", " : "") + "decision " + fmtFull(g.due) + ", " + relDays(x.days, decided)
        },
          h("div", { class: "gt-agtop" },
            h("span", { class: "gt-gatecode", text: code }),
            h("span", { class: "gt-agwhen" + (!decided && x.days < 0 ? " overdue" : ""), text: relDays(x.days, decided) })
          ),
          h("div", { class: "gt-agname", text: g.name }),
          h("div", { class: "gt-agsub", text: (x.gallery ? x.gallery.name + " · " : "") + fmtFull(g.due) }),
          h("div", { class: "gt-agmeta" },
            gs ? h("span", { class: "gt-pill " + (GATE_CLS[g.status] ?? ""), text: gs.label }) : null,
            g.readiness !== undefined
              ? h("span", { class: "gt-agready" },
                  h("span", { class: "gt-meter", "aria-hidden": "true" }, h("span", { style: { width: g.readiness + "%" } })),
                  h("span", { text: g.readiness + "% ready" }))
              : null
          )
        )
      );
    };
    const section = (title, items, emptyText) =>
      h("section", { class: "gt-agsection" },
        h("h2", { class: "gt-agtitle" }, h("span", { text: title }), h("span", { class: "gt-count", text: String(items.length) })),
        items.length ? h("ul", { class: "gt-aglist" }, items) : h("p", { class: "gt-agempty", text: emptyText })
      );
    return h("div", { class: "gt-agenda" },
      section("Next gate decisions", a.next.map((x) => gateItem(x, false)), "No open gates match."),
      section("At risk", a.atRisk.map((r) => {
        const st = recordStatus(r.status);
        return h("li", {},
          h("button", { class: "gt-agitem", "data-key": "ag-" + r.id, onclick: () => select({ type: "row", id: r.id }) },
            h("div", { class: "gt-agtop" },
              h("span", { class: "gt-gatecode", text: r.kind[0].toUpperCase() + r.kind.slice(1) }),
              st ? h("span", { class: "gt-pill " + st.cls, text: st.label }) : null
            ),
            h("div", { class: "gt-agname", text: r.name }),
            h("div", { class: "gt-agsub", text: rowDates(r) + (r.progress !== undefined ? " · " + r.progress + "% done" : "") })
          )
        );
      }), "Nothing at risk."),
      section("Decided", a.decided.map((x) => gateItem(x, true)), "No decided gates yet."),
      h("button", { class: "gt-btn gt-agcta", "data-key": "open-timeline", onclick: () => setPhoneView("timeline"), text: "Open the full timeline" })
    );
  }

  /* ---------- timeline grid ---------- */
  function buildGrid(rows) {
    const NW = nameW();
    const gates = filteredGates();
    const range = computeRange(rows, gates, Date.now());
    const dw = LEVELS[state.zoom].dw;
    const totalW = (range.end - range.start) / DAY * dw;
    const todayMs = dt(new Date().toISOString().slice(0, 10));
    const todayX = todayMs !== undefined && todayMs >= range.start && todayMs < range.end
      ? xOf(todayMs, range.start, dw) : undefined;
    const filtering = !!state.q.trim() || state.status !== undefined;
    const matches = filtering ? matchingIds(rows, { q: state.q, status: state.status }) : null;

    const grid = unitCells(state.zoom === "quarters" ? "quarter" : state.zoom === "months" ? "month" : "week",
      range.start, range.end, dw);
    const major = state.zoom !== "quarters"
      ? unitCells("quarter", range.start, range.end, dw)
      : unitCells("year", range.start, range.end, dw);

    return h("div", { class: "gt-scroll" },
      h("div", { class: "gt-inner", style: { width: px(NW + totalW) } },
        h("div", { class: "gt-head", style: { height: px(HEAD_H * 2) } },
          h("div", { class: "gt-head-name", style: { width: px(NW) }, text: "Portfolio" }),
          h("div", { class: "gt-head-lanes" },
            h("div", { class: "gt-head-lane", style: { width: px(totalW), height: px(HEAD_H) } },
              unitCells(LEVELS[state.zoom].bands[0], range.start, range.end, dw).map((c) =>
                h("span", { class: "gt-headcell primary", style: { left: px(c.x), width: px(c.w) }, title: c.label, text: c.label }))
            ),
            h("div", { class: "gt-head-lane", style: { width: px(totalW), height: px(HEAD_H) } },
              unitCells(LEVELS[state.zoom].bands[1], range.start, range.end, dw).map((c) =>
                h("span", { class: "gt-headcell", style: { left: px(c.x), width: px(c.w) }, text: c.label })),
              todayX !== undefined ? h("span", { class: "gt-today-tag", style: { left: px(todayX) }, text: "Today" }) : null
            )
          )
        ),
        h("div", { class: "gt-grid", style: { left: px(NW), width: px(totalW), top: "0" } },
          grid.map((c) => h("div", { class: "gt-vline" + (state.zoom === "quarters" ? " q" : ""), style: { left: px(c.x) } })),
          major.map((c) => h("div", { class: "gt-vline " + (state.zoom === "quarters" ? "y" : "q"), style: { left: px(c.x) } })),
          gates.map((g) => {
            const t = dt(g.due);
            return t === undefined ? null : h("div", { class: "gt-gateline", style: { left: px(xOf(t, range.start, dw)) } });
          }),
          todayX !== undefined ? h("div", { class: "gt-today", style: { left: px(todayX) } }) : null
        ),
        buildGateLane(range, dw, totalW, gates, NW),
        rows.map((r) => buildRow(r, range, dw, totalW, NW, matches))
      )
    );
  }

  function buildGateLane(range, dw, totalW, gates, NW) {
    const items = gates.map((g) => {
      const t = dt(g.due);
      if (t === undefined) return null;
      const gal = state.data.galleries.find((x) => x.id === g.galleryId);
      const text = (g.label ?? "G") + " · " + galleryCode(gal);
      return { g, gal, text, id: g.id, x: xOf(t, range.start, dw), w: text.length * 6.6 + 18 };
    }).filter(Boolean);
    const tiers = stackTiers(items, 6);
    const tierCount = Math.max(1, ...[...tiers.values()].map((t) => t + 1));
    return h("div", { class: "gt-row gt-gaterow", style: { height: px(LANE_H) } },
      h("div", { class: "gt-name", style: { width: px(NW) } },
        h("span", { class: "gt-lanelabel", text: "Gate decisions" })
      ),
      h("div", { class: "gt-lane", style: { width: px(totalW) } },
        items.map(({ g, gal, text, id, x }) => {
          const gs = gateStatus(g.status);
          const tier = tiers.get(id) ?? 0;
          const top = tierCount === 1 ? (LANE_H - CHIP_H) / 2 : 3 + Math.min(tier, 1) * (CHIP_H + 2);
          const aria = text + ", " + g.name + (gal ? ", " + gal.name : "") +
            (gs ? ", " + gs.label : "") +
            (g.readiness !== undefined ? ", readiness " + g.readiness + " percent" : "") +
            ", decision due " + fmtFull(g.due);
          return h("button", {
            class: "gt-chip " + (GATE_CLS[g.status] ?? "upcoming"), "data-key": "gate-" + g.id,
            style: { left: px(x), top: px(top) },
            onclick: () => select({ type: "gate", id: g.id }),
            title: g.name + " · " + fmtFull(g.due),
            "aria-label": aria
          },
            h("span", { class: "gt-chip-fill", style: { width: (g.readiness ?? 0) + "%" } }),
            h("span", { class: "gt-chip-label", text })
          );
        })
      )
    );
  }

  function buildRow(r, range, dw, totalW, NW, matches) {
    const st = recordStatus(r.status);
    const summaryBar = r.kind === "location";
    const x = r.startMs !== undefined ? xOf(r.startMs, range.start, dw) : undefined;
    const w = r.startMs !== undefined && r.endMs !== undefined ? widthOf(r.startMs, r.endMs, dw) : undefined;
    const bx = r.baselineStartMs !== undefined ? xOf(r.baselineStartMs, range.start, dw) : undefined;
    const bw = r.baselineStartMs !== undefined && r.baselineEndMs !== undefined
      ? widthOf(r.baselineStartMs, r.baselineEndMs, dw) : undefined;
    const dates = rowDates(r);
    const aria = r.name + (st ? ", " + st.label : "") +
      (r.progress !== undefined ? ", " + r.progress + " percent complete" : "") +
      (dates ? ", " + dates : "");
    const selected = state.selected && state.selected.type === "row" && state.selected.id === r.id;
    const context = matches && !matches.has(r.id);
    const collapsed = state.collapsed.has(r.id);

    let label = null;
    if (!summaryBar && x !== undefined && w !== undefined) {
      const lw = r.name.length * 6.2 + 4;
      const after = x + Math.max(w, 6) + 8;
      label = after + lw <= totalW
        ? h("span", { class: "gt-barlabel", "aria-hidden": "true", style: { left: px(after) }, text: r.name })
        : h("span", { class: "gt-barlabel end", "aria-hidden": "true", style: { left: px(Math.max(0, x - 8 - lw)), width: px(lw) }, text: r.name });
    }

    return h("div", {
      class: "gt-row depth" + r.depth + (selected ? " selected" : "") + (context ? " context" : ""),
      style: { height: px(ROW_H) }
    },
      h("div", { class: "gt-name", style: { width: px(NW) } },
        r.collapsible
          ? h("button", {
              class: "gt-chev" + (collapsed ? " collapsed" : ""), "data-key": "chev-" + r.id,
              "aria-expanded": String(!collapsed),
              "aria-label": (collapsed ? "Expand " : "Collapse ") + r.name,
              onclick: () => toggle(r.id)
            }, h("span", { class: "gt-chev-icon", "aria-hidden": "true" }))
          : h("span", { class: "gt-chev-sp" }),
        h("span", { class: "gt-pill " + (st ? st.cls : ""), text: st ? st.label : r.kind }),
        h("span", { class: "gt-rowname", title: r.name, text: r.name })
      ),
      h("div", { class: "gt-lane", style: { width: px(totalW) } },
        bx !== undefined && bw !== undefined
          ? h("span", { class: "gt-ghost", style: { left: px(bx), width: px(bw) }, "aria-hidden": "true" })
          : null,
        x !== undefined && w !== undefined
          ? h("button", {
              class: "gt-bar " + (summaryBar ? "summary" : "st-" + (st ? st.cls : "none")), "data-key": "bar-" + r.id,
              style: { left: px(x), width: px(Math.max(w, 6)) },
              onclick: () => select({ type: "row", id: r.id }),
              title: aria, "aria-label": aria
            },
              h("span", { class: "gt-fill", "aria-hidden": "true", style: { width: (r.progress ?? 0) + "%" } })
            )
          : null,
        label
      )
    );
  }

  function buildLegend() {
    if (state.error || showAgenda() || (state.loading && !state.data.locations.length)) return null;
    const item = (cls, text) => h("li", {}, h("span", { class: "gt-key " + cls, "aria-hidden": "true" }), h("span", { text }));
    return h("footer", { class: "gt-legend", "aria-label": "Legend" },
      h("ul", {},
        item("k-progress", "Filled part = progress"),
        item("k-baseline", "Dashed outline = baseline"),
        item("k-summary", "Location span"),
        item("k-gate", "Gate decision, fill = readiness"),
        item("k-today", "Today")
      ),
      h("p", { class: "gt-keys", text: "Keys: / filter · 1–3 zoom · T today · Esc close" })
    );
  }

  function buildDrawer() {
    if (!state.selected) return null;
    const sel = state.selected;
    let title, kind, fields, action;
    if (sel.type === "gate") {
      const g = state.data.gates.find((x) => x.id === sel.id);
      if (!g) return null;
      const gs = gateStatus(g.status);
      const gal = state.data.galleries.find((x) => x.id === g.galleryId);
      title = (g.label ? g.label + " · " : "") + g.name;
      kind = "Gate decision";
      fields = [
        ["Gallery", gal ? gal.name : g.galleryId],
        ["Decision due", fmtFull(g.due)],
        ["Status", gs ? gs.label : "—"]
      ];
      if (g.readiness !== undefined) fields.push(["__progress", g.readiness, "Readiness"]);
      const decision = gateDecisionLabel(g.decision);
      if (decision) {
        fields.push(["Decision", decision]);
        if (g.decisionDate) fields.push(["Decision date", fmtFull(g.decisionDate)]);
        if (g.decisionBy) fields.push(["Decision by", g.decisionBy]);
      } else {
        fields.push(["Decision", "Not decided yet"]);
      }
      fields.push(["Forum", g.forum ?? "—"], ["Exit criteria", g.criteriaNote ?? "—"]);
      action = { route: { screen: "gate", id: g.id }, label: "Open gate review" };
    } else {
      const all = buildRows(state.data, new Set());
      const r = all.find((x) => x.id === sel.id);
      if (!r) return null;
      const rec = r.kind === "location"
        ? state.data.locations.find((x) => x.id === r.id)
        : r.kind === "gallery"
          ? state.data.galleries.find((x) => x.id === r.id)
          : state.data.projects.find((x) => x.id === r.id);
      const st = recordStatus(r.status);
      const parent = r.parentId ? (all.find((x) => x.id === r.parentId) || {}).name : undefined;
      title = r.name;
      kind = r.kind[0].toUpperCase() + r.kind.slice(1);
      fields = [
        ...(parent ? [["Part of", parent]] : []),
        ["Status", st ? st.label : "—"],
        ["Dates", rowDates(r) || "—"]
      ];
      if (r.baselineStartMs !== undefined && r.baselineEndMs !== undefined) {
        const s = new Date(r.baselineStartMs).toISOString().slice(0, 10);
        const e = new Date(r.baselineEndMs - DAY).toISOString().slice(0, 10);
        fields.push(["Baseline", fmtFull(s) + " to " + fmtFull(e)]);
      }
      if (r.progress !== undefined) fields.push(["__progress", r.progress, "Progress"]);
      if (rec && rec.budget !== undefined) fields.push(["Approved budget", "$" + rec.budget.toLocaleString("en-US")]);
      if (r.kind === "project" && projectContext(state.data, r.id)) {
        action = { route: { screen: "project", id: r.id }, label: "Open project workspace" };
      } else if (r.kind === "gallery") {
        const gs = state.data.gates.filter((x) => x.galleryId === r.id);
        const open = gs.find((x) => x.status !== 100000002 && x.status !== 100000003) ?? gs[gs.length - 1];
        if (open) action = { route: { screen: "gate", id: open.id }, label: "Open " + (open.label ? open.label + " " : "") + "gate review" };
      }
    }
    const trap = (e) => {
      if (e.key !== "Tab" || !view || !view.drawerEl || typeof view.drawerEl.querySelectorAll !== "function") return;
      const f = [...view.drawerEl.querySelectorAll("button, [href], input, [tabindex]:not([tabindex='-1'])")];
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1];
      const a = document.activeElement;
      if (e.shiftKey && (a === first || a === view.drawerEl)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    };
    return h("div", { class: "gt-overlay" },
      h("div", { class: "gt-scrim", onclick: closeDrawer, "aria-hidden": "true" }),
      h("aside", {
        class: "gt-drawer", role: "dialog", "aria-modal": "true",
        "aria-label": title, tabindex: "-1", onkeydown: trap
      },
        h("div", { class: "gt-drawer-head" },
          h("div", { class: "gt-drawer-titles" },
            h("div", { class: "gt-drawer-kind", text: kind }),
            h("h2", { class: "gt-drawer-title", text: title })
          ),
          h("button", { class: "gt-drawer-close", onclick: closeDrawer, "aria-label": "Close details" },
            h("span", { class: "gt-x", "aria-hidden": "true" }))
        ),
        h("div", { class: "gt-drawer-body" },
          h("dl", { class: "gt-fields" },
            fields.map(([k, v, label]) => k === "__progress"
              ? h("div", { class: "gt-field" },
                  h("dt", { text: label }),
                  h("dd", { class: "gt-progress-row" },
                    h("div", {
                      class: "gt-progress", role: "progressbar",
                      "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(v),
                      "aria-label": label
                    }, h("span", { style: { width: v + "%" } })),
                    h("span", { class: "gt-progress-val", text: v + "%" })
                  )
                )
              : h("div", { class: "gt-field" },
                  h("dt", { text: k }),
                  h("dd", { text: String(v) })
                )
            )
          )
        ),
        action
          ? h("div", { class: "gt-drawer-foot" },
              h("a", {
                href: formatRoute(action.route), class: "gt-btn primary", "data-key": "drawer-open",
                onclick: (e) => { if (e && typeof e.preventDefault === "function") e.preventDefault(); navigate(action.route); },
                text: action.label
              }))
          : null
      )
    );
  }

  return {
    state, load, render, toggle, select, closeDrawer,
    setQuery, setStatusFilter, clearFilters, setZoom, setPhoneView,
    navigate, setRaidFilter, setBoardQuery,
    exportCSV, exportJSON
  };
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  const root = document.getElementById("app");
  if (root) {
    const app = createApp(root);
    app.load();
  }
}
