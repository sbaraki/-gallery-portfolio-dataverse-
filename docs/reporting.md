# Reporting over the Dataverse tables

Cross-project reporting lives in a read-only **Power BI report** ([`powerbi/`](../powerbi/README.md),
PBIP + TMDL + PBIR) connected directly to the `muse_` Dataverse tables. No manual Dataverse rollup or
calculated columns are required — all summary metrics are standard aggregations computed directly in
Power BI DAX, which avoids Dataverse's hourly rollup refresh lag.

**Rule:** keep the semantic model strictly read-only, filter Dataverse choice columns by their
stable integer values (`100000000+` from `schema/model.json`), and do not re-implement the app's
stage-gate cascade logic (`code-app/src/domain/stageGate.ts`) in Power BI.

## Tables and relationships

Connect Power BI Desktop via **Get Data -> Dataverse** to your PROD environment and import seven
tables with six one-to-many, single-direction relationships:

| Parent (1) | Child (Many) | Join column |
|---|---|---|
| `muse_location` | `muse_gallery` | `muse_locationid` |
| `muse_gallery` | `muse_project` | `muse_galleryid` |
| `muse_project` | `muse_gate` | `muse_projectid` |
| `muse_project` | `muse_raiditem` | `muse_projectid` |
| `muse_project` | `muse_expense` | `muse_projectid` |
| `muse_expense` | `muse_expenseline` | `muse_expenseid` |

## DAX measures and calculated columns

- **Approved Budget**: `SUM ( muse_project[muse_budgetapproved] )`
- **Committed**: `CALCULATE ( SUM ( muse_expense[muse_amount] ), muse_expense[muse_expensestatus] = 100000002 )`
- **% Committed**: `DIVIDE ( [Committed], [Approved Budget] )`
- **Spent**: `CALCULATE ( SUM ( muse_expenseline[muse_lineamount] ), muse_expense[muse_expensestatus] = 100000002 )`
- **% Spent of Committed**: `DIVIDE ( [Spent], [Committed] )`
- **Remaining Budget**: `[Approved Budget] - [Committed]`
- **Open RAID Items**: `CALCULATE ( COUNTROWS ( muse_raiditem ), muse_raiditem[muse_raidstatus] <> 100000002 )`
- **Gates Pending**: `CALCULATE ( COUNTROWS ( muse_gate ), muse_gate[muse_gatestatus] IN { 100000000, 100000001 } )`
- **Baseline Variance (Days)** (calculated column on `muse_project`): `DATEDIFF ( muse_project[muse_baselineend], muse_project[muse_end], DAY )` (positive = late against baseline)
- **Days Until Due** (calculated column on `muse_gate`): `DATEDIFF ( TODAY (), muse_gate[muse_scheduledate], DAY )` (negative = overdue; bucket into Overdue / This week / Next 30 days / Later)

## The first dashboard (portfolio health)

Over the `muse_` tables, one page:

1. **Portfolio health** — `muse_project[muse_name]`, `muse_statusname`, `Baseline Variance (Days)`
   (positive = late vs baseline), and `[Open RAID Items]`.
2. **Spend vs budget by gallery** — `[Approved Budget]`, `[Committed]`, `[Spent]`, and
   `[% Committed]`, grouped via `muse_gallery` -> `muse_location`.
3. **Gate calendar** — open `muse_gate` rows (`muse_gatestatus` in `{100000000, 100000001}`) by
   `Days Until Due` buckets (Overdue / This week / Next 30 days / Later), labelled with the project
   and `muse_label`.
