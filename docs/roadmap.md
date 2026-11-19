# Roadmap: from MVP to production

Where this goes after the DEV test round. Ordered by leverage per unit of effort.

## 1. ALM and solution packaging

- **Done in DEV**: publisher `muse` + unmanaged solution `dataverse-pmo` with the 10 tables, 11 choices and 14 relationships as components (`scripts/ensure-solution.ps1`, run by `deploy-schema.ps1`); the code app joins the same solution via `pac code push -s dataversepmo`.
- Move from direct Web API deployment to a checked-in solution folder with Power Platform CLI (`pac`) export/import, so environments converge by pipeline, not script.
- The declarative `model.json` stays the design doc; the solution becomes the deployable artifact.

## 2. Business rules and validation

- Expense approval routing: amount ≥ $5,000 requires director approval (approval step 3), smaller amounts can pass at step 2.
- Gate status/decision interlocks: a gate cannot be Passed without a Decision and Decision date; Failed forces a rationale note.
- RAID closure rule: closing a RAID item requires a resolution note in Details.
- Budget guardrail: warn when total approved expenses exceed the project's approved budget (needs a rollup first).

## 3. Rollups and calculated columns

- Rollup: sum of approved expenses per project → Budget remaining (approved budget minus spend).
- Rollup: open RAID count per project; gates pending per gallery.
- Calculated: days until gate decision due; variance against baseline finish.

## 4. Power Automate approvals

Replace the manual approval-step integer with a real approval chain:
- Expense submitted → Approvals connector → curator review → director approval → status and step update.
- Gate review scheduled → Teams/Outlook meeting and reminder to the gate owner.
- RAID item overdue → weekly digest to project leads.

## 5. Code app UX: the timeline

- Port the standalone Gantt (`app/`) into the code app so it renders exactly like the Fluent 2 concept: colored location/gallery bars, in-bar progress, baseline ghosts, quarter/month/week zoom, gate chips with readiness fill, and the gate decision dialog.
- Record screens (gate decision, RAID grid, expense approval) as code-app routes over the same Dataverse tables.
- The concept file is the spec: keep interactions in sync as the data model grows.

## 6. Model extensions (when the data asks for them)

- `muse_gatecriterion` child table: per-criterion pass/fail with evidence notes, replacing the memo.
- `muse_budget` table: multi-year budgets per gallery with annual splits, if project-level budgets prove too coarse.
- `muse_object` or loan tables: link projects to the actual works being installed (registrar integration).
- Document management: enable notes and activities on gates for the review pack.

## 7. Security and governance

- Security roles: Portfolio Manager (all), Project Lead (own projects), Finance (expenses), Read-only stakeholder.
- Location-based record routing if galleries have distinct teams; business units per site if the museum structure wants it.
- Auditing on gates and expenses (decision and money trails matter in a museum).

## 8. Reporting

- Power BI portfolio dashboard over the Dataverse tables: portfolio health, spend vs budget by gallery, gate calendar.
- Gate readiness trend chart feeding the monthly exhibitions committee pack.
