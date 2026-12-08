# Build Plan: PM Enhancements & Simplification (Exhibitions Roadmap)

> **Target repo:** `sbaraki/-gallery-portfolio-dataverse-`  
> **Audience:** Antigravity coding agent  
> **Prerequisite reading:** Read `AGENTS.md`, `DESIGN.md`, `PRODUCT.md`, and `docs/schema.md` before making changes.

---

## 1. Scope & Deliberate Non-Goals

Execute three high-leverage PM enhancements and four targeted simplifications across two clean release waves—keeping the app lean, calm, and Fluent 2 native:

- **Wave 1A (Code-app only, zero schema changes):** Split Key Dates into **Non-working day** vs. **Key date** and wire **only Non-working days** into working-day schedule math.
- **Wave 1B (Code-app only, zero destructive schema changes):** Simplify the PM & team mental model by retiring four overlapping/stale features:
  1. Standalone phase milestones (`muse_milestone`) — standardize on dated gate requirements.
  2. In-app comments (`muse_comment`) — keep structured rationale/notes only.
  3. Manual project/phase status dropdowns — derive status from gates/dates, keeping only **Tentative / Unconfirmed** (and Complete for ungated Deinstall).
  4. Nested requirement sub-checklists (`muse_requirementcriterion`) — flatten to categorized gate requirements with one reference link each.
- **Wave 2 (Single additive schema release — 3 optional columns, zero new tables):**
  - **2A:** Add a simple **"Waiting on external"** boolean flag (`muse_waitingonexternal`) to RAID items and gate requirements.
  - **2B:** Add **Category Budget Allocations & Contingency** (`muse_budgetallocations` JSON memo) to `muse_project`.

### Explicitly Out of Scope (Do Not Build)
- **Status Brief PDF / email export:** Cut for now (may be revisited later as an Outlook email draft).
- **Vendor / lender text fields or autocomplete:** Keep external dependency tracking strictly as a boolean **"Waiting on external"** flag.
- **New Dataverse tables or destructive table drops in PROD:** Do not add new tables, do not modify `schema/security.json` privileges, and **do not drop retired tables from `schema/model.json`** — park them in the managed schema (matching the existing `muse_presence` precedent in `docs/schema.md`).
- **Automatic special-event overlap warnings:** Key dates are purely visual/open-ended markers and must never trigger schedule math or warnings.
- **Cutting schedule baselines or `Days` zoom:** Leave both untouched for now.

---

## 2. Repo Invariants (Must Not Break)

- **Choice integers (`100000000+`) never change.** Labels may change; stored integer values in `schema/model.json` and `code-app/src/domain/choices.ts` are immutable (`tests/choices.test.ts` enforces parity).
- **Park retired tables safely:** Follow the `muse_presence` pattern in `docs/schema.md` — remove UI/reads/writes from the code app, keep the tables in `schema/model.json` marked *Parked* so PROD managed-solution upgrades never perform destructive removals.
- **Additive columns must be `optional` in `code-app/src/dataverse.ts`** (`TABLES.<collection>.optional`) so older environments load and write cleanly before schema deployment.
- **Pure domain logic first:** All rules live in `code-app/src/domain/` with zero React/DOM imports and unit tests in `code-app/tests/` (`node --test`).
- **Fluent 2 & DESIGN.md rules:** Use `--gp-*` CSS variables, Say-It-Twice status pills (glyph/label, never color alone), tabular figures (`tabular-nums`) for all money/counts, and explicit Save/Cancel (never save on blur).
- **Keep `sample-portfolio.json` and docs in sync:** Whenever `data/seed.json` changes, run `cd code-app && npm run sample`. Update `docs/schema.md` and `docs/reporting.md` in the same session.
- **Single verification gate:** Run `npm run check` at the end of every wave and keep every check green before committing to `main`.

---

## 3. Wave 1A — Non-Working Days vs. Key Dates & Working-Day Math

**Schema impact:** None.

### 3.1 Two-Category Normalization (`code-app/src/domain/choices.ts`)
Keep all four existing `KeyDateType` integer values in `schema/model.json` untouched (`100000000`–`100000003`), and normalize them via `keyDateKind()` into two user-facing categories:

| User-Facing Label | Stored Integer(s) | Normalized To | Excluded from Working-Day Math? |
| :--- | :--- | :--- | :--- |
| **Non-working day** | `100000001` (*Holiday*), `100000000` (retired *Closure*) | `100000001` | **Yes** |
| **Key date** | `100000002` (*Special event*), `100000003` (*Other*) | `100000002` | **No** (visual marker only) |

