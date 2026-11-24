/** Keyboard rules shared by screens. Pure: no React, no Fluent, so node --test can check them. */

/** Layers that own their Escape: a modal dialog, or an open menu / listbox / combobox popup. */
const OWNS_ESCAPE = '[aria-modal="true"], [role="menu"], [role="listbox"]';

/** Should this Escape close the roadmap's side panel? Only when nothing above it handled the key first:
 *  one Escape closes one layer, so leaving the decision dialog keeps the gate it was opened from. */
export function escapeClosesPanel(e: { key: string; defaultPrevented: boolean; target: EventTarget | null }): boolean {
  if (e.key !== "Escape" || e.defaultPrevented) return false;
  const t = e.target as { closest?: (sel: string) => unknown } | null;
  return !(t && typeof t.closest === "function" && t.closest(OWNS_ESCAPE));
}

/** "smooth" unless the person has asked their system for reduced motion, then an instant jump. */
export function scrollBehavior(): ScrollBehavior {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}
