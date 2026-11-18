# Agent access to the standalone Gantt app

The standalone app (`app/`) is static by default, but can run in **agent API mode**, which adds a
small, validated JSON API next to the static files. It is **loopback-only by default** — an agent
running on the same machine (or a user on the dev box) can read and safely update the roadmap data
without touching Dataverse.

## Start it

```bash
cd app
npm run api          # node scripts/api.mjs -> http://localhost:8080/
```

`PORTFOLIO_FILE=/path/to/portfolio.json npm run api` points the API at a different data file
(used by the test suite). A non-loopback bind requires an explicit
`node scripts/api.mjs 8080 --host=0.0.0.0 --allow-remote` and prints a warning — only do that on
a trusted dev network.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | `{ ok, dataFile, counts }` — liveness + record counts |
| GET | `/api/schema` | data shape, choice value maps, and write rules — what an agent reads first |
| GET | `/api/portfolio` | current `data/portfolio.json` |
| PUT | `/api/portfolio` | **replace** the data file; payload is validated first, written atomically (`.tmp` → rename), previous file kept as `portfolio.json.bak`; `422 { ok:false, problems[] }` on invalid payloads, file untouched |
| POST | `/api/validate` | validate a payload without writing |

Everything else is served as static files from `app/`, so the UI and the API share one origin.

## Agent workflow (recommended order)

1. `GET /api/health` — confirm up and see counts.
2. `GET /api/schema` — learn the shape and the numeric choice values (values are the contract from `schema/model.json`).
3. `GET /api/portfolio` — read the current roadmap.
4. Modify, then `POST /api/validate` — dry-run the change.
5. `PUT /api/portfolio` — commit. On `200`, the UI (open in a browser on the same server) shows the change after **Refresh**; on `422`, fix the listed problems and retry.

Example (Node, no deps):

```js
const base = "http://localhost:8080";
const data = await (await fetch(base + "/api/portfolio")).json();
data.projects.find((p) => p.id === "prj-408-install").progress = 85;
const res = await fetch(base + "/api/portfolio", {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(data, null, 2)
});
console.log(res.status, await res.json()); // 200 { ok: true, counts: {...}, backup: "...bak" }
```

The same calls work from a Mistral workflow/agent: start `npm run api` on the dev box, then call
the endpoints over HTTP from the workflow's HTTP connector (loopback if the workflow runs on the
same machine). Never expose the port beyond the trusted network.

## In the UI

When the app is served by `api.mjs`, it detects `/api/health` and shows **agent API on** in the
header; the details drawer (click any bar or gate chip) gains an **edit form** that PUTs validated
changes through the same endpoint. With the plain static server (`npm run serve`) the app is
read-only and the drawer shows a hint instead.

## Safety properties

- Writes are **whole-document, validated, atomic** (temp file + rename), with a `.bak` of the previous version.
- Validation enforces unique ids and referential integrity (gallery→location, project/gate→gallery, gate due date) — the same `model.js` the UI and tests use.
- Loopback-only by default; non-loopback binds need an explicit flag and print a warning.
- Static path traversal outside `app/` is rejected (403/404).

## Tests

`cd app && npm test` → `tests/api.test.js` spawns the real server on `127.0.0.1` with a temp data
file and covers health, schema, GET/PUT/validate, the `.bak` behavior, 422-without-write, static
serving, traversal, and the loopback guard.
