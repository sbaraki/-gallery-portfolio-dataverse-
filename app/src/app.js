/* Gallery Portfolio app shell: router, timeline renderer and every interaction that changes data.
 * Vanilla ES modules, no build step. Data comes from an adapter (src/store.js contract): the local
 * adapter (sample data/portfolio.json + edits kept in this browser) by default, or the Dataverse
 * adapter the code app passes in (code-app/src/main.js). All writes go through mutate(): applied
 * optimistically, saved by the adapter, rolled back with an error notice if the save fails. */

import { DAY, HEAD_H, LANE_H, LEVELS, ROW_H, dt, fmtFull, unitCells, widthOf, xOf } from "./timelineMath.js";
import { gateDecisionLabel, gateStatus, recordStatus } from "./choices.js";
import { EMPTY_DATA, buildRows, computeRange, normalizeData, rowDates, validateData } from "./model.js";
import {
  agenda, applyFilters, decodeState, encodeState, galleryCode, matchingIds, relDays,
  stackTiers, statusesInUse, toCSV
} from "./view.js";
import { formatRoute, gatesOfProject, parseRoute, projectContext } from "./workspace.js";
import { createScreens } from "./screens.js";
import { COLLECTIONS, addDays, applyOp, createLocalAdapter, diff, inverseOp, isTempId, replaceId, tempId, todayIso } from "./store.js";
import { createForms, formState, readForm } from "./forms.js";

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
  /* Where records come from and go to (see src/store.js). A bare loadData (older hosts) is read-only. */
  const adapter = opts.adapter
    ?? (opts.loadData ? { kind: "custom", readOnly: true, load: opts.loadData } : createLocalAdapter({ fetchImpl, dataUrl, storage: opts.storage }));
  const source = {
    badge: adapter.kind === "local" ? { label: "Sample data", kind: "sample", title: "Edits are saved in this browser only" } : undefined,
    user: undefined,
    errorHint: "The portfolio data didn't arrive. Try again; if it keeps failing, the data file may be missing from this deployment.",
    emptyHint: "Nothing here yet. Create a location to start your portfolio.",
    ...(opts.source ?? {})
  };
  const canEdit = () => !adapter.readOnly && !state.error;
  const state = {
    data: EMPTY_DATA, loading: true, error: undefined,
    zoom: "quarters", collapsed: new Set(), selected: null, lastFocusKey: null,
    q: "", status: undefined, phoneView: "agenda", notice: "", noticeAction: null, noticeError: false,
    route: { screen: "timeline" }, lastTop: "timeline", raidFilter: undefined, boardQ: "",
    dialog: null, dialogReturnKey: null, saving: 0, lastSaved: undefined, gateDraft: {}
  };
  let view = null;
  let noticeTimer = null;
  /** tmp id -> promise of the saved id, so edits made before a create returns still reach the server. */
  const pendingIds = new Map();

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
    if (state.dialog) { if (e.key === "Escape") closeDialog(); return; }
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
      const data = validateData(normalizeData(await adapter.load()));
      state.data = data; state.loading = false; state.loadedAt = Date.now();
      if (opt.manual) notify("Portfolio refreshed");
    } catch (e) {
      state.error = String(e && e.message ? e.message : e);
      state.errorHint = e && e.hint !== undefined ? e.hint : source.errorHint;
      state.loading = false;
    }
    render();
  }

  /** Transient toast. opts.action = { label, run } adds a button (Undo); opts.error keeps it up longer. */
  function notify(msg, o = {}) {
    state.notice = msg;
    state.noticeAction = o.action ?? null;
    state.noticeError = !!o.error;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { state.notice = ""; state.noticeAction = null; noticeTimer = null; render(); }, o.error ? 9000 : o.action ? 6500 : 3500);
    if (noticeTimer && typeof noticeTimer.unref === "function") noticeTimer.unref();
    render();
  }

  /* ---------------- writes ---------------- */

  async function realId(id) {
    return isTempId(id) && pendingIds.has(id) ? pendingIds.get(id) : id;
  }

  async function resolveRefs(rec) {
    const out = { ...rec };
    for (const [k, v] of Object.entries(out)) if (k.endsWith("Id") && isTempId(v)) out[k] = await realId(v);
    return out;
  }

  /**
   * Apply an op now, save it through the adapter, roll back on failure.
   * @returns {Promise<string|undefined|false>} the saved id for creates, false when the save failed.
   */
  async function mutate(op, o = {}) {
    if (!canEdit()) { notify("This view is read-only.", { error: true }); return false; }
    let applied = op;
    if (op.type === "create") applied = { ...op, record: { ...op.record, id: op.record.id ?? tempId(op.collection) } };
    const inverse = o.undo === false ? null : inverseOp(state.data, applied);
    state.data = applyOp(state.data, applied);
    state.saving += 1;
    if (!o.silent) render();
    let resolve;
    if (applied.type === "create") pendingIds.set(applied.record.id, new Promise((r) => { resolve = r; }));
    try {
      let savedId;
      if (applied.type === "create") {
        const { id: _tmp, ...rec } = applied.record;
        const res = await adapter.create(applied.collection, await resolveRefs(rec));
        savedId = res && res.id ? res.id : undefined;
        if (savedId) {
          state.data = replaceId(state.data, applied.collection, applied.record.id, savedId);
          if (state.route.id === applied.record.id) state.route = { ...state.route, id: savedId };
        }
        resolve(savedId ?? applied.record.id);
      } else if (applied.type === "update") {
        await adapter.update(applied.collection, await realId(applied.id), await resolveRefs(applied.patch));
      } else {
        await adapter.remove(applied.collection, await realId(applied.id));
      }
      state.saving -= 1;
      state.lastSaved = Date.now();
      if (applied.type === "create" && !savedId) await load(); // adapter couldn't report the new id: re-read
      if (o.message) {
        const undo = inverse && savedId !== undefined && inverse.type === "delete" ? { ...inverse, id: savedId } : inverse;
        notify(o.message, undo && o.undo !== false ? { action: { label: "Undo", run: () => mutate(undo, { message: "Undone", undo: false }) } } : {});
      } else render();
      return applied.type === "create" ? (savedId ?? applied.record.id) : undefined;
    } catch (e) {
      if (resolve) resolve(applied.record.id);
      state.saving -= 1;
      // roll back: undo this op against whatever else has changed since
      if (inverse) state.data = applyOp(state.data, inverse);
      else await load();
      notify("Couldn't save: " + String(e && e.message ? e.message : e), { error: true });
      return false;
    }
  }

  function update(collection, id, patch, message) {
    const cur = state.data[collection].find((r) => r.id === id);
    const changed = cur ? diff(cur, { ...cur, ...patch }) : patch;
    if (!Object.keys(changed).length) return Promise.resolve(undefined);
    return mutate({ type: "update", collection, id, patch: changed }, { message });
  }

  function create(collection, record, message) {
    return mutate({ type: "create", collection, record }, { message });
  }

  /* ---------------- dialogs ---------------- */

  /** Open the create/edit form for a collection. o: { id, defaults, title, hide, submitLabel, subtitle }. */
  function openForm(collection, o = {}) {
    if (!canEdit()) return;
    const returnKey = typeof document !== "undefined" ? attrOf(document.activeElement, "data-key") ?? null : null;
    state.selected = null;
    state.dialog = { ...formState(state.data, collection, o), title: o.title, hide: o.hide, submitLabel: o.submitLabel, subtitle: o.subtitle, after: o.after };
    state.dialogReturnKey = returnKey;
    render();
    focusFirstField();
  }

  function askDelete(collection, id) {
    if (!canEdit()) return;
    const returnKey = state.dialog ? state.dialogReturnKey : (typeof document !== "undefined" ? attrOf(document.activeElement, "data-key") ?? null : null);
    state.selected = null;
    state.dialog = { kind: "confirm", collection, id };
    state.dialogReturnKey = returnKey;
    render();
    const el = view && findByAttr(view.el, "data-key", "confirm-cancel");
    if (el && typeof el.focus === "function") el.focus();
  }

  function closeDialog() {
    const key = state.dialogReturnKey;
    state.dialog = null;
    state.dialogReturnKey = null;
    render();
    if (key) focusKey(key);
  }

  function focusFirstField() {
    if (!view || typeof view.el.querySelector !== "function") return;
    const f = view.el.querySelector(".gt-dialog [aria-invalid='true'], .gt-dialog input:not([disabled]), .gt-dialog select, .gt-dialog textarea");
    if (f && typeof f.focus === "function") f.focus();
  }

  async function saveDialog(dlg) {
    const { record, errors, lineErrors } = readForm(state.data, dlg);
    dlg.errors = errors;
    dlg.lineErrors = lineErrors;
    if (Object.keys(errors).length || lineErrors.some(Boolean)) { render(); focusFirstField(); return; }
    const label = COLLECTIONS[dlg.collection].label;
    const lines = dlg.lines;
    const returnKey = state.dialogReturnKey;
    state.dialog = null;
    state.dialogReturnKey = null;
    render();
    let id = dlg.id;
    if (dlg.id) {
      const res = await update(dlg.collection, dlg.id, record, label + " saved");
      if (res === false) return;
    } else {
      id = await create(dlg.collection, record, label + " created");
      if (id === false) return;
    }
    if (lines) await saveLines(id, lines, dlg.removedLines);
    if (typeof dlg.after === "function") dlg.after(id);
    else if (returnKey) focusKey(returnKey);
  }

  /** Expense line items: create new ones, update changed ones, delete removed ones. */
  async function saveLines(expenseId, lines, removed) {
    for (const lid of removed ?? []) await mutate({ type: "delete", collection: "expenseLines", id: lid }, { undo: false, silent: true });
    for (const l of lines) {
      const rec = { name: String(l.name).trim(), amount: l.amount, expenseId };
      if (l.id) {
        const cur = state.data.expenseLines.find((x) => x.id === l.id);
        const patch = cur ? diff(cur, { ...cur, ...rec }) : rec;
        if (Object.keys(patch).length) await mutate({ type: "update", collection: "expenseLines", id: l.id, patch }, { undo: false, silent: true });
      } else {
        await mutate({ type: "create", collection: "expenseLines", record: rec }, { undo: false, silent: true });
      }
    }
    render();
  }

  async function confirmDelete(dlg) {
    const rec = state.data[dlg.collection].find((r) => r.id === dlg.id);
    const label = COLLECTIONS[dlg.collection].label;
    state.dialog = null;
    state.dialogReturnKey = null;
    // leave a screen whose record is going away
    if (state.route.id === dlg.id || (dlg.collection !== "raidItems" && dlg.collection !== "expenses" && dlg.collection !== "expenseLines" && state.route.screen !== "timeline" && state.route.screen !== "board" && !recordStillVisible(dlg))) {
      navigate({ screen: state.lastTop ?? "timeline" });
    }
    await mutate({ type: "delete", collection: dlg.collection, id: dlg.id }, { message: label + " deleted" + (rec ? ": " + rec.name : "") });
  }

  function recordStillVisible(dlg) {
    const after = applyOp(state.data, { type: "delete", collection: dlg.collection, id: dlg.id });
    const r = state.route;
    if (r.screen === "project") return after.projects.some((p) => p.id === r.id);
    if (r.screen === "gate") return after.gates.some((g) => g.id === r.id);
    return true;
  }

  /** Reset local sample edits (local adapter only). */
  async function resetSample() {
    if (typeof adapter.reset !== "function") return;
    adapter.reset();
    await load();
    notify("Sample data restored");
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
    const qs = encodeState({ zoom: state.zoom, q: state.q, status: state.status, collapsed: state.collapsed }, location.search);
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
    const modal = !!state.selected || !!state.dialog;
    const app = h("div", { class: "gt-app" },
      h("header", { class: "gt-appbar", inert: modal },
        h("div", { class: "gt-appicon", "aria-hidden": "true" },
          h("span", { class: "gt-appicon-bar a" }), h("span", { class: "gt-appicon-bar b" }), h("span", { class: "gt-appicon-bar c" })
        ),
        h("div", { class: "gt-apptitles" },
          h("div", { class: "gt-apptitle", text: "Gallery Portfolio" }),
          h("div", { class: "gt-appsub", text: "Portfolio delivery" })
        ),
        buildNav(),
        h("div", { class: "gt-appbar-right" },
          h("span", { class: "gt-savestate", role: "status", "aria-live": "polite", text: saveState() }),
          source.badge
            ? h("span", { class: "gt-source " + (source.badge.kind ?? ""), title: source.badge.title, text: source.badge.label })
            : null,
          source.user ? h("span", { class: "gt-user", title: source.user, text: source.user }) : null,
          canEdit() && !state.loading ? newMenu() : null
        )
      ),
      h("main", { class: "gt-root", inert: modal }, ...buildMain()),
      buildDrawer(),
      forms.dialog(),
      h("div", { class: "gt-notice" + (state.notice ? " show" : "") + (state.noticeError ? " error" : ""), role: state.noticeError ? "alert" : "status", "aria-live": "polite" },
        h("span", { text: state.notice }),
        state.noticeAction
          ? h("button", {
              class: "gt-notice-act", "data-key": "notice-action",
              onclick: () => { const a = state.noticeAction; state.notice = ""; state.noticeAction = null; render(); a.run(); }
            }, state.noticeAction.label)
          : null)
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

  function saveState() {
    if (state.saving > 0) return "Saving…";
    if (state.lastSaved) return adapter.kind === "local" ? "Saved in this browser" : "All changes saved";
    return "";
  }

  /** App-bar "New" menu: create any top-level record from anywhere. */
  function newMenu() {
    const item = (label, collection, defaults) => h("button", {
      class: "gt-menu-item", "data-key": "new-" + collection,
      onclick: (e) => { closeMenus(e); openForm(collection, { defaults: defaults() }); }
    }, label);
    const r = state.route;
    const ctxProject = r.screen === "project" ? state.data.projects.find((p) => p.id === r.id) : undefined;
    const ctxGateProject = r.screen === "gate" ? state.data.projects.find((p) => p.id === state.data.gates.find((g) => g.id === r.id)?.projectId) : undefined;
    const ctxGallery = ctxProject ? ctxProject.galleryId : ctxGateProject ? ctxGateProject.galleryId : undefined;
    const ctxProjectForGate = ctxProject ?? ctxGateProject;
    return h("details", { class: "gt-menu gt-newmenu" },
      h("summary", { class: "gt-btn primary", "data-key": "new", "aria-label": "New" }, h("span", { class: "gt-plus", "aria-hidden": "true" }), h("span", { class: "gt-newlabel", text: "New" })),
      h("div", { class: "gt-menu-pop", role: "group", "aria-label": "Create" },
        item("Project", "projects", () => ({ galleryId: ctxGallery, status: 100000000, progress: 0, start: todayIso() })),
        item("Gate", "gates", () => ({ projectId: ctxProjectForGate?.id, status: 100000000, due: addDays(todayIso(), 30) })),
        item("Gallery", "galleries", () => ({ status: 100000000, progress: 0 })),
        item("Location", "locations", () => ({ status: 100000000, progress: 0, color: "#3E85D6" })),
        ctxProject ? h("div", { class: "gt-menu-sep", role: "separator" }) : null,
        ctxProject ? item("RAID item in this project", "raidItems", () => ({ projectId: ctxProject.id, type: 100000000, priority: 100000001, status: 100000000 })) : null,
        ctxProject ? item("Expense request in this project", "expenses", () => ({ projectId: ctxProject.id, status: 100000000, step: 1, date: todayIso() })) : null
      ));
  }

  function closeMenus(e) {
    const d = e && e.target && typeof e.target.closest === "function" ? e.target.closest("details") : null;
    if (d) d.open = false;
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
    h, state, setRaidFilter, setBoardQuery, canEdit, openForm, askDelete, update, create, render, focusKey,
    user: () => source.user,
    todayMs: () => dt(todayIso())
  });

  const forms = createForms({
    h, state, render, focusKey, askDelete, confirmDelete,
    save: saveDialog, close: closeDialog
  });

  function datasetSummary() {
    const d = state.data;
    if (state.loading && !d.locations.length) return "Loading…";
    if (state.error) return "";
    return d.locations.length + " locations · " + d.galleries.length + " galleries · " +
      d.projects.length + " projects · " + d.gates.length + " gates" +
      (source.badge && state.loadedAt && adapter.kind !== "local" ? " · updated " + new Date(state.loadedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "");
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
        h("button", {
          class: "gt-btn", "data-key": "refresh", onclick: () => load({ manual: true }), disabled: state.loading,
          "aria-label": "Reload portfolio data", text: state.loading ? "Loading…" : "Refresh"
        }),
        h("details", { class: "gt-menu" },
          h("summary", { class: "gt-btn", "data-key": "export" }, h("span", { text: "Export" }), h("span", { class: "gt-caret", "aria-hidden": "true" })),
          h("div", { class: "gt-menu-pop", role: "group", "aria-label": "Export" },
            h("button", { class: "gt-menu-item", onclick: () => download("portfolio.csv", exportCSV(), "text/csv"), text: "CSV spreadsheet" }),
            h("button", { class: "gt-menu-item", onclick: () => download("portfolio.json", exportJSON(), "application/json"), text: "JSON data" }),
            typeof adapter.reset === "function"
              ? h("button", { class: "gt-menu-item", "data-key": "reset-sample", onclick: (e) => { closeMenus(e); resetSample(); }, text: "Discard my sample edits" })
              : null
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
      const prj = state.data.projects.find((x) => x.id === g.projectId);
      return g.name.toLowerCase().includes(q) || (g.label ?? "").toLowerCase().includes(q) ||
        (prj ? prj.name.toLowerCase().includes(q) : false);
    });
    return [...gates].sort((a, b) => (dt(a.due) ?? 0) - (dt(b.due) ?? 0));
  }

  function buildBody() {
    if (state.error) {
      return h("div", { class: "gt-empty", role: "alert" },
        h("div", { class: "gt-empty-title", text: "Couldn't load the roadmap" }),
        h("p", { class: "gt-empty-body", text: state.errorHint ?? source.errorHint }),
        h("button", { class: "gt-btn primary", "data-key": "retry", onclick: () => load({ manual: true }), disabled: state.loading, text: state.loading ? "Retrying…" : "Try again" }),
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
        h("p", { class: "gt-empty-body", text: source.emptyHint }),
        canEdit() ? h("button", { class: "gt-btn primary", "data-key": "empty-new", onclick: () => openForm("locations", { defaults: { status: 100000000, progress: 0, color: "#3E85D6" } }), text: "New location" }) : null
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
      const prj = state.data.projects.find((x) => x.id === g.projectId);
      const text = (g.label ?? "G") + " · " + (prj ? galleryCode({ name: prj.name, id: prj.id }) : "");
      return { g, gal: prj, text, id: g.id, x: xOf(t, range.start, dw), w: text.length * 6.6 + 18 };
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
            onclick: () => { if (!dragJustEnded) select({ type: "gate", id: g.id }); },
            onpointerdown: (e) => startDrag(e, { collection: "gates", id: g.id, mode: "due", name: g.name }),
            onkeydown: (e) => keyNudge(e, { collection: "gates", id: g.id, mode: "due", name: g.name }),
            title: g.name + " · " + fmtFull(g.due) + (canEdit() ? " · drag to change the date" : ""),
            "aria-label": aria + (canEdit() ? ". Alt plus arrow keys move it a day" : "")
          },
            h("span", { class: "gt-chip-fill", style: { width: (g.readiness ?? 0) + "%" } }),
            h("span", { class: "gt-chip-label", text })
          );
        })
      )
    );
  }

  /* ---------- drag to reschedule ---------- */

  let dragJustEnded = false;

  /** What dragging a row's bar edits: only rows whose record has its own start and finish. */
  function dragSpec(r, mode) {
    const collection = r.kind === "location" ? "locations" : r.kind === "gallery" ? "galleries" : "projects";
    const rec = state.data[collection].find((x) => x.id === r.id);
    if (!rec || !rec.start || !rec.end) return null;
    return { collection, id: r.id, mode, name: r.name };
  }

  function shiftPatch(spec, days) {
    const rec = state.data[spec.collection].find((x) => x.id === spec.id);
    if (!rec) return null;
    if (spec.mode === "due") return { due: addDays(rec.due, days) };
    if (spec.mode === "end") {
      const end = addDays(rec.end, days);
      return { end: end < rec.start ? rec.start : end };
    }
    return { start: addDays(rec.start, days), end: addDays(rec.end, days) };
  }

  function describePatch(spec, patch) {
    if (patch.due) return spec.name + " moved to " + fmtFull(patch.due);
    if (patch.start) return spec.name + " moved to " + fmtFull(patch.start) + " – " + fmtFull(patch.end);
    return spec.name + " now finishes " + fmtFull(patch.end);
  }

  function startDrag(e, spec) {
    if (!spec || !canEdit() || (e.button !== undefined && e.button !== 0) || typeof window === "undefined") return;
    const el = e.currentTarget && e.currentTarget.classList?.contains("gt-handle") ? e.currentTarget.parentElement : e.currentTarget;
    if (!el || !el.style) return;
    const dw = LEVELS[state.zoom].dw;
    const x0 = e.clientX, left0 = parseFloat(el.style.left) || 0, w0 = el.offsetWidth || parseFloat(el.style.width) || 0;
    let days = 0, moved = false, tip = null;
    const onMove = (ev) => {
      const dx = ev.clientX - x0;
      if (!moved && Math.abs(dx) < 4) return;
      if (!moved) {
        moved = true;
        el.classList.add("dragging");
        tip = document.createElement("span");
        tip.className = "gt-dragtip";
        el.parentElement?.appendChild(tip);
      }
      days = Math.round(dx / dw);
      if (spec.mode === "end") el.style.width = px(Math.max(dw, w0 + days * dw));
      else el.style.left = px(left0 + days * dw);
      const patch = shiftPatch(spec, days);
      if (tip && patch) {
        tip.textContent = (days > 0 ? "+" : "") + days + "d · " + (patch.due ? fmtFull(patch.due) : patch.start ? fmtFull(patch.start) + " – " + fmtFull(patch.end) : "ends " + fmtFull(patch.end));
        tip.style.left = px(spec.mode === "end" ? left0 + Math.max(dw, w0 + days * dw) : parseFloat(el.style.left));
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (tip) tip.remove();
      if (!moved) return;
      dragJustEnded = true;
      setTimeout(() => { dragJustEnded = false; }, 0);
      el.classList.remove("dragging");
      const patch = days ? shiftPatch(spec, days) : null;
      if (!patch) { render(); return; }
      update(spec.collection, spec.id, patch, describePatch(spec, patch));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  /** Keyboard rescheduling on a focused bar or chip: Alt+←/→ moves it a day (Shift: a week); Alt+[ / ] change a bar's finish. */
  function keyNudge(e, spec) {
    if (!spec || !canEdit() || !e.altKey) return;
    let days = 0, mode = spec.mode;
    if (e.key === "ArrowLeft") days = e.shiftKey ? -7 : -1;
    else if (e.key === "ArrowRight") days = e.shiftKey ? 7 : 1;
    else if (e.key === "[" && mode === "move") { days = -1; mode = "end"; }
    else if (e.key === "]" && mode === "move") { days = 1; mode = "end"; }
    if (!days) return;
    e.preventDefault?.();
    const s2 = { ...spec, mode };
    const patch = shiftPatch(s2, days);
    if (patch) update(spec.collection, spec.id, patch, describePatch(s2, patch));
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
              onclick: () => { if (!dragJustEnded) select({ type: "row", id: r.id }); },
              onpointerdown: (e) => startDrag(e, dragSpec(r, "move")),
              onkeydown: (e) => keyNudge(e, dragSpec(r, "move")),
              title: aria, "aria-label": aria
            },
              h("span", { class: "gt-fill", "aria-hidden": "true", style: { width: (r.progress ?? 0) + "%" } }),
              canEdit() && dragSpec(r, "end")
                ? h("span", { class: "gt-handle", "aria-hidden": "true", onpointerdown: (e) => { e.stopPropagation?.(); startDrag(e, dragSpec(r, "end")); } })
                : null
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
      h("p", { class: "gt-keys", text: (canEdit() ? "Drag a bar to reschedule, its right edge to change the finish · " : "") + "Keys: / filter · 1–3 zoom · T today · Esc close" }),
      h("span", { class: "gt-summary", text: datasetSummary() })
    );
  }

  function buildDrawer() {
    if (!state.selected) return null;
    const sel = state.selected;
    let title, kind, fields, action, edit, extras = [];
    if (sel.type === "gate") {
      const g = state.data.gates.find((x) => x.id === sel.id);
      if (!g) return null;
      const gs = gateStatus(g.status);
      const prj = state.data.projects.find((x) => x.id === g.projectId);
      title = (g.label ? g.label + " · " : "") + g.name;
      kind = "Gate decision";
      fields = [
        ["Project", prj ? prj.name : g.projectId],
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
      edit = ["gates", g.id];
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
      edit = [r.kind === "location" ? "locations" : r.kind === "gallery" ? "galleries" : "projects", r.id];
      if (r.kind === "location") {
        extras.push(["Add gallery", () => openForm("galleries", { defaults: { locationId: r.id, status: 100000000, progress: 0 } })]);
      } else if (r.kind === "gallery") {
        extras.push(["Add project", () => openForm("projects", { defaults: { galleryId: r.id, status: 100000000, progress: 0, start: todayIso() } })]);
      }
      if (r.kind === "project" && projectContext(state.data, r.id)) {
        action = { route: { screen: "project", id: r.id }, label: "Open project workspace" };
        const ps = gatesOfProject(state.data, r.id);
        const pg = ps.find((x) => x.status !== 100000002 && x.status !== 100000003) ?? ps[ps.length - 1];
        if (pg) extras.push(["Open " + (pg.label ? pg.label + " " : "") + "gate review", () => setRoute({ screen: "gate", id: pg.id })]);
      } else if (r.kind === "gallery") {
        const gs = state.data.projects.filter((p) => p.galleryId === r.id).flatMap((p) => gatesOfProject(state.data, p.id));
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
        action || (edit && canEdit())
          ? h("div", { class: "gt-drawer-foot" },
              edit && canEdit()
                ? h("div", { class: "gt-drawer-acts" },
                    h("button", { class: "gt-btn", "data-key": "drawer-edit", onclick: () => openForm(edit[0], { id: edit[1] }) }, "Edit"),
                    extras.map(([label, fn], i) => h("button", { class: "gt-btn", "data-key": "drawer-x" + i, onclick: fn }, label)))
                : null,
              action
                ? h("a", {
                    href: formatRoute(action.route), class: "gt-btn primary", "data-key": "drawer-open",
                    onclick: (e) => { if (e && typeof e.preventDefault === "function") e.preventDefault(); navigate(action.route); },
                    text: action.label
                  })
                : null)
          : null
      )
    );
  }

  return {
    state, source, adapter, load, render, toggle, select, closeDrawer,
    mutate, update, create, openForm, askDelete, closeDialog, saveDialog, confirmDelete, resetSample,
    setQuery, setStatusFilter, clearFilters, setZoom, setPhoneView,
    navigate, setRaidFilter, setBoardQuery,
    exportCSV, exportJSON
  };
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  const root = document.getElementById("app");
  // data-boot="external": a host page (the code app's main.js) creates the app with its own adapter.
  if (root && root.getAttribute("data-boot") !== "external") {
    const app = createApp(root);
    app.load();
  }
}
