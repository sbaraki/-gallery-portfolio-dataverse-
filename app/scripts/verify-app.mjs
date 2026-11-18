/* Post-deployment checks for the standalone Gantt app. Run against any base URL:
 *
 *   node scripts/verify-app.mjs http://localhost:8080
 *   node scripts/verify-app.mjs https://your-dev-host.example.com/app
 *
 * Prints PASS/FAIL per check and exits with the number of failures, so it can gate a
 * deploy pipeline. Checks the static assets, the data file (validated with the app's own
 * model.js), and — when served by `npm run api` — the agent API. */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeData, validateData } from "../src/model.js";

const base = (process.argv[2] || process.env.APP_URL || "http://localhost:8080").replace(/\/$/, "");
const here = dirname(fileURLToPath(import.meta.url));

let failures = 0;
let skips = 0;
async function check(name, fn, opts = {}) {
  try {
    const detail = await fn();
    console.log("PASS  " + name + (detail ? "  (" + detail + ")" : ""));
  } catch (e) {
    const msg = String(e && e.message ? e.message : e).split("\n")[0];
    if (opts.optional && /not enabled|not available|skipped/i.test(msg)) {
      skips++;
      console.log("SKIP  " + name + "  — " + msg);
      return;
    }
    failures++;
    console.log("FAIL  " + name + "  — " + msg);
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function get(path) {
  const r = await fetch(base + path);
  return { status: r.status, headers: r.headers, text: await r.text() };
}

await check("GET / serves index.html with app module", async () => {
  const r = await get("/");
  assert(r.status === 200, "HTTP " + r.status);
  assert(r.text.includes('src="src/app.js"'), "missing app module script");
  assert(r.text.includes('href="styles.css"'), "missing stylesheet");
});

for (const f of ["styles.css", "src/app.js", "src/model.js", "src/view.js", "src/timelineMath.js", "src/choices.js"]) {
  await check("GET /" + f, async () => {
    const r = await get("/" + f);
    assert(r.status === 200, "HTTP " + r.status);
    assert((r.headers.get("content-type") || "").length > 0, "no content-type");
  });
}

let portfolio = null;
await check("GET /data/portfolio.json is valid portfolio data", async () => {
  const r = await get("/data/portfolio.json");
  assert(r.status === 200, "HTTP " + r.status);
  portfolio = validateData(normalizeData(JSON.parse(r.text)));
  const c = [portfolio.locations, portfolio.galleries, portfolio.projects, portfolio.gates].map((a) => a.length);
  return c.join("/") + " locations/galleries/projects/gates";
});

await check("GET /api/health (agent API mode, optional)", async () => {
  const r = await get("/api/health");
  if (r.status !== 200) throw new Error("agent API not enabled (serve with `npm run api`); HTTP " + r.status);
  const j = JSON.parse(r.text);
  assert(j.ok === true, "health.ok false");
  return "counts " + JSON.stringify(j.counts);
}, { optional: true });

if (portfolio) {
  await check("POST /api/validate accepts the served payload (agent API mode, optional)", async () => {
    const r = await fetch(base + "/api/validate", { method: "POST", body: JSON.stringify(portfolio) });
    if (r.status === 404) throw new Error("agent API not enabled; skipped");
    const j = await r.json();
    assert(r.status === 200 && j.ok === true, "HTTP " + r.status + " " + JSON.stringify(j.problems ?? []));
  }, { optional: true });
}

await check("path traversal is blocked", async () => {
  const r = await get("/%2e%2e/%2e%2e/etc/passwd");
  assert(r.status === 403 || r.status === 404, "expected 403/404, got " + r.status);
});

console.log("");
console.log(failures === 0
  ? "ALL CHECKS PASS against " + base + (skips ? "  (" + skips + " optional skipped)" : "")
  : failures + " CHECK(S) FAILED against " + base);
process.exit(failures ? 1 : 0);