- Update `KEY_DATE_TYPE_LABEL` to only the two active labels:
  - `[KeyDateType.Holiday]: "Non-working day"` (keep `KeyDateType.Holiday` constant or alias `NonWorking: 100000001`)
  - `[KeyDateType.SpecialEvent]: "Key date"` (or alias `KeyDate: 100000002`)
- Update `keyDateKind(type)`:
  - `100000000` or `100000001` → `100000001` (Non-working day)
  - `100000002` or `100000003` → `100000002` (Key date)
- Add helper `isNonWorkingKeyDate(k: Pick<KeyDate, "type">): boolean`.
- Update `code-app/tests/choices.test.ts` to verify normalization of all 4 integer values.

### 3.2 Working-Day Math (`code-app/src/domain/dates.ts`)
- Add `export type NonWorkingDays = ReadonlySet<ISODay>;`
- Add `buildNonWorkingSet(keyDates: readonly KeyDate[]): NonWorkingDays`:
  - Expands only rows where `isNonWorkingKeyDate(k)` is true and `isISODay(k.start)`.
  - Expands inclusive range `[k.start, k.end && isISODay(k.end) && k.end >= k.start ? k.end : k.start]` into the returned `Set<ISODay>` (cap single-span expansion at 400 days as a safety guard).
- Add an optional trailing parameter `nonWorking?: NonWorkingDays` (default `undefined`) to:
  - `isWorkday`, `rollForward`, `addWorkdays`, `nextWorkday`, `workdaysBetween`, `inclusiveWorkdays`, `stepWorkdayRange`.
- **Loop safety guard:** Cap non-workday skipping at 400 consecutive calendar days in `rollForward` / `addWorkdays` and fall back to Mon–Fri if exceeded.

### 3.3 Stage-Gate, Template & UI Integration
- **`code-app/src/domain/stageGate.ts`:** Thread optional `nonWorking?: NonWorkingDays` into `planProject`, `reschedulePhase`, `setGateDate`, `previewScheduleChange`, `shiftAfter`, `shiftWorkdays`, and `pushLater`. Add `nonWorkingDaysSpanned?: number` to `SchedulePreview` so drag/edit previews can show *"Spans N non-working days"*. Never auto-mutate saved Dataverse `start`/`end` dates on load.
- **`code-app/src/domain/templates.ts` & `setup.ts`:** Thread `nonWorking` into template instantiation so new projects respect museum closures immediately.
- **`code-app/src/domain/roadmap.ts` & UI (`RoadmapScreen.tsx`, `PlanTab.tsx`, `ProjectScreen.tsx`, `Timeline.tsx`):** Compute `nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates])` and pass it into `planProject`, timeline edits, and `PlanTab`.
- **`code-app/src/ui/SetupDialog.tsx` (Settings → Key dates):** Replace the 3-option dropdown with a 2-option selector (**Non-working day** vs. **Key date**), add helper text (*"Non-working days extend phase schedules and forecasts; key dates are visual markers only."*), and visually group or badge the two lists.
- **`code-app/src/ui/bits.tsx`, `Timeline.tsx`, `Legend.tsx`, `domain/roadmapPdf.ts`:** Map Non-working day → `is-holiday` (`kdHoliday` rose band) and Key date → `is-event` (`kdEvent` cool blue band). Remove the retired third `is-other` visual category and update legend/tooltip copy.

---

## 4. Wave 1B — Simplification & Retirements (Cuts 1–4)

**Schema impact:** Zero destructive changes. Park `muse_milestone`, `muse_comment`, and `muse_requirementcriterion` in `docs/schema.md` (same pattern as `muse_presence`), stop creating/editing them in the code app, and keep existing Dataverse choice integers intact.

> **Why do Wave 1B before Wave 2:** Removing standalone milestones, comments, sub-checklists, and manual status dropdowns first makes Wave 2A (`Waiting on external` on requirements) and `PlanTab` / `Requirements` maintenance much cleaner.

### 4.1 Cut 1 — Retire Standalone Phase Milestones (`muse_milestone`)
Dated gate requirements (`muse_gatecriterion.muse_duedate`) already render as timeline dots and move with phase pushes (`datedItems` in `stageGate.ts`). Make them the single source of truth for phase checkpoints:
- **UI (`PlanTab.tsx`, `MyWorkSidebar.tsx`, `Timeline.tsx`, `ProjectActionDrawer.tsx`):**
  - Remove all "Add milestone", "Edit milestone", "Delete milestone", and milestone-tick UI controls.
  - On the timeline and in `PlanTab`, render **only** dated gate requirements (`datedItems`) as checkpoint dots.
