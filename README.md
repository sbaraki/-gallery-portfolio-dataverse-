# Gallery Portfolio · Dataverse

A minimum viable backend for a large museum's delivery portfolio: **Locations → Galleries → Projects**, with stage-gate governance (gates), a project RAID log, and budget & spend-approval tracking, designed for a model-driven Power App on Microsoft Dataverse.

Born from a Fluent 2 timeline concept ( Locations → Galleries → Projects with a gate lane, gate decision dialogs, project pages with RAID logs and expense approval flows). The concept lives in [`design/concept.html`](design/concept.html); this repo makes it real.

## Repository layout

```
schema/model.json          Single source of truth: 8 global choices, 7 tables, 10 relationships
scripts/generate-schema.mjs  Compiles model.json into Web API operations (schema/generated/operations.json)
scripts/deploy-schema.ps1    Idempotent schema deployment via the Dataverse CLI
scripts/seed-data.ps1        Demo data: 3 locations, 6 galleries, 6 gates, 7 projects, 10 RAID items, 7 expenses
scripts/reset-schema.ps1     Tears everything down (DEV only)
data/seed.json               Ordered, tagged seed records with lookup bindings
docs/                        Schema catalog, deployment guide, model app quickstart, test plan, roadmap
design/concept.html          The Fluent 2 interface concept (self-contained HTML)
```

## Quick start (DEV environment)

Prereqs: Node.js 20+, PowerShell 7 (or Windows PowerShell 5.1), a DEV Dataverse environment URL, and a role with System Customizer permissions. Full details in [`docs/deployment-guide.md`](docs/deployment-guide.md).

```powershell
npm install -g @microsoft/dataverse           # Dataverse CLI (preview)

cd gallery-portfolio-dataverse
.\scripts\deploy-schema.ps1 -EnvironmentUrl https://your-dev-org.crm.dynamics.com
.\scripts\seed-data.ps1
```

Then build the model-driven app (15 minutes, click-by-click): [`docs/model-app-quickstart.md`](docs/model-app-quickstart.md).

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

- [Schema catalog & ERD](docs/schema.md)
- [Deployment guide](docs/deployment-guide.md)
- [Model app quickstart (click-by-click)](docs/model-app-quickstart.md)
- [DEV test plan](docs/dev-test-plan.md)
- [Roadmap: from MVP to production](docs/roadmap.md)

## Status

Minimum viable schema, deployable and testable in a DEV environment. Not yet packaged as a Dataverse solution; see the roadmap for ALM, business rules, rollups, Power Automate approvals, and a PCF timeline control based on the design concept.
