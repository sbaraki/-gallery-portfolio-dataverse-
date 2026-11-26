/** Keyboard rules shared by screens. Pure: no React, no Fluent, so node --test can check them. */

/** "smooth" unless the person has asked their system for reduced motion, then an instant jump. */
export function scrollBehavior(): ScrollBehavior {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}
