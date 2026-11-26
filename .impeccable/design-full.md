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
    typography: "{typography.chart-label}"
    rounded: "{rounded.pill}"
    height: "18px"
    padding: "0 6px"
  pill-bad:
    backgroundColor: "{colors.hold-red-wash}"
    textColor: "{colors.hold-red}"
    typography: "{typography.chart-label}"
    rounded: "{rounded.pill}"
    height: "18px"
    padding: "0 6px"
  pill-neutral:
    backgroundColor: "{colors.subtle}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.chart-label}"
    rounded: "{rounded.pill}"
    height: "18px"
    padding: "0 6px"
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

## Overview

**Creative North Star: "The Opening Night Countdown"**

Every screen reads toward opening day. The interface is a cool, working Microsoft 365 tool: white surfaces on a
near-white canvas, hairline strokes, Segoe UI and Fluent's communication blue. Against that restraint, one warm note
belongs to the public: **Gallery Amethyst** marks the exhibition's run, the moment the doors open, and nothing else.
Gates are the countdown's checkpoints, drawn as diamonds that fill as readiness rises and turn solid when decided.

Density is that of a planning tool used at a desk all day: 13px body, 12px metadata, compact rows, a sticky outline
column beside the timeline. Expression lives in precise details rather than in decoration: a dashed link when a phase
waits on its gate, a dashed ghost of the planned dates when work runs late, hatching on a locked phase, a fiscal-year
line in the brand's blue. Status is always said in words as well as colour.

The system is Fluent 2 by commitment: colours come from the FluentProvider's `webLightTheme` tokens through the
`--gp-*` aliases in `code-app/src/ui/styles.css`, and Fluent components (Button, TabList, Dialog, Table,
MessageBar, Badge, Tooltip) are used as shipped. Light mode only for now; the dark aliases are parked, not live.

**Key Characteristics:**
- Fluent 2 tokens, M365-native; nothing hard-coded except the run hue and two text-safe inks.
- One warm accent (Gallery Amethyst) reserved for the public run and opening/closing milestones.
- Gate diamond as the signature mark, everywhere a gate appears.
- Flat, hairline-bordered surfaces; elevation only for what you act on or what floats.
- Compact, tabular, desktop-first; numbers in tabular figures.

## Colors

A cool Fluent neutral field with communication blue for "now and actionable", a three-tone status set, and one
violet that belongs to the public run.

**Where the values live.** The blues, greens, reds, washes, ink, ink secondary, surface, canvas, hover and stroke are
Fluent `webLightTheme` tokens (`@fluentui/react-components`), injected by the FluentProvider at runtime and read
through the `--gp-*` aliases in `code-app/src/ui/styles.css`; their hex values appear in neither file, so a scan of
`styles.css` alone will not find them. The amethyst family, the two inks, ink muted, subtle, stroke soft and the three
chart greys are the app's own values, set in `styles.css`.

### Primary
- **Communication Blue** (`colors.communication-blue`): Fluent's brand. The active phase bar, the today line and
  today flag, primary buttons, selected rows and cards (with its wash), the fiscal-quarter axis row, the in-review
  gate state. It means "current" or "your move".
- **Communication Blue Wash** (`colors.communication-blue-wash`): selection background for rows, cards, gate buttons
  and the due tab count.
- **Link Blue** (`colors.link-blue`): text links and link-buttons (Undo, "Open gate").

### Secondary
- **Gallery Amethyst** (`colors.gallery-amethyst`): the public run: the run bar's border, the opening diamond, the
  closing's hollow diamond, the run swatch in legends. Its veil (`colors.gallery-amethyst-veil`) fills the run bar.
- **Gallery Amethyst Ink** (`colors.gallery-amethyst-ink`): text on the run bar; the text-safe violet (6.5:1 on white).

### Tertiary (status)
- **Passed Green** (`colors.passed-green`, wash `colors.passed-green-wash`): passed gates, met criteria, approved
  spending, "On track".
- **Marigold** (`colors.marigold`): late phase bars, waived criteria, conditional-go gates, criteria-bar waived
  segments. Fill only; never text.
