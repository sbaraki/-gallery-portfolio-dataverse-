# Exhibitions Roadmap · Dataverse

A Power Apps **code app** (React + TypeScript + Fluent UI 9) for a museum's exhibition delivery portfolio, with
stage-gate governance, a project RAID log, and budget & spend-approval tracking. Home is the stage-gated
**Roadmap** timeline: sites → galleries → projects with gate lanes, phase cascade, and the public run. The app
lives in the `dataversepmo` solution (publisher `muse`, the `muse_` tables) and is released to PROD as a managed
solution by `scripts/release.ps1` (see [app strategy](docs/app-strategy.md)).

## Repository layout

```
AGENTS.md                  Agent entry point: invariants, commands, layout, conventions
code-app/                  THE APP: React/TS/Fluent code app (see code-app/README.md)
  src/domain/              pure, tested rules: stage gates, setup, requirements, approvals, assignments...
  src/dataverse.ts         Dataverse adapter (the muse_ tables)
  src/data/                source picking (live vs sample), store (optimistic writes, undo)
  src/ui/                  App shell + hash routes; Roadmap, Portfolio, records in modals
  src/data/sample-portfolio.json  GENERATED from data/seed.json — do not hand-edit
  scripts/from-seed.mjs    regenerates the sample data (npm run sample)
schema/model.json          Single source of truth for the Dataverse schema
schema/security.json      The two security roles' privileges
alm/                       ALM scaffold: per-env settings, release ledgers (alm/README.md)
scripts/deploy-schema.ps1   Idempotent schema deployment + packaging into the dataverse-pmo solution
scripts/ensure-solution.ps1  Publisher muse + solution dataverse-pmo + components (idempotent)
scripts/seed-data.ps1        Demo data for DEV
scripts/verify-env.ps1       Step-by-step environment verification
scripts/release.ps1          DEV app push → version bump → managed export → PROD import → ledger
.github/workflows/check.yml   CI: the full repo check (tests, build, schema, sample sync, browser smoke)
scripts/reset-schema.ps1     Tears everything down (DEV only)
scripts/api.ps1              Web API transport: browser bridge (GP_BRIDGE_TOKEN) or Dataverse CLI
tools/browser-bridge/        Loopback bridge: reach Dataverse via a signed-in browser tab
data/seed.json               Ordered, tagged seed records (source for DEV demo data + the sample portfolio)
flows/spending-intake-notice.json   The spending intake notice cloud flow (clientdata) in the dataversepmo solution
docs/                        App strategy, schema, security, deployment, flows, roadmap
DESIGN.md / PRODUCT.md       Product and design-system definition
```

## Quick start (DEV environment)

Prereqs: Node.js 22+, PowerShell 7, a PAC auth profile for DEV, and a role with System Customizer
permissions. Full details in [`docs/deployment-guide.md`](docs/deployment-guide.md) and
[`docs/code-app-quickstart.md`](docs/code-app-quickstart.md).

```powershell
.\scripts\deploy-schema.ps1 -EnvironmentUrl https://ts-htg-project-dev.crm3.dynamics.com
.\scripts\seed-data.ps1
```

If the Dataverse CLI is blocked (conditional access), use the browser bridge instead: `node
tools/browser-bridge/server.cjs`, inject `tools/browser-bridge/tab.js` in a signed-in tab on the DEV org origin,
`export GP_BRIDGE_TOKEN=<token>` — the same scripts run unchanged.

Run the app locally (sample data, edits kept in your browser): `cd code-app && npm install && npm run dev`
→ http://127.0.0.1:3000/ (`?role=member`, `?today=YYYY-MM-DD`, `?source=sample|dataverse`).

Publish to DEV: `cd code-app && npm run push` (build + `pa app push` into the dataversepmo solution).
Release to PROD: `.\scripts\release.ps1` (guards, DEV push, version bump, managed export, PROD
stage-and-upgrade, readback, ledger commit).

## The schema in one screen

| Table | Purpose | Key columns |
|---|---|---|
| `muse_location` | Museum site (Main Building, East Wing, North Annex) | code, color, status, progress |
| `muse_gallery` | Gallery within a location; carries the exit gates | status, progress, baseline finish |
| `muse_project` | Delivery project within a gallery (exhibition or permanent) | status, progress, approved budget |
| `muse_phase` | Dated development phase of a project (sub-phases supported) | type, sequence, start/end, status |
| `muse_gate` | Stage-gate review on a project (G1–G4) | label, decision due, readiness %, status, decision |
| `muse_gatecriterion` | A gate requirement: a deliverable with a checklist and evidence | status, assignee, document, submitted/reviewed |
| `muse_milestone` | Dated milestone in a phase | date, status, assignee |
| `muse_raiditem` | RAID log entry on a project (Risk / Action / Issue / Decision) | type, priority, status, due |
| `muse_expense` | Spend request against a project's budget | vendor, budget line, amount, status, EO approval (attached) |
| `muse_expenseline` | Line item of an expense | line amount |
| `muse_projectmember` | A project's team (who may work it) | user |
| `muse_keydate` | Portfolio-wide key date (fiscal year, holidays) | type, start/end |
| `muse_requirementcriterion` | Checklist item of a gate requirement | status, note |
| `muse_gatedecisionlog` | A gate's decision trail | decision, date, by, rationale |
| `muse_plantemplate` | A saved phase plan to apply to a new project | phases, gates, criteria |
| `muse_setting` | Environment settings (EO email, mail tag, app URL) | key/value |
| `muse_presence` | Active-user presence heartbeats (auditing off) | user object ID, last seen |

Full column catalog and the ERD: [`docs/schema.md`](docs/schema.md).

## Docs

- [App strategy (the roadmap is the landing)](docs/app-strategy.md)
- [Schema catalog & ERD](docs/schema.md)
- [Security, access and assignment (roles, Entra groups, PROD setup)](docs/security.md)
- [Deployment guide](docs/deployment-guide.md)
- [Code app quickstart (pac code, dataverse-pmo solution)](docs/code-app-quickstart.md)
- [Power Automate flow specs (the planned spending intake notice and assignee digest)](docs/flows-spec.md)
- [Reporting over the Dataverse tables](docs/reporting.md)
- [Roadmap](docs/roadmap.md)
- [Build plan — "Three Doors" (navigation and work-list distillation, next release)](docs/three-doors-plan.md)
- [Build plan — Live Active-User Presence Icons](docs/live_presence_plan.md)

## Status

Live in PROD as the `dataversepmo` managed solution (release ledger: `alm/ledgers/deployed.prod.json`). The
schema deploys to DEV with the scripts and seeds demo data; the code app publishes into the same solution;
`scripts/release.ps1` ships DEV to PROD. See [roadmap](docs/roadmap.md) for what is next.
