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

## Report pages (cross-portfolio rollups only)

Three focused 16:9 pages over the `muse_` tables — strictly rollups the single-project code app cannot show:

1. **1. Spending** — 4 KPIs (`Approved Budget`, `Committed`, `Pending Approval`, `Remaining Budget`),
   a **Project × Cost Category** matrix switchable via `_SpendMetric` (`Committed` / `Actual Spent` /
   `Pending Approval`), **Committed Spend by Vendor**, and **Portfolio Spend by Cost Category**.
   - **Planned vs. Committed by Cost Category:** `muse_project[muse_budgetallocations]` can be expanded read-only in Power Query via `Json.Document` into a `ProjectCategoryBudget` table (`ProjectId`, `BudgetLine`, `PlannedAmount`, plus `Contingency`) to compare planned allocations against committed spend.
2. **2. Gates** — 4 KPIs (`Gates Passed`, `Overdue Gates`, `Gates In Review`, `Conditional Go Gates`),
   a **Portfolio Gate Progression (Project × Gate 1–4)** matrix with conditional status fills and
   Say-It-Twice glyphs (`✓`, `◔`, `!`, `○`), **Gate Funnel by Stage**, and **Decisions Needed Now**
   (Overdue & Next 30 Days with `Opening Display`).
3. **3. Log Rollup** — 4 KPIs (`Open RAID Items`, `High Priority RAID`, `Overdue RAID Items`,
   `Open Escalations`), **Open RAID Rollup by Project (Priority)**, **Open Load by Owner (Priority)**,
   and an **Escalation Rollup** table filtered strictly to High-priority and Overdue items, with
   `muse_raiditem[muse_waitingonexternal]` exposed as a Yes/No column and slicer.
