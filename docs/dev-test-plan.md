# DEV test plan

Tomorrow's session: deploy, seed, build the code app in the `dataverse-pmo` solution, and walk the flows the concept promised. Roughly 90 minutes end to end.

## 0. Deploy and seed (15 min)

Transport: Dataverse CLI, or the browser bridge when the CLI is blocked — `node tools/browser-bridge/server.cjs`, inject `tools/browser-bridge/tab.js` in a signed-in tab **on the DEV org origin** (`https://ts-htg-project-dev.crm3.dynamics.com/`, not make.powerapps.com), then `export GP_BRIDGE_TOKEN=<token>` (details: `tools/browser-bridge/README.md`, `docs/deployment-guide.md#transport-browser-bridge`).

- [ ] `npm install -g @microsoft/dataverse` (CLI path only)
- [ ] `.\scripts\deploy-schema.ps1 -EnvironmentUrl <dev-url>` — ends with `Done. Created: 26`, then `ensure-solution.ps1` packages everything into the `dataverse-pmo` solution (publisher `muse`)
- [ ] `.\scripts\seed-data.ps1` — ends with `Done. Created 72 records`
- [ ] Re-run deploy-schema.ps1: schema operations report SKIP, exit 0 (idempotency check)
- [ ] `.\scripts\verify-env.ps1 -ExpectOrgId <dev-env-guid>` — all checks PASS (transport, auth, WhoAmI org id, publisher, solution + component count, tables, choices, auditing on the org and the muse_ tables, seed counts)

## 1. Schema verification (10 min)

- [ ] `node app/scripts/verify-app.mjs http://localhost:8080` after `cd app && npm run serve` — all checks PASS (static assets + valid `data/portfolio.json`)
- [ ] Maker portal → Tables: 7 new tables visible with correct display names
- [ ] Choices: open Gate form editor → Status column uses the 4 gate statuses
- [ ] Relationships: open a Gallery record → related Projects and Gates appear in related tabs
- [ ] Cascade: delete a seeded test gallery → its projects/gates/RAID/expenses go with it (try on a record you create, not seed data)

## 2. Code app build (per [code-app-quickstart.md](code-app-quickstart.md))

- [ ] `pac code init` + Dataverse data sources for the 13 tables, app associated with the `dataverse-pmo` solution via `pac code push -s dataversepmo`
- [ ] Gantt landing renders seeded locations → galleries → projects + gate lane; badge **Live · Dataverse**
- [ ] Record editing round-trips against Dataverse: drag a project bar, create a RAID item, create an expense with two lines and approve it, record a gate decision — press Refresh and each change comes back; the model-driven forms show the same values
- [ ] With a read-only security role, an edit shows "Couldn't save … access denied (403)" and is rolled back

## 3. Gate decision flow (10 min)

In the app: Gallery 408 G3 chip → **Open gate review**.

- [ ] "Installation readiness gate" shows In review, readiness 68, 5 exit criteria
- [ ] Mark "Operations & maintenance manual" Met; **Set readiness from criteria** updates the meter
- [ ] **Record decision** → Conditional go → the gate shows Passed, decision date today, recorded by your name; **Reopen for review** reverses it
- [ ] Open the gallery record → the gate shows in the related tab with the new status
- [ ] Optional: change Readiness % and confirm it saves in range 0-100

## 4. RAID flow (10 min)

- [ ] Open Project "Install & AV integration" → RAID Items: 4 seeded items (3 open, 1 closed decision)
- [ ] Project page → **RAID log** → **New RAID item**: type Risk, priority High, status Open with a due date
- [ ] Change its status to Closed inline; it drops below the open items
- [ ] Model-driven "My open RAID items" view agrees (optional)

## 5. Budget & spend approval flow (20 min)

Mirrors the concept's budget card and approval tracker.

- [ ] Open Project "Install & AV integration": approved budget 142,000; 5 seeded expenses (2 approved, 3 in the approval process)
- [ ] **Budget & spend** → **New expense request**: vendor, budget line Insurance, two line items totalling 5,200 → Submitted, step 1
- [ ] **Approve, send to Director** (over $5,000) → In review, step 3 → **Director approve and post** → Approved, step 4; Spent and Remaining update
- [ ] A ≤ $5,000 request posts on the curator's approval; **Return to requester** → Returned; **Resubmit** puts it back at step 1
- [ ] Expenses pending approval view: shows your Submitted/In review expenses, not Approved ones