- **Domain & Data (`stageGate.ts`, `assignments.ts`, `setup.ts`, `dataverse.ts`):**
  - Stop loading/writing `muse_milestone` in `dataverse.ts` (or keep `milestones: []` in `Portfolio` for backwards-compatible signatures while removing the SDK fetch to save a network call on startup).
  - Remove standalone milestone creation/assignment/completion helpers from `setup.ts` and `assignments.ts`.
  - Keep `muse_milestone` in `schema/model.json` and mark it *Parked* in `docs/schema.md`.
- **Tests:** Update `stageGate.test.ts`, `assignments.test.ts`, and `setup.test.ts` to test dated gate requirements directly instead of standalone milestones.

### 4.2 Cut 2 — Remove In-App Comments (`muse_comment`)
Freeform in-app comment threads create a silent communication black hole alongside Teams/Outlook. Keep structured audit fields (**Gate Decision Rationale**, **Requirement Review Note**, **RAID Details/Resolution**):
- **UI (`Details.tsx`, `GatePanel.tsx`, `Requirements.tsx`, `ProjectScreen.tsx`):** Remove the comments thread component, comment input, and comment counts everywhere.
- **Domain & Data (`domain/comments.ts`, `access.ts`, `dataverse.ts`, `project.ts`):**
  - Remove `comments` fetches/writes from `dataverse.ts` (saves another Dataverse round-trip on load).
  - Remove `removeRaid(..., data.comments)` / comment cascade hooks and delete or archive `domain/comments.ts` + `tests/comments.test.ts`.
  - Keep `muse_comment` in `schema/model.json` and mark it *Parked* in `docs/schema.md`.

### 4.3 Cut 3 — Remove Manual Status Dropdowns on Projects & Phases
Let live schedule/gate/budget rules drive status instead of stale manual dropdowns (`Not started / In progress / At risk / Complete`):
- **Keep `muse_status` and `muse_recordstatus` integers (`100000000`–`100000004`) untouched in Dataverse** so Power BI and existing records never break.
- **Projects (`setupForms.tsx` — `ProjectDetailsForm`):**
  - Remove the 5-option `Status` dropdown.
  - Replace it with a single clean checkbox/switch: **"Tentative / Unconfirmed"** (writes `RecordStatus.Unconfirmed` (`100000004`) when checked; writes `RecordStatus.InProgress` (`100000001`) when unchecked).
  - On the Roadmap and Project header, display **"Unconfirmed"** when `project.status === RecordStatus.Unconfirmed`; otherwise derive status from `programmeHealth()` (`Done`, `At risk`, `Watch`, `On track`).
- **Phases (`PlanTab.tsx`, `setupForms.tsx`, `stageGate.ts`):**
  - Remove the manual phase `Status` dropdown from phase edit forms and inline grids.
  - Derive phase visual state automatically from its gate (`Passed`, `Locked`, `Overdue`, `Hold`, `Failed`) and dates (`today` vs. `start`/`end`).
  - **Exception for ungated `Deinstall` phases:** Provide a single simple **"Mark complete"** toggle (writes `RecordStatus.Complete` vs. `RecordStatus.NotStarted`) since Deinstall has no closing gate.
  - Simplify `startedEarly` checks in `stageGate.ts` (since users can no longer manually set a locked phase to "In progress").

### 4.4 Cut 4 — Flatten Gate Requirements (Retire Sub-Checklists `muse_requirementcriterion`)
Collapse 3-level nesting (Gate → Requirement → Sub-checklist with duplicate links) into a flat, categorized list of Gate Requirements (`muse_gatecriterion`), each with one `documentUrl`, one `assignee`, one optional `due` date, one `category`, and direct status confirmation (`Open / Complete / Incomplete / Waived`):
- **UI (`Requirements.tsx`, `GatePanel.tsx`, `ProjectActionDrawer.tsx`, `PlanTab.tsx`):**
  - Remove sub-checklist expanders, "Add checklist item" inputs, and checklist-level document links.
  - Expose direct 1-click admin status actions (`Complete`, `Incomplete`, `Waive`, `Reopen`) right on each requirement row, alongside its single reference link (`documentUrl`), due date, category, and assignee.
