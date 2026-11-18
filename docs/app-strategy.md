# App strategy v2: the Gantt is the landing (landing-first)

Revised after the product call: **the Gantt timeline is the primary landing experience for most users.** It's the heart of the app. The earlier "model app first, timeline later" sequencing becomes "model app first as the data backbone, Gantt lands on top of it as soon as the schema is proven."

## The plan now

| Layer | What | Status |
|---|---|---|
| 1 · Model-driven app | Generated forms, views, sitemap over the 7 tables; the governance screens (gate decision form, RAID grid, expense approval form) | Tomorrow: build per the quickstart. This is the backbone the Gantt links into, not the landing |
| 2 · GanttTimeline PCF control (React) | The Fluent 2 portfolio timeline as a custom page set as the app's landing: locations → galleries → projects bars, gate lane with readiness chips, baseline ghosts, in-bar progress, today line, quarter/month/week zoom | **In progress: scaffolded in `pcf/GanttTimeline`**, geometry ported and tested (33 assertions pass), build/push steps in its README |
| 3 · Code app | Full React SPA on Power Platform | Optional, later. Only if the model app's shell (navigation, forms, security) proves too cramped for the timeline UX. The PCF custom page gets the same fidelity at a fraction of the ownership cost |

## Why this shape

- **The Gantt is where users live; forms are where records get edited.** The control opens the right model-driven form when you click a bar or gate chip, so the landing-first UX costs nothing in data integrity.
- **Model app still comes first chronologically** because the control has nothing to render without deployed tables, and because the gate/RAID/expense forms the Gantt links into must exist.
- **PCF, not a code app, for the landing**: the custom page inherits the model app's security context, ALM, and sitemap, and the timeline is one component rather than a parallel app to secure, license, and maintain.
- **The concept file stays the visual spec** (`design/concept.html`); the control ports its tokens, geometry, and gate-chip behavior, and fixes the audit gaps (keyboard access, ARIA labels, reduced motion, empty/error states) as it goes.

## Landing-first consequences for tomorrow's build

1. When creating the model app, **do not polish the generated grids beyond the quickstart**; investment shifts to the Gantt page.
2. Reserve the first sitemap area for the custom page `Portfolio Timeline` (the PCF README has the click-path). Locations/Galleries/Projects stay in a "Portfolio" area for grid-style access.
3. The fastest path to the landing: deploy schema → seed → model app (15 min) → `pac pcf push` the control → add custom page → set landing. Realistically a second session after the first DEV test round, since the PCF build needs .NET 6 SDK and the CLI on your machine.

## Decision gates

- **Schema holds**: the DEV test plan's column/label feedback lands in `schema/model.json` and redeploys in minutes; the control reads columns by name, so adding columns is additive.
- **Choice values freeze**: the control and all flows map integers (100000000+) to labels client-side; labels may change freely, values may not. This is now doubly true with UI code in the repo.
- **Code app trigger**: only if we outgrow embedding (e.g., the timeline needs multi-page flows, offline, or an entirely different shell), and after usage evidence says the forms are rarely opened directly.
