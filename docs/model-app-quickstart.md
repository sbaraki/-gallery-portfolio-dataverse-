# Model app quickstart (click-by-click)

Build a model-driven app named **Gallery Portfolio** in the DEV environment, once the schema is deployed. About 15 minutes.

## Create the app

1. Go to [make.powerapps.com](https://make.powerapps.com) → select the DEV environment.
2. **Apps** → **New app** → **Model-driven** → name: `Gallery Portfolio`.
3. **Create** → the app opens in the modern app designer.

## Add the tables

4. In the app designer, **Add page** → **Table based** → select:
   - Location, Gallery, Project, Gate, RAID Item, Expense, Expense Line
5. **Add**. Each table gets a generated form, view and navigation entry.

## Arrange the sitemap

6. In **Navigation**, group the tables into three areas:

   | Area | Tables |
   |---|---|
   | Portfolio | Locations, Galleries, Projects |
   | Governance | Gates, RAID Items |
   | Finance | Expenses, Expense Lines |

7. Drag the table entries under their areas; rename groups if you like.

## Quick form polish (5 minutes, high value)

8. **Gates form**: make sure the sections read top-to-bottom like the concept's gate dialog:
   - Header: Gate Name, Gate label, Status, Decision due
   - Review: Review forum, Readiness (%), Exit criteria (memo, expanded)
   - Decision: Decision, Decision date, Decision recorded by
9. **Expenses form**: group as Header (description, vendor, amount) · Classification (Budget line, Expense date, Status, Approval step) · Justification (memo). Add Expense Lines as a subgrid on the Expense form so line items are visible inline.
10. **Projects form**: add RAID Items and Expenses subgrids so the project page resembles the concept (log + budget + approvals on one record).

## Views worth saving

11. **Active Gates** (default) plus a copy named `Gates by status` sorted by Decision due, with columns: Gate label, Name, Status, Readiness, Decision due.
12. **My open RAID items**: filter Status ≠ Closed, sorted by Due.
13. **Expenses pending approval**: filter Status = Submitted or In review, columns: description, vendor, amount, status, approval step.
14. **Galleries by location**: grouped by Location lookup.

## Publish and play

15. **Save**, then **Publish**.
16. **Play**. You should land on Locations with the seeded data.

## What to expect from generated UX

Model-driven defaults are functional but plain: no gate lane, no timeline, no colored bars. That is expected; this app is the data backbone. The Fluent 2 timeline (gate lane, decision dialogs, portfolio Gantt) stays the north star for the eventual custom pages / PCF control described in the roadmap.
