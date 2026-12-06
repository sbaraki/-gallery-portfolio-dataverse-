# Roadmap

**Operating posture (locked 2026-12-05):** This is a tactical tool for managing projects in a museum exhibition team,
built primarily for one owner/PM. **Features are locked.** Ongoing work in the code app is polish, bug fixes, and
friction fixes discovered in real exhibition use—no feature bloat and no enterprise PMO sprawl.

Everything already built ships in the `dataversepmo` managed solution (see `alm/ledgers/deployed.prod.json` for what is
live in PROD).

## Active backlog (1 item)

### 1. Reporting / Power BI over Dataverse

The single remaining backlog track: lightweight portfolio reporting over the `muse_` tables without duplicating app
business rules.

1. **Create the 4 server-side rollup/calculated columns in DEV** — already specified in `schema/model.json`
   (`"manual": true`) with exact definitions in [docs/schema.md](schema.md) → "Rollup and calculated columns"
   (the Web API cannot create them; the DEV maker portal can, inside the `dataverse-pmo` solution). Once created,
   `deploy-schema.ps1` reports `SKIP … (present)` and the next `./scripts/release.ps1` ships them to PROD.
   The app itself continues to compute project budgets and schedule health live so interactive edits never wait on
   Dataverse's hourly rollup refresh.
2. **Build the first Power BI report** — following the read-only contract in [docs/reporting.md](reporting.md):
   - Portfolio health (`muse_status`, `muse_baselinevariance`, `muse_openraidcount`)
   - Spend vs. budget by gallery (`muse_approvedtotal` and spent measure vs. `muse_budgetapproved`)
   - Gate calendar (`muse_gate.muse_daysuntildue` buckets)

## Polish & maintenance (ongoing, driven by real use)

- Fix friction discovered while running real exhibitions in PROD.
- Keep the Roadmap, docked Project Drawer, and My Work rail fast, calm, and legible (including incremental keyboard
  and focus improvements as needed).

## Explicitly out of scope (do not build)

Decided against to keep the app lean and tactical for a small team:

- **In-app SharePoint file browser / connector** — if project documents need linking later, surface the existing
  `muse_documentlibraryurl` column as a plain link rather than adding a SharePoint connector.
- **Service account & daily digest flow (Flow 4)** — on-assign emails and the spending intake notice already cover
  notifications; no scheduled digest unless real use proves it necessary.
- **Global search & in-app notification center** — work discovery stays in the Roadmap filters, My Work, and email.
- **New domain tables (`muse_budget`, `muse_object` / loans, gate comments)** — finance and collections stay in their
  own systems; do not turn this into an ERP.
- **Dark mode** — stays off.
