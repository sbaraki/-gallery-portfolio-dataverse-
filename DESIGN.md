---
name: Exhibitions Roadmap
description: A stage-gated exhibition roadmap in Fluent 2, where everything reads toward opening day.
colors:
  communication-blue: "#0f6cbd"
  communication-blue-wash: "#ebf3fc"
  link-blue: "#115ea3"
  gallery-amethyst: "#6d4fc2"
  gallery-amethyst-ink: "#52369c"
  gallery-amethyst-veil: "rgba(109, 79, 194, 0.16)"
  passed-green: "#0e6b2d"
  passed-green-wash: "#ecf9f0"
  marigold: "#d39300"
  marigold-ink: "#854d0e"
  caution-wash: "#fef9e7"
  hold-red: "#b42318"
  hold-red-wash: "#fef3f2"
  ink: "#111827"
  ink-secondary: "#374151"
  ink-muted: "#64748b"
  surface: "#ffffff"
  canvas: "#f8f9fb"
  page: "#f3f5f8"
  band: "#eef1f5"
  hover: "#f1f4f8"
  subtle: "#ebeff4"
  phase-content: "#1b6f8a"
  done-grey: "#64748b"
  hatch-grey: "#94a3b8"
  link-grey: "#94a3b8"
  brand-red: "#d22630"
  stroke: "#d5dbe3"
  stroke-soft: "#e6eaf0"
typography:
  page-title:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: "36px"
    letterSpacing: "-0.02em"
  kpi-figure:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "32px"
    fontWeight: 600
    lineHeight: "40px"
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  screen-title:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "28px"
    letterSpacing: "-0.01em"
  panel-title:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "22px"
  row-name:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "14px"
    fontWeight: 600
  control:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: "18px"
  body:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "13px"
    fontWeight: 400
  meta:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "12px"
    fontWeight: 400
  overline:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "12px"
    fontWeight: 600
    letterSpacing: "0.04em"
  status-label:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "12px"
    fontWeight: 600
  chart-label:
    fontFamily: "'Aptos', 'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "11px"
    fontWeight: 600
  code:
    fontFamily: "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace"
    fontSize: "12px"
    fontWeight: 500
    fontFeature: "tnum"
rounded:
  hairline: "2px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  pill: "9px"
  status-pill: "10px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.communication-blue}"
    textColor: "{colors.surface}"
    rounded: "{rounded.sm}"
    padding: "5px 12px"
    height: "32px"
  button-danger:
    backgroundColor: "{colors.hold-red}"
    textColor: "{colors.surface}"
    rounded: "{rounded.sm}"
    padding: "5px 12px"
    height: "32px"
  control-quiet:
    backgroundColor: "transparent"
    hoverBackgroundColor: "{colors.hover}"
    borderColor: "transparent"
    hoverBorderColor: "{colors.stroke-soft}"
    textColor: "{colors.ink}"
    typography: "{typography.control}"
    rounded: "{rounded.md}"
    height: "28px"
    padding: "0 8px"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "14px 16px"
  decision-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "10px 12px"
    width: "268px"
    height: "150px"
  decision-card-selected:
    backgroundColor: "{colors.communication-blue-wash}"
  pill-ok:
    backgroundColor: "{colors.passed-green-wash}"
    textColor: "{colors.passed-green}"
    typography: "{typography.status-label}"
    rounded: "{rounded.status-pill}"
    height: "20px"
    padding: "0 7px"
  pill-bad:
    backgroundColor: "{colors.hold-red-wash}"
    textColor: "{colors.hold-red}"
    typography: "{typography.status-label}"
    rounded: "{rounded.status-pill}"
    height: "20px"
    padding: "0 7px"
  pill-neutral:
    backgroundColor: "{colors.subtle}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.status-label}"
    rounded: "{rounded.status-pill}"
    height: "20px"
    padding: "0 7px"
  run-bar:
    backgroundColor: "{colors.gallery-amethyst-veil}"
    textColor: "{colors.gallery-amethyst-ink}"
    typography: "{typography.chart-label}"
    rounded: "{rounded.pill}"
    height: "18px"
    padding: "0 8px"
  phase-bar-active:
    backgroundColor: "{colors.phase-content}"
    rounded: "{rounded.sm}"
    height: "16px"
  header:
    backgroundColor: "{colors.surface}"
    height: "48px"
    padding: "0 16px"
---

# Design System: Exhibitions Roadmap

