/* Record forms: one spec per collection drives a modal create/edit dialog, plus the delete
 * confirmation. Values live in state.dialog (typing does not re-render); Save validates with
 * store.validateRecord and hands the result to the app's save callback. */

import {
  BUDGET_LINE, GATE_DECISION, GATE_STATUS, PRIORITY, RAID_STATUS, RAID_TYPE, RECORD_STATUS
} from "./choices.js";
import { COLLECTIONS, FIELDS, descendants, noun, validateRecord } from "./store.js";
import { linesTotal, money } from "./workspace.js";

const opts = (map) => Object.entries(map).map(([v, m]) => [Number(v), typeof m === "string" ? m : m.label]);

/** Form layout per collection: [field, label, extra]. Order is the on-screen order. */
export const FORM_SPECS = {
  locations: [
    ["name", "Name"], ["code", "Short code", { hint: "e.g. MB" }], ["color", "Timeline colour"],
    ["status", "Status", { options: opts(RECORD_STATUS) }], ["start", "Start"], ["end", "Finish"], ["progress", "Progress %"]
  ],
  galleries: [
    ["name", "Name"], ["locationId", "Location"], ["status", "Status", { options: opts(RECORD_STATUS) }],
    ["start", "Start"], ["end", "Finish"], ["baselineStart", "Baseline start"], ["baselineEnd", "Baseline finish"], ["progress", "Progress %"]
  ],
  projects: [
    ["name", "Name"], ["galleryId", "Gallery"], ["status", "Status", { options: opts(RECORD_STATUS) }],
    ["start", "Start"], ["end", "Finish"], ["baselineStart", "Baseline start"], ["baselineEnd", "Baseline finish"],
    ["progress", "Progress %"], ["budget", "Approved budget ($)"]
  ],
  gates: [
    ["name", "Name"], ["label", "Gate label", { hint: "G0 – G5" }], ["projectId", "Project"], ["due", "Decision due"],
    ["status", "Status", { options: opts(GATE_STATUS) }], ["readiness", "Readiness %"], ["forum", "Review forum", { wide: true }],
    ["decision", "Decision", { options: opts(GATE_DECISION) }], ["decisionDate", "Decision date"], ["decisionBy", "Decision recorded by", { wide: true }],
    ["criteriaNote", "Exit criteria", { wide: true, hint: "Separate criteria with · and add (pass), (fail) or (pending)" }]
  ],
  raidItems: [
    ["name", "Title", { wide: true }], ["projectId", "Project"], ["type", "Type", { options: opts(RAID_TYPE) }],
    ["priority", "Priority", { options: opts(PRIORITY) }], ["status", "Status", { options: opts(RAID_STATUS) }],
    ["due", "Due"], ["details", "Details", { wide: true }]
  ],
  expenses: [
    ["name", "Description", { wide: true }], ["projectId", "Project"], ["vendor", "Vendor"],
    ["budgetLine", "Budget line", { options: opts(BUDGET_LINE) }], ["date", "Expense date"],
    ["amount", "Amount ($)", { hint: "Calculated from line items when you add them" }],
    ["justification", "Justification", { wide: true }]
  ],
  expenseLines: [["name", "Line description", { wide: true }], ["expenseId", "Expense"], ["amount", "Amount ($)"]]
};

/** Options for a lookup field, labelled with their context so similar names stay distinct. */
export function lookupOptions(data, collection) {
  const parent = COLLECTIONS[collection].parent?.[1];
  if (parent === "locations") return data.locations.map((l) => [l.id, l.name]);
  if (parent === "galleries") {
    return data.galleries.map((g) => [g.id, (data.locations.find((l) => l.id === g.locationId)?.code ?? "") + " · " + g.name]);
  }
  if (parent === "projects") {
    return data.projects.map((p) => [p.id, p.name + " · " + (data.galleries.find((g) => g.id === p.galleryId)?.name ?? "")]);

  }
  if (parent === "expenses") return data.expenses.map((e) => [e.id, e.name]);
  return [];
}

