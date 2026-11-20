# Gallery Portfolio · Dataverse

A museum's delivery portfolio app: **the Gantt timeline is the primary landing experience** (locations → galleries → projects with a gate lane), backed by a Dataverse schema with stage-gate governance, a project RAID log, and budget & spend-approval tracking, surfaced through a Power Apps **code app** in the `dataverse-pmo` solution (see [app strategy](docs/app-strategy.md)).

## Standalone Gantt app (no Dataverse needed)

[`app/`](app/README.md) is a fresh, minimal, dependency-free **Gantt roadmap app** — plain HTML/JS/CSS, no build step, no model-driven app, no PCF, no Dataverse connection. It renders the timeline from `app/data/portfolio.json` (generated from `data/seed.json`). Run it with any static server (`cd app && npm run serve`) and deploy the folder as-is to your dev environment. Verify any deployment with `node app/scripts/verify-app.mjs <url>`, and a Dataverse DEV environment with `.\scripts\verify-env.ps1`. The Dataverse artifacts below remain for the model-driven track but are not required by `app/`.

Born from a Fluent 2 timeline concept (gallery portfolio Gantt, gate decision dialogs, project pages with RAID logs and expense approval flows). The concept lives in [`design/concept.html`](design/concept.html); the React port of the Gantt is underway in [`pcf/GanttTimeline`](pcf/GanttTimeline/README.md).

## Repository layout

```
AGENTS.md                  Agent entry point: invariants, commands, layout, conventions
schema/model.json          Single source of truth: 12 global choices, 13 tables, 15 relationships
alm/                       ALM scaffold: per-env settings (placeholders), deploy ledgers, release flow (alm/README.md)
scripts/generate-schema.mjs  Compiles model.json into Web API operations (schema/generated/operations.json)
scripts/deploy-schema.ps1    Idempotent schema deployment + packaging into the dataverse-pmo solution
scripts/ensure-solution.ps1  Publisher `muse` + solution dataverse-pmo + AddSolutionComponent (idempotent)
scripts/api.ps1              Web API transport: browser bridge (GP_BRIDGE_TOKEN) or Dataverse CLI
scripts/seed-data.ps1        Demo data: 3 sites, 6 galleries, 6 projects (24 gates, 12 milestones), 19 RAID items, 18 expenses (+13 lines), 4 key dates
scripts/reset-schema.ps1     Tears everything down (DEV only)
tools/browser-bridge/        Loopback bridge: reach Dataverse via a signed-in browser tab (README.md)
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

If the Dataverse CLI is blocked (conditional access), use the browser bridge instead: `node tools/browser-bridge/server.cjs`, inject `tools/browser-bridge/tab.js` in a signed-in tab on the DEV org origin, `export GP_BRIDGE_TOKEN=<token>` — then the same scripts run unchanged (see [`docs/deployment-guide.md`](docs/deployment-guide.md#transport-browser-bridge)).

Then build the code app in the `dataverse-pmo` solution: [`docs/code-app-quickstart.md`](docs/code-app-quickstart.md) (`pac code init`, publish with `npm run push` — the npm-based pa CLI, into the dataversepmo solution; the purple Power Apps header is hidden by default). The UI is the React/TypeScript code app in [`code-app/`](code-app/README.md), roadmap home with stage-gated phases.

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
- [Security, access and assignment (roles, Entra groups, PROD setup)](docs/security.md)
- [Deployment guide](docs/deployment-guide.md)
- [Code app quickstart (pac code, dataverse-pmo solution)](docs/code-app-quickstart.md)
- [DEV test plan](docs/dev-test-plan.md)
- [Power Automate flow specs (notifications; Flow 1 superseded by the backlog)](docs/flows-spec.md)
- [Connections & licensing guide](docs/connections-guide.md)
- [Design audit of the concept](docs/design-audit.md)
- [Roadmap: from MVP to production](docs/roadmap.md)
- [Backlog: spending approval records + SharePoint libraries](docs/backlog.md)

## Status

Schema deployable and testable in a DEV environment (deploy scripts, seed data, code app quickstart, test plan) and packaged into the `dataverse-pmo` solution for ALM. The React Gantt PCF control is scaffolded with tested geometry but shelved in favor of the code app (docs/app-strategy.md). See the roadmap for business rules, rollups, and real Power Automate approvals.
