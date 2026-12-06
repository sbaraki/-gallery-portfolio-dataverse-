# Exhibitions Roadmap — Power BI Reporting (PBIP / TMDL / PBIR)

Read-only, version-controlled **Power BI Project** over the `muse_` Dataverse tables in the
`dataverse-pmo` solution. Contract and metric definitions live in [`docs/reporting.md`](../docs/reporting.md).

## What is in this folder

```text
powerbi/
  ExhibitionsRoadmap.pbip                   # Open this file in Power BI Desktop (Windows)
  theme/exhibitions-roadmap.json            # Fluent 2 / Gallery Neutral theme (synced into .Report)
  ExhibitionsRoadmap.SemanticModel/         # TMDL semantic model (7 muse_ tables, 6 rels, 23 measures, _SpendMetric)
  ExhibitionsRoadmap.Report/                # PBIR 3-page executive rollup (1. Spending, 2. Gates, 3. Log Rollup)
```

## Opening in Power BI Desktop (Windows)

1. Install **Power BI Desktop** (Windows, latest monthly release).
2. Enable PBIP / TMDL / PBIR preview features if not already enabled by default in your build:
   **File -> Options and settings -> Options -> Preview features**:
   - **Power BI Project (.pbip) save option**
   - **Store semantic model using TMDL format**
   - **Store reports using enhanced metadata format (PBIR)**
3. Restart Power BI Desktop if you toggled any preview features.
4. Open `powerbi/ExhibitionsRoadmap.pbip`.
5. When prompted for credentials on the Dataverse connector, choose **Organizational account** and sign in
   with an account that has read access to the `muse_` tables (see [`docs/security.md`](../docs/security.md)).

## Switching between PROD and DEV

The Dataverse hostname is parameterized via `DataverseUrl` in
`ExhibitionsRoadmap.SemanticModel/definition/expressions.tmdl`:

- **PROD (default):** `exhibitions.crm3.dynamics.com`
- **DEV:** `ts-htg-project-dev.crm3.dynamics.com`

To switch environments in Power BI Desktop:

1. **Home -> Transform data -> Edit parameters**.
2. Set `DataverseUrl` to the target hostname (bare hostname without `https://`, though leading `https://`
   and trailing `/` are stripped automatically).
3. Click **OK**, then **Apply changes** and **Refresh**.

> Never commit a local switch to DEV unless intended — keep PROD as the default in `expressions.tmdl`.

## Import mode vs. DirectQuery

The model ships in **Import mode** (`mode: import` in each table's `.tmdl` partition):

- Fastest interactive slicing and cross-filtering for exhibition-scale tables.
- Required for calculated columns that use `TODAY()` (`Days Until Due`, `Gate Due Bucket`) without
  DirectQuery folding limits.
- **Important:** Because `Days Until Due` and `Gate Due Bucket` are Import-mode calculated columns, they
  recalculate on **dataset refresh**. Configure a **daily scheduled refresh** in Power BI Service so
  `Overdue` / `This week` buckets stay current every morning.

If you ever need live DirectQuery instead of Import, change `mode: import` to `mode: directQuery` on the
seven `muse_*` partitions in Power BI Desktop (keep `_Measures` as `import`).

## Slicer note: Spend FY

All six model relationships are single-direction (`muse_location -> muse_gallery -> muse_project ->
muse_expense -> muse_expenseline`). Because `muse_project[muse_budgetapproved]` is a lifetime project
budget while `muse_expense[muse_fiscalyear]` is per spending request, selecting a value in the **Spend FY**
slicer filters **Committed** and **Spent** only (not Approved Budget, Portfolio Health, Open RAID, or Gates).

## Publishing & Scheduled Refresh (Power BI Service)

1. In Power BI Desktop, click **Home -> Publish** and select the target Power BI workspace.
2. Open the workspace in [app.powerbi.com](https://app.powerbi.com).
3. Open **Settings** on the **ExhibitionsRoadmap** semantic model:
   - **Data source credentials -> Edit credentials** -> Authentication method: **OAuth2**, Privacy level: **Organizational**.
   - **Parameters**: confirm `DataverseUrl` is `exhibitions.crm3.dynamics.com` for PROD.
   - **Refresh**: enable **Scheduled refresh** -> Daily (e.g., 06:00 local time).
4. **Viewer licensing:** Viewers in a standard Pro workspace need a **Power BI Pro** license (included
   with Microsoft 365 E5). If sharing with free viewers, publish to a **Microsoft Fabric / Premium**
   capacity workspace.

## Validation

Run `npm run check` from the repository root. `scripts/check-powerbi.mjs` validates all PBIP/TMDL/PBIR JSON,
theme sync against `DESIGN.md`, every `muse_*` table/column/choice reference against `schema/model.json`,
and every visual field binding against the TMDL model.
