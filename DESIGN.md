---
name: Gallery Portfolio
description: A stage-gated exhibition roadmap in Fluent 2, where everything reads toward opening day.
colors:
  communication-blue: "#0f6cbd"
  communication-blue-wash: "#ebf3fc"
  link-blue: "#115ea3"
  gallery-amethyst: "#7a5bb5"
  gallery-amethyst-ink: "#5e4389"
  gallery-amethyst-veil: "rgba(122, 91, 181, 0.26)"
  passed-green: "#0e700e"
  passed-green-wash: "#f1faf1"
  marigold: "#d39300"
  marigold-ink: "#8a5b00"
  caution-wash: "#fff9f5"
  hold-red: "#b10e1c"
  hold-red-wash: "#fdf3f4"
  ink: "#242424"
  ink-secondary: "#424242"
  ink-muted: "#595959"
  surface: "#ffffff"
  canvas: "#fafafa"
  page: "#f5f5f5"
  band: "#f0f0f0"
  hover: "#f5f5f5"
  subtle: "#ebebeb"
  done-grey: "#857874"
  hatch-grey: "#918682"
  link-grey: "#a49a97"
  brand-red: "#d22630"
  stroke: "#d1d1d1"
  stroke-soft: "#e0e0e0"
typography:
  page-title:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: "36px"
  kpi-figure:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "32px"
    fontWeight: 600
    lineHeight: "40px"
    fontFeature: "tnum"
  screen-title:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "28px"
  panel-title:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "22px"
  row-name:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "14px"
    fontWeight: 600
  body:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "13px"
    fontWeight: 400
  meta:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "12px"
    fontWeight: 400
  overline:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "12px"
    fontWeight: 600
    letterSpacing: "0.04em"
  status-label:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "12px"
    fontWeight: 600
  chart-label:
    fontFamily: "'Segoe UI', 'Segoe UI Web (West European)', -apple-system, BlinkMacSystemFont, Roboto, 'Helvetica Neue', sans-serif"
    fontSize: "11px"
    fontWeight: 600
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
    backgroundColor: "{colors.communication-blue}"
    rounded: "{rounded.sm}"
    height: "16px"
  header:
    backgroundColor: "{colors.surface}"
    height: "48px"
    padding: "0 16px"
---

# Design System: Gallery Portfolio

<!-- impeccable:design-map -->
Name: Gallery Portfolio
Colors: primary: communication-blue #0f6cbd; secondary: gallery-amethyst #7a5bb5; tertiary: passed-green #0e700e; neutral: ink #242424; primary: communication-blue-wash #ebf3fc (+20 more in the sidecar)
Fonts: Segoe UI (page-title, kpi-figure, screen-title, panel-title, row-name, body, meta, overline, chart-label)
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 24px
Radius: hairline 2px, sm 4px, md 6px, lg 8px, pill 9px
North Star: "The Opening Night Countdown"
Rules:
- The Brand Palette Rule. The org palette carries identity, finished work, sites and records; Fluent carries meaning.
- The One Warm Note Rule. Gallery Amethyst marks the public run and its opening/closing milestones only.
- The Text-Safe Ink Rule. Amber and violet have separate text inks (Marigold Ink, Gallery Amethyst Ink).
- The Say It Twice Rule. No state is colour alone: gate states carry a glyph (✓ ‖ ↺ !) and a label, criteria bars
- The Tabular Figures Rule. Every money, count and percentage figure uses `font-variant-numeric: tabular-nums` and
- The Two Weights Rule. 400 and 600 only (500 is reserved for table cell main lines and assignee chips).
- The Hairline First Rule. Separate with a 1px stroke or a tone step before reaching for a shadow.
Elevation:
- Resting lift: shadow2
- Floating: shadow16
- Rings, not shadows, for chart marks: a 1.5px surface ring separates milestone diamonds from bars; red hatching
- Locked phases whisper: thin light stripes (the phase type's hue at 40%) on white and a soft 1px ring, quieter than the work in
  hand; the lock icon on the bar and beside the name carries the meaning.
Don't:
- Don't add shadows to panels, tables or the timeline; hairlines and tone steps separate them.
- Don't introduce a second typeface or weights other than 400/600 (500 only where it already lives).
- Don't use blue for anything that isn't current, selected, actionable or a Content development phase.
- Phase bars take their type's hue (Content blue #0f6cbd, Design green #107c10, Implementation orange #e8890c with a
  #a35a00 ring, other phases done-grey); state is the treatment: current solid, done a pale tint, locked stripes,
  late solid with a red ring.
- Don't turn dark mode on piecemeal; it is parked behind one flag in `code-app/src/main.tsx`.
- Don't restyle Fluent components beyond layout; they should look as they do across Microsoft 365.
- Projects open as a full-page workspace with Fluent 2 breadcrumbs; Gates, Phases, Galleries, and Spending paper trails open in a right-side Inspector drawer so the underlying timeline/table stays visible; centered Dialogs are reserved for focused commitments and confirmations (Cancel left, Primary right).
- Don't save text on blur: typing in place has explicit Save/Add and Cancel (Enter saves, Escape cancels) via `InlineText` or `LiveGrid`.
Do:
- Do take every colour from Fluent tokens through the `--gp-*` aliases; add a new alias before adding a new value.
- Do keep Gallery Amethyst (#7a5bb5) for the public run and opening/closing milestones only.
- Do use Marigold Ink (#8a5b00) and Gallery Amethyst Ink (#5e4389) for amber and violet text.
- Do pair every status colour with a glyph or a word, and give custom marks an `aria-label`.
- Do draw a gate with the Gate Mark component, never an ad-hoc icon.
- (+4 more)
Map: code-app/src/ui/styles.css
Map: code-app/src/main.tsx
Full: .impeccable/design-full.md (read a section when you need its detail)