/** Read a typed value from an input's string. */
export function parseValue(kind, raw) {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  if (s === "") return undefined;
  if (kind === "percent" || kind === "money" || kind === "int" || kind === "choice") {
    const n = Number(s.replace(/[$,\s]/g, ""));
    return Number.isFinite(n) ? n : NaN;
  }
  return s;
}

/**
 * Prepare a form: values from the record (edit) or defaults (create), plus line items for expenses.
 */
export function formState(data, collection, { id, defaults = {} } = {}) {
  const rec = id ? data[collection].find((r) => r.id === id) : undefined;
  const values = rec ? { ...rec } : { ...defaults };
  const lines = collection === "expenses"
    ? (rec ? data.expenseLines.filter((l) => l.expenseId === rec.id).map((l) => ({ ...l })) : [])
    : undefined;
  return { kind: "form", collection, id: rec ? rec.id : undefined, values, errors: {}, lines, removedLines: [] };
}

/** Validate a form; returns { record, errors, lineErrors }. Expense amounts come from lines when present. */
export function readForm(data, dlg) {
  const record = {};
  // every writable field the form holds, including ones it doesn't show (expense status/step)
  for (const k of Object.keys(FIELDS[dlg.collection])) {
    const v = dlg.values[k];
    if (v !== undefined && v !== null && v !== "") record[k] = v;
  }
  const lineErrors = [];
  if (dlg.lines && dlg.lines.length) {
    dlg.lines.forEach((l, i) => {
      const e = {};
      if (!l.name || !String(l.name).trim()) e.name = "Required";
      if (!Number.isFinite(l.amount) || l.amount < 0) e.amount = "Amount";
      if (Object.keys(e).length) lineErrors[i] = e;
    });
    record.amount = linesTotal(dlg.lines);
  }
  const errors = validateRecord(dlg.collection, record, data);
  for (const [k, v] of Object.entries(record)) if (typeof v === "number" && Number.isNaN(v)) errors[k] = "Enter a number";
  return { record, errors, lineErrors };
}

/** What a delete takes with it, as a sentence ("" when nothing else goes). */
export function cascadeSummary(data, collection, id) {
  const counts = {};
  for (const d of descendants(data, collection, id)) counts[d.collection] = (counts[d.collection] ?? 0) + 1;
  const parts = Object.entries(counts).map(([c, n]) => n + " " + noun(c, n));
  return parts.length ? "This also deletes " + parts.join(", ") + "." : "";
}

/**
 * Dialog renderer. ctx: { h, state, save(dlg), confirmDelete(dlg), close(), render() }.
 */
