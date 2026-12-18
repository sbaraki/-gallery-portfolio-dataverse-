# Project overview: vertical journey

- **Status:** Design proposal only — no application code has been changed
- **Baseline:** `8afa099` (`main` and `origin/main` when this branch was created)
- **Date:** 2026-12-18
- **Design mode:** Operate
- **Design system:** `DESIGN.md` and `.impeccable/design-full.md`

## Purpose

Give the exhibition planner one continuous, readable answer to four questions:

1. Where is the project in its journey?
2. Which gate currently holds it, and why?
3. What happens next?
4. Is the public opening still achievable?

The refined direction is **one continuous vertical exhibition journey** in the docked Project overview. It replaces the full-width phase strip above the workspace and consolidates the overview's existing opening, current-gate, and gate-progress elements.

## Reference captures

These are runtime mockups of the built app using the seeded **408 special exhibition** project at 1600×1000, with `today = 2026-12-18`. They were produced without editing application source.

| Capture | Meaning |
|---|---|
| [Current layout](reference/0-current.png) | Existing full-width top phase timeline and docked overview at the baseline commit. |
| [Initial vertical journey](reference/1-vertical-journey-initial.png) | First vertical exploration, **before** the distill/polish refinement below. This is not the final specification. |
| [Compact horizontal stepper](reference/2-compact-stepper.png) | Lower-change alternative; cramped and hover-dependent on narrower rails. |
| [Date-scaled timeline](reference/3-date-timeline.png) | Date-scaled alternative; richer scheduling detail but the densest option. |

The refined proposal below has **not yet been rendered**. The initial vertical capture is retained only as evidence of the starting point.

## Refined hierarchy

```text
Project overview                                      At risk

Exhibition journey               3 of 4 passed · 1 conditional

✓ Idea development
  Passed · Apr 24, 2026

✓ Content development
  Passed · Jun 26, 2026

! Design development
  Passed with conditions · Sep 25, 2026

● Implementation                              Open ›
  Current gate · Upcoming Jan 29, 2027

◆ Open to public                           in 56 days
  Feb 12 – Aug 29, 2027

○ Deinstall
  Scheduled · Aug 30 – Sep 10, 2027

Type · Traveller
Location · Main Building · Gallery 408 · Special Exhibitions

Workspace
  Open scope                         3
  Open log items                     3
  Budget items                       5
  Team members                       5
```

The Implementation row receives a blue wash and Open to public a violet wash, but neither receives different padding or height.

## Distill decisions

- Merge the separate Public run band into the **Open to public** journey row.
- Merge the separate Current gate card into the **Implementation** row.
- Remove the standalone gate meter. Progress stays as quiet section metadata; rows carry individual states.
- Remove the helper text (“Select any row or phase…”). Hover, focus, and the current-row action should communicate inspectability.
- Move **Add phase** out of the overview and into the Plan workflow.
- Use one vertical pattern at every viewport rather than maintaining a separate horizontal fallback.
- Remove persistent per-row chevrons and unnecessary borders. Show **Open ›** or **Review ›** only where action is especially important.

## Polish specification

### Rail and rows

- One continuous 2px connector rail behind every node, including the current row.
- Consistent 24px node column, 8px node-to-text gap, and approximately 44px minimum row height.
- Current and alert states use tone and font weight—not additional padding, borders, or shadows.
- Flat rows by default; hairlines and tone steps provide separation.
- Neutral hover, visible 2px keyboard focus, and blue wash for the current/actionable row.

### Typography and color

- 14px/600 section title; subordinate 11px/400 progress metadata.
- 13px phase names, with 600 reserved for the current phase.
- 11px timing metadata with tabular figures.
- Blue for current/actionable, amber for conditional, red for overdue/hold.
- Curatorial Violet only for the public run and opening milestone.
- Every status retains a glyph and words; color is never the only carrier.

### Copy

- Use **Open to public**, not the ambiguous “Open.”
- Distinguish **Scheduled** from **Locked until [gate] passes**; do not use a lock for every future row.
- Clarify progress as **3 of 4 passed · 1 conditional** so the amber row is explicitly included.
- “Passed with conditions” opens directly into the gate's conditions and decision trail.

## Interaction and responsive behavior

- Selecting a row opens the existing Details Sheet.
- When the journey exceeds roughly six rows, collapse completed phases into **Show 3 earlier phases**. Keep the current gate, next milestone, and public run visible.
- Long phase names wrap rather than truncate.
- The same vertical pattern works in the docked rail and the narrow-screen overlay; no horizontal stepper fallback is required.
- Keyboard path: Tab to a row, Enter to inspect, Escape to return.
- Screen-reader names include phase, state, and timing. Custom marks retain forced-colors treatment.

## State matrix

| State | Presentation |
|---|---|
| Passed | Quiet row, passed mark, “Passed · [date]”. |
| Passed with conditions | Amber mark and explicit wording; row opens conditions and decision trail. |
| Current / upcoming | Blue wash and mark, “Current gate · Upcoming [date]”, **Open ›**. |
| Overdue or hold | Red-tinted row, forecast-aware wording, **Review ›**. |
| Locked | Muted lock and “Locked until [gate] passes”; distinct from merely scheduled. |
| Opening not scheduled | Neutral row, “Opening not scheduled”; no violet emphasis. |
| Live run | Violet row, “Now open · closes [date]”. |
| Ended run | Quiet row, “Run ended · [date]”. |
| No gates | Omit progress metadata entirely; never show “0 of 0.” |
| Read-only member | Inspection remains available; creation actions stay absent. |

## Acceptance target

- At 1280×800, the current gate, public run, and primary next action are visible without scrolling; earlier phases are available through disclosure.
- No date or status is repeated across multiple overview cards.
- Every row has the same metrics and an unbroken connector.
- All states are keyboard-operable, screen-reader-labelled, and understandable without color.
- The implementation preserves the existing Fluent 2 and stage-gate design vocabulary.

## Decisions still open

1. Confirm the exact disclosure threshold and label for collapsed earlier phases.
2. Confirm the Plan-tab entry point for **Add phase**.
3. Approve the progress wording **“3 of 4 passed · 1 conditional”** or choose alternative domain language.
4. Decide whether the project header's existing public-run pill remains; it is outside this proposal's scope.
5. Confirm the final shared mark component for phase rows versus gate rows before implementation.

## Next step

Review and adjust this brief, then render the refined specification as a new mockup. Application implementation should wait for explicit approval.
