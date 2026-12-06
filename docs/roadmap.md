# Roadmap

**Operating posture (locked 2026-12-05):** This is a tactical tool for managing projects in a museum exhibition team,
built primarily for one owner/PM. **Features are locked.** Ongoing work in the code app is polish, bug fixes, and
friction fixes discovered in real exhibition use—no feature bloat and no enterprise PMO sprawl.

Everything already built ships in the `dataversepmo` managed solution (see `alm/ledgers/deployed.prod.json` for what is
live in PROD).

## Active backlog (1 item)

### 1. Reporting / Power BI over Dataverse

The single remaining backlog track: a read-only, one-page Power BI report directly over the existing `muse_` tables
(no schema changes or manual Dataverse rollup columns needed — see [docs/reporting.md](reporting.md) for the exact
table relationships, DAX measures, and layout):

- **Portfolio health** (`muse_status`, `Baseline Variance (Days)`, `[Open RAID Items]`)
- **Spend vs. budget by gallery** (`[Committed]` and `[Spent]` vs. `[Approved Budget]`)
- **Gate calendar** (`muse_gate` grouped by `Gate Due Bucket`)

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
