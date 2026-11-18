/* Optional agent API mode for the Gantt app. Serves the static app AND a small JSON API:
 *
 *   GET  /api/health      -> { ok, dataFile, counts }
 *   GET  /api/schema      -> data shape + choice maps (what an agent needs to read/write safely)
 *   GET  /api/portfolio   -> current data/portfolio.json
 *   PUT  /api/portfolio   -> validate, then atomically replace portfolio.json (backup kept as .bak)
 *   POST /api/validate    -> validate a payload without writing: { ok, problems }
 *
 * Run: node scripts/api.mjs [port]     (from app/)   — or: npm run api
 * PORTFOLIO_FILE env overrides the data file (used by tests).
 *
 * Safety: binds 127.0.0.1 (loopback) by default. A non-loopback --host requires the
 * explicit --allow-remote flag and prints a warning; agent access is meant to be local.
 */

import { createServer } from "node:http";
import { copyFile, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStaticHandler } from "./static.mjs";
import { normalizeData, validateData } from "../src/model.js";
import { GATE_DECISION, GATE_STATUS, RECORD_STATUS } from "../src/choices.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const args = process.argv.slice(2);
const port = Number(args.find((a) => /^\d+$/.test(a)) || process.env.PORT || 8080);
const hostArg = args.find((a) => a.startsWith("--host="));
const host = hostArg ? hostArg.slice("--host=".length) : "127.0.0.1";
const allowRemote = args.includes("--allow-remote");
const dataFile = process.env.PORTFOLIO_FILE || join(root, "data", "portfolio.json");

if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
  if (!allowRemote) {
    console.error("Refusing to bind " + host + ": agent API is loopback-only by default.");
    console.error("Pass --allow-remote (and --host=" + host + ") only inside a trusted network.");
    process.exit(1);
  }
  console.warn("WARNING: agent API listening on " + host + " — reachable by other machines. Keep this on a trusted dev network.");
}

const SCHEMA = {
  description: "Gallery portfolio roadmap data. Dates YYYY-MM-DD, end dates inclusive. status/decision are numeric choice values (labels mapped client-side).",
  shape: {
    locations: [{ id: "string (unique)", name: "string", code: "string?", color: "#RRGGBB?", status: "recordStatus?", start: "date?", end: "date?", progress: "0-100?" }],
    galleries: [{ id: "string (unique)", name: "string", locationId: "locations.id", status: "recordStatus?", start: "date?", end: "date?", baselineStart: "date?", baselineEnd: "date?", progress: "0-100?" }],
    projects: [{ id: "string (unique)", name: "string", galleryId: "galleries.id", status: "recordStatus?", start: "date?", end: "date?", baselineStart: "date?", baselineEnd: "date?", progress: "0-100?", budget: "number?" }],
    gates: [{ id: "string (unique)", name: "string", label: "e.g. G1", galleryId: "galleries.id", due: "date", status: "gateStatus?", readiness: "0-100?", decision: "gateDecision?", decisionDate: "date?", decisionBy: "string?", forum: "string?", criteriaNote: "string?" }]
  },
  choices: { recordStatus: RECORD_STATUS, gateStatus: GATE_STATUS, gateDecision: GATE_DECISION },
  rules: [
    "ids are unique across all four collections",
    "galleries.locationId must exist in locations; projects.galleryId and gates.galleryId must exist in galleries",
    "gates.due is required",
    "PUT replaces the whole document atomically and is validated first; the previous file is kept as portfolio.json.bak"
  ]
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

function validatePayload(raw) {
  try {
    const parsed = JSON.parse(raw);
    const data = validateData(normalizeData(parsed));
    return { ok: true, problems: [], counts: countAll(data) };
  } catch (e) {
    return { ok: false, problems: [String(e && e.message ? e.message : e)], counts: null };
  }
}

function countAll(data) {
  return {
    locations: data.locations.length,
    galleries: data.galleries.length,
    projects: data.projects.length,
    gates: data.gates.length
  };
}

async function handleApi(req, res, pathname) {
  if (pathname === "/api/health" && req.method === "GET") {
    let counts = null;
    try { counts = countAll(validateData(normalizeData(JSON.parse(await readFile(dataFile, "utf8"))))); } catch { /* data file missing/invalid */ }
    sendJson(res, 200, { ok: true, mode: "agent-api", dataFile, counts });
    return true;
  }
  if (pathname === "/api/schema" && req.method === "GET") {
    sendJson(res, 200, SCHEMA);
    return true;
  }
  if (pathname === "/api/portfolio" && req.method === "GET") {
    try {
      const raw = await readFile(dataFile, "utf8");
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(raw);
    } catch {
      sendJson(res, 404, { ok: false, error: "portfolio file not found: " + dataFile });
    }
    return true;
  }
  if (pathname === "/api/validate" && req.method === "POST") {
    const v = validatePayload(await readBody(req));
    sendJson(res, v.ok ? 200 : 422, v);
    return true;
  }
  if (pathname === "/api/portfolio" && req.method === "PUT") {
    const raw = await readBody(req);
    const v = validatePayload(raw);
    if (!v.ok) { sendJson(res, 422, v); return true; }
    const tmp = dataFile + ".tmp";
    await writeFile(tmp, JSON.stringify(JSON.parse(raw), null, 2) + "\n");
    try { await copyFile(dataFile, dataFile + ".bak"); } catch { /* first write: no previous file */ }
    await rename(tmp, dataFile);
    sendJson(res, 200, { ok: true, counts: v.counts, backup: dataFile + ".bak" });
    return true;
  }
  if (pathname.startsWith("/api/")) {
    sendJson(res, 404, { ok: false, error: "unknown API route: " + req.method + " " + pathname });
    return true;
  }
  return false;
}

createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (await handleApi(req, res, pathname)) return;
  await createStaticHandler(root)(req, res, pathname);
}).listen(port, host, () => {
  console.log("Agent API + app at http://" + host + ":" + port + "/  (Ctrl+C to stop)");
  console.log("API: GET /api/health · GET /api/schema · GET|PUT /api/portfolio · POST /api/validate");
  console.log("Data file: " + dataFile);
});
