# Gallery Portfolio app

The portfolio delivery app: timeline, board, project workspaces and gate reviews, with records
created and edited in place. Plain HTML/CSS/JS ES modules — **no build step, no npm install**.

Where data lives depends on the **adapter** the app is booted with (`src/store.js` contract):

| Adapter | When | Data |
|---|---|---|
| Local (`createLocalAdapter`, default) | `npm run serve`, any static host, tests | `data/portfolio.json` sample + your edits journalled in this browser's `localStorage` (badge **Sample data**; *Export → Discard my sample edits* resets) |
| Dataverse (`code-app/src/dataverse.js`) | Inside Power Apps as the code app | The muse_ tables in the app's environment, read and written as the signed-in user (badge **Live · Dataverse**) |

Every change goes through `app.mutate()`: applied immediately, saved through the adapter, rolled
back with an error toast if the save fails, with **Undo** on the confirmation toast.

## Run it (local dev)

Any static file server works. Zero-dependency options included:

```bash
cd app
npm run serve          # node scripts/serve.mjs -> http://localhost:8080/  (sample data, edits stay in your browser)
```

or with whatever you already have: `python3 -m http.server 8080`, `npx serve .`, etc.

## Verify a deployment

```bash
node scripts/verify-app.mjs http://localhost:8080    # or your deployed app URL
```

One PASS/FAIL line per check (assets, validated data file, traversal blocked); exit code =
number of failures, so it can gate a pipeline.

## Deploy it (dev environment)

Copy the **`app/` folder as-is** to any static host / dev web slot (IIS folder, Azure Static Web
Apps, S3+CloudFront, nginx...). There is nothing to build; `index.html` + `styles.css` + `src/` +
`data/portfolio.json` are the whole artifact.

To change the demo data, edit `app/data/portfolio.json` (it is fetched at runtime, so **no
rebuild/redeploy of code is needed — just refresh**), or regenerate it from the repo's seed:

```bash
cd app
npm run seed           # regenerates data/portfolio.json from ../data/seed.json
```

## What it renders

- **Hierarchy rows**: locations → galleries → projects, collapsible via chevrons.
- **Bars**: start–end span with in-bar progress fill and a dashed **baseline ghost** when a
  baseline is set; status pill per row (choice values from `schema/model.json` are the contract).
- **Gate lane**: one chip per gate with readiness fill and status color; dashed gate lines across
  the grid; **today line**.
- **Zoom**: Quarters / Months / Weeks (pixels-per-day: 2.6 / 6 / 16), plus a *Today* scroll button
  and *Refresh* (re-fetches the JSON).
- **Filter**: name search box and status chips (All / In progress / Complete / At risk) — matches
  stay visible together with their subtree and ancestors; a dedicated empty state offers *Clear filter*.
- **Export**: CSV (rows + gates, properly escaped) and JSON downloads.
- **Shareable URL state**: `?zoom=weeks&q=408&status=100000002&c=loc-main` restores zoom, filter
  and collapsed rows on load.
- **Details drawer**: click any bar or gate chip for status, dates, baseline, progress, budget
  (projects) or decision/forum/exit criteria (gates). Escape or scrim closes it; focus is restored
  to the invoking control. Its footer opens the drill-down screens below (project workspace for a
  project, gate review for a gallery or gate), plus **Edit** and **Add gallery / project / gate**.
- **States**: loading, error (with the failing URL), and empty states.
- **Accessibility**: bars/chips/chevrons are real buttons with `aria-label`s, progress uses
  `role="progressbar"`, and `prefers-reduced-motion` disables animation (fixes the P1 items from
  `docs/design-audit.md`).

## Screens (hash routes, so links share and Back works on any static host)

| Route | Screen |
|---|---|
| `#/` | **Timeline** (above) |
| `#/board` | **Board**: projects in lifecycle columns (Not started · In progress · At risk · Complete) with progress, open/overdue RAID, money awaiting approval and the gallery's next gate; portfolio KPIs; name/gallery/location filter |
| `#/project/<id>` | **Project workspace · Overview**: budget KPIs, progress, facts, link to the gallery gate, "Needs attention" (overdue/high RAID, expenses waiting) |
| `#/project/<id>/raid` | **RAID log**: type filter chips, open-first priority ordering, overdue flags |
| `#/project/<id>/budget` | **Budget & spend**: spent/awaiting/remaining meter, 4-step approval process (Submitted → Curator → Director → Posted), expense ledger with expandable line items |
| `#/gate/<id>` | **Gate review**: readiness, exit-criteria checklist (parsed from the criteria memo: `Item (pass, evidence) · Item (fail) · …`), committee briefing of the gallery's projects, recorded decision or the four possible outcomes |

All numbers come from pure functions in `src/workspace.js` (budget, approval pipeline, RAID
ordering, criteria parsing, board grouping), covered by `tests/workspace.test.js`.

## Editing

