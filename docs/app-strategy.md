# App strategy: model-driven now, React timeline next

Answers the standing question: "Is the plan a Power Apps code app? React?"

## The three-layer plan

| Layer | What | When | Why |
|---|---|---|---|
| 1 · Model-driven app | Generated forms, views, sitemap over the 7 tables (tomorrow's build) | Now | Zero code, validates the schema against real users, gives governance screens (gates, RAID, expenses) immediately, inherits Dataverse security |
| 2 · PCF timeline control (React) | The Fluent 2 portfolio timeline from `design/concept.html` rebuilt as a PCF control: React + Fluent UI v9 components, fed by the tables via the framework's dataset API, embedded on a model-driven dashboard or custom page | After the DEV test round | Lives inside the model app: reuses its security, routing, and ALM; the timeline becomes another control on a form, not a separate app to secure and license |
| 3 · Code app (optional) | A full Power Apps code app: React SPA deployed to Power Platform with Dataverse auth built in | Only if the timeline becomes the primary daily surface | Full control of UX, but you rebuild what the model app gives free (forms, security context, entity forms, ALM plumbing). Earn it with usage evidence, not enthusiasm |

## Why not React first

- The schema is the risk, not the UI. If a column is wrong or a choice value is missing, a React front end doubles the rework. Model-driven forms surface every schema mistake cheaply.
- The concept's value is the interaction design (gate lane, decision dialogs, readiness fills), and that lives in the DOM/CSS logic already written in `design/concept.html`. Porting it to React + Fluent UI v9 is straightforward once the data is stable.
- Governance users (committee, finance) want grids and forms, not a Gantt. The model app is their tool; the timeline is the delivery team's.

## Decision gate before Phase 2

Start the PCF build only when the DEV test plan answers yes to all:

1. The 7 tables' columns are right (no "missing column" feedback items pending).
2. Choice values are stable (labels may change, values must not).
3. The gate/RAID/expense flows are walked end to end and the data reads correctly in generated forms.

## Phase 2 sketch (so it can be estimated)

- Scaffold: `pac pcf init -n Timeline -ns muse -f react -t dataset` (Power Platform CLI, npm-installable).
- React + Fluent UI v9 (`@fluentui/react-components`): tokens in `concept.html` map almost 1:1 to Fluent theme tokens.
- The control's dataset: locations/galleries/projects/gates relationships flattened; zoom and today-line logic ported from the concept script (the X/timeline math is framework-agnostic).
- Embed on a new "Portfolio Overview" custom page in the model app.

## What this means for tomorrow

Nothing changes: build the model-driven app per the quickstart, walk the test plan, and capture column/label feedback. Phase 2 consumes that feedback; the concept HTML is the frozen visual spec in the meantime.
