/* Standalone Gantt roadmap renderer. Vanilla ES modules, no build step, no Dataverse:
 * data comes from data/portfolio.json (see scripts/from-seed.mjs). When served by
 * scripts/api.mjs (`npm run api`), an agent/editor API is available at /api/* and the
 * details drawer gains an edit form that PUTs validated changes back. */

import { DAY, HEAD_H, LANE_H, LEVELS, ROW_H, dt, fmtFull, unitCells, widthOf, xOf } from "./timelineMath.js";
import { GATE_DECISION, GATE_STATUS, RECORD_STATUS, gateDecisionLabel, gateStatus, recordStatus } from "./choices.js";
import { EMPTY_DATA, buildRows, computeRange, normalizeData, rowDates, validateData } from "./model.js";
import { applyFilters, decodeState, encodeState, patchRecord, statusesInUse, toCSV } from "./view.js";

export const NAME_W = 300;
const ZOOM_LABELS = { quarters: "Quarters", months: "Months", weeks: "Weeks" };
const px = (n) => n + "px";

export function createApp(root, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? ((u) => fetch(u));
  const dataUrl = opts.dataUrl ?? "./data/portfolio.json";
  const apiUrl = opts.apiUrl ?? "./api";
  const state = {
    data: EMPTY_DATA, loading: true, error: undefined,
    zoom: "quarters", collapsed: new Set(), selected: null, lastFocus: null,
    q: "", status: undefined, api: false
  };
  let view = null;

  if (typeof location !== "undefined" && location.search) {
    const d = decodeState(location.search);
    if (d.zoom) state.zoom = d.zoom;
    if (d.q) state.q = d.q;
    if (d.status !== undefined) state.status = d.status;
    if (d.collapsed) state.collapsed = d.collapsed;
  }

  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.selected) closeDrawer();
    });
  }

  async function probeApi() {
    try {
      const res = await fetchImpl(apiUrl + "/health");
      state.api = !!(res && res.ok);
    } catch {
      state.api = false;
    }
  }

  async function load() {
    state.loading = true; state.error = undefined;
    render();
    try {
      const res = await fetchImpl(dataUrl);
      if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "?") + " loading " + dataUrl);
      const data = validateData(normalizeData(await res.json()));
      state.data = data; state.loading = false;
    } catch (e) {
      state.error = String(e && e.message ? e.message : e);
      state.loading = false;
    }
    await probeApi();
    render();
  }

  function toggle(id) {
    const next = new Set(state.collapsed);
    if (next.has(id)) next.delete(id); else next.add(id);
    state.collapsed = next;
    render();
  }

  function setQuery(q) { state.q = q; render(); }
  function setStatusFilter(status) {
    state.status = state.status === status ? undefined : status;
    render();
  }
  function clearFilters() { state.q = ""; state.status = undefined; render(); }

  function select(sel) {
    state.lastFocus = typeof document !== "undefined" ? document.activeElement : null;
    state.selected = sel;
    render();
    if (view && view.drawerEl) view.drawerEl.focus();
  }

  function closeDrawer() {
    state.selected = null;
    render();
    const f = state.lastFocus;
    state.lastFocus = null;
    if (f && typeof f.focus === "function") f.focus();
  }

  function goToday() {
    if (!view || !view.scrollEl || view.todayX === undefined) return;
    const cw = view.scrollEl.clientWidth || 800;
    view.scrollEl.scrollLeft = Math.max(0, NAME_W + view.todayX - cw / 2);
  }

  function exportCSV() { return toCSV(state.data); }
  function exportJSON() { return JSON.stringify(state.data, null, 2) + "\n"; }

  function download(name, text, type) {
    if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
  }

  /** Persist edits through the agent API (only when api mode is on). Returns { ok, problems? }. */
  async function saveEdit(changes) {
    let next;
    try {
      next = validateData(normalizeData(patchRecord(state.data, state.selected, changes)));
    } catch (e) {
      return { ok: false, problems: [String(e && e.message ? e.message : e)] };
    }
    const res = await fetchImpl(apiUrl + "/portfolio", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(next, null, 2)
    });
    const body = await res.json();
    if (res.ok && body.ok) {
      state.data = next;
      render();
      return { ok: true };
    }
    return { ok: false, problems: body.problems ?? [String(body)] };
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
    history.replaceState(null, "", location.pathname + qs);
  }

  function render() {
    const activeKey = typeof document !== "undefined" && document.activeElement && document.activeElement.attrs
      ? document.activeElement.attrs["data-key"] : undefined;
    const sx = view && view.scrollEl ? view.scrollEl.scrollLeft : 0;
    const sy = view && view.scrollEl ? view.scrollEl.scrollTop : 0;
    view = buildView();
    root.replaceChildren(view.el);
    if (view.scrollEl) { view.scrollEl.scrollLeft = sx; view.scrollEl.scrollTop = sy; }
    if (activeKey) {
      const el = findByAttr(view.el, "data-key", activeKey);
      if (el && typeof el.focus === "function") el.focus();
    }
    syncUrl();
  }

  function findByAttr(el, name, value) {
    if (el.attrs && el.attrs[name] === value) return el;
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

  function buildView() {
    const app = h("div", { class: "gt-app" },
      h("div", { class: "gt-appbar" },
        h("div", { class: "gt-appicon", text: "G" }),
        h("div", {},
          h("div", { class: "gt-apptitle", text: "Gallery Portfolio" }),
          h("div", { class: "gt-appsub", text: "Gantt roadmap" + (state.api ? " · agent API on" : "") })
        )
      ),
      h("div", { class: "gt-root" }, buildToolbar(), buildBody()),
      buildDrawer()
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

  function buildToolbar() {
    const d = state.data;
    const rows = buildRows(d, state.collapsed);
    const summary = state.loading ? "Loading…"
      : state.error ? ""
      : d.locations.length + " locations · " + d.galleries.length + " galleries · " +
        d.projects.length + " projects · " + d.gates.length + " gates";
    return h("div", { class: "gt-toolbar", role: "toolbar", "aria-label": "Timeline controls" },
      h("div", { class: "gt-seg", role: "group", "aria-label": "Zoom level" },
        Object.keys(LEVELS).map((k) =>
          h("button", {
            class: state.zoom === k ? "active" : "",
            "aria-pressed": state.zoom === k ? "true" : "false",
            onclick: () => { state.zoom = k; render(); },
            text: ZOOM_LABELS[k]
          })
        )
      ),
      h("input", {
        class: "gt-search", type: "search", "data-key": "q",
        placeholder: "Filter by name…", "aria-label": "Filter rows by name",
        value: state.q,
        oninput: (e) => setQuery(e.target.value)
      }),
      h("div", { class: "gt-chips", role: "group", "aria-label": "Filter by status" },
        h("button", {
          class: "gt-chipbtn" + (state.status === undefined ? " active" : ""),
          "aria-pressed": state.status === undefined ? "true" : "false",
          onclick: () => clearFilters(),
          text: "All"
        }),
        statusesInUse(rows).map((s) =>
          h("button", {
            class: "gt-chipbtn " + s.cls + (state.status === s.value ? " active" : ""),
            "aria-pressed": state.status === s.value ? "true" : "false",
            onclick: () => setStatusFilter(s.value),
            text: s.label
          })
        )
      ),
      h("button", { class: "gt-btn", onclick: goToday, "aria-label": "Scroll to today", text: "Today" }),
      h("button", { class: "gt-btn", onclick: load, "aria-label": "Reload portfolio data", text: "Refresh" }),
      h("button", { class: "gt-btn", onclick: () => download("portfolio.csv", exportCSV(), "text/csv"), "aria-label": "Export CSV", text: "CSV" }),
      h("button", { class: "gt-btn", onclick: () => download("portfolio.json", exportJSON(), "application/json"), "aria-label": "Export JSON", text: "JSON" }),
      h("span", { class: "gt-status", role: "status", text: summary })
    );
  }

  function filteredRows() {
    return applyFilters(buildRows(state.data, state.collapsed), { q: state.q, status: state.status });
  }

  function filteredGates() {
    const q = state.q.trim().toLowerCase();
    if (!q) return state.data.gates;
    return state.data.gates.filter((g) => {
      const gal = state.data.galleries.find((x) => x.id === g.galleryId);
      return g.name.toLowerCase().includes(q) || (g.label ?? "").toLowerCase().includes(q) ||
        (gal ? gal.name.toLowerCase().includes(q) : false);
    });
  }

  function buildBody() {
    if (state.error) {
      return h("div", { class: "gt-empty", role: "alert" },
        h("div", { class: "gt-empty-title", text: "Could not load the portfolio" }),
        h("div", { class: "gt-empty-body", text: state.error + " — check that " + dataUrl + " is served next to index.html." })
      );
    }
    const allRows = buildRows(state.data, state.collapsed);
    const rows = filteredRows();
    const hasData = allRows.length > 0 || state.data.gates.length > 0;
    if (state.loading && !hasData) {
      return h("div", { class: "gt-empty" }, h("div", { class: "gt-empty-title", text: "Loading portfolio…" }));
    }
    if (!hasData) {
      return h("div", { class: "gt-empty" },
        h("div", { class: "gt-empty-title", text: "No portfolio rows yet" }),
        h("div", { class: "gt-empty-body", text: "Add locations, galleries and projects to " + dataUrl + ", then press Refresh." })
      );
    }
    if (rows.length === 0) {
      return h("div", { class: "gt-empty" },
        h("div", { class: "gt-empty-title", text: "No rows match the current filter" }),
        h("button", { class: "gt-btn", onclick: clearFilters, text: "Clear filter" })
      );
    }
    return buildGrid(rows);
  }

  function buildGrid(rows) {
    const gates = filteredGates();
    const range = computeRange(rows, gates, Date.now());
    const dw = LEVELS[state.zoom].dw;
    const totalW = (range.end - range.start) / DAY * dw;
    const todayMs = dt(new Date().toISOString().slice(0, 10));
    const todayX = todayMs !== undefined && todayMs >= range.start && todayMs < range.end
      ? xOf(todayMs, range.start, dw) : undefined;

    const grid = unitCells(state.zoom === "quarters" ? "quarter" : state.zoom === "months" ? "month" : "week",
      range.start, range.end, dw);
    const major = state.zoom !== "quarters"
      ? unitCells("quarter", range.start, range.end, dw)
      : unitCells("year", range.start, range.end, dw);

    return h("div", { class: "gt-scroll" },
      h("div", { class: "gt-inner", style: { width: px(NAME_W + totalW) } },
        h("div", { class: "gt-head", style: { height: px(HEAD_H * 2) } },
          h("div", { class: "gt-head-name", style: { width: px(NAME_W) }, text: "Portfolio" }),
          h("div", { class: "gt-head-lanes" },
            h("div", { class: "gt-head-lane", style: { width: px(totalW), height: px(HEAD_H) } },
              unitCells(LEVELS[state.zoom].bands[0], range.start, range.end, dw).map((c) =>
                h("span", { class: "gt-headcell primary", style: { left: px(c.x), width: px(c.w) }, title: c.label, text: c.label }))
            ),
            h("div", { class: "gt-head-lane", style: { width: px(totalW), height: px(HEAD_H) } },
              unitCells(LEVELS[state.zoom].bands[1], range.start, range.end, dw).map((c) =>
                h("span", { class: "gt-headcell", style: { left: px(c.x), width: px(c.w) }, text: c.label }))
            )
          )
        ),
        h("div", { class: "gt-grid", style: { left: px(NAME_W), width: px(totalW), top: "0" } },
          grid.map((c) => h("div", { class: "gt-vline" + (state.zoom === "quarters" ? " q" : ""), style: { left: px(c.x) } })),
          major.map((c) => h("div", { class: "gt-vline " + (state.zoom === "quarters" ? "y" : "q"), style: { left: px(c.x) } })),
          gates.map((g) => {
            const t = dt(g.due);
            return t === undefined ? null : h("div", { class: "gt-gateline", style: { left: px(xOf(t, range.start, dw)) } });
          }),
          todayX !== undefined ? h("div", { class: "gt-today", style: { left: px(todayX) } }) : null
        ),
        buildGateLane(range, dw, totalW, gates),
        rows.map((r) => buildRow(r, range, dw, totalW))
      )
    );
  }

  function buildGateLane(range, dw, totalW, gates) {
    return h("div", { class: "gt-row", style: { height: px(LANE_H) } },
      h("div", { class: "gt-name", style: { width: px(NAME_W) } },
        h("span", { class: "gt-lanelabel", text: "Gate lane" })
      ),
      h("div", { class: "gt-lane", style: { width: px(totalW) } },
        gates.map((g) => {
          const t = dt(g.due);
          if (t === undefined) return null;
          const gs = gateStatus(g.status);
          const x = xOf(t, range.start, dw);
          const aria = (g.label ? g.label + " " : "") + g.name +
            (gs ? ", " + gs.label : "") +
            (g.readiness !== undefined ? ", readiness " + g.readiness + " percent" : "") +
            ", decision due " + fmtFull(g.due);
          return h("button", {
            class: "gt-chip", style: { left: px(x) },
            onclick: () => select({ type: "gate", id: g.id }),
            title: g.name + " · " + fmtFull(g.due),
            "aria-label": aria
          },
            h("span", { class: "gt-chip-fill", style: { height: (g.readiness ?? 0) + "%", background: gs ? gs.color : "#616161" } }),
            h("span", { class: "gt-chip-label", style: gs ? { color: gs.color } : {}, text: g.label ?? "G" })
          );
        })
      )
    );
  }

  function buildRow(r, range, dw, totalW) {
    const st = recordStatus(r.status);
    const barColor = r.kind === "location" && r.color ? r.color : st ? st.color : "#616161";
    const barBg = st ? st.bg : "#F0F0F0";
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
    return h("div", {
      class: "gt-row depth" + r.depth + (selected ? " selected" : ""),
      style: { height: px(ROW_H) }
    },
      h("div", { class: "gt-name", style: { width: px(NAME_W) } },
        r.collapsible
          ? h("button", {
              class: "gt-chev",
              "aria-expanded": String(!state.collapsed.has(r.id)),
              "aria-label": (state.collapsed.has(r.id) ? "Expand " : "Collapse ") + r.name,
              onclick: () => toggle(r.id),
              text: state.collapsed.has(r.id) ? "▸" : "▾"
            })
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
              class: "gt-bar", style: { left: px(x), width: px(Math.max(w, 6)), background: barBg },
              onclick: () => select({ type: "row", id: r.id }),
              title: aria, "aria-label": aria
            },
              h("span", {
                class: "gt-fill",
                role: "progressbar",
                "aria-valuemin": "0", "aria-valuemax": "100",
                "aria-valuenow": String(r.progress ?? 0),
                "aria-label": r.name + " progress",
                style: { width: (r.progress ?? 0) + "%", background: barColor }
              })
            )
          : null
      )
    );
  }

  function field(label, input) {
    return h("label", { class: "gt-field" }, h("span", { class: "gt-field-label", text: label }), input);
  }

  function buildDrawer() {
    if (!state.selected) return null;
    const sel = state.selected;
    let title, kind, fields, edit;
    if (sel.type === "gate") {
      const g = state.data.gates.find((x) => x.id === sel.id);
      if (!g) return null;
      const gs = gateStatus(g.status);
      const gal = state.data.galleries.find((x) => x.id === g.galleryId);
      title = (g.label ? g.label + " · " : "") + g.name;
      kind = "Gate";
      fields = [
        ["Gallery", gal ? gal.name : g.galleryId],
        ["Decision due", fmtFull(g.due)],
        ["Status", gs ? gs.label : "—"],
        ["Readiness", g.readiness !== undefined ? g.readiness + "%" : "—"],
        ["Decision", gateDecisionLabel(g.decision) ?? "—"],
        ["Decision date", g.decisionDate ? fmtFull(g.decisionDate) : "—"],
        ["Decision by", g.decisionBy ?? "—"],
        ["Forum", g.forum ?? "—"],
        ["Exit criteria", g.criteriaNote ?? "—"]
      ];
      if (g.readiness !== undefined) fields.push(["__progress", g.readiness]);
      edit = gateEditForm(g);
    } else {
      const r = buildRows(state.data, new Set()).find((x) => x.id === sel.id);
      if (!r) return null;
      const rec = r.kind === "location"
        ? state.data.locations.find((x) => x.id === r.id)
        : r.kind === "gallery"
          ? state.data.galleries.find((x) => x.id === r.id)
          : state.data.projects.find((x) => x.id === r.id);
      const st = recordStatus(r.status);
      const parent = r.parentId ? (buildRows(state.data, new Set()).find((x) => x.id === r.parentId) || {}).name : undefined;
      title = r.name;
      kind = r.kind;
      fields = [
        ...(parent ? [["Parent", parent]] : []),
        ["Status", st ? st.label : "—"],
        ["Dates", rowDates(r) || "—"]
      ];
      if (r.baselineStartMs !== undefined && r.baselineEndMs !== undefined) {
        const s = new Date(r.baselineStartMs).toISOString().slice(0, 10);
        const e = new Date(r.baselineEndMs - DAY).toISOString().slice(0, 10);
        fields.push(["Baseline", fmtFull(s) + " to " + fmtFull(e)]);
      }
      if (r.progress !== undefined) fields.push(["__progress", r.progress]);
      if (rec && rec.budget !== undefined) fields.push(["Approved budget", "$" + rec.budget.toLocaleString("en-US")]);
      edit = rowEditForm(r, rec);
    }
    return h("div", {},
      h("div", { class: "gt-scrim", onclick: closeDrawer }),
      h("aside", {
        class: "gt-drawer", role: "dialog", "aria-modal": "true",
        "aria-label": title, tabindex: "-1"
      },
        h("div", { class: "gt-drawer-head" },
          h("div", {},
            h("div", { class: "gt-drawer-kind", text: kind }),
            h("div", { class: "gt-drawer-title", text: title })
          ),
          h("button", { class: "gt-drawer-close", onclick: closeDrawer, "aria-label": "Close details", text: "✕" })
        ),
        h("div", { class: "gt-drawer-body" },
          h("dl", {},
            fields.map(([k, v]) => v === "__progress"
              ? h("div", { class: "gt-field" },
                  h("dt", { text: "Progress" }),
                  h("dd", {},
                    h("div", {
                      class: "gt-progress", role: "progressbar",
                      "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(v),
                      "aria-label": title + " progress"
                    }, h("span", { style: { width: v + "%" } })),
                    h("span", { text: v + "%" })
                  )
                )
              : h("div", { class: "gt-field" },
                  h("dt", { text: k }),
                  h("dd", { text: String(v) })
                )
            )
          ),
          edit ?? h("div", { class: "gt-edit-hint", text: "Start with `npm run api` to edit records or give an agent access (see docs/agent-access.md)." })
        )
      )
    );
  }

  function statusSelect(current, map) {
    return h("select", { class: "gt-input", "aria-label": "Status" },
      h("option", { value: "", text: "—" }),
      Object.entries(map).map(([v, meta]) =>
        h("option", { value: v, text: meta.label ?? meta, ...(Number(v) === current ? { selected: true } : {}) })
      )
    );
  }

  function rowEditForm(r, rec) {
    if (!state.api || !rec) return null;
    const refs = {};
    const form = h("form", {
      class: "gt-form",
      onsubmit: async (e) => {
        if (e && e.preventDefault) e.preventDefault();
        const changes = {};
        if (refs.name.value.trim()) changes.name = refs.name.value.trim();
        if (refs.status.value !== "") changes.status = Number(refs.status.value);
        if (refs.start.value) changes.start = refs.start.value;
        if (refs.end.value) changes.end = refs.end.value;
        if (refs.progress.value !== "") changes.progress = Number(refs.progress.value);
        if (refs.budget && refs.budget.value !== "") changes.budget = Number(refs.budget.value);
        const result = await saveEdit(changes);
        if (!result.ok && view && view.drawerEl) {
          const err = findByClass(view.drawerEl, "gt-form-error");
          if (err) err.textContent = result.problems.join("; ");
        }
      }
    },
      field("Name", refs.name = h("input", { class: "gt-input", type: "text", value: rec.name })),
      field("Status", refs.status = statusSelect(r.status, RECORD_STATUS)),
      field("Start", refs.start = h("input", { class: "gt-input", type: "date", value: rec.start ?? "" })),
      field("End", refs.end = h("input", { class: "gt-input", type: "date", value: rec.end ?? "" })),
      field("Progress %", refs.progress = h("input", { class: "gt-input", type: "number", min: "0", max: "100", value: r.progress ?? "" })),
      ...(r.kind === "project" ? [field("Budget", refs.budget = h("input", { class: "gt-input", type: "number", min: "0", value: rec.budget ?? "" }))] : []),
      h("div", { class: "gt-form-actions" },
        h("button", { class: "gt-btn primary", type: "submit", text: "Save" }),
        h("span", { class: "gt-form-error", role: "alert" })
      )
    );
    return form;
  }

  function gateEditForm(g) {
    if (!state.api) return null;
    const refs = {};
    return h("form", {
      class: "gt-form",
      onsubmit: async (e) => {
        if (e && e.preventDefault) e.preventDefault();
        const changes = {};
        if (refs.name.value.trim()) changes.name = refs.name.value.trim();
        if (refs.label.value.trim()) changes.label = refs.label.value.trim();
        if (refs.due.value) changes.due = refs.due.value;
        if (refs.status.value !== "") changes.status = Number(refs.status.value);
        if (refs.readiness.value !== "") changes.readiness = Number(refs.readiness.value);
        const result = await saveEdit(changes);
        if (!result.ok && view && view.drawerEl) {
          const err = findByClass(view.drawerEl, "gt-form-error");
          if (err) err.textContent = result.problems.join("; ");
        }
      }
    },
      field("Name", refs.name = h("input", { class: "gt-input", type: "text", value: g.name })),
      field("Label", refs.label = h("input", { class: "gt-input", type: "text", value: g.label ?? "" })),
      field("Decision due", refs.due = h("input", { class: "gt-input", type: "date", value: g.due })),
      field("Status", refs.status = statusSelect(g.status, GATE_STATUS)),
      field("Readiness %", refs.readiness = h("input", { class: "gt-input", type: "number", min: "0", max: "100", value: g.readiness ?? "" })),
      h("div", { class: "gt-form-actions" },
        h("button", { class: "gt-btn primary", type: "submit", text: "Save" }),
        h("span", { class: "gt-form-error", role: "alert" })
      )
    );
  }

  return {
    state, load, render, toggle, select, closeDrawer,
    setQuery, setStatusFilter, clearFilters,
    exportCSV, exportJSON, saveEdit
  };
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  const root = document.getElementById("app");
  if (root) {
    const app = createApp(root);
    app.load();
  }
}
