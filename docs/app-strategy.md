# App strategy v3: the code app is the app (Gantt landing included)

Decision (DEV deploy session): **Power Apps code app, not a model-driven app.** The Dataverse track
(schema, seed, solution packaging) stays as the data backbone; the UI is a code app living in the
`dataverse-pmo` solution in DEV, with the Gantt timeline as its landing screen.

## The plan now

| Layer | What | Status |
|---|---|---|
| 1 · Dataverse schema + seed | 7 tables, 8 choices, 10 relationships, demo data — the data backbone | Deployed to DEV via the scripts (browser bridge transport), packaged into the `dataverse-pmo` solution |
| 2 · Code app (Power Apps, `pac code`) | Full React SPA associated with the `dataverse-pmo` solution; the Gantt timeline ported from `app/` is the landing screen, record-editing screens follow | Next: [code-app quickstart](code-app-quickstart.md) |
| 3 · PCF control (`pcf/GanttTimeline`) | React PCF control | **Shelved** — there is no model-driven shell to embed it in; the code app renders the timeline directly. Kept in the repo (parity tests still enforce `app/src/timelineMath.js` ↔ `pcf/.../timelineMath.ts`) in case a model-driven surface is ever needed |

## Why this shape

- A code app owns its whole shell — navigation, record forms, and the Gantt landing on one screen — and talks to Dataverse with the signed-in user's Entra identity. No generated-form chrome around the timeline.
- Everything the product needs (schema components, connection references, the app) lives in the `dataverse-pmo` solution, so ALM is one story: `pac solution export` → managed zip → PROD import. Other apps in the environment are untouched.
- The standalone `app/` (zero-dependency static Gantt) remains the no-Dataverse demo and the source of the UI modules to port; its pure logic (`model.js`, `view.js`, `timelineMath.js`) carries over with its tests.

## Consequences for the build

1. `pac code push -s dataversepmo` associates the code app with the solution — that is the app's packaging step (see the quickstart).
2. Licensing: code apps use the Dataverse connector, which is **premium** — end users need Power Apps per-app or per-user plans. The DEV developer plan covers building and solo testing.
3. The model-driven quickstart is removed; [code-app-quickstart.md](code-app-quickstart.md) replaces it. The PCF stays shelved, not deleted.
4. Flows ([flows-spec.md](flows-spec.md)) still go into the same solution; connection references travel with ALM exports.

## Decision gates

- **Schema holds**: column/label feedback from the DEV test round lands in `schema/model.json` and redeploys in minutes; the code app reads columns by name, so adding columns is additive.
- **Choice values freeze**: the app and all flows map integers (100000000+) to labels client-side; labels may change freely, values may not.
- **Model-driven app trigger**: only if a governed forms surface is needed alongside the code app (e.g. back-office record admin) — then add a small model-driven app to the same solution; do not migrate the Gantt into it.
