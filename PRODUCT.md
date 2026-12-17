# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary user (Admin / PM):** the exhibition planner/PM who runs the schedule, stage gates, project log, and
  portfolio health day to day. This is a tactical tool optimized first for the PM's workflow, not a broad enterprise
  platform.
- **Team members (Members):** project team members who work their assigned projects' scope deliverables, gate
  requirements, reference links, and RAID log.

Both have full Power Apps Premium licenses and work at a desk, signed in to Microsoft 365, logging directly into the
live app inside the Power Apps player. (Roles are resolved from Dataverse security roles via `source.access()`: admin
or member, with the safer member view until the check answers. Members change only the work on projects they are
assigned to — see docs/security.md. `?role=member` previews the member view, sample data only.)

## Product Purpose

Exhibitions Roadmap runs a museum's exhibition delivery portfolio. It shows every project on one stage-gated roadmap,
makes clear which gate holds each project and why, and carries the project detail behind it (RAID, spending with an
approval route, health); portfolio-level rollups live in a Power BI dashboard over Dataverse (`docs/reporting.md`).
Success: planners see opening risk early and act on it, and gate and spend decisions leave a trail.

## Positioning

Two things together, neither enough alone:

- **Museum-native structure.** Sites → galleries → projects that are exhibitions or permanents, running through the
  museum's four phases (idea, content, design, implementation), then the public run and a deinstall. Not generic
  tasks.
- **Stage-gate clarity.** A phase's gate sits on its last day unless an admin sets another; the next phase is locked until the gate passes; a slip
  pushes later phases and shows what it does to opening day. Readiness, blockers and the decision trail are visible at
  a glance.

## Operating Context

- Home is the **Roadmap** (timeline: site → gallery → project lane → phase and run rows, gate diamonds, key-date bands)
  — the Roadmap is the app, for admins and members alike, with **My Work** active for both Members and Admins via the
  command-bar modal. Clicking a project opens the full-viewport **Project Workspace** (Scope, Budget, Log, Team, plus an
  in-workspace **Details Sheet** for gates, phases, deliverables, commitments, and log items). The **Budget** tab is a
  unified sheet for commitments, categories, and FY forecasting (not ERP-style line-item accounting). Cross-project Power
  BI reporting over Dataverse (`docs/reporting.md`) is parked until post-rollout. Admin **Settings** is a centred dialog
  from the header gear: sites & galleries, key dates, project archive, and app link configuration.
- Data lives in Dataverse (`muse_` tables) in the `dataverse-pmo` solution; the UI is a Power Apps code app. Opened
  outside the player it runs on seeded sample data.
- **Parked for v1 rollout (`code-app/src/config/features.ts`):** Outbound Outlook email automation
  (`emailAutomation: false`) and ERP-style expense-line entry are parked without removing Dataverse tables or flows.
- Assignees are people from the M365 directory.

## Capabilities and Constraints

- **v1 live pilot — real-use friction fixes prioritized:** Core v1 workflow (Roadmap → Stage Gates → Project Log →
  My Work → Reference Links & Weekly Hygiene) is live; Spending, Outlook email automation, and Power BI reporting are
  parked until post-rollout (`code-app/src/config/features.ts`, `docs/reporting.md`, `docs/roadmap.md`).
- Rules are the contract and live in pure domain modules (`code-app/src/domain/`); stage-gate rules in
  `stageGate.ts`. Choice values (100000000+) never change.
- Stack: React + TypeScript + Fluent UI 9 + Vite, published with `pac code`.
- Explicitly out of scope: global search, in-app notification center, daily digest flows, SharePoint file browser,
  dark mode, and ERP-style finance/collections tables (`docs/roadmap.md`).

## Brand Commitments

- **Fluent 2, M365-native.** Stays on Fluent UI 9 and should feel at home in Microsoft 365.
- **Category-standard craft bar.** Executed at the craft level of Asana / Productboard Timeline (multi-lane roadmap clarity, crisp phase bars) and Notion / Coda (structured modals, calm hierarchy, clean inline editing).
- **Desktop first.** Primary use is a desktop/laptop browser; phone is secondary.
- **Light only for now.** Dark mode stays off until deliberately added.
- Descriptive UI copy is minimal on purpose and added back deliberately.

## Evidence on Hand

- Seeded sample portfolio: `data/seed.json` → `code-app/src/data/sample-portfolio.json` (fictional sites, galleries
  and projects; it proves structure, not real programme data).
- The shipped app itself (what is live in PROD) is the reference interface; its visual system is mapped in `DESIGN.md`.
- No real users' quotes, usage data or museum branding assets are in the repo; don't invent them.

## Product Principles

1. **The gate is the unit of truth.** Every screen should answer: which gate holds this, why, and what does it unlock.
2. **Show consequences before commitment.** Reschedules and slips preview what they push before they're saved.
3. **Decisions leave a trail.** Gate and spending decisions record who and when; history makes records undeletable.
4. **Honest, not obstructive.** Warn about risk and overspend; don't block people from recording reality.
5. **Museum language over PM jargon.** Sites, galleries, exhibitions, openings, runs.

## Accessibility & Inclusion

No product-specific standard has been confirmed yet. Keyboard access to the timeline, focus handling, reduced
motion and non-colour status remain known gaps to keep closing (the built app is the reference).