export function createForms(ctx) {
  const { h, state } = ctx;

  function field(dlg, [k, label, extra = {}]) {
    const kind = FIELDS[dlg.collection][k];
    const id = "f-" + k;
    const err = dlg.errors[k];
    const v = dlg.values[k];
    const common = {
      id, "data-key": "form-" + k, "aria-invalid": err ? "true" : undefined,
      "aria-describedby": err ? id + "-err" : extra.hint ? id + "-hint" : undefined
    };
    const set = (raw) => { dlg.values[k] = parseValue(kind, raw); if (dlg.errors[k]) { delete dlg.errors[k]; } };
    let input;
    if (kind === "lookup" || extra.options) {
      const options = kind === "lookup" ? lookupOptions(state.data, dlg.collection) : extra.options;
      input = h("select", { ...common, class: "gt-input", onchange: (e) => set(e.target.value) },
        h("option", { value: "", text: kind === "lookup" ? "Choose…" : "—" }),
        options.map(([val, text]) => h("option", { value: String(val), selected: String(v) === String(val), text })));
    } else if (kind === "memo") {
      input = h("textarea", { ...common, class: "gt-input", rows: "4", oninput: (e) => set(e.target.value), value: v ?? "" });
    } else if (kind === "color") {
      input = h("div", { class: "gt-colorrow" },
        h("input", { ...common, class: "gt-input gt-color", type: "color", value: v ?? "#3E85D6", oninput: (e) => set(e.target.value) }),
        h("span", { class: "gt-cell-sub", text: v ?? "Default blue" }));
    } else {
      const type = kind === "date" ? "date" : kind === "text" ? "text" : "number";
      const numProps = kind === "percent" ? { min: "0", max: "100", step: "1" } : kind === "money" ? { min: "0", step: "50" } : {};
      const disabled = k === "amount" && dlg.lines && dlg.lines.length > 0;
      input = h("input", {
        ...common, ...numProps, class: "gt-input", type, disabled,
        inputmode: type === "number" ? "decimal" : undefined,
        value: disabled ? String(linesTotal(dlg.lines) ?? "") : v === undefined || Number.isNaN(v) ? "" : String(v),
        oninput: (e) => set(e.target.value)
      });
    }
    const required = (k === "name") || ["locationId", "galleryId", "projectId", "expenseId", "due", "type"].includes(k) && !(dlg.collection === "raidItems" && k === "due");
    return h("div", { class: "gt-fld" + (extra.wide || kind === "memo" ? " wide" : "") + (err ? " invalid" : "") },
      h("label", { for: id }, label, required ? h("span", { class: "gt-req", "aria-hidden": "true", text: " *" }) : null),
      input,
      err ? h("div", { class: "gt-err", id: id + "-err", text: err })
        : extra.hint ? h("div", { class: "gt-hint", id: id + "-hint", text: extra.hint }) : null);
  }

  function linesEditor(dlg) {
    const total = linesTotal(dlg.lines);
    return h("div", { class: "gt-fld wide" },
      h("div", { class: "gt-lines-h" }, h("span", { class: "gt-lbl", text: "Line items" }),
        h("span", { class: "gt-cell-sub", text: dlg.lines.length ? "Total " + money(total) : "Optional — the amount above is used when there are none" })),
      dlg.lines.length ? h("ul", { class: "gt-lineedit" }, dlg.lines.map((l, i) => {
        const e = dlg.lineErrors?.[i] ?? {};
        return h("li", {},
          h("input", {
            class: "gt-input" + (e.name ? " bad" : ""), type: "text", "data-key": "line-name-" + i, value: l.name ?? "",
            placeholder: "Line description", "aria-label": "Line " + (i + 1) + " description", "aria-invalid": e.name ? "true" : undefined,
            oninput: (ev) => { l.name = ev.target.value; }
          }),
          h("input", {
            class: "gt-input amt" + (e.amount ? " bad" : ""), type: "number", min: "0", step: "50", inputmode: "decimal",
            "data-key": "line-amt-" + i, value: Number.isFinite(l.amount) ? String(l.amount) : "", placeholder: "0",
            "aria-label": "Line " + (i + 1) + " amount", "aria-invalid": e.amount ? "true" : undefined,
            oninput: (ev) => { l.amount = parseValue("money", ev.target.value); },
            onchange: () => ctx.render()
          }),
          h("button", {
            type: "button", class: "gt-iconbtn", "aria-label": "Remove line " + (i + 1), "data-key": "line-x-" + i,
            onclick: () => { const [gone] = dlg.lines.splice(i, 1); if (gone?.id) dlg.removedLines.push(gone.id); ctx.render(); }
          }, h("span", { class: "gt-x", "aria-hidden": "true" })));
      })) : null,
      h("button", {
        type: "button", class: "gt-linkbtn", "data-key": "line-add",
        onclick: () => { dlg.lines.push({ name: "", amount: undefined }); ctx.render(); ctx.focusKey("line-name-" + (dlg.lines.length - 1)); }
      }, "+ Add line"));
  }

  function formDialog(dlg) {
    const title = dlg.title ?? (dlg.id ? "Edit " : "New ") + noun(dlg.collection);
    const specs = FORM_SPECS[dlg.collection].filter(([k]) => !(dlg.hide ?? []).includes(k));
    const count = Object.keys(dlg.errors).length + (dlg.lineErrors?.filter(Boolean).length ?? 0);
    return h("form", {
      class: "gt-form", novalidate: true,
      onsubmit: (e) => { if (e && typeof e.preventDefault === "function") e.preventDefault(); ctx.save(dlg); }
    },
      h("div", { class: "gt-dlg-head" },
        h("h2", { class: "gt-dlg-title", id: "dlg-title", text: title }),
        dlg.subtitle ? h("p", { class: "gt-cell-sub", text: dlg.subtitle }) : null),
      h("div", { class: "gt-dlg-body" },
        count ? h("div", { class: "gt-formerr", role: "alert", text: "Check " + count + " field" + (count === 1 ? "" : "s") + " below." }) : null,
        dlg.saveError ? h("div", { class: "gt-formerr", role: "alert", text: "Couldn't save: " + dlg.saveError }) : null,
        h("div", { class: "gt-formgrid" },
          specs.map((s) => field(dlg, s)),
          dlg.lines ? linesEditor(dlg) : null)),
      h("div", { class: "gt-dlg-actions" },
        dlg.id && dlg.allowDelete !== false
          ? h("button", { type: "button", class: "gt-btn danger", "data-key": "form-delete", onclick: () => ctx.askDelete(dlg.collection, dlg.id) }, "Delete")
          : null,
        h("span", { class: "gt-spacer" }),
        h("button", { type: "button", class: "gt-btn", "data-key": "form-cancel", onclick: ctx.close }, "Cancel"),
        h("button", { type: "submit", class: "gt-btn primary", "data-key": "form-save" },
          dlg.submitLabel ?? (dlg.id ? "Save changes" : "Create " + noun(dlg.collection)))));
  }

  function confirmDialog(dlg) {
    const rec = state.data[dlg.collection].find((r) => r.id === dlg.id);
    const label = noun(dlg.collection);
    return h("div", { class: "gt-form" },
      h("div", { class: "gt-dlg-head" }, h("h2", { class: "gt-dlg-title", id: "dlg-title", text: "Delete " + label + "?" })),
      h("div", { class: "gt-dlg-body" },
        h("p", { class: "gt-confirm-text" }, h("b", { text: rec ? rec.name : "This record" }), " will be permanently deleted. " + cascadeSummary(state.data, dlg.collection, dlg.id)),
        h("p", { class: "gt-cell-sub", text: "This can't be undone." })),
      h("div", { class: "gt-dlg-actions" },
        h("span", { class: "gt-spacer" }),
        h("button", { type: "button", class: "gt-btn", "data-key": "confirm-cancel", onclick: ctx.close }, "Cancel"),
        h("button", { type: "button", class: "gt-btn danger solid", "data-key": "confirm-delete", onclick: () => ctx.confirmDelete(dlg) }, "Delete " + label)));
  }

  function dialog() {
    const dlg = state.dialog;
    if (!dlg) return null;
    const first = !dlg.shown;
    dlg.shown = true; // animate only on open, not on every re-render (validation, line edits)
    const trap = (e) => {
      if (e.key === "Escape") { e.preventDefault?.(); ctx.close(); return; }
      if (e.key !== "Tab" || typeof e.currentTarget?.querySelectorAll !== "function") return;
      const f = [...e.currentTarget.querySelectorAll("button:not([disabled]), input:not([disabled]), select, textarea")];
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1], a = document.activeElement;
      if (e.shiftKey && a === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    };
    return h("div", { class: "gt-overlay gt-modal" },
      h("div", { class: "gt-scrim", onclick: ctx.close, "aria-hidden": "true" }),
      h("div", {
        class: "gt-dialog" + (dlg.kind === "confirm" ? " small" : "") + (first ? " enter" : ""), role: dlg.kind === "confirm" ? "alertdialog" : "dialog",
        "aria-modal": "true", "aria-labelledby": "dlg-title", tabindex: "-1", onkeydown: trap
      }, dlg.kind === "confirm" ? confirmDialog(dlg) : formDialog(dlg)));
  }

  return { dialog };
}
