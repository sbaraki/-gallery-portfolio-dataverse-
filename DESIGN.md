---
name: Exhibitions Roadmap
description: A stage-gated exhibition roadmap in Fluent 2, where everything reads toward opening day.
colors:
  communication-blue: "#0f6cbd"
  communication-blue-wash: "#ebf3fc"
  link-blue: "#115ea3"
  gallery-amethyst: "#5b3a9e"
  gallery-amethyst-ink: "#45297c"
  gallery-amethyst-veil: "rgba(91, 58, 158, 0.14)"
  passed-green: "#157347"
  passed-green-wash: "#eef8f2"
  marigold: "#d39300"
  marigold-ink: "#854d0e"
  caution-wash: "#fef9e7"
  hold-red: "#be123c"
  hold-red-wash: "#fff1f2"
  ink: "#111111"
  ink-secondary: "#3f3f46"
  ink-muted: "#686870"
  header-charcoal: "#18191c"
  header-ink: "#fafaf9"
  surface: "#ffffff"
  canvas: "#f7f7f8"
  page: "#fafafa"
  band: "#f4f4f5"
  hover: "#f4f4f6"
  subtle: "#ededef"
  phase-content: "#2563eb"
  phase-design: "#1b7a43"
  phase-build: "#e06d06"
  done-grey: "#71717a"
  hatch-grey: "#8e8e96"
  link-grey: "#8e8e96"
  brand-red: "#d22630"
  stroke: "#d4d4d8"
  stroke-soft: "#e9e9ec"
  head-rule: "#18181b"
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
    backgroundColor: "{colors.header-charcoal}"
    textColor: "{colors.header-ink}"
    height: "48px"
    padding: "0 16px"
---

# Design System: Exhibitions Roadmap

