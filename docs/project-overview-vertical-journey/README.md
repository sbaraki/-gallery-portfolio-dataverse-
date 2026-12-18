# Project overview: vertical journey

- **Status:** Implemented
- **Baseline:** `8afa099`
- **Date:** 2026-12-18
- **Design mode:** Operate
- **Design system:** `DESIGN.md` and `.impeccable/design-full.md`

## Purpose

Give the exhibition planner one continuous answer to four questions:

1. Where is the project in its journey?
2. Which gate currently holds it?
3. What happens next?
4. Is the public opening still achievable?

The Project overview now uses one vertical journey in the docked rail. It replaces the full-width horizontal phase strip and the separate opening, current-gate, and gate-progress cards. The existing project-header public-run pill is unchanged.

## Implemented hierarchy

```text
Project overview                                      At risk

3 of 4 gates passed

✓ Idea development
  Passed · Apr 23

✓ Content development
  Passed · Jun 25

! Design development
  Passed with conditions · Sep 24

◆ Implementation                                   ›
  Current gate · Upcoming · Jan 29

◆ Public run                                      in 56 days
  Feb 12 – Aug 29, 2027

○ Deinstall
  Unconfirmed · Aug 30 – Sep 10, 2027

Type · Traveller
Location · Main Building · Gallery 408 · Special Exhibitions

Workspace
  Open scope                         3
  Open log items                     3
  Budget items                       5
  Team members                       5
```

The Implementation row receives a blue wash and Public run a violet wash. Rows keep the same node column, spacing, and minimum height; long names wrap instead of truncating.

## Final decisions

- One vertical pattern is used at every viewport; there is no horizontal fallback.
- Public run remains an opening milestone inserted immediately before Deinstall, not a new phase.
- Gate progress uses the existing “3 of 4 gates passed” language. There is no standalone meter or extra conditional count.
- Current-gate and opening information lives in the journey rows; the separate cards and helper copy are removed.
- Add phase is customizer-only and sits beside New item in Scope. It is absent from Project overview.
- When the journey exceeds six rows, only the oldest completed phase rows are held back. Current, next, and opening rows remain visible. The existing Show all control restores the full journey and includes the total row count.
- Visible copy reuses existing app language. Uncertain helper and section copy is omitted rather than replaced with new terminology.
- Type, Location, Workspace, the status pill, and the existing record inspectors remain in place.

## State and interaction

| State | Presentation |
|---|---|
| Passed | Quiet row, passed mark, “Passed” and the decision date. |
| Passed with conditions | Amber mark and the existing “Passed with conditions” wording. |
| Current / upcoming | Blue wash, current mark, “Current gate”, existing timing language, and a row-action chevron. |
| Overdue, hold, or failed | Existing alert tone, mark, state, and timing; the row opens the existing inspector. |
| Locked | Muted lock and existing state/timing. The screen-reader name includes the gate it waits on. |
| Opening not scheduled | Neutral opening row with “Not scheduled”; no violet emphasis. |
| Live run | Violet row with “Now open” or the existing permanent-opening label. |
| Ended run | Quiet row with “Run ended”. |
| No gates | Progress metadata is omitted. |
| Read-only member | Inspection remains available; creation actions stay absent. |

Selecting a phase or gate row opens the existing Details Sheet. Escape closes that sheet and returns focus to the same journey row. Screen-reader names include the row name, state, timing, and lock relationship where applicable. Custom marks retain forced-colors treatment.

## Responsive behavior

- At 1280px and wider, Project overview is the docked rail beside the workspace.
- Below that breakpoint, the existing Overview trigger opens the same content in the Details Sheet.
- The narrow overlay uses the existing Scope back crumb, Project overview title, status pill, and close control.
- Team remains available inside Project overview on phone-width screens. Escape closes Team back to Project overview; the next Escape closes the overview.
- Long-content review covered eight rows, collapsed and expanded, at wide and 390px layouts with no horizontal page overflow.

## Verification coverage

- `code-app/tests/overviewJourney.test.ts` covers seed order, gate progress, hold and lock states, live/ended/unscheduled openings, permanent openings, no-gate projects, and disclosure protection.
- `code-app/scripts/smoke.mjs` covers the wide and narrow journey, existing inspectors, keyboard focus return, the narrow Team return path, existing copy, Add phase placement, member read-only behavior, and narrow overflow. Captures disable animations so they show the settled surface.
- Local review captures are under `.impeccable/review/` at 1280px, 1440px, 900px, and 390px, including forced-colors renders. Long-content captures used isolated browser storage; neither `data/seed.json` nor the generated sample portfolio was edited.
- The repository gate is `npm run check`: tests, type-check, build, schema generation, sample-data sync, and browser smoke.

Earlier exploration captures remain in `reference/` for history. They are superseded by the implemented behavior and final copy above; DESIGN.md is unchanged.
