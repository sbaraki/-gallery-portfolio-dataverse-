# Reporting over the Dataverse tables

How any report (Power BI today, whatever comes next) reads the same numbers the app shows. The rule:
**report from the server-side columns and tables, never re-derive the app's business rules** — the app's
rules live in `code-app/src/domain/` and are tested there; a report that re-implements them is a second
source of truth that will drift.

## What exists for reporting

The rollup and calculated columns ([schema.md](schema.md) → "Rollup and calculated columns") are the
server-side figures, created by hand in the DEV maker portal inside the `dataverse-pmo` solution and
shipped to PROD by `scripts/release.ps1`:

| Figure | Where | Use in a report |
|---|---|---|
| Approved commitment total per project | `muse_project.muse_approvedtotal` | Spend vs budget by gallery (divide by `muse_budgetapproved` for % committed) |
| Open RAID items per project | `muse_project.muse_openraidcount` | Portfolio health |
| Baseline variance (days) per project | `muse_project.muse_baselinevariance` | Schedule slippage trends |
| Days until gate decision due | `muse_gate.muse_daysuntildue` | The gate calendar; negative is overdue |

Figures the report computes with plain measures (no business rules needed):

- **Spent** (money actually logged): SUM of `muse_lineamount` on `muse_expenseline` joined to its
  `muse_expense` where `muse_expensestatus = 100000002`. (Not a rollup column: lines are two levels
  below the project, and rollups aggregate one level.)
- **Gates pending**: COUNT of `muse_gate` grouped by its project's gallery, where `muse_gatestatus` is
  Upcoming (100000000) or In review (100000001).

## The refresh window (say it on the dashboard)

Rollup and calculated columns recalculate on Dataverse's hourly schedule, so a report can lag the app
by up to an hour. Two mitigations:

- The app is the interactive truth: anyone comparing a dashboard to the app should trust the app for
  the last hour.
- Before a committee pack, force a recalculation: `POST /api/data/v9.2/CalculateRollupField(Target=@target, FieldName='muse_approvedtotal')`
  with `@target={'@odata.id':'muse_projects(<id>)'}` for each project (or a scheduled flow that does it
  nightly). Calculated columns (`muse_daysuntildue`, `muse_baselinevariance`) always evaluate at read
  time — no refresh needed.

## The first dashboard (portfolio health)

Over the `muse_` tables, one page:

1. **Portfolio health** — projects by schedule health: use `muse_status`, `muse_baselinevariance`
   (positive = late vs baseline), `muse_openraidcount`.
2. **Spend vs budget by gallery** — `muse_approvedtotal` (and the spent measure above) against
   `muse_budgetapproved`, grouped via `muse_gallery` → `muse_location`.
3. **Gate calendar** — `muse_gate` rows by `muse_daysuntildue` buckets (overdue / this week / 30 days /
   later), labelled with the project and `muse_label`.

Connect Power BI with the Dataverse connector (the same `muse_` tables the app reads; premium licensing
is already assigned). Keep the semantic model read-only: reports must not write back.
