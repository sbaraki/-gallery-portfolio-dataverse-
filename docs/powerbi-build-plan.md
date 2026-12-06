# Power BI Reporting Build Plan (Antigravity Handoff)

**Status:** Ready to execute  
**Target:** Version-controlled Power BI Project (`powerbi/`, PBIP + TMDL + PBIR) over the existing `muse_` Dataverse tables  
**Contract:** [`docs/reporting.md`](reporting.md) · [`schema/model.json`](../schema/model.json) · [`DESIGN.md`](../DESIGN.md)

## Context & Constraints

- **Code app is feature-locked** (`docs/roadmap.md`). Do **not** modify `code-app/` or reintroduce any in-app Portfolio views.
- **No Dataverse schema changes.** Manual rollup/calculated columns were deliberately dropped (`99fabf2`). Compute all summary metrics directly in Power BI DAX over the existing seven `muse_` tables.
- **Choice integers are the contract.** Always filter Dataverse choices by their stable `100000000+` integers from `schema/model.json`, never by display labels.
- **Read-only semantic model.** Never write back to Dataverse; never re-implement `code-app/src/domain/stageGate.ts` cascade logic in DAX.
- **No `.pbix` binaries or secrets.** Author strictly in text-based PBIP / TMDL / PBIR format so Git diffs stay clean, and keep the Dataverse environment URL parameterized (see `docs/deployment-guide.md#environments`).
- **End-of-session rule (`AGENTS.md`):** Run `npm run check`, keep every check green, and commit cleanly to `main`.

## Target Layout

```text
powerbi/
  README.md                                 # Open in PBI Desktop (Windows), switch DEV/PROD, publish
  theme/
    exhibitions-roadmap.json                # Fluent 2 / Gallery Neutral theme from DESIGN.md
  ExhibitionsRoadmap.pbip                   # PBIP pointer file
  ExhibitionsRoadmap.SemanticModel/
    definition.pbism
    definition/
      database.tmdl
      model.tmdl
      expressions.tmdl                      # Parameter: DataverseUrl (DEV/PROD switchable)
      relationships.tmdl                    # 6 one-to-many, single-direction relationships
      tables/
        _Measures.tmdl                      # 8 reporting DAX measures
        muse_location.tmdl
        muse_gallery.tmdl
        muse_project.tmdl                   # + Baseline Variance (Days) calculated column
        muse_gate.tmdl                      # + Days Until Due, Gate Due Bucket, Gate Due Bucket Sort
        muse_raiditem.tmdl
        muse_expense.tmdl
        muse_expenseline.tmdl
  ExhibitionsRoadmap.Report/
    definition.pbir
    definition/
      report.json                           # Binds exhibitions-roadmap.json theme
      pages/
        pages.json
        portfolio-health/
          page.json                         # 16:9 canvas, 1-page executive layout
          visuals/...                       # Slicers + 3 core visuals from docs/reporting.md
```

## Execution Steps

### Step 1 · Verify baseline & schema names
1. Run `npm run check` to confirm a clean starting point.
2. Confirm exact logical names, primary keys, lookup columns, and choice integers in `schema/model.json`:
   - `muse_expensestatus`: Approved = `100000002`
   - `muse_raidstatus`: Closed = `100000002`
   - `muse_gatestatus`: Upcoming = `100000000`, In review = `100000001`

### Step 2 · Create the Fluent 2 Power BI Theme (`powerbi/theme/exhibitions-roadmap.json`)
Map tokens directly from `DESIGN.md`:
- **Data colors:** Communication Blue `#0f6cbd`, Content Cerulean `#1b6f8a`, Gallery Amethyst `#6d4fc2`, Passed Green `#0e6b2d`, Marigold `#d39300`, Hold Red `#b42318`, Done Grey `#64748b`.
- **Surfaces & text:** Page `#f3f5f8`, Visual background `#ffffff`, Borders `#d5dbe3` / `#e6eaf0`, Primary ink `#111827`, Secondary `#374151`, Muted `#64748b`.
- **Semantic status:** Good `#0e6b2d`, Neutral `#d39300`, Bad `#b42318`.
- **Typography:** `Segoe UI` across titles, labels, cards, and tables (tabular numerals where supported).

### Step 3 · Scaffold the TMDL Semantic Model (`powerbi/ExhibitionsRoadmap.SemanticModel/`)
1. **Parameterized Power Query (`expressions.tmdl`):**
   - Define `DataverseUrl` text parameter (defaulting to the PROD hostname from `docs/deployment-guide.md#environments`, overridable to DEV).
   - Connect via `CommonDataService.Database(DataverseUrl)` in Import mode (or document DirectQuery toggle in `powerbi/README.md`).
   - Select only the columns needed for reporting on each of the 7 tables — explicitly **exclude** file/memo bloat (`muse_eoapproval`, `muse_approvalrecord`, `muse_approvalemail`, `muse_eoreplytext`).
2. **Six relationships (`relationships.tmdl`):** All `one-to-many`, `single-direction` (parent filters child):
   - `muse_location[muse_locationid]` -> `muse_gallery[muse_locationid]`
   - `muse_gallery[muse_galleryid]` -> `muse_project[muse_galleryid]`
   - `muse_project[muse_projectid]` -> `muse_gate[muse_projectid]`
   - `muse_project[muse_projectid]` -> `muse_raiditem[muse_projectid]`
   - `muse_project[muse_projectid]` -> `muse_expense[muse_projectid]`
   - `muse_expense[muse_expenseid]` -> `muse_expenseline[muse_expenseid]`
