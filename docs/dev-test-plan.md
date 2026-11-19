# DEV test plan

Tomorrow's session: deploy, seed, build the model app, and walk the flows the concept promised. Roughly 90 minutes end to end.

## 0. Deploy and seed (15 min)

- [ ] `npm install -g @microsoft/dataverse`
- [ ] `.\scripts\deploy-schema.ps1 -EnvironmentUrl <dev-url>` — ends with `Done. Created: 26`
- [ ] `.\scripts\seed-data.ps1` — ends with `Done. Created 72 records`
- [ ] Re-run deploy-schema.ps1: everything reports SKIP (idempotency check)
- [ ] `.\scripts\verify-env.ps1` — all checks PASS (CLI, auth, WhoAmI, 7 tables, 8 choices, seed counts)

## 1. Schema verification (10 min)

- [ ] `node app/scripts/verify-app.mjs http://localhost:8080` after `cd app && npm run serve` — all checks PASS (static assets + valid `data/portfolio.json`)
- [ ] Maker portal → Tables: 7 new tables visible with correct display names
- [ ] Choices: open Gate form editor → Status column uses the 4 gate statuses
- [ ] Relationships: open a Gallery record → related Projects and Gates appear in related tabs
- [ ] Cascade: delete a seeded test gallery → its projects/gates/RAID/expenses go with it (try on a record you create, not seed data)

## 2. Model app build (15 min)

Follow [model-app-quickstart.md](model-app-quickstart.md). Confirm:

- [ ] Navigation groups Portfolio / Governance / Finance
- [ ] Expense form shows the Expense Lines subgrid
- [ ] Project form shows RAID Items and Expenses subgrids

## 3. Gate decision flow (10 min)

Mirrors the concept's gate decision dialog.

- [ ] Open Gates → "Installation readiness gate" (Gallery 408, In review, readiness 68)
- [ ] Record a decision: Decision = Conditional go, Decision date, Decision recorded by
- [ ] Set Gate status = Passed; save
- [ ] Open the gallery record → the gate shows in the related tab with the new status
- [ ] Optional: change Readiness % and confirm it saves in range 0-100

## 4. RAID flow (10 min)

- [ ] Open Project "Install & AV integration" → RAID Items: 4 seeded items (3 open, 1 closed decision)
- [ ] Create a new RAID item: type Risk, priority High, status Open with a due date
- [ ] Use the "My open RAID items" view: the new item appears
- [ ] Close it with a resolution note and watch it drop out of the open view

## 5. Budget & spend approval flow (20 min)

Mirrors the concept's budget card and approval tracker.

- [ ] Open Project "Install & AV integration": approved budget 142,000; 5 seeded expenses (2 approved, 3 in the approval process)
- [ ] Create a new expense: vendor, budget line Insurance, amount 5,200, status Submitted, approval step 1
- [ ] Walk it: step 2 Curator review (status In review) → step 3 Director approval → step 4 Posted (status Approved)
- [ ] Add two Expense Lines to the new expense and confirm they appear on the expense subgrid
- [ ] Expenses pending approval view: shows your Submitted/In review expenses, not Approved ones

## 6. Reset round-trip (10 min)

- [ ] `.\scripts\reset-schema.ps1` — all tables and choices deleted, publish OK
- [ ] Deploy + seed again — full round-trip works from scratch

## 7. Standalone Gantt app (10 min) — no Dataverse needed

Works from any static hosting of `app/`; locally: `cd app && npm run serve`.

- [ ] `node app/scripts/verify-app.mjs http://localhost:8080` — all checks PASS
- [ ] Edit `app/data/portfolio.json` (e.g. a project's progress), press Refresh — timeline updates with no rebuild
- [ ] Timeline renders 3 sites → 6 galleries → 10 projects, gate lane with 6 chips, today line, baseline ghosts (Gallery 408, Visible Storage Gallery)
- [ ] Zoom: Quarters / Months / Weeks re-render the header bands and gridlines
- [ ] Collapse Main Building — 2 galleries + 3 projects hide; expand restores
- [ ] Search "408" — only Main Building / Gallery 408 / its 2 projects + gate lane remain; Clear filter restores
- [ ] Status chip "At risk" — at-risk rows plus their context remain
- [ ] Click a bar → details drawer (status, dates, progress, budget); Escape closes and focus returns; click a gate chip → gate details (decision, forum, exit criteria)
- [ ] Export CSV (26 lines: header + 19 rows + 6 gates) and JSON downloads
- [ ] **Board** tab (`#/board`): 4 status columns holding all 10 projects, portfolio KPIs (approved, spent, awaiting approval, open RAID, gates in review); "408" filter leaves 2 cards
- [ ] Click a project bar → drawer → **Open project workspace**: Overview KPIs + "Needs attention"; **RAID log** tab with type filter chips (Mock-up & lighting pilot shows 1 overdue); **Budget & spend** tab with budget meter, 4-step approval process and the expense ledger (expand a row for line items)
- [ ] Click the Gallery 408 bar or G3 chip → **Open gate review**: readiness 68%, 5 exit criteria (2 met · 1 not met · 2 pending), committee briefing with both projects' RAID and budget posture; a passed gate (G1 · 205) shows the recorded decision
- [ ] Deep links survive reload (`#/project/prj-408-install/budget`, `#/gate/gate-408`); browser Back returns to the previous screen; an unknown id shows "not found"
- [ ] Shareable URL: `?zoom=weeks&q=408` restores zoom + filter on reload

## Known limitations (by design for MVP)

- Approval steps are a manual integer column; there is no Power Automate routing yet.
- Exit criteria are a memo, not a child table; per-criterion pass/fail tracking comes later.
- Progress and status are set by hand; rollups come later.
- The seed does not bind the systemuser lookups (project lead, gate owner, etc.); assign a user on a few records to test those columns.
- No solution package: this deploys directly to the environment, not via ALM.
- Dataverse CLI is preview software; if a command syntax shifts, check `dataverse api request --help`.

## Feedback to capture while testing

- Column names and choice labels that read wrong to museum staff
- Missing columns you reach for while walking the flows
- Views/sorting that feel off in the generated app
- Anything the concept shows that the data model cannot express
