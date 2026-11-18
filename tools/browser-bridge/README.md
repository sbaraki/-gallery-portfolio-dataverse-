# Browser bridge — reach Dataverse through a signed-in browser tab

Adapted from the `exhibition-pmo` repo's `tools/browser-bridge`. Use it when the Dataverse CLI is blocked
(e.g. conditional access refusing CLI/`az` logins): the repo's scripts then send their Web API requests to a
local bridge server, and a browser tab that is signed in to the environment executes them **same-origin with
the tab's own session**.

```
scripts (ps1 / node -r preload)  --fetch-->  127.0.0.1:8787 (server.cjs)  --queue-->  signed-in tab (tab.js)
                                                                        <--response--  same tab, same-origin fetch
```

## Run it

1. Start the bridge (loopback only):

   ```bash
   node tools/browser-bridge/server.cjs        # prints: bridge on http://127.0.0.1:8787 for <env>; token: <hex>
   ```

   It refuses to start against PROD unless `GP_ALLOW_PRODUCTION=1` is also set (read-only inspection only).

2. In a browser signed in to the target environment, open a tab **on the environment origin itself** —
   `https://ts-htg-project-dev.crm3.dynamics.com/` for DEV (NOT `make.powerapps.com`; the tab only proxies
   same-origin `/api/data/` URLs) — and inject `tab.js` there, e.g. with browser-mcp's evaluate:

   ```js
   window.__gpBridgeToken = '<token from step 1>';
   fetch('http://127.0.0.1:8787/tab.js').then(r => r.text()).then(t => eval(t));
   ```

   or paste the contents of `tab.js` into DevTools console and answer the token prompt.
   It answers `bridge running`; stop later with `window.__gpBridgeStop = true`.

3. In the shell that runs the repo scripts, export the token (and optionally `GP_ENV=dev`):

   ```bash
   export GP_BRIDGE_TOKEN='<token from step 1>'
   export GP_ENV=dev
   ```

   With `GP_BRIDGE_TOKEN` set, `scripts/api.ps1` (`Invoke-Api`) routes every Web API call through the bridge,
   so `deploy-schema.ps1`, `seed-data.ps1`, `verify-env.ps1`, `reset-schema.ps1` and `ensure-solution.ps1` work
   without `dataverse auth`. Node scripts can also use `node -r tools/browser-bridge/preload.cjs <script>`.

4. Smoke test:

   ```bash
   node tools/browser-bridge/api.cjs GET /api/data/v9.2/WhoAmI
   curl -s -H "x-gp-bridge-token: $GP_BRIDGE_TOKEN" http://127.0.0.1:8787/status
   ```

## Files

| File | Role |
|---|---|
| `env.cjs` | Environment origin resolution (`GP_ENV` = dev\|prod\|<url>, default dev) |
| `server.cjs` | Loopback bridge server: queues requests, hands them to tabs, returns responses. Token + host + origin checked on every call; only `<origin>/api/data/` URLs are proxied |
| `client.cjs` | Shared `viaBridge()` used by `preload.cjs` and `api.cjs`; refuses to run without `GP_BRIDGE_TOKEN` |
| `preload.cjs` | `node -r` preload: redirects a script's `fetch` calls to the environment origin through the bridge (drops `Authorization`; the tab signs) |
| `api.cjs` | CLI for a single request; prints `{status, headers, body}` — the transport behind `Invoke-Api` in `scripts/api.ps1` |
| `tab.js` | Runs in the signed-in tab: long-polls `/next`, executes each request same-origin with `credentials: 'include'`, posts the response back. Only same-origin `/api/data/` URLs are allowed |

## Security notes

- The bridge listens on 127.0.0.1 only; a fresh random token is generated per run (or set `GP_BRIDGE_TOKEN`)
  and is required on every endpoint (the static `/tab.js` route excepted — it contains no secret).
- The tab is a privileged proxy: it only fetches same-origin `/api/data/` URLs, so a compromised bridge
  cannot make the tab call arbitrary sites, and the server likewise only queues `<origin>/api/data/` URLs.
- Wrong `Host`, `Origin`, or token → 403. Tokens are never written into served files or committed.
- Never commit tokens, and never point the bridge at PROD for writes (`GP_ALLOW_PRODUCTION` is for read-only
  inspection; mutating scripts still refuse PROD via `scripts/env.ps1`).
