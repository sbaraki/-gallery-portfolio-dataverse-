/* Integration tests for scripts/api.mjs: spawns the real server on 127.0.0.1 with a temp
 * data file and exercises the agent API end to end (health, schema, GET/PUT/validate, backup,
 * static serving, traversal, and the loopback-only guard). */

import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, readFileSync, existsSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const apiScript = join(here, "..", "scripts", "api.mjs");
const seedData = join(here, "..", "data", "portfolio.json");
const port = 8900 + (process.pid % 200);
const base = "http://127.0.0.1:" + port;

const tmp = mkdtempSync(join(tmpdir(), "gantt-api-"));
const dataFile = join(tmp, "portfolio.json");
copyFileSync(seedData, dataFile);

let child;
let stdout = "";

async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(base + "/api/health");
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("api server did not start. output: " + stdout);
}

test.before(async () => {
  child = spawn(process.execPath, [apiScript, String(port)], {
    env: { ...process.env, PORTFOLIO_FILE: dataFile },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", (d) => { stdout += d; });
  child.stderr.on("data", (d) => { stdout += d; });
  await waitUp();
});

test.after(() => { if (child) child.kill("SIGKILL"); });

test("GET /api/health reports counts", async () => {
  const r = await fetch(base + "/api/health");
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.deepEqual(j.counts, { locations: 3, galleries: 6, projects: 7, gates: 6 });
});

test("GET /api/schema describes shape, choices and rules", async () => {
  const j = await (await fetch(base + "/api/schema")).json();
  assert.ok(j.shape.locations && j.shape.gates);
  assert.equal(j.choices.recordStatus["100000002"].label, "At risk");
  assert.ok(j.rules.length >= 3);
});

test("GET /api/portfolio serves the data file", async () => {
  const r = await fetch(base + "/api/portfolio");
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.locations.length, 3);
});

test("POST /api/validate accepts the current payload", async () => {
  const payload = readFileSync(dataFile, "utf8");
  const r = await fetch(base + "/api/validate", { method: "POST", body: payload });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ok, true);
});

test("POST /api/validate rejects dangling references with 422", async () => {
  const bad = JSON.parse(readFileSync(dataFile, "utf8"));
  bad.galleries[0].locationId = "loc-nope";
  const r = await fetch(base + "/api/validate", { method: "POST", body: JSON.stringify(bad) });
  assert.equal(r.status, 422);
  const j = await r.json();
  assert.equal(j.ok, false);
  assert.match(j.problems[0], /unknown location loc-nope/);
});

test("PUT /api/portfolio validates, writes atomically and keeps a .bak", async () => {
  const payload = JSON.parse(readFileSync(dataFile, "utf8"));
  payload.projects.find((p) => p.id === "prj-408-install").progress = 81;
  const r = await fetch(base + "/api/portfolio", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  const onDisk = JSON.parse(readFileSync(dataFile, "utf8"));
  assert.equal(onDisk.projects.find((p) => p.id === "prj-408-install").progress, 81);
  assert.ok(existsSync(dataFile + ".bak"), "backup written");
  assert.equal(JSON.parse(readFileSync(dataFile + ".bak", "utf8")).projects
    .find((p) => p.id === "prj-408-install").progress, 78, "backup holds the previous version");
  assert.ok(!existsSync(dataFile + ".tmp"), "temp file renamed away");
});

test("PUT /api/portfolio with invalid payload returns 422 and leaves the file unchanged", async () => {
  const before = readFileSync(dataFile, "utf8");
  const bad = JSON.parse(before);
  bad.gates[0].galleryId = "gal-nope";
  const r = await fetch(base + "/api/portfolio", { method: "PUT", body: JSON.stringify(bad) });
  assert.equal(r.status, 422);
  assert.equal(readFileSync(dataFile, "utf8"), before, "file untouched");
});

test("static app is served alongside the API; traversal and unknown API routes are rejected", async () => {
  const idx = await fetch(base + "/");
  assert.equal(idx.status, 200);
  assert.match(await idx.text(), /src\/app\.js/);
  const js = await fetch(base + "/src/app.js");
  assert.equal(js.status, 200);
  assert.equal((await fetch(base + "/%2e%2e/%2e%2e/etc/passwd")).status, 404);
  const nope = await fetch(base + "/api/nope");
  assert.equal(nope.status, 404);
  assert.equal((await nope.json()).ok, false);
});

test("loopback-only guard: non-loopback host without --allow-remote is refused", async () => {
  const c = spawn(process.execPath, [apiScript, String(port + 1), "--host=0.0.0.0"], {
    env: { ...process.env, PORTFOLIO_FILE: dataFile },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let out = "";
  c.stdout.on("data", (d) => { out += d; });
  c.stderr.on("data", (d) => { out += d; });
  const code = await new Promise((resolve) => c.on("exit", resolve));
  assert.equal(code, 1);
  assert.match(out, /loopback-only/);
});