3. **Eight DAX measures (`_Measures.tmdl`):**
   - `Approved Budget` (`$#,0`) = `SUM ( muse_project[muse_budgetapproved] )`
   - `Committed` (`$#,0`) = `CALCULATE ( SUM ( muse_expense[muse_amount] ), muse_expense[muse_expensestatus] = 100000002 )`
   - `% Committed` (`0.0%`) = `DIVIDE ( [Committed], [Approved Budget] )`
   - `Spent` (`$#,0`) = `CALCULATE ( SUM ( muse_expenseline[muse_lineamount] ), muse_expense[muse_expensestatus] = 100000002 )`
   - `% Spent of Committed` (`0.0%`) = `DIVIDE ( [Spent], [Committed] )`
   - `Remaining Budget` (`$#,0`) = `[Approved Budget] - [Committed]`
   - `Open RAID Items` (`#,0`) = `CALCULATE ( COUNTROWS ( muse_raiditem ), muse_raiditem[muse_raidstatus] <> 100000002 )`
   - `Gates Pending` (`#,0`) = `CALCULATE ( COUNTROWS ( muse_gate ), muse_gate[muse_gatestatus] IN { 100000000, 100000001 } )`
4. **Calculated columns:**
   - On `muse_project`: `Baseline Variance (Days)` = `IF ( NOT ISBLANK ( muse_project[muse_end] ) && NOT ISBLANK ( muse_project[muse_baselineend] ), DATEDIFF ( muse_project[muse_baselineend], muse_project[muse_end], DAY ) )`
   - On `muse_gate`: `Days Until Due` = `IF ( NOT ISBLANK ( muse_gate[muse_scheduledate] ), DATEDIFF ( TODAY (), muse_gate[muse_scheduledate], DAY ) )`
   - On `muse_gate`: `Gate Due Bucket` (`Overdue` / `This week` / `Next 30 days` / `Later` / `Undated`) with `sortByColumn: 'Gate Due Bucket Sort'` (`1..5`).

### Step 4 · Scaffold the 1-Page PBIR Report (`powerbi/ExhibitionsRoadmap.Report/`)
Build a single 16:9 page (**Portfolio Health**) using the `exhibitions-roadmap.json` theme:
1. **Header & Slicer Strip:** Report title + 4 horizontal slicers: Site (`muse_location[muse_name]`), Gallery (`muse_gallery[muse_name]`), Project Status (`muse_project[muse_statusname]`), Fiscal Year (`muse_expense[muse_fiscalyear]`).
2. **KPI Row:** Cards for `Approved Budget`, `Committed`, `Spent`, `Remaining Budget`, `Open RAID Items`, `Gates Pending`.
3. **Portfolio Health (Table):** `muse_project[muse_name]`, `muse_gallery[muse_name]`, `muse_statusname`, `Baseline Variance (Days)` (conditional red when > 0), `[Open RAID Items]`.
4. **Spend vs. Budget by Gallery (Clustered Bar / Matrix):** `muse_location[muse_name]` -> `muse_gallery[muse_name]` comparing `[Approved Budget]`, `[Committed]`, `[Spent]`, and `[% Committed]`.
5. **Gate Calendar (Clustered Column + Open Gates Table):** Filtered to `muse_gate[muse_gatestatus] IN { 100000000, 100000001 }`; bar chart by `Gate Due Bucket`, paired with a detail table of `muse_project[muse_name]`, `muse_gate[muse_label]`, `muse_gate[muse_scheduledate]`, and `muse_gate[Days Until Due]`.

### Step 5 · Add Schema-Drift Guard & Runbook
1. **Automated drift check:** Add a lightweight Node test (wired into `scripts/check.mjs` or `code-app/tests/`) that parses `powerbi/ExhibitionsRoadmap.SemanticModel/definition/` and verifies:
   - Every referenced `muse_*` table and column exists in `schema/model.json`.
   - Every `100000000+` choice integer in DAX matches its option set in `schema/model.json`.
   - `powerbi/theme/exhibitions-roadmap.json` is valid JSON.
2. **Operator guide (`powerbi/README.md`):** Document opening `ExhibitionsRoadmap.pbip` in Power BI Desktop (Windows), switching `DataverseUrl` between DEV and PROD, configuring scheduled refresh in Power BI Service, and viewer licensing requirements (Power BI Pro / E5 / Fabric capacity).
3. **Verify & commit:** Run `npm run check` and commit all files to `main`.

## Acceptance Criteria

- [ ] `powerbi/ExhibitionsRoadmap.pbip` opens cleanly in Power BI Desktop (PBIP/TMDL/PBIR preview enabled) with zero broken table/column references.
- [ ] All 6 relationships, 8 DAX measures, and 4 calculated columns match `docs/reporting.md` verbatim.
- [ ] Theme colors match `DESIGN.md` (`#0f6cbd`, `#6d4fc2`, `#0e6b2d`, `#d39300`, `#b42318`, `#1b6f8a`, `#f3f5f8`).
- [ ] Automated schema-drift test validates all `powerbi/` table, column, and choice references against `schema/model.json`.
- [ ] `npm run check` passes completely; `code-app/` and `schema/model.json` remain untouched.