<!-- impeccable:design-map -->
Name: Exhibitions Roadmap
Colors: primary: communication-blue #0f6cbd; secondary: gallery-amethyst #5b3a9e; tertiary: passed-green #157347; phase-content: #2563eb; header: header-charcoal #18191c; neutral: ink #111111; page: #fafafa (+25 more in the sidecar)
Fonts: Aptos (page-title, kpi-figure, screen-title, panel-title, row-name, control, body, meta, overline, chart-label) + monospace (code: reference IDs, fiscal years)
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 24px
Radius: hairline 2px, sm 4px, md 6px, lg 8px, pill 9px
North Star: "The Opening Night Countdown"
Positioning: "Exhibition Catalog + Dark Studio Header" — Fluent UI 9 for interaction, overlays, and accessibility; a deep charcoal top bar (`#18191c`) with a quiet Pantone 1795 brand mark anchoring a pure alabaster paper workspace (`#fafafa` page, `#ffffff` surfaces, `1.5px` ink axis rule, true-neutral hairlines) and harmonized mineral/jewel chart pigments.
Rules:
- The Brand Palette Rule. The org palette carries identity, finished work, sites and records; Fluent carries meaning.
- The One Warm Note Rule. Curatorial Violet (`#5b3a9e`) marks the public run and its opening/closing milestones only.
- The Action vs. Data Rule. Communication Blue (#0f6cbd) is reserved strictly for interactive actions, focus, and selection; timeline phase bars use distinct master phase hues (Idea development grey #71717a, Content development blue #2563eb, Design development green #1b7a43, Implementation orange #e06d06).
- The Text-Safe Ink Rule. Amber and violet have separate text inks (Marigold Ink `#854d0e`, Curatorial Violet Ink `#45297c`).
- The Say It Twice Rule. No state is colour alone: gate states carry a glyph (✓ ‖ ↺ !) and a label, criteria bars carry counts.
- The Tabular Figures Rule. Every money, count and percentage figure uses `font-variant-numeric: tabular-nums`.
- The Three Weights Rule. 400 for body and metadata, 500 for interactive controls, tabs, and table headers, and 600 for titles, KPI figures, and primary emphasis; monospace (`code`) is reserved for reference IDs and fiscal codes.
- The Exhibition Catalog Surface & Hairline Rule. Pure paper-neutral surfaces (`#fafafa` page, `#f7f7f8` canvas, `#ffffff` work surfaces and timeline axis header with a `1.5px` `#18181b` bottom rule, `#f4f4f5` site bands, `#e9e9ec` soft hairlines, `#d4d4d8` structural hairlines) replace cool blue-grey chrome so the exhibition timeline reads like an authored museum catalog.
- The Quiet Workspace Control Rule. High-density toolbar filters, segmented triage controls, and `LiveGrid` inputs stay borderless or softly tinted at rest (`control-quiet`) and reveal crisp strokes on hover/focus.
- The Spreadsheet-First Workspace Rule. Data-dense management surfaces (Roadmap left table, Plan schedule grid, Settings tables) share one full-width 1px cell hairline language: sticky `--gp-canvas` column headers, slim 1-line summary strips, pinned `--gp-band` `<tfoot>` totals rows, explicit ✓/× inline cell editing (never saving on blur), keyboard row navigation, and toggleable conditional formatting (`Highlights`) paired with text/glyphs.
- The Project Workspace & Slide-Over Sheet Rule. The Roadmap is the home surface; clicking a project opens a full-viewport **Project Workspace** (`.gp-project-page`) over the Roadmap with an in-workspace slide-over **Details Sheet** (`.gp-details-sheet`, `min(60%, 740px)`, `min-width: 460px`, full-width below `1024px`) for gates, phases, deliverables, and log items, while **My Work** opens as a mutually exclusive centered modal (`min(94vw, 920px)`). Cross-project reporting moves to Power BI over Dataverse post-rollout.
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
- Phase bars take their type's hue (Idea development grey #71717a, Content development blue #2563eb, Design development green #1b7a43, Implementation orange #e06d06 with a #9a4700 ring, other phases grey #71717a); state is the treatment: current solid, done a pale tint, locked stripes, late solid with a crimson ring.
- Don't turn dark mode on piecemeal; it is parked behind one flag in `code-app/src/main.tsx`.
- Projects open in a full-viewport **Project Workspace** (`.gp-project-page`, with top horizontal Fluent 2 tabs for Scope and Log — plus Spending when enabled — and a Team trigger) so sub-records (Gates, Phases, Deliverables, Log items, and Team) drill in-place inside `.gp-details-sheet` without stacking modals; **My Work** opens in a mutually exclusive centered modal (`.gp-mywork-dialog`) so laptop viewports (`1366×768`, `1440×900`) are never crushed by double rails; centered Dialogs are reserved strictly for explicit action forms and confirmations (Cancel left, Primary right).
- Don't save text on blur: typing in place has explicit Save/Add and Cancel (Enter saves, Escape cancels) via `InlineText` or `LiveGrid`.
Do:
- Do take every colour through the `--gp-*` aliases in `styles.css`; add a new alias before adding a new value.
- Do tailor surface warmth, spacing density, and quiet border treatments on Fluent toolbars, tabs, dropdowns, and `LiveGrid` cells so high-density workspaces feel effortless (Asana/Notion craft bar).
- Do keep Gallery Amethyst (#5b3a9e) for the public run and opening/closing milestones only.
- Do use Marigold Ink (#854d0e) and Gallery Amethyst Ink (#45297c) for amber and violet text.
- Do pair every status colour with a glyph or a word, and give custom marks an `aria-label`.
- Do draw a gate with the Gate Mark component, never an ad-hoc icon.
- Do keep tooltips Fluent everywhere except dense timeline marks, which keep native `title` attributes for performance — never both on one element.
- Do keep the Roadmap as the single top-level surface (wordmark acts as Home, docked **My Work** rail, admin **Settings** as a centred dialog from the header gear with `gp-page-tabs`), and keep secondary filters inside a quiet filter popover surfaced as removable chips.
- (+4 more)
Map: code-app/src/ui/styles.css
Map: code-app/src/main.tsx
Full: .impeccable/design-full.md (read a section when you need its detail)