- **Marigold Ink** (`colors.marigold-ink`): amber as text (due soon, float, late labels); 6.1:1 on white.
- **Hold Red** (`colors.hold-red`, wash `colors.hold-red-wash`): on hold, recycled and overdue gates, not-met
  criteria, opening risk (the run's first days hatched red up to the date the work is ready), overspend, the danger button.

### Neutral
- **Ink** (`colors.ink`): primary text, names, figures.
- **Ink Secondary** (`colors.ink-secondary`): supporting text, axis months, gate labels.
- **Ink Muted** (`colors.ink-muted`): metadata, dates, table headers, locked phase names; 7:1 on white (Fluent's
  Foreground3 is 5.4:1 and read as faint, so the app sets its own).
- **Surface** (`colors.surface`): panels, cards, the timeline, the header.
- **Page** (`colors.page`, `#f5f5f5`, Fluent Background3): behind every screen, the roadmap included: a light step
  under the white panels.
- **Band** (`colors.band`, `#f0f0f0`, Fluent Background4): the roadmap's site-group rows.
- **Canvas** (`colors.canvas`): reserved; no longer the app background.
- **Hover** (`colors.hover`): the hover tint on rows, cards, chips and list buttons.
- **Subtle** (`colors.subtle`): neutral pills, meter and criteria tracks, closed or settled pills; visibly off the
  white surface.
- **Chart greys**: Done Grey (`colors.done-grey`, the org's Pantone 409, 4.25:1) for finished phase bars, baselines,
  completed step dots and the locked bar's ring; Hatch Grey (`colors.hatch-grey`, 409 at 90%) for the locked bar's
  stripes; Link Grey (`colors.link-grey`, 409 at 75%) for the dashed gate-to-phase links.
- **Brand Red** (`colors.brand-red`, the org's Pantone 1795): the mammoth in the header, the hairline above an approval
  record's title, and the record's red template labels (in the PDF and the email). Nothing else.
- **Strokes**: Stroke (`colors.stroke`) for panel, row and table borders; Stroke Soft (`colors.stroke-soft`) for
  inner dividers and the minor grid.

Key-date bands borrow Fluent palette tokens by type (closures neutral and hatched, holidays marigold, events berry,
other teal), always as a 26% tint down the chart with a 5px strip on the axis.

### Named Rules
**The Brand Palette Rule.** The org's colour deck (`code-app/src/domain/brand.ts`) carries identity, finished work,
site colours and the records that leave the app: 1795 red for the mammoth and the approval record's rule and labels,
Process Black for record text, 409 warm grey for finished phases, and 5275 indigo, 2242 green, 4525 gold, 409 and
Process Black as one-click site colours (red and lime are left out: a red dot reads as risk, lime vanishes on white).
Fluent carries everything that means something: current and actionable (blue), status (green, amber, red). Brand red is
never a state, and Fluent's brand ramp stays blue. No mammoth on records.

**The One Warm Note Rule.** Gallery Amethyst marks the public run and its opening/closing milestones only. It never
decorates, never means "selected", never appears on a button. Opening dates as figures count as the opening: the
project modal's countdown and the Portfolio's Next opening tile set their figure in Gallery Amethyst Ink (red, with the
ready date, when the work is forecast to finish after opening day).

**The Text-Safe Ink Rule.** Amber and violet have separate text inks (Marigold Ink, Gallery Amethyst Ink). The fill
tones are never used for text.

**The Say It Twice Rule.** No state is colour alone: gate states carry a glyph (✓ ‖ ↺ !) and a label, criteria bars
carry an `aria-label`, pills carry words.

## Typography

**Body Font:** Segoe UI (Fluent's `fontFamilyBase`, falling back to the system UI stack)

**Character:** One family, Fluent's own, carrying hierarchy by size and weight (400/600) alone. It should feel like
part of Microsoft 365, not a product with its own voice.

### Hierarchy
- **Page title** (600, 28px/36px, -0.01em): project and portfolio page headings.
- **KPI figure** (600, 32px/40px, -0.01em, tabular): portfolio headline numbers; the money tile's figure is the
  page's peak at 40px/48px. Units in a 15px secondary-ink `small`; dates at 28px.
- **Screen title** (600, 20px/28px): the Roadmap toolbar title and every modal title (18px/24px on a phone).
- **Panel title** (600, 16px/22px): panel and table-tools headings; 15px for page subtitles.
- **Verdict** (the record modal's headline band): state 600 20px/28px in its state's ink, the when beside it at 14px
  secondary ink, the reason at 14px/20px (60ch), and the figure in the KPI face (600 32px/36px, tabular; the
  denominator 20px 400) with a 12px unit under it. A phone: the when drops to its own line, the figure 28px.
- **Countdown** (the project modal's header): days to opening in the KPI face (32px/36px) in Gallery Amethyst Ink.
- **Row name** (600, 14px): project and decision-card names; section headings inside a record modal. On the roadmap
  outline the ladder runs site (overline) → gallery (600 12px, secondary ink: a quiet label) → project (600 14px) →
  phase (400 13px), so the project is the row you read first.
- **Body** (400, 13px): table cells, criteria, facts, lists.
- **Meta** (400, 12px): dates, counts, sub-lines, table headers (600), helper text.
- **Overline** (600, 12px, 0.04em, uppercase): site names on the roadmap, the "Next gates" strip title. Axis row
  names use the same treatment at 10px.
- **Chart label** (600, 11px): pills, run labels, gate labels in project rows, axis ticks (400), the today flag.

### Named Rules
**The Tabular Figures Rule.** Every money, count and percentage figure uses `font-variant-numeric: tabular-nums` and
right-aligns in tables.

**The Two Weights Rule.** 400 and 600 only (500 is reserved for table cell main lines and assignee chips). No light,
no bold-black.

## Layout

An app shell: a 48px header (brand, Roadmap / Portfolio tabs, source badge, role, settings gear), then the work area.

- **Roadmap:** a full-height work column (12px 16px padding, 10px gap): toolbar, the Next gates strip of 268×150
  cards scrolling horizontally, then the timeline filling the rest (no footer: the chart gets the height). The legend is a popover behind an info button beside
  the zoom (hover, click or keyboard), and members see "Read-only" in the toolbar.
  The timeline keeps the full width: a click opens the record in the
  centred record modal (below), and the record stays highlighted on the chart.
- **Timeline:** a sticky left outline column (`--gp-outline`: 340px; 220px under 900px; 160px under 560px) and a
  scrolling chart. The axis has three 18px rows (fiscal quarter · month or year · day, week or month) in a 60px sticky
  head; labels stick to the left edge while their period is on screen. Rows: site group, gallery head, project lane,
  phase rows, run row.
- **Pages (portfolio, settings):** centred, max 1180px (1320px wide variant), 12px 24px 24px padding, 14px
  vertical rhythm. Two-column panel grids collapse to one under 1000px; KPIs go 2fr + 4×1fr, then 2 columns. The
  portfolio has two tabs: **Overview** (the rollups) and **Assignments** (everyone's work across projects). A project
  is not a page: it opens in the record modal over whichever screen you were on.
  The Projects and Sites tables put **Next gate** second: the gate mark, its name and when, the when in the gate's
  ink when it holds the work (Hold Red) or is due soon (Marigold Ink); under 1000px it folds into the name cell's
  sub-line. The Next gates strip's cards share the strip's width (268–380px each).
- **Forms (form modals and dialogs):** title → one context line (`.gp-dialog-sub`) → fields → a foot MessageBar
  for refusals and consequences → actions. Three roles on the theme: `--gp-form-row` 12px between field rows,
  `--gp-form-col` 12px between paired columns, `--gp-form-group` 24px before a group that stands apart (the phase-plan
  table, the delete zone; mark it `.gp-form-group`). Containers own the rhythm with `gap`; children carry no margins.
  Pairs (`.gp-two`, `.gp-three`) top-align so a hint under one field never drops its neighbour; content-sized pairs
  use `.is-code-first` (120px + rest) or `.is-wide-first` (2fr + 1fr). Dates and short codes never span a dialog.
  Context about one field is its `hint`; about the whole form, the context line. One primary button per dialog,
  form or record foot. Dialogs are 560px (760px `.gp-dialog-wide`), with a 24px gutter at any height. Under
  640px a three-up row becomes one wide field over a pair.
- **Modals: one rule.** Everything opens centred, over the screen you were on; closing puts you back exactly there
  (scroll, zoom, filters, focus on what you clicked). There are no side drawers. Three shells (`code-app/src/ui/Modal.tsx`):
  - **Record modal** (`RecordModal`): a record to look at and work in. Header: the record's place on one quiet line
    (kind · site · gallery › project, the project a link), its name at 20px, then **Show on roadmap** and Close; a
    Back arrow when it was opened from another record (gate → project → phase; the browser's Back does the same).
    A gate and a phase open on a **verdict band**: one tone step in the state's colour (hairline edge, no shadow)
    holding the mark at full size (the gate diamond at 40px; for a phase, its roadmap bar in the same tone), the state
    and where it stands, the one reason that matters, and a figure on the right (requirements complete for a gate;
    working days late, or milestones done, for a phase). Gate tones: red for held, sent back or overdue; amber for
    due soon or passed with conditions; green for passed; neutral while upcoming. Phase tones: amber late, the blue
    wash while current (blue means now), neutral when done or locked. Facts below the band say only what it doesn't.
    The project modal's header leads with the opening countdown, then the meta line and health pills.
    Sizes: a project fills a **full** 1240px modal of fixed height (tabs don't make it jump) on the page grey; a gate
    is **large** (1040px, two columns: status card and requirements on the left, facts, milestones and decisions on
    the right; one column under 960px); a phase, gallery or spending request is **medium** (800px). The record's
    actions are pinned at the body's foot; a quiet strip under them shows the save state and Undo.
  - **Form modal** (`FormModal`): entering or changing a record — New project, Edit project, Add/Edit phase, Edit
    gate, RAID item, spending request, expense, site, gallery, key date. **Small** (640px), title, scrolling fields,
    primary + Cancel pinned at the foot. A form opened from a record stacks over it; one Escape closes one layer.
  - **Dialog** (Fluent `Dialog`, 560px): kept for one answer only — a *decision that commits something* (record a
    gate decision, approve, send to the EO, record the EO's approval), a *confirmation* (delete, reset), or a
    *one-field change* (source of funds, a template's name). Recording a gate decision offers its four choices as a
    2×2 of tiles (one column on a phone), each wearing the gate mark it will leave; the chosen tile takes that state's
    wash and edge. The radios are Fluent's own.
  A phone (under 640px) gets every modal full screen. Focus: a record modal starts on the record's name (no ring
  drawn) and moves there again whenever the modal changes record (a link, Back), so the keyboard never leaves it; a
  form starts in its first field; **Show on roadmap** lands the keyboard on the record's row or mark, centred.
- **Typing in place: one way.** Adding or renaming a requirement, a checklist item or a milestone, writing a note or
  a reason: a labelled 32px field with **Save** (or **Add**) and **Cancel** beside it, both secondary so the surface keeps
  one primary (`InlineText`, `code-app/src/ui/InlineEdit.tsx`). Enter in the field saves (Enter on Cancel cancels);
  Escape cancels and closes only that field; clicking away never saves or discards, and closing the record (or Back)
  with unsaved typing asks "Discard what you typed?". Adding leaves the field open and empty for the next one. The button that opens it is a blue text
  button that names what it adds ("+ Requirement", "+ Item").
- **Spacing:** a 4px base, used mostly as 4 / 6 / 8 / 10 / 12 / 14 / 16 / 24. Odd values (6, 10, 14) are common and
  deliberate for compact density.
- **Touch:** under 640px or on a coarse pointer, every control a finger hits is at least 32px: Fluent's small buttons,
  toggle buttons, dropdowns, fields and tabs grow to 32px; text links, panel-title links and sort headings get a taller
  hit area (padding with an equal negative margin, so rows keep their height). Chart marks keep their size.
- **Header and toolbar:** under 900px the roadmap's New project is its icon (the toolbar stays one line on a tablet held
  upright); under 400px the role toggle drops "view", so the header fits a 320px phone.
- **Responsive:** desktop first. Below 1000px tables let columns size themselves and the spending table's first
  column sticks; below 640px tables scroll at a 640px minimum; below 560px secondary header and status items hide.

## Elevation & Depth

Flat by default, layered by tone: page (`#f5f5f5`) under white surfaces, with 1px hairline borders doing the
separating. Shadows are Fluent's own and rare.

### Shadow Vocabulary
- **Resting lift** (`shadow2`: `0 0 2px rgba(0,0,0,0.12), 0 1px 2px rgba(0,0,0,0.14)`): decision cards only: things
  you are invited to act on.
- **Floating** (`shadow16`: `0 0 2px rgba(0,0,0,0.12), 0 8px 16px rgba(0,0,0,0.14)`): the drag chip. Fluent
  dialogs, menus and tooltips bring their own.
- **Rings, not shadows,** for chart marks: a 1.5px surface ring separates milestone diamonds from bars; red hatching
  (the locked bar's stripes in Hold Red, inset ring) over a run's first days marks an opening before the work is
  ready; a 1px blue ring marks a selected gate.

### Named Rules
**The Hairline First Rule.** Separate with a 1px stroke or a tone step before reaching for a shadow. Panels, tables
and the timeline never cast one.

## Shapes

Gently rounded, never pill-soft for containers: 8px for panels, cards and the timeline frame; 6px for list buttons,
phase rows and gate buttons; 4px for Fluent controls and phase bars; 2-3px for swatches, key-date strips and the
criteria bar. Pills and run bars are fully rounded (9px on an 18px height). The one non-rectangular form is the
**diamond**: gates (a rotated square in SVG) and run milestones. Patterns carry meaning: 135° hatching = locked or
closed, dashed outline = planned/ghost/open-ended, dashed elbow with arrowhead = waits on the gate before it.

## Components

### Buttons
Fluent `Button` as shipped: refined and restrained.
- **Shape:** gently rounded (4px).
- **Primary:** Communication Blue fill, white text; one per surface, for the decision or the save.
- **Secondary / subtle:** Fluent's outline and subtle appearances for everything else; the header gear and row
  tools are subtle icon buttons.
- **Danger:** Hold Red fill, white text, darkening by `brightness(.92)` on hover; only inside a collapsed "danger"
  disclosure for deletes.
- **Focus:** Fluent's 2px black focus stroke (`colorStrokeFocus2`), applied to every custom button too.

### Pills and stages
- **Style:** 18px tall, fully rounded, 11px/600 text on a tinted wash: ok (green), warn (amber), bad (red), neutral
  (subtle grey), permanent (subtle with a hairline ring).
- **Stage chips** (spending): 20px tall; submitted in blue wash, approved green, returned red.
- **Assignee chip:** 17px, subtle grey with a 6px dot: a person from the directory.

### Cards / Containers
- **Panel:** white, 1px Stroke border, 8px radius, 14px 16px padding, no shadow. The flush variant drops padding for
  tables.
- **Decision card:** 268 wide, at least 150 tall, 8px radius, resting lift; selected = blue border + blue wash; overdue
  or on hold = red border and the danger wash over the whole card; due soon = amber border and the warning wash.
  The timing phrase is 13px/600 in ink (or its state colour). The **exhibition is the title** (15px/600, 20px line, up to two
  lines); the gate ("G3 · Design development gate") sits in the 12px meta line with the gate mark and the due phrase,
  because gate names repeat across projects.
- **KPI tile:** panel styling, 16px 18px padding, 12px label over a 32px figure (40px on the money tile, with a
  10px meter); clickable tiles get hover tone.
- **Next-gate bar (project page):** the line the page answers to. Gate mark (22px), "Next: **gate**" at 16px with
  the timing phrase in its state colour, the phase and date beneath at 13px, the criteria bar (120px) and "n of N
  met" on the right. Held, overdue or failed tints the whole bar in the danger wash; due soon in the warning wash.

- **Next gates strip:** every project's next gate, however far off (the roadmap's agenda; the "Due in 3 months"
  focus tab is the narrower to-do list, named apart on purpose). The title is a disclosure. Collapsed, the same gates sit on one line as 28px chips (gate
  mark, exhibition, the timing phrase in its state colour), still one click to the gate. It remembers the viewer's
  choice per browser and starts collapsed on screens under 820px tall, so the timeline keeps the room.
- **Gate timing:** every surface says a gate's date one way (`gateTiming` in `stageGate.ts`): decided on…, on hold
  since… against "was due", overdue by… against "was due", or a forecast with "planned …, pushed by G…". Never show
  the rolled-to-today forecast of an overdue or held gate as its date. Next to a state badge, show the assessment's
  `detail`, not the verdict, so the state is not said twice.

### Inputs / Fields
Fluent `Input`, `Dropdown`, `Field`, `Combobox` as shipped (4px radius, bottom-accent focus). Criterion status
dropdowns colour their value text by state (met green, not met red, waived amber ink).

### Navigation
The Roadmap toolbar groups its controls: **view** (expand all, Today, Zoom showing its current scale) then, after a
hairline, **edit** (Undo, New project). Header `TabList` (small) for Roadmap / Portfolio; Settings is not a tab but the gear, which turns secondary while open.
A project opens in the record modal: its place line, then a `TabList` (Overview, Plan, RAID, Spending, Team) with
small count badges (blue wash when something is due).

### Gate Mark (signature)
The diamond that stands for a gate everywhere: roadmap, gate modal, cards, plan, assignments, legend. Outline while undecided, filled
from the bottom by readiness at 32% opacity; solid when decided with a white glyph (✓ passed green, ✓ conditional
amber, ‖ hold red, ↺ recycled red); red outline with "!" when overdue; dashed outline when locked. Marigold Ink when due soon (the one due-soon
tone, matching its text and the amber card border), blue in review, muted when upcoming. A held or overdue gate is
drawn on the day it was due, its phase bar ends with the work, and a 2px Hold Red line runs on to today: how long the
decision has been outstanding.

### Timeline marks (signature)
- **Phase bar:** 16px, 4px radius: done = Stroke Strong, active = Communication Blue, late = Marigold, locked =
  hatched with a hairline. A dashed ghost shows planned dates when forecast late; a 3px baseline sits underneath.
- **Gallery lane:** 8px segments in the same states, the run in amethyst, opening diamond and hollow closing diamond.
- **Run bar:** 18px amethyst-veil capsule with an amethyst border and ink label; open-ended runs fade right with a
  dashed end. When the last gate before opening is forecast after opening day, its first days are hatched red up to
  that date, with "Ready {date} · N days late" above in Hold Red; the bar's label starts after the hatching.
- **Today:** a 2px blue line at 55% opacity meeting a blue pill flag in the axis.
- **Criteria bar:** 6px segmented bar (met, waived, not met, pending) with an `aria-label` count.

## Do's and Don'ts

### Do:
- **Do** take every colour from Fluent tokens through the `--gp-*` aliases; add a new alias before adding a new value.
- **Do** keep Gallery Amethyst (#7a5bb5) for the public run and opening/closing milestones only.
- **Do** use Marigold Ink (#8a5b00) and Gallery Amethyst Ink (#5e4389) for amber and violet text.
- **Do** pair every status colour with a glyph or a word, and give custom marks an `aria-label`.
- **Do** draw a gate with the Gate Mark component, never an ad-hoc icon.
- **Do** give every custom interactive element a 2px `colorStrokeFocus2` focus outline and a hit area of at least the
  mark ±6px.
- **Do** use tabular figures for money, counts and percentages.
- **Do** quieten a settled or locked state with a tone step (`--gp-text2`, `--gp-muted`), never `opacity`: fading a row
  takes its grey text under 4.5:1.
- **Do** give a pale fill (amber, the light greys) a darker inset ring so the mark clears 3:1 against white, and add any
  new chart mark to the `forced-colors` list at the foot of `styles.css` so it survives Windows High Contrast.
- **Do** build each form on one column grid, top to bottom: two columns (`gp-two`) or three (`gp-three`, with
  `gp-span-2` for a wide field). Never mix a two-column row with a three-column row in the same form; every form modal
  is one width.
- **Do** take org colours from `BRAND` in `code-app/src/domain/brand.ts` (or a `--gp-*` alias that names it); never
  retype a Pantone hex.

### Don't:
- **Don't** add shadows to panels, tables or the timeline; hairlines and tone steps separate them.
- **Don't** introduce a second typeface or weights other than 400/600 (500 only where it already lives).
- **Don't** use blue for anything that isn't current, selected or actionable.
- **Don't** turn dark mode on piecemeal; it is parked behind one flag in `code-app/src/main.tsx`.
- **Don't** restyle Fluent components beyond layout; they should look as they do across Microsoft 365.

### Environment marker
- **DEV tag:** in the live DEV environment only (the same build runs in DEV and PROD), an amber-orange "DEV" tag
  (Fluent's warning fill `colorStatusWarningBackground3` with dark ink, 11px/600, 0.08em tracking, 4px radius) sits
  beside the app name. Deliberately unlike any state colour, so test work is never mistaken for the live app.
