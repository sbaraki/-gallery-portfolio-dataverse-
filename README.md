# Gallery Portfolio · Dataverse

A museum's delivery portfolio app: **the Gantt timeline is the primary landing experience** (locations → galleries → projects with a gate lane), backed by a Dataverse schema with stage-gate governance, a project RAID log, and budget & spend-approval tracking, plus model-driven forms for record editing.

## Standalone Gantt app (no Dataverse needed)

[`app/`](app/README.md) is a fresh, minimal, dependency-free **Gantt roadmap app** — plain HTML/JS/CSS, no build step, no model-driven app, no PCF, no Dataverse connection. It renders the timeline from `app/data/portfolio.json` (generated from `data/seed.json`). Run it with any static server (`cd app && npm run serve`) and deploy the folder as-is to your dev environment. Verify any deployment with `node app/scripts/verify-app.mjs <url>`, and a Dataverse DEV environment with `.\scripts\verify-env.ps1`. The Dataverse artifacts below remain for the model-driven track but are not required by `app/`.

Born from a Fluent 2 timeline concept (gallery portfolio Gantt, gate decision dialogs, project pages with RAID logs and expense approval flows). The concept lives in [`design/concept.html`](design/concept.html); the React port of the Gantt is underway in [`pcf/GanttTimeline`](pcf/GanttTimeline/README.md).

## Repository layout

```
AGENTS.md                  Agent entry point: invariants, commands, layout, conventions
schema/model.json          Single source of truth: 8 global choices, 7 tables, 10 relationships
alm/                       ALM scaffold: per-env settings (placeholders), deploy ledgers, release flow (alm/README.md)
scripts/generate-schema.mjs  Compiles model.json into Web API operations (schema/generated/operations.json)
scripts/deploy-schema.ps1    Idempotent schema deployment via the Dataverse CLI
scripts/seed-data.ps1        Demo data: 3 sites, 6 galleries, 6 gates, 10 projects, 16 RAID items, 17 expenses (+14 lines)
scripts/reset-schema.ps1     Tears everything down (DEV only)
data/seed.json               Ordered, tagged seed records with lookup bindings
pcf/GanttTimeline/           React PCF control: the portfolio Gantt (landing page component)
docs/                        Schema catalog, deployment guide, app strategy, flows spec, test plan, roadmap
design/concept.html          The Fluent 2 interface concept (self-contained HTML)
```

## Quick start (DEV environment)

Prereqs: Node.js 22+, PowerShell 7 (or Windows PowerShell 5.1), the DEV Dataverse environment (`https://ts-htg-project-dev.crm3.dynamics.com`, see [Environments](docs/deployment-guide.md#environments)), and a role with System Customizer permissions. Full details in [`docs/deployment-guide.md`](docs/deployment-guide.md).

```powershell
npm install -g @microsoft/dataverse           # Dataverse CLI (preview)

cd gallery-portfolio-dataverse
.\scripts\deploy-schema.ps1 -EnvironmentUrl https://ts-htg-project-dev.crm3.dynamics.com
.\scripts\seed-data.ps1
```

Then build the model-driven app (15 minutes, click-by-click): [`docs/model-app-quickstart.md`](docs/model-app-quickstart.md). The Gantt landing page is the next step after: [`pcf/GanttTimeline/README.md`](pcf/GanttTimeline/README.md).

## The schema in one screen

| Table | Purpose | Key columns |
|---|---|---|
| `muse_location` | Museum site (Main Building, East Wing, North Annex) | code, color, status, progress |
| `muse_gallery` | Gallery within a location; carries the exit gates | status, progress, baseline finish |
| `muse_project` | Delivery project within a gallery | status, progress, approved budget |
| `muse_gate` | Stage-gate review on a gallery (G1 design, G2 fabrication, G3 install/opening) | label, decision due, readiness %, status, decision, exit criteria |
| `muse_raiditem` | RAID log entry on a project (Risk / Action / Issue / Decision) | type, priority, status, due |
| `muse_expense` | Spend request against a project's budget | vendor, budget line, amount, status, approval step (1-4) |
| `muse_expenseline` | Line item of an expense | line amount |

Full column catalog and the ERD: [`docs/schema.md`](docs/schema.md).

## Docs

- [App strategy (the Gantt is the landing)](docs/app-strategy.md)
- [Schema catalog & ERD](docs/schema.md)
- [Deployment guide](docs/deployment-guide.md)
- [Model app quickstart (click-by-click)](docs/model-app-quickstart.md)
- [DEV test plan](docs/dev-test-plan.md)
- [Power Automate flow specs (notifications)](docs/flows-spec.md)
- [Connections & licensing guide](docs/connections-guide.md)
- [Design audit of the concept](docs/design-audit.md)
- [Roadmap: from MVP to production](docs/roadmap.md)

## Status

Schema deployable and testable in a DEV environment (deploy scripts, seed data, model app quickstart, test plan). The React Gantt PCF control is scaffolded with tested geometry; build and push it with the Power Platform CLI after the first DEV round. Not yet packaged as a Dataverse solution; see the roadmap for ALM, business rules, rollups, and real Power Automate approvals.