<!-- impeccable:design-map -->
Name: Exhibitions Roadmap
Colors: primary: communication-blue #0f6cbd; secondary: gallery-amethyst #6d4fc2; tertiary: passed-green #0e6b2d; phase-content: #1b6f8a; neutral: ink #111827; page: #f3f5f8 (+20 more in the sidecar)
Fonts: Aptos (page-title, kpi-figure, screen-title, panel-title, row-name, control, body, meta, overline, chart-label) + monospace (code: reference IDs, fiscal years)
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 24px
Radius: hairline 2px, sm 4px, md 6px, lg 8px, pill 9px
North Star: "The Opening Night Countdown"
Positioning: "Fluent-Native, Crisp Gallery Neutral" — Fluent UI 9 for interaction, overlays, and accessibility; airy cool-neutral gallery surfaces, crisp slate hairlines, and visual calm tailored for exhibition roadmaps.
Rules:
- The Brand Palette Rule. The org palette carries identity, finished work, sites and records; Fluent carries meaning.
- The One Warm Note Rule. Gallery Amethyst marks the public run and its opening/closing milestones only.
- The Action vs. Data Rule. Communication Blue (#0f6cbd) is reserved strictly for interactive actions, focus, and selection; timeline phase bars use distinct semantic hues (Content cerulean-teal #1b6f8a, Design green #107c10, Implementation amber-ochre #e8890c) so bars never compete with CTAs or gate alerts.
- The Text-Safe Ink Rule. Amber and violet have separate text inks (Marigold Ink, Gallery Amethyst Ink).
- The Say It Twice Rule. No state is colour alone: gate states carry a glyph (✓ ‖ ↺ !) and a label, criteria bars carry counts.
- The Tabular Figures Rule. Every money, count and percentage figure uses `font-variant-numeric: tabular-nums`.
- The Three Weights Rule. 400 for body and metadata, 500 for interactive controls, tabs, and table headers, and 600 for titles, KPI figures, and primary emphasis; monospace (`code`) is reserved for reference IDs and fiscal codes.
- The Crisp Gallery Surface & Hairline Rule. Cool-neutral gallery surfaces (`#f3f5f8` page, `#f8f9fb` canvas, `#ffffff` work surfaces, `#e6eaf0` soft hairlines, `#d5dbe3` structural hairlines) frame the workspace cleanly without competing with Fluent 2's cool neutrals; separate tables and the timeline with 1px hairlines, and keep card lift whisper-quiet.
- The Quiet Workspace Control Rule. High-density toolbar filters, segmented triage controls, and `LiveGrid` inputs stay borderless or softly tinted at rest (`control-quiet`) and reveal crisp strokes on hover/focus.
- The Spreadsheet-First Workspace Rule. Data-dense management surfaces (Roadmap left table, Plan schedule grid, Settings tables) share one full-width 1px cell hairline language: sticky `--gp-canvas` column headers, slim 1-line summary strips, pinned `--gp-band` `<tfoot>` totals rows, explicit ✓/× inline cell editing (never saving on blur), keyboard row navigation, and toggleable conditional formatting (`Highlights`) paired with text/glyphs.
- The Docked Record Rail Rule. The Roadmap is the single workspace; clicking a project opens the docked right-side record rail (Action Drawer, 440px default, frameless hairlines on white) for 1-click gate check-offs, open item resolution, inline quick-adds, and in-place drill-down into gates and phases, while cross-project rollups live in Power BI over Dataverse.
Elevation:
- Resting lift: `shadow2` (allowed on primary KPI tiles, hero header cards, and decision cards)
- Floating: `shadow16` (popovers, menus, drawers, dialogs, drag chips)
- Rings, not shadows, for chart marks: a 1.5px surface ring separates milestone diamonds from bars; red hatching marks opening overruns.
- Locked phases whisper: thin light stripes (the phase type's hue at 40%) on white and a soft 1px ring, quieter than the work in hand; the lock icon on the bar and beside the name carries the meaning.
Don't:
- Don't rebuild Fluent's accessible overlays, dialogs, drawers, menus, or tooltips from scratch—use Fluent UI 9 as the behavioral engine.
- Don't add heavy shadows or shadows on data tables or timeline rows; keep them separated with warm hairlines and tone steps.
- Don't introduce a second proportional typeface; stay on Aptos (plus system monospace strictly for reference IDs/codes).
- Don't use Communication Blue (#0f6cbd) for timeline phase bars or passive data—keep it exclusively for interactive actions, focus, and selection.
- Phase bars take their type's hue (Content cerulean-teal #1b6f8a, Design green #107c10, Implementation orange #e8890c with a #a35a00 ring, other phases done-grey); state is the treatment: current solid, done a pale tint, locked stripes, late solid with a red ring.
- Don't turn dark mode on piecemeal; it is parked behind one flag in `code-app/src/main.tsx`.
- Projects open in a docked, resizable right-side **Project Sidebar** (620–720 px default, resizable 480–960 px, with top horizontal Fluent 2 tabs for Overview, Plan, Project log, Spending, and Team) so the Roadmap stays live underneath; sub-records (Gates, Phases, Spending requests, and RAID items) drill in-place inside that sidebar (or open in a compact Inspector drawer when opened standalone from the Roadmap or other screens) so you never lose your place; centered Dialogs are reserved strictly for explicit action forms and confirmations (Cancel left, Primary right).
- Don't save text on blur: typing in place has explicit Save/Add and Cancel (Enter saves, Escape cancels) via `InlineText` or `LiveGrid`.
Do:
- Do take every colour through the `--gp-*` aliases in `styles.css`; add a new alias before adding a new value.
- Do tailor surface warmth, spacing density, and quiet border treatments on Fluent toolbars, tabs, dropdowns, and `LiveGrid` cells so high-density workspaces feel effortless (Asana/Notion craft bar).
- Do keep Gallery Amethyst (#7a5bb5) for the public run and opening/closing milestones only.
- Do use Marigold Ink (#8a5b00) and Gallery Amethyst Ink (#5e4389) for amber and violet text.
- Do pair every status colour with a glyph or a word, and give custom marks an `aria-label`.
- Do draw a gate with the Gate Mark component, never an ad-hoc icon.
- Do keep tooltips Fluent everywhere except dense timeline marks, which keep native `title` attributes for performance — never both on one element.
- Do keep the Roadmap as the single top-level surface (wordmark acts as Home, docked **My Work** rail, admin **Settings** as a centred dialog from the header gear with `gp-page-tabs`), and keep secondary filters inside a quiet filter popover surfaced as removable chips.
- (+4 more)
Map: code-app/src/ui/styles.css
Map: code-app/src/main.tsx
Full: .impeccable/design-full.md (read a section when you need its detail)
