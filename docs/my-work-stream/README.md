# My Work: the "Waiting On Me" stream

- **Status:** Direction confirmed — not yet implemented
- **Baseline:** `c9ced68`
- **Date:** 2026-12-18
- **Design mode:** Operate
- **Design system:** `DESIGN.md` and `.impeccable/design-full.md`
- **Origin:** design critique (`.impeccable/critique/2026-12-18T20-15-25Z__code-app-src-ui-myworksidebar-tsx.md`, 29/40) followed by a blue-sky shape session; direction confirmed by the owner on 2026-12-18.

## Purpose

Replace the My Work centered modal — five features wearing one modal (notification center, PM decision
queue, personal task list, creation entry point, record-inspector host) — with one surface that answers a
single question in under five seconds, per role:

> What is waiting on **me**, and what is the next smallest action I can take?

My Work was the last cross-project aggregation surface in an app that decided (2026-12-05,
`docs/app-strategy.md`) that aggregations live in Power BI and status lives on the Roadmap. The stream is a
**lens**, not a place: every row is actionable by the viewer, and nothing informational about other people's
work appears.

## Confirmed decisions

1. **Topology: docked rail, not a modal.** A docked, collapsible rail on wide screens (the existing record-rail
   and collapsible Overview-rail patterns); a full-screen sheet on narrow screens. The Roadmap stays visible;
   you triage from it. The centered modal is retired.
2. **One urgency-ordered stream replaces six sections.** Type (decision / assignment / RAID / request) is a row
   attribute — glyph + label, Say It Twice — never a section header. Ordering mirrors the Flow 4 digest spec:
   overdue first, then stalest waits, then due-soon, then the rest.
3. **The stream contains only what waits on you.** The member's own waiting-on-approver requests and the
   Completed fold are cut. The digest spec already encodes this rule (of all request states, only *Returned* is
   the assignee's move); decision emails and project context cover the rest. Empty state becomes
   "You're all caught up."
4. **Role = lens, not structure.** One domain module, `waitingOn(ctx, me)`, returns the typed, ordered stream
   with domain-validated action sets — replacing `useMyAssignments` / `useAdminQueue` aggregation and
   flag-dependent button rendering. The PM lens includes decision rows; the member lens is assignments only.
5. **Actions come from the domain state machine, not feature flags.** *Submitted* → Send to EO / Return only;
   *Record approval* exists only *With-EO*. This fixes the critique's P1 (the shipped flag config rendered
   "Approve" on requests never sent to the EO) at the root: structure, not discipline.
6. **The push half ships in the same release.** Re-light `emailAutomation` (assignment + decision emails) and
   assemble the shelved Flow 4 assignee digest per its existing spec (`docs/flows-spec.md`), so email owns
   awareness and the stream is the durable queue every email deep-links into (`?work=1` contract preserved).
7. **Creation leaves the stream.** "New budget item" moves to the project Spending tab / a global New action.
8. **The DetailsSheet craft is kept and moved, not rebuilt** — layered Esc, `inert` regions, focus
   placement/return, draft guards, back crumb "← My work › Project".
9. **No schema changes.** Everything runs on existing `muse_` data. Snooze/read-state is explicitly deferred
   (would need additive schema).

## Proposed row anatomy

Each row answers four questions, deliberately symmetric with the Project overview vertical journey:

```text
[glyph+label] What it is                    Project
              What it waits on · since when   Due / consequence (glyph + words)
              [ one primary action ]          (secondaries in the row's DetailsSheet)
```

1. What is it? — name, type glyph + label, project.
2. What does it wait on, and since when? — "You · 3d", "EO · 6d waiting", "Nov 13 · late".
3. What is my next action? — exactly one primary action, domain-guaranteed valid.
4. What happens if I don't act? — consequence, Say It Twice.

The member's 1-click subtask check-off (line-through, apply label, footer Undo) is the focal moment and is
protected. The header badge counts actionable-now rows only, not total assigned.

## State and interaction

| State | Presentation |
|---|---|
| Overdue | Red bar **plus** "· late" (Say It Twice). |
| Stale wait | Red **plus** "Nd waiting"; sorts near the top. |
| Due soon | Amber **plus** "today". |
| Waiting on someone else | Does not appear in the stream (cut per decision 3). |
| Read-only member | Inspection remains available; creation actions stay absent. |
| Record removed | Existing "This record was removed." pattern kept. |
| Save failure | SaveErrorBar mounted in the rail; footer status carries `aria-live` (fixes critique P3). |
| Drafts on navigation | Existing draft-guard DiscardDialog kept. |
| Long lists | Held back past N rows behind the journey's Show all pattern (N proposed: six, matching the journey). |
| Empty | "You're all caught up." — never "Nothing yet." above non-empty folds. |
| Scope limited | Only ever via a visible, removable filter chip — never silent (fixes critique P2). |

## Responsive behavior

- At 1280px and wider: the stream is a docked, collapsible rail beside the Roadmap.
- Below that breakpoint: the header button opens the same content as a full-screen sheet; no horizontal
  overflow at 390px.
- Row click opens the in-rail DetailsSheet; Escape layers sheet → rail; focus returns to the originating row.

## Push half (same release)

- Re-light `FEATURES.emailAutomation` (assignment notifications, spending decision/EO emails).
- Assemble the Flow 4 assignee digest from its existing spec: daily 08:00 America/Edmonton, overdue-first
  ordering, one email per person with open work, deep-links `?work=1&gate=<id>` so the stream always opens.
- Flows need interactive connection assembly in DEV; the digest sends from the shared mailbox per spec.
- Re-lighting `emailAutomation` requires a DEV player check as admin **and** as member before release
  (connector-consent risk, `docs/app-strategy.md`).

## Anti-goals (explicit)

- No portfolio re-listing; rollups stay in Power BI, status stays on the Roadmap.
- No second notification channel competing with email.
- No creation flows inside the stream.
- No rows about other people's work; no silent scope filtering; no unbounded lists; no triple-counted badges.
- No new visual world; DESIGN.md is unchanged.

## Verification coverage (planned, not yet run)

- Domain tests for `waitingOn(ctx, me)`: ordering, role lenses, state-machine action sets, the Returned-only
  rule, empty-stream semantics.
- Route-integrity test: recording an EO approval is refused unless the request is With-EO.
- Browser smoke: rail at 1280px and sheet at 390px, check-off focal moment, focus return, Show all, empty
  state, save-failure visibility.
- The repository gate remains `npm run check`; release only via `scripts/release.ps1` after DEV verification.

## Open decisions a builder must not invent

- Final hold-back threshold N (proposed: six).
- Final badge wording.
- Whether the PM lens shows RAID rows for projects they don't own (proposed: only when the action is theirs).

Earlier exploration: the critique snapshot and browser captures under `.impeccable/` (critique
`2026-12-18T20-15-25Z__code-app-src-ui-myworksidebar-tsx.md`, shots `my-work-modal/`). This doc supersedes
the current modal's file-header contract ("never kicking you into a Project Modal") once implemented.