- **Domain & Data (`domain/requirements.ts`, `domain/templates.ts`, `access.ts`, `dataverse.ts`):**
  - Simplify `domain/requirements.ts` so requirement status is set directly (no derived rollup from `acceptanceCriteria`).
  - Stop loading/writing `muse_requirementcriterion` in `dataverse.ts` (saves a third Dataverse round-trip on load).
  - Keep `templates.ts` tolerant of older v2 templates that still have a `checklist` array in JSON (simply ignore `checklist` on apply, or flatten/keep requirement title + description).
  - Keep `muse_requirementcriterion` in `schema/model.json` and mark it *Parked* in `docs/schema.md`.
- **Tests:** Update `tests/requirements.test.ts` and `tests/templates.test.ts`.

---

## 5. Wave 2 — Single Schema Release (External Flag + Category Budgets)

Bundle all three additive optional columns into **one DEV → PROD schema release**.

### 5.1 Schema & Generator Updates (`schema/model.json`, `scripts/generate-schema.mjs`, `code-app/src/dataverse.ts`)

1. **Add `boolean` attribute support to `scripts/generate-schema.mjs`:**
   - Add `boolean: 'Microsoft.Dynamics.CRM.BooleanAttributeMetadata'` to `ATTRIBUTE_TYPES`:
     ```js
     case 'boolean':
       o.DefaultValue = a.defaultValue ?? false;
       o.OptionSet = {
         TrueOption: { Value: 1, Label: label('Yes') },
         FalseOption: { Value: 0, Label: label('No') }
       };
       break;
     ```
2. **Add `"bool"` field kind to `code-app/src/dataverse.ts`:**
   - Extend `TableSpec.fields` kind union with `"bool"` (`const bool = (v: unknown) => typeof v === "boolean" ? v : undefined;`).
   - Add coverage in `code-app/tests/dataverse.test.js`.
3. **Add 3 optional columns to `schema/model.json`:**
   - On `muse_raiditem`:
     ```json
     {
       "schemaName": "muse_waitingonexternal",
       "displayName": "Waiting on external",
       "type": "boolean",
       "defaultValue": false,
       "description": "True when this item is currently waiting on an external party."
     }
     ```
   - On `muse_gatecriterion`:
     ```json
     {
       "schemaName": "muse_waitingonexternal",
       "displayName": "Waiting on external",
       "type": "boolean",
       "defaultValue": false,
       "description": "True when this gate requirement is waiting on an external party."
     }
     ```
   - On `muse_project`:
     ```json
     {
       "schemaName": "muse_budgetallocations",
       "displayName": "Budget allocations",
       "type": "memo",
       "maxLength": 4000,
       "description": "Optional JSON breakdown of planned budget by cost category and contingency."
     }
     ```
4. **Register all 3 columns in `TABLES.*.optional` in `code-app/src/dataverse.ts`:**
   - `raidItems`: `waitingOnExternal: ["muse_waitingonexternal", "bool"]` (add `"waitingOnExternal"` to `optional`)
   - `gateCriteria`: `waitingOnExternal: ["muse_waitingonexternal", "bool"]` (add `"waitingOnExternal"` to `optional`)
   - `projects`: `budgetAllocations: ["muse_budgetallocations", "text"]` (add `"budgetAllocations"` to `optional`)
5. Run `node scripts/generate-schema.mjs` and verify `npm run check` schema validation passes.

---

### 5.2 Wave 2A — "Waiting on external" Flag

- **Types (`code-app/src/domain/types.ts`):** Add `waitingOnExternal?: boolean` to `RaidItem` and `GateCriterion`.
- **Domain Rules:**
  - `code-app/src/domain/project.ts`: Add `waitingOnExternal?: boolean` to `RaidInput` and `saveRaid()`. Keep `assignee` required as the internal owner responsible for following up.
  - `code-app/src/domain/requirements.ts` / `setup.ts`: Allow toggling `waitingOnExternal` on gate requirements (admin-only while undecided or open condition; members can toggle it on RAID items on their assigned projects).
- **UI:**
  - `code-app/src/ui/forms.tsx` (`RaidForm`): Add one Fluent `<Checkbox label="Waiting on external" />`.
  - `code-app/src/ui/Requirements.tsx`: Add one `<Checkbox label="Waiting on external" />` on requirement edit/row.
  - **Say-It-Twice pill:** Render a quiet `External` pill (icon/glyph + text, `aria-label="Waiting on external"`) on RAID rows (`ProjectScreen.tsx`), gate blockers (`GatePanel.tsx`, `ProjectActionDrawer.tsx`), and `MyWorkSidebar.tsx`.
  - **Filter chip:** Add an **"External"** filter chip on the Project Log (RAID) tab.
