/* Minimal DOM stub shared by the renderer smoke tests (not a test file itself). */

export function makeEl(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    className: "",
    textContent: "",
    value: "",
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
    focus() { this.focused = true; if (globalThis.document) globalThis.document.activeElement = this; },
    dispatch(type, ev = {}) { for (const fn of this.listeners[type] ?? []) fn({ target: this, ...ev }); }
  };
}

export function collect(el, cls, out = []) {
  if (typeof el === "string") return out;
  if (typeof el.className === "string" && el.className.split(" ").includes(cls)) out.push(el);
  for (const c of el.children || []) collect(c, cls, out);
  return out;
}

export function byKey(el, key) {
  if (typeof el === "string") return null;
  if (el.attrs && el.attrs["data-key"] === key) return el;
  for (const c of el.children || []) { const f = byKey(c, key); if (f) return f; }
  return null;
}

export function textOf(el) {
  if (typeof el === "string") return el; // text nodes appended as plain strings
  return (el.textContent || "") + el.children.map(textOf).join(" ");
}

