/* Smoke test: runs the real renderer (src/app.js) against a minimal DOM stub and the real
 * data/portfolio.json, asserting the rendered structure. No browser or npm deps needed. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function makeEl(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    className: "",
    textContent: "",
    style: {},
    attrs: {},
    children: [],
    listeners: {},
    scrollLeft: 0,
    scrollTop: 0,
    clientWidth: 1200,
    focused: false,
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    append(...kids) { for (const k of kids) this.children.push(k); },
    replaceChildren(...kids) { this.children = kids; },
    focus() { this.focused = true; },
    dispatch(type) { for (const fn of this.listeners[type] ?? []) fn({ key: type === "keydown" ? "Enter" : undefined }); }
  };
}

function collect(el, cls, out = []) {
  if (typeof el.className === "string" && el.className.split(" ").includes(cls)) out.push(el);
  for (const c of el.children || []) collect(c, cls, out);
  return out;
}

function textOf(el) {
  return (el.textContent || "") + el.children.map(textOf).join(" ");
}

test("app renders the seeded portfolio from portfolio.json", async () => {
  const root = makeEl("div");
  globalThis.document = {
    createElement: (t) => makeEl(t),
    addEventListener() {},
    activeElement: null,
    getElementById: () => root
  };
  const { createApp } = await import("../src/app.js");
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => JSON.parse(readFileSync(new URL("../data/portfolio.json", import.meta.url), "utf8"))
  });
  const app = createApp(root, { fetchImpl });
  await app.load();

  assert.equal(app.state.error, undefined);
  assert.equal(app.state.loading, false);

  const rows = collect(root, "gt-row");
  assert.equal(rows.length, 17, "16 portfolio rows + 1 gate lane");
  assert.equal(collect(root, "gt-bar").length, 16);
  assert.equal(collect(root, "gt-chip").length, 6);
  assert.ok(collect(root, "gt-headcell").length >= 8, "year + quarter header cells at quarters zoom");
  assert.ok(collect(root, "gt-vline").length > 5);
  assert.equal(collect(root, "gt-gateline").length, 6);
  const fills = collect(root, "gt-fill");
  assert.equal(fills.length, 16);
  assert.ok(fills.every((f) => f.attrs.role === "progressbar" && f.attrs["aria-valuenow"] !== undefined),
    "progress fills exposed to assistive tech");
  const status = collect(root, "gt-status")[0];
  assert.match(textOf(status), /3 locations · 6 galleries · 7 projects · 6 gates/);

  // bars and chips are buttons with aria labels
  const bar = collect(root, "gt-bar")[0];
  assert.equal(bar.tagName, "BUTTON");
  assert.ok(bar.attrs["aria-label"].includes("percent complete"));
  const chip = collect(root, "gt-chip")[0];
  assert.equal(chip.tagName, "BUTTON");
  assert.ok(chip.attrs["aria-label"].includes("decision due"));

  // clicking a bar opens the details drawer; Escape path via closeDrawer removes it
  bar.dispatch("click");
  assert.equal(collect(root, "gt-drawer").length, 1);
  assert.ok(collect(root, "gt-drawer")[0].attrs["aria-modal"] === "true");
  app.closeDrawer();
  assert.equal(collect(root, "gt-drawer").length, 0);

  // collapse a location: its galleries and projects disappear
  const chev = collect(root, "gt-chev")[0];
  assert.equal(chev.attrs["aria-label"], "Collapse Main Building");
  chev.dispatch("click");
  assert.equal(collect(root, "gt-row").length, 17 - 5, "loc-main hides 2 galleries + 3 projects");

  // zoom switch re-renders at a different pixels-per-day
  const inner = () => collect(root, "gt-inner")[0].style.width;
  const wQuarters = inner();
  app.state.zoom = "weeks";
  app.render();
  assert.notEqual(inner(), wQuarters);
  assert.ok(parseFloat(inner()) > parseFloat(wQuarters));

  // error state renders when the data file is missing
  const app2 = createApp(makeEl("div"), { fetchImpl: async () => ({ ok: false, status: 404 }) });
  await app2.load();
  assert.match(app2.state.error, /HTTP 404/);
});