- **Power BI (`docs/reporting.md` & `powerbi/`):** Expose `muse_waitingonexternal` as a Yes/No column and slicer on **Page 3 (Log Rollup → Escalation Rollup)**.

---

### 5.3 Wave 2B — Category Budget Allocations & Contingency

- **JSON Payload Contract (`muse_budgetallocations`):**
  ```json
  {
    "version": 1,
    "contingency": 25000,
    "lines": {
      "100000000": 120000,
      "100000001": 45000,
      "100000003": 20000
    }
  }
  ```
  - Keys inside `lines` are stringified `muse_budgetline` choice integers (`100000000+`).
  - Omit zero/empty entries on serialize; if all lines and contingency are empty/zero, store `undefined` / `""`.
- **Domain Logic (`code-app/src/domain/project.ts`):**
  - Add `BudgetAllocations` type, tolerant `parseBudgetAllocations(raw?: string)`, `serializeBudgetAllocations(a?)`, and `saveBudgetAllocations(project, next): Outcome` (admin-only patch on `projects`; validates non-negative finite numbers; **never blocks** if sum exceeds `project.budget`).
  - Add `budgetByCategory(project, expenses, lines)` returning ordered rows for `BUDGET_LINE_ORDER` + any retired category with existing spend/allocation, plus a **Contingency** row (when allocated > 0) and reconciliation totals (`totalAllocated`, `unallocated = (project.budget ?? 0) - totalAllocated`).
  - Per row: `category`, `label`, `allocated`, `committed`, `pending`, `spent`, `remaining` (`allocated !== undefined ? allocated - committed : undefined`), and `over` (`allocated !== undefined && committed > allocated`).
- **UI (`code-app/src/ui/SpendingTab.tsx` + `forms.tsx`):**
  - Below the top `BudgetMeter`, add a collapsible **"By category"** hairline table (`tabular-nums`: `Category | Planned | Committed | Spent | Left`), collapsed by default when no allocations exist and expanded when set.
  - Highlight `over` rows with `--gp-bad` ink + warning glyph; show an **Unallocated** / **Over-allocated** footer row when `totalAllocated !== project.budget`.
  - Clicking a category row filters the spending request list below to that category (with a removable filter chip).
  - Admin-only **Edit allocations** centered Fluent 2 dialog (`Cancel` left, `Save` right) with inputs for each active category + Contingency and a live reconciliation footer.
- **Power BI (`docs/reporting.md` & `powerbi/`):** Document a read-only Power Query `Json.Document` expansion of `muse_project[muse_budgetallocations]` into a `ProjectCategoryBudget` table for **Planned vs. Committed by Cost Category** on Page 1.

---

## 6. Verification & Release Checklist

1. **Wave 1 (1A + 1B, Code-app only):**
   - [ ] Unit tests pass: `choices.test.ts`, `dates.test.ts`, `stageGate.test.ts`, `templates.test.ts`, `requirements.test.ts`, `assignments.test.ts`, `setup.test.ts`.
   - [ ] `npm run check` passes completely (tests, typecheck, Vite build, schema sync, Playwright smoke).
   - [ ] Update `docs/schema.md` (two-category key dates; mark `muse_milestone`, `muse_comment`, and `muse_requirementcriterion` as *Parked*).
   - [ ] Commit & merge to `main`, push, and publish code app to DEV (`cd code-app && npm run push`) to verify live exhibition forecasts and simplified UI before PROD release.
2. **Wave 2 (2A + 2B, Schema + Code-app):**
   - [ ] `node scripts/generate-schema.mjs` succeeds cleanly with `boolean` and `memo` columns.
   - [ ] Unit tests pass: `dataverse.test.js`, `project.test.ts`, `requirements.test.ts`.
   - [ ] Update `data/seed.json` with sample `Waiting on external` items and 1–2 projects with category allocations, then regenerate `cd code-app && npm run sample`.
   - [ ] Update `docs/schema.md` and `docs/reporting.md`.
   - [ ] `npm run check` passes completely.
   - [ ] Commit & merge to `main`, push to `origin/main`.
   - [ ] Deploy schema to DEV (`.\scripts\deploy-schema.ps1`) → verify (`.\scripts\verify-env.ps1`) → release to PROD (`.\scripts\release.ps1`) when authorized by the owner.
