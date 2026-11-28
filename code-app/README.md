# code-app — the Exhibitions Roadmap Power Apps code app

The app on Power Platform, in the **`dataversepmo`** solution ("dataverse-pmo") in DEV. React 19 + TypeScript +
Fluent UI 9, built with Vite. Home is the **Roadmap**: galleries run through stage-gated phases to their public run,
and every gate shows what holds it. Product decisions and the direction (roadmap home → project detail → portfolio
rollups, notifications) are in [`../docs/app-strategy.md`](../docs/app-strategy.md).

| Path | Role |
|---|---|
| `src/domain/stageGate.ts` | The stage-gate rules: gate assessment (criteria → readiness, blockers, verdict), programme plan (locks, forecasts, push-forward slips, opening risk), and the edits (reschedule with cascade, phase status, record decision, criterion status) — each returns patches with undo data or a refusal with a reason. Pure; `tests/stageGate.test.ts`. |
| `src/domain/setup.ts` | Setup rules: draft a phase plan (back from opening, fitted to a start, or forward), check it, create a project with its phases, gates (G1–G4 by phase type, on the phase's last day) and starting criteria; edit project details; add / rename / remove phases; gate details; add / reword / reorder / remove criteria; set the baseline; sites and galleries. Deletes only records with no history (no decision, approved spending or started work). Pure; `tests/setup.test.ts`. |
| `src/domain/project.ts` | Project rules: RAID alerts and edits (closing needs a resolution), spending (Committed / In approval / Remaining), the spending decision actions (draft / approve / return); approved requests locked, schedule and budget health. Pure; `tests/project.test.ts`. |
| `src/domain/emailApproval.ts` | The emailed approval route: the PM vets the request and drafts the "FOR APPROVAL" email (the app downloads the .eml; the PM sends it from Outlook), then records the EO's answer by attaching it, and the requester is emailed the decision. Pure; `tests/emailApproval.test.ts`, `tests/emailRun.test.ts`. |
| `src/domain/portfolio.ts` | Rollups per gallery and across the portfolio: totals, decisions due, openings, the approvals queue, RAID alerts. Pure. |
| `src/domain/roadmap.ts` | Rows (location → gallery → phases, run, projects), filters, the time scale. Pure. |
| `src/domain/{types,choices,dates}.ts` | Payload types, choice values (the 100000000+ contract), working-day arithmetic. |
| `src/dataverse.ts` | Dataverse adapter: reads the 12 muse_ tables into the payload, writes back with the SDK (`WRITE_MAP`). Plain JS with `dataverse.d.ts`; `tests/dataverse.test.js`. |
| `src/data/sources.ts` | Picks the source: inside the Power Apps player → live Dataverse; opened directly → the seeded sample (`src/data/sample-portfolio.json`, generated from `data/seed.json`) with edits kept in this browser. `?source=dataverse` / `?source=sample` override. |
| `src/data/store.ts` | State, optimistic writes through the adapter, roll-back on failure, undo. |
| `src/ui/` | Shell and routes (`App.tsx`, `route.ts`: `#/`, `#/portfolio[/assignments]`, `#/settings`, with a record open over either screen as `?project=<id>[&tab=plan\|raid\|spending\|team]`, `?gate=`, `?phase=`, `?gallery=`; old `#/project/<id>` links still open), `RoadmapScreen` (timeline, decisions strip), `Records.tsx` (the record modal: project, gate, phase, gallery; Back trail; decision dialog), `ProjectScreen` (the project's body and tabs), `PortfolioScreen` + `Assignments.tsx`, `forms.tsx` (RAID, request and expense forms; approval dialogs), `Modal.tsx` (the record and form modal shells), `InlineEdit.tsx` (typing in place), styles. |

## Commands

```bash
cd code-app
npm install        # once
npm run dev        # http://127.0.0.1:3000 — sample data, hot reload
npm test           # node --test: stage-gate rules + Dataverse mapping (+ dist layout once built)
npm run build      # tsc + vite build -> dist/ (power.config.json buildPath)
npm run smoke      # Playwright over the built app on loopback (npx playwright install chromium once)
npm run push       # build + `pa app push`: updates the existing DEV app in place (already in dataversepmo)
npm run push:first # first publish only: also adds the app to the dataversepmo solution (--solution-id)
```

URL parameters for checking by hand: `?role=member` (read-only view), `?today=2026-11-18` (pin the date the rules use).

The purple Power Apps header (the player toolbar above the app) is shown, so people can see at a glance that this
is a Power Apps app: `power.config.json` carries `appSettings.showHeader: true`, and `npm run push` (`pa app push`)
publishes it with the app — `pa app push` is the only publish path that applies `appSettings`
(legacy `pac code push` doesn't). That bar names the app and the signed-in person, so the app's own header below it
carries only the museum mark, Roadmap / Portfolio, the DEV tag, an Admin badge for admins and Settings. To hide the
bar on one shared link only, append `?hideNavBar=true` to the play URL; to hide it for everyone, set
`showHeader` back to `false` (or `npx -y @microsoft/power-apps-cli app set-setting --show-header false`) and push.
`npx -y @microsoft/power-apps-cli app get-settings` reviews the saved settings.

## What the roadmap shows

- **Next gates** — every project's current gate as a card (or, folded, a line of chips): overdue and on-hold first, requirements bar, what it unlocks (the opening, for the last gate before the run). Whether an opening is at risk is the stakeholders' call: the app shows dates, never an "opening at risk" banner.
- **Filters** — Site, Gallery and Project dropdowns drill the roadmap and the portfolio down (one filter, shared by both screens; `src/ui/Filters.tsx`); each list is narrowed by the one above it and offers only places with projects, and the Next gates cards and footer follow. A filter that leaves nothing says so, with Clear filters and New project (in the chosen gallery). The filter rides in the link (`#/?f.site=…&f.gallery=…&f.project=…`, shareable) and is remembered per browser; stale ids drop out. Picking a project opens it. Health and RAID stay on the project page, not on roadmap rows.
- **Project rows** — phase segments, gate diamonds and the public run on one lane; under the name only what it's waiting on (next gate or opening date), with "Permanent ·" for permanent projects. The gallery heads the group, so it isn't repeated. Chart labels sit above the today line; axis labels step aside for the Today flag.
- **Phase rows** — the bar (hatched + lock when the gate before it hasn't passed), a dashed link from the gate before it, a dashed ghost of the planned dates when it's forecast late, the baseline underneath, and its gate at the end.
- **Gate panel** — state and verdict, due/forecast, what it closes and unlocks, the requirements (admins set Complete / Waived / Incomplete / Open and assign them while the gate is undecided), the decision trail, **Record decision**, **Edit gate**.
- **Editing on the chart** (admins) — drag a phase bar to move it or either end to change its start or finish; drag a
  gate diamond, a milestone dot, or the public run (or its ends) to re-date it. A chip shows the new dates while dragging;
  Escape cancels. Drops run the same rules as the phase and gate forms (push-forward cascade, refusals explained) and can be undone.
- **Assignments** — every requirement and milestone can name one person from the project's team: a quiet person chip
  under the wording (Assign until someone is picked). Requirements freeze with the gate's decision; milestones are the
  team's to tick and reassign. Someone who has left the team stays on what they held, greyed out, until replaced or cleared.
- **Frame** — the chart always fills the window (the time scale stretches to the frame's width; the grid runs to its
  foot). Drag the project column's right edge (or focus it and use the arrow keys) to resize it; double-click resets.
  The width is remembered per browser.
- **Naming** — gates are named in full ("Gate 1", never "G1"; short labels read from older rows are shown in full), and
  what a gate needs is a **requirement** (stored in `muse_gatecriterion` — the table name is unchanged).
- **Gate statuses** — six, one meaning each: Upcoming (every undecided gate; how soon is said by its date), Overdue,
  On hold, Passed, Passed with conditions, Sent back. A requirement is Open, Complete, Incomplete or Waived. Decisions are Pass,
  Pass with conditions, Hold or Send back. No float or working-day counts are shown: just dates.
- **Phase** — planned/forecast/baseline, status, lock, its milestones (tick, assign); **Edit phase** (name, dates with a
  live preview of what a slip pushes, status) is the one place to change it.
- **Everything opens centred** — a click on the roadmap (a gate, phase, project or gallery) or a portfolio row opens
  the record in a modal over that screen; Escape or Close puts you back where you were. Gate, phase and project link to
  one another inside the modal, with Back. Each record's edit button opens its form as a smaller modal on top. **Show on
  roadmap** closes the modal and highlights the record on the timeline.
- **Typing in place** — adding or renaming requirements, checklist items and milestones, notes and reasons all use one
  labelled field with Save/Add and Cancel; Enter saves, Escape cancels, clicking away never saves.

## Project page and portfolio

- **Project** (opens over the roadmap or the portfolio, `?project=<id>`): where its gallery stands in the stage-gates (links to the gate), schedule and budget
  health, **Edit project** for admins (name, gallery, kind, status, budget, progress, opening/closing; delete a project
  with no history), and four tabs — **Overview** (budget meter, RAID counts, what needs attention), **Plan**
  (`/plan`: every phase with its gate and requirements — admins edit and reschedule phases with a preview of what
  the slip pushes, add missing phases, remove phases with no history, edit gate details, add / reword / reorder /
  remove requirements, set their status and assign a team member to each, set or remove the baseline), **RAID log** (filter by
  open / alerts / closed; add and edit; closing needs a resolution), **Spending** (budget strip, the triage
  list with counts; draft the EO email / approve with the EO's approval attached / return with a note; the expense grid
  per approved request; new and edit requests). The Overview also lists every
  phase beside the gate that closes it, each one click from its own modal.
- **Portfolio** (`#/portfolio`): **Overview** — the rollups (money, health, approvals, RAID alerts, projects and sites
  tables) — and **Assignments** (`#/portfolio/assignments`): everyone's work across current projects in one list (gate
  decisions for their approver, requirements with their checklist progress, milestones, RAID items, spending requests),
  with the work that leads to a gate indented under it. Tabs: To do / Overdue / Waiting (requests with their approver) /
  Done; filtered by person (people, then approvers) and kind; a row opens the record, a RAID item or request opens
  itself (`&item=<id>`). Rules: `src/domain/assignments.ts`.
- **Timeline axis** (Roadmap): three rows at every zoom — fiscal quarters (fiscal year April 1 – March 31, e.g.
  "Q3 · FY 2026-27"), then months with their year (day, month zoom) or calendar years (quarter, year zoom), then days,
  weeks, or months. Labels use the fullest wording that fits, stay pinned while you scroll, and give the full range on
  hover; April 1 draws a dashed fiscal-year line, and weekends are shaded at day and month zoom. Rules: `buildAxis`
  in `src/domain/roadmap.ts`.
- **Portfolio** (`#/portfolio`): totals (committed of budget, awaiting approval, gate decisions in 30 days, RAID alerts,
  next opening), then **projects** first (opening, money, RAID and health; every column sorts), **galleries** second (next gate and
  stage, opening, budget, RAID, health; every column sorts), and one full-width panel with an Approvals tab and a RAID tab —
  tables with the same columns as a project's Spending and RAID tabs, plus the project (Approvals keeps its actions).
- **Settings → Key dates** (same page): closures, holidays and special days — a name, a type and a day or span.
  They appear as shaded bands down the roadmap timeline with a strip on the axis (hover for the name); admins add,
  edit and delete them. An environment whose schema predates `muse_keydate` still loads, without key dates.
- **Settings → Sites & galleries** (gear in the header, `#/settings`; `#/setup` still works): every site with its galleries and the projects in each. Admins add, rename and
  delete sites (code, roadmap colour) and galleries, and start a project in a gallery.
- **New project** (Roadmap, Portfolio, Settings; admins): name, gallery, kind, start, opening, closing,
  budget and gate forum; the phase plan is drafted live (back from the opening with a few days in hand, fitted to the start when
  given; deinstall after closing) and can be adjusted row by row before **Create project** writes the project, its
  phases, gates and starting criteria to Dataverse in one change (parent first: children are re-pointed at the ids
  Dataverse issues). Deletes can't be undone, so they are confirmed; everything else can be.

Roles come from Dataverse security roles, probed at startup (fail-safe: member). Admins create and shape projects, phases,
gates, criteria, sites and galleries, change schedules and decisions, and approve spending; members work on the projects they
are on (Team tab) and log RAID and spending requests there. A UI check is never the security boundary.

## Prerequisites

- PAC CLI with an active **DEV** profile: `pac auth create -env https://ts-htg-project-dev.crm3.dynamics.com` then `pac auth select`
- Power Apps CLI (`pa`, npm-based) for publishing: `npm install -g @microsoft/power-apps-cli`, then `pa auth login` once (`npm run push` calls it via npx)
- The DEV environment must allow code apps (admin center → Environments → DEV → Settings → Product → Features → "Code apps")
- Schema deployed + packaged: `.\scripts\deploy-schema.ps1` — **including the stage-gate tables** (`muse_phases`, `muse_gatecriterions`, `muse_gatedecisionlogs`, project `muse_opening`/`muse_closing`, gate `muse_PhaseId`), then `.\scripts\seed-data.ps1` on a fresh DEV
- Licensing: all users have premium licenses (the Dataverse connector code apps use is covered)

Associating the app with the **dataversepmo** solution is a portal step:
make.powerapps.com → **Solutions** → **dataverse-pmo** → **Add existing** → **App** → **Code app** → **Exhibitions Roadmap**
(or `npm run push:first`, i.e. `pa app push --solution-id 25cd0c4c-65e3-f111-84ea-70a8a5ab7c92`).

Why two scripts: `--solution-id` makes the CLI look the solution up in the DEV org, which needs a Dataverse
token. Conditional access refuses that token to the CLI ("sign-in session has expired ... non-interactive"),
while the Power Apps token works. The app (`power.config.json` `appId`) is already a dataversepmo component,
so `npm run push` skips the lookup and updates it in place; it stays in the solution.

## Wiring Dataverse data

`npm run wire` (`scripts/wire-dataverse.mjs`) writes `databaseReferences["default.cds"].dataSources`
for all 10 entity sets in `../schema/model.json` and sets `connectionReferences` to `{}` — the same
structure `pa app add data-source --connector dataverse --table <t>` produces.

**Native Dataverse needs no connection, connection reference, or dataset** (Microsoft Learn, code
apps CLI reference). It reads the app's own environment as the signed-in user, so security roles
apply and it is ALM-portable as-is (in PROD it reads PROD). An earlier wiring pointed Dataverse at
the `ram2_dataverse` connection reference (`shared_commondataservice` connection); with that, the
player's consent dialog showed *Allow* disabled for some sessions. `tests/dataverse.test.js` now fails
if a connector entry reappears. The `ram2_dataverse` connection reference can stay in the solution
for flows; the app doesn't use it.

First run per user: Power Apps may ask *Allow Exhibitions Roadmap to access your data?* (Microsoft
Dataverse) — choose **Allow**. If loading times out meanwhile, the app says so; press **Try again**.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Could not load … Connecting to the Power Apps host timed out" | Page opened outside the player. Open it from Power Apps, or use `?source=sample`. |
| "Reading muse_x failed: access denied (403)" | The user's security role lacks read on that table. |
| Toast "Couldn't save: Saving the project failed: access denied (403)" | The role lacks Write (or Create/Delete, Append/Append To) on that table; the change was rolled back. |
| "…the request timed out after 90s" | Usually the consent dialog waiting for **Allow**. Allow, then **Try again**. |
| Banner "You're using an old version of this app" | Press **Refresh** in the banner after a push. |
| Rows missing | Only active rows (`statecode eq 0`) with an active parent are shown; skipped orphans are logged to the console. |

## Verify

- `pac code list` shows **Exhibitions Roadmap**
- make.powerapps.com → DEV → Solutions → **dataversepmo** → the app appears as a component (type **300**),
  next to the connection reference (type **10169**) and the 13 tables (type 1) / 12 choices (type 9)
- `.\scripts\verify-env.ps1` still passes
- Apps → play **Exhibitions Roadmap** in DEV: the **purple Power Apps header** above the app (it carries your name), the slim section bar under it (Admin badge for admins), 6 galleries and 4 decisions due with the seed data; click a gate → the gate panel
- Editing round-trip: record a decision on Study Gallery A's G2 (conditional go, with a rationale) → Installation unlocks, the trail gains an entry, "All changes saved"; refresh → it comes back from Dataverse. Reschedule a phase → later phases move; Undo restores them