## 5b. Emailed spending approval in the code app (15 min, backlog Epic 4 and 5)

Needs the Outlook connection allowed in the player, Send As on `ExhibitionsRoadmap@gov.ab.ca`, the **EO reply logger**
flow on in DEV, and a mailbox to play the EO (a colleague, or yourself: set yourself as the EO). Every email in DEV
starts with `[DEV]`.

- [ ] **Settings → Spending approvals**: search the user list for the test EO, pick them → Save. The hint shows their address and title
- [ ] As a member, raise a request on a project you're on → **To vet**
- [ ] As the PM (admin): **Send to EO** → the dialog shows From `ExhibitionsRoadmap@gov.ab.ca`, To the EO, Cc you, and the subject ending with the reference, e.g. `[408-FY26-27-001]`; send → **With EO**
- [ ] The EO's inbox has the FOR APPROVAL email from the shared mailbox, your note signed with your name; it's in your Inbox too (CC)
- [ ] As the EO, press **Reply** (not Reply All) and write "Approved. Please use VE27-03."
- [ ] Within ~3 minutes the request shows **EO replied** with their words; the row's button is **Approve** (the flow's run history in make.powerautomate.com shows a succeeded run)
- [ ] **EO's email (.eml)** on the request opens the reply in Outlook
- [ ] **Approve** → the budget reference starts as VE27-03 → the request is **Approved** by the EO at the reply's time, Recorded by = you
- [ ] Fallback: send another request; have the EO answer in a **new** email (no reference) → it is not logged → **Approve** → tick "approved, but their reply hasn't shown up" → Approved, dated now
- [ ] A reply whose subject has no `[DEV]` (a PROD request) is not logged in DEV
- [ ] **Remove EO** in Settings → requests show **Approve** again (one-click route)

## 5c. Project files link — the SharePoint library, linked by hand (5 min, backlog 2.1)

- [ ] Open a project → **Edit project** → in **SharePoint library link** paste one of the exhibitions site's library addresses (`https://abgov.sharepoint.com/sites/S500D30-RAMVE/…`) → Save; the field's hint names the library
- [ ] A sharing link, a list/document URL, or another site's URL is refused with the reason shown under the field
- [ ] The project header shows **Files**; it opens the library in a new tab
- [ ] Clear the field and Save → the **Files** button disappears

## 6. Reset round-trip (10 min)

- [ ] `.\scripts\reset-schema.ps1` — all tables and choices deleted, publish OK
- [ ] Deploy + seed again — full round-trip works from scratch

## 7. Standalone app on sample data (10 min) — no Dataverse needed

Works from any static hosting of `app/`; locally: `cd app && npm run serve`. Edits are kept in the
browser (badge **Sample data**); *Export → Discard my sample edits* resets.

- [ ] `node app/scripts/verify-app.mjs http://localhost:8080` — all checks PASS
- [ ] **New → Project** with empty fields shows "Check 2 fields below"; fill name + gallery → card appears on the Board, survives reload
- [ ] Drag a timeline bar → toast "… moved to …" with **Undo**; Undo restores it; Alt+→ on a focused bar moves it a day
- [ ] Drag a Board card to Complete → status Complete, progress 100%
- [ ] Delete a project from its Edit form → confirmation lists the RAID items/expenses that go with it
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

- Approvals are recorded in the app (step 1–4 + status) but not routed: there is no Power Automate notification yet, and anyone with Write can approve (no role check per step).
- Owners/assignees (systemuser lookups) aren't editable in the app yet.
- Exit criteria are a memo, not a child table; per-criterion pass/fail tracking comes later.
- Progress and status are set by hand; rollups come later.
- The seed does not bind the systemuser lookups (gate owner, RAID owner, etc.); assign a user on a few records to test those columns.
- Schema deploys into its own `dataverse-pmo` solution (publisher `muse`) via `ensure-solution.ps1`, so `pac solution export` gives clean ALM packages and other apps in the environment are untouched; the code app is associated with that solution (`pac code push -s dataversepmo`, code-app-quickstart.md).
- Dataverse CLI is preview software; if a command syntax shifts, check `dataverse api request --help`.

## Feedback to capture while testing

- Column names and choice labels that read wrong to museum staff
- Missing columns you reach for while walking the flows
- Views/sorting that feel off in the generated app
- Anything the concept shows that the data model cannot express
