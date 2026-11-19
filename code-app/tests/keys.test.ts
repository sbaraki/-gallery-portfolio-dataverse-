/* One Escape closes one layer: the roadmap panel ignores an Escape that a dialog or popup already owns. */
import test from "node:test";
import assert from "node:assert/strict";
import { escapeClosesPanel } from "../src/ui/keys.ts";

/** A fake event target whose ancestors match the given selectors. */
const inside = (...matches: string[]) => ({ closest: (sel: string) => (sel.split(",").some((s) => matches.includes(s.trim())) ? {} : null) });
const esc = (target: unknown, defaultPrevented = false) => ({ key: "Escape", defaultPrevented, target: target as EventTarget });

test("Escape on the page or in the panel closes the panel", () => {
  assert.equal(escapeClosesPanel(esc(inside())), true);
  assert.equal(escapeClosesPanel(esc(null)), true);
});

test("Escape inside the decision dialog leaves the panel open", () => {
  assert.equal(escapeClosesPanel(esc(inside('[aria-modal="true"]'))), false);
});

test("Escape that closes a dropdown or menu leaves the panel open", () => {
  assert.equal(escapeClosesPanel(esc(inside('[role="listbox"]'))), false);
  assert.equal(escapeClosesPanel(esc(inside('[role="menu"]'))), false);
  assert.equal(escapeClosesPanel(esc(inside(), true)), false, "already handled");
});

test("other keys never close the panel", () => {
  assert.equal(escapeClosesPanel({ key: "Enter", defaultPrevented: false, target: null }), false);
});
