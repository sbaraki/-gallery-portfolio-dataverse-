# Gallery Portfolio · Gantt roadmap app (standalone)

A fresh, minimal, **Gantt-roadmap-only** app. Plain HTML/CSS/JS ES modules — **no build step, no
npm install, no Dataverse, no model-driven app, no PCF**. It renders the portfolio timeline
(locations → galleries → projects, with the gate lane) from a single JSON file.

## Run it (local dev)

Any static file server works. Zero-dependency options included:

```bash
cd app
npm run serve          # node scripts/serve.mjs -> http://localhost:8080/  (read-only)
npm run api            # node scripts/api.mjs    -> same URL + agent/edit API at /api/* (loopback only)
```

or with whatever you already have: `python3 -m http.server 8080`, `npx serve .`, etc.

## Verify a deployment

```bash
node scripts/verify-app.mjs http://localhost:8080    # or your deployed app URL
```

One PASS/FAIL line per check (assets, validated data file, agent API if enabled, traversal
blocked); exit code = number of failures, so it can gate a pipeline.

## Agent access (optional)

`npm run api` adds a small validated JSON API next to the static app — **loopback-only by
default** — so an agent (or you, from the dev box) can read and safely update the roadmap:
`GET /api/health`, `GET /api/schema`, `GET|PUT /api/portfolio` (validated, atomic, `.bak`
kept, 422 on invalid), `POST /api/validate`. In this mode the details drawer also gets an edit
form that saves through the API. Full contract and an example client call:
[`docs/agent-access.md`](../docs/agent-access.md).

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
  to the invoking control. In agent API mode the drawer also has an edit form (see above).
- **States**: loading, error (with the failing URL), and empty states.
- **Accessibility**: bars/chips/chevrons are real buttons with `aria-label`s, progress uses
  `role="progressbar"`, and `prefers-reduced-motion` disables animation (fixes the P1 items from
  `docs/design-audit.md`).

## Data shape (`data/portfolio.json`)

```json
{
  "locations": [{ "id", "name", "code", "color", "status", "start", "end", "progress" }],
  "galleries": [{ "id", "name", "locationId", "status", "start", "end", "baselineStart", "baselineEnd", "progress" }],
  "projects":  [{ "id", "name", "galleryId", "status", "start", "end", "baselineStart", "baselineEnd", "progress", "budget" }],
  "gates":     [{ "id", "name", "label", "galleryId", "due", "status", "readiness", "decision", "decisionDate", "decisionBy", "forum", "criteriaNote" }]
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
- `tests/api.test.js` — spawns the real `api.mjs` on 127.0.0.1 with a temp data file: health,
  schema, GET/PUT/validate, `.bak` + atomic write, 422-without-write, static serving, traversal,
  and the loopback-only guard.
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
  src/app.js               renderer + interactions (zoom, filter, export, drawer, edit, states)
  data/portfolio.json      the data (generated from ../data/seed.json)
  scripts/from-seed.mjs    seed.json -> portfolio.json
  scripts/serve.mjs        zero-dep static server (read-only mode)
  scripts/api.mjs          static + agent API (/api/*), loopback-only by default
  scripts/static.mjs       shared static file handler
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
