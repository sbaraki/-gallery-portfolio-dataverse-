# Build plan — "Three Doors" (navigation and work-list distillation)

The next release of the Exhibitions Roadmap code app. Status: **planned, not started** — this is the
vetted build plan; each phase lands only with `npm run check` green.

## Goal

Three primary navigations — **Roadmap | Portfolio | Settings** — with everything a user needs living
inside those three pages, and one work list instead of three. Today the same work is listed in three
places (the roadmap triage strip, the Portfolio page's Approvals/RAID queue tables, and the
Assignments list) and sync state is said three times per screen. The app feels cluttered; this
release distills it.

UX patterns borrowed deliberately:

- **Asana** — navigation grouped by job; one work list with saved views; a personal badge (your work,
  not everyone's); digest tiles that link into work.
- **GanttPro** — quiet toolbars; view settings behind popovers; filters as removable chips;
  progressive disclosure.

Not copied: Asana's sidebar (header tabs fit the Power Apps player and a three-destination product)
and Asana's Inbox (notifications already live in toasts, emails, and flows).

## Decisions (settled with the owner)

1. **One work list.** The Portfolio queues panel is removed; the Assignments list gains saved views
   with row quick actions and inherits the queues' capability (see Phase C).
2. **Roadmap triage keeps gates in place**; Approvals and RAID become count chips that click through
   to the matching saved view, carrying the current filter context.
3. **The header gear is removed** once Settings is a primary tab.

## Current state (what changes)

- Header nav is `Roadmap | Portfolio | Assignments` (badge = everyone's open assignments) plus a
  Settings gear button; nothing is selected while Settings is open.
- Assignments is already `PortfolioScreen` with `route.tab === "assignments"`
  (`#/portfolio/assignments`), so the page-level consolidation is a presentation change, not a
  rewrite.
- The roadmap's `DecisionsStrip` (`src/ui/DecisionsStrip.tsx`) carries its own inline
  approval/RAID editing on top of the chart (`triage*` state in `RoadmapScreen.tsx`).
- The Portfolio Overview's queues read the **unfiltered** portfolio ("a filter inherited from the
  roadmap must not quietly hide pending work" — `PortfolioScreen.tsx`); the
  `gp-scope-banner` says so out loud. **This invariant survives this release** (below).

## What the vetting fixed in the draft

The draft plan was independently reviewed against the codebase; four defects it found are corrected
here and are part of scope:

| Defect in the draft | Correction, in scope |
|---|---|
| Saved views were not addressable, but KPI tiles, triage chips, and the **spending-intake flow email** (`flows/spending-intake-notice.json` links to `#/portfolio` as "Open the Portfolio approvals queue") all need targets | Saved views get a route param: `#/portfolio/assignments?view=needs-approval` and `?view=raid-alerts` — `route.ts` and `tests/route.test.ts` change. The flow JSON and `docs/flows-spec.md` are updated in the same release. |
| Admin saved views built on the filtered list would silently hide pending work behind a roadmap filter, breaking the documented queue invariant | The two admin views read **unfiltered** data; the existing status tabs keep the shared filter; the scope banner is reworded, not deleted. |
| Approving from the merged list would be a context regression: request rows carry no money, no over-budget red, no stale/waiting-days cue, and requests sort to the bottom (undated) | Domain additions in `src/domain/assignments.ts` with tests: request rows gain amount / over-budget / waiting-days; RAID rows gain an `alert` flag (a High-priority non-overdue risk is an alert too — `isRaidAlert`, `project.ts`); undated requests sort by `submittedOn`. |
| Two a11y regressions: the save status is a `role="status" aria-live="polite"` region a tooltip would silence, and cross-screen chip navigation drops focus to `<body>` | An sr-only live region stays fed by `saveText()`; chips that navigate move focus to the target (the saved-view tab or the page heading). |

Also settled during vetting: the Portfolio tab badge shows the **viewer's own** open assignments
(the `myTodo` pattern from `RoadmapScreen.tsx`), not everyone's `todoCount`; tabs don't stack
`aria-current` on top of `aria-selected`; the Find box stays inline (only Who + Kind merge into a
filter popover); the member "My assignments" KPI tile and the sample-mode preview-toggle relocation
are **cut** from this release.

One release, built **additive first, subtractive second**, so every commit is coherent and
bisectable. PROD has a single user (the owner), so there is no population to validate against
between an additive and a subtractive half — the whole point is the decluttered end state.

## Phase A — foundations (domain + route, no visible UI change)

- `src/domain/assignments.ts`: `alert` flag on RAID rows; request meta (amount, over-budget,
  waiting-days); `submittedOn` ordering for undated requests. Tests in `tests/assignments.test.ts`.
- `src/ui/route.ts`: parse/format the saved-view param. Deep links stay byte-identical and pinned by
  existing tests: `#/portfolio/assignments` (`ASSIGNMENTS_HASH`, `src/domain/assignmentMail.ts`),
  `?view=assignments`, `?mine=1`, and the project breadcrumb `from="assignments"`.
- `scripts/smoke.mjs`: delete the stale Ctrl+K command-palette section (the palette was removed at
  HEAD `1ecf60f`; the section currently fails).

## Phase B — navigation

- `src/ui/App.tsx`: `gp-nav` becomes **Roadmap | Portfolio (badge: your open assignments) |
  Settings (badge: data-health issues, admin only)**. The gear button is removed;
  `section = route.view` so Settings selects its tab; no stacked `aria-current` on tabs.
- Header distillation: the visible save-status text merges into the sync button's tooltip, but an
  sr-only `role="status"` live region keeps feeding `saveText()` to assistive tech. The Sample data
  badge and the Admin/Member preview toggle stay put.
- `docs/app-strategy.md` (its line about Settings "behind the header gear, not a top-level section")
  is updated in the same commit.

## Phase C — Portfolio becomes the work home (additive)

- Page-level tabs **Overview | Assignments** in the Portfolio header (the `gp-page-tabs` pattern
  already used by `SetupScreen.tsx`), driving the existing `route.tab`. No route shape changes.
- Saved views in `src/ui/Assignments.tsx`: the existing status tabs (To do / Overdue / Waiting /
  Done) plus admin **Needs approval** (kind = request, waiting on its approver) and **RAID alerts**
  (alert rows) — route-addressable, reading unfiltered data.
- Request rows gain the queue's triage density: amount with over-budget red, stale/waiting-days
  cue, and quick actions — Draft EO email / Approve (via `DecisionDialogs`) plus `RequestMenu`, so
  Return stays one click. The five modal states (`deciding`, `openReq`, `expEdit`, `lineEdit`,
  `openRaid`) move from `PortfolioScreen.tsx` to the saved-view rows.
- Who + Kind merge into one filter popover with individually-labelled removable chips
  ("Remove filter: Who = …"); the Find box stays inline.
- KPI tiles become links into work: "To approve N" opens Needs approval (both unfiltered, so tile
  and view counts match); "Gates in 30 days" keeps its roadmap target; "Next opening" keeps its
  project target.
- The queues panel still renders during this phase; it is removed in Phase D.

## Phase D — subtraction

- Remove the Portfolio queues panel (Approvals/RAID tables); reword `gp-scope-banner` to cover the
  admin saved views (the "a filter never hides waiting work" promise stays true and explicit).
- `DecisionsStrip` becomes gates-only: the gates list stays expandable in place; Approvals and RAID
  become chips that navigate to the saved views carrying the current filter context, moving focus
  to the target. `RoadmapScreen.tsx` drops the triage modal plumbing (`triageReq`, `triageRaid`,
  `triageDeciding`, `triageExpEdit`, `triageLineEdit`, and the `RequestPanel` wiring) — about 120
  lines of genuine de-clutter.
- `styles.css` cleanup, only the safe selectors: `gp-table-queue`, `gp-queue-head`, `gp-kpi-tag`.
  **Do not delete** `gp-queue-step` / `gp-queue-pos` (used by `ProjectScreen.tsx` and `Records.tsx`
  steppers) or `gp-queue-acts` (shared with the spending table).

## Phase E — release hardening

- Smoke rewrite: exactly three top tabs; the Portfolio tab badge; the page-tab path to Assignments;
  saved views render rows; the deep links still land (`?view=assignments`, `?mine=1`).
- Accessibility: focus management on chip navigation; the save-status live region; the merged
  table's `aria-label` reflects the active view ("Assignments — Needs approval"); the 640px
  horizontal-scroll pattern (`styles.css`) covers the view tabs at 390px.
- External contracts: `flows/spending-intake-notice.json` link text and target
  (`#/portfolio/assignments?view=needs-approval`), `docs/flows-spec.md`, `code-app/README.md`,
  `docs/app-strategy.md`, and the `DESIGN.md` surface notes.
- `cd code-app && npm run check` green; browser review at 1440 and 390 in both roles
  (`npm run dev`, `?role=member`).
- Release to PROD only on request (`./scripts/release.ps1`; the flow JSON change rides the
  managed solution).

## Sizing and order

| Phase | Size | Notes |
|---|---|---|
| A | small | pure domain + route; every piece testable without UI |
| B | small | one file plus docs |
| C | the bulk | saved views, row actions, filter popover, KPI links |
| D | medium | mostly deletion; CSS cleanup needs the selector audit above |
| E | small | smoke + a11y + docs sweep |

Build in order A → B → C → D → E; each phase's commit keeps `main` releasable.