| Where | What you can do |
|---|---|
| App bar **New** | Create a project, gate, gallery or location (on a project page also a RAID item or expense request), prefilled from where you are |
| Timeline | Drag a bar to move it, drag its right edge to change the finish, drag a gate chip to move its date (keyboard: focus it, **Alt+←/→** a day, **Shift** a week, **Alt+[ / ]** the finish). Drawer: **Edit** (and **Delete** inside the form), **Add gallery/project/gate** |
| Board | Drag cards between status columns (**Alt+←/→** on a focused card); **+ Add project** per column |
| Project | Status picker and progress in the header, **Edit project**; RAID log: **New RAID item**, click an item to edit, inline priority/status; Budget: **New expense request** with line items, **Approve** (≤ $5,000 posts; above goes to the Director), **Director approve**, **Return**, **Resubmit**, **Edit** while submitted/returned |
| Gate | **Record decision** (Approve / Conditional go → Passed, Hold → stays In review, Recycle → Failed; recorded with today's date and your name), **Reopen for review**, exit criteria: mark Met / Pending / Not met, add or remove criteria, set readiness from criteria, **Edit gate** |

Forms validate before saving (required fields, 0–100 %, non-negative money, dates in order,
lengths from `schema/model.json`). Deleting asks first and says what the delete takes with it
(children cascade, as in Dataverse). Logic: `src/store.js` (ops, validation, undo, local adapter),
`src/forms.js` (form specs, parsing), `src/workspace.js` (decision/approval/criteria patches). Each screen moves focus to its
heading on navigation, has loading/error/not-found states, and reflows to one column on phones.

## Data shape (`data/portfolio.json`)

```json
{
  "locations": [{ "id", "name", "code", "color", "status", "start", "end", "progress" }],
  "galleries": [{ "id", "name", "locationId", "status", "start", "end", "baselineStart", "baselineEnd", "progress" }],
  "projects":  [{ "id", "name", "galleryId", "status", "start", "end", "baselineStart", "baselineEnd", "progress", "budget" }],
  "gates":     [{ "id", "name", "label", "galleryId", "due", "status", "readiness", "decision", "decisionDate", "decisionBy", "forum", "criteriaNote" }],
  "raidItems": [{ "id", "name", "projectId", "type", "priority", "status", "due", "details" }],
  "expenses":  [{ "id", "name", "projectId", "vendor", "budgetLine", "amount", "date", "status", "step", "justification" }],
  "expenseLines": [{ "id", "name", "expenseId", "amount" }]
}
```

Dates are `YYYY-MM-DD` (inclusive end dates). `status`/`decision` are the numeric choice values
from `schema/model.json` (100000000+); labels are mapped client-side in `src/choices.js`.
`scripts/from-seed.mjs` produces this file from `data/seed.json`, keeping the seed as the single
source of truth.

## Tests

```bash
cd app
npm test               # node --test, no install needed (Node 20+; 22.18+ also runs the parity test)
```

- `tests/timelineMath.test.js` — geometry assertions ported 1:1 from the PCF control's suite.
- `tests/parity.test.js` — proves `src/timelineMath.js` stays in lockstep with
  `pcf/GanttTimeline/timelineMath.ts` (skips on Node versions without type stripping).
- `tests/model.test.js` — row-building/collapse/range logic plus integrity checks on the real
  `data/portfolio.json` (referential integrity, counts, timeline range).
- `tests/view.test.js` — filters, CSV escaping, URL-state roundtrip, record patching.
- `tests/store.test.js` — ops (apply, cascade delete, undo, temp-id swap), validation, the local
  adapter's journal, form parsing, gate decision / expense approval / criteria patches.
- `tests/edit.smoke.test.js` — editing through the real renderer with a recording adapter: create
  via the form, inline edits, board moves, undo, rollback on a failed save, gate decision, approvals,
  keyboard rescheduling, delete with cascade, read-only sources show no controls.
- `tests/workspace.test.js` — routing, budget/approval maths, RAID ordering, criteria parsing,
  board grouping, and `src/choices.js` vs the `schema/model.json` choice contract.
- `tests/dom.smoke.test.js` — runs the actual renderer against a minimal DOM stub and asserts the
  rendered structure (rows, bars, gate chips, search/filter, exports, drawer + edit-via-API,
  collapse, zoom, error state).

## Layout

```
app/
  index.html               shell, loads src/app.js as a module
  styles.css               Fluent 2 tokens (ported from design/concept.html)
  src/timelineMath.js      timeline geometry (1:1 port of pcf/GanttTimeline/timelineMath.ts)
  src/choices.js           choice value -> label/color maps
  src/model.js             pure data -> rows/range/validation (unit-tested, no DOM)
  src/view.js              pure filters / CSV export / URL state / record patching
  src/app.js               shell, hash router, timeline renderer + interactions (zoom, filter, export, drawer, states)
  src/screens.js           Board, Project workspace and Gate review screens (DOM only)
  src/store.js             data layer: ops, validation, undo, local adapter (adapter contract)
  src/forms.js             create/edit forms and delete confirmation
  src/workspace.js         pure logic behind the screens + route parse/format
  data/portfolio.json      the data (generated from ../data/seed.json)
  scripts/from-seed.mjs    seed.json -> portfolio.json
  scripts/serve.mjs        zero-dep static server (read-only mode)
  scripts/static.mjs       shared static file handler (used by serve.mjs)
  scripts/verify-app.mjs   post-deployment checks against any base URL
  tests/                   node:test suites (no dependencies)
```

## Relationship to the rest of the repo

The Dataverse artifacts (`schema/`, `scripts/`, `pcf/`, `docs/`, `data/seed.json`) are **not
required** by this app and are left untouched. The app reuses their conventions: the same timeline
geometry as the PCF control (guarded by the parity test), the same choice values as
`schema/model.json`, and the same demo data as `data/seed.json`. If the Dataverse track later
ships, this app can be pointed at the Web API instead of the JSON file — the row model and
renderer stay the same.
