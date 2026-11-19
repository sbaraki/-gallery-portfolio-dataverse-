#!/usr/bin/env node
// One Web API request through the browser bridge. Used by scripts/api.ps1 (Invoke-Api) when GP_BRIDGE_TOKEN is
// set, so the PowerShell deploy/seed/verify scripts work without the Dataverse CLI.
//
//   node tools/browser-bridge/api.cjs <METHOD> <path-or-url> [--body-file <file>] [--header "Name: value"]...
//
// Relative paths (/api/data/...) resolve against the environment origin from env.cjs (GP_ENV, default dev).
// Prints one JSON envelope {"status":int,"headers":{...},"body":"..."} on stdout. Exit 0 even for HTTP error
// statuses (the caller inspects .status); exit 1 only on bridge/transport errors (message on stderr).
'use strict';
const fs = require('fs');
const { viaBridge } = require('./client.cjs');
const { ENV } = require('./env.cjs');

async function main() {
  const method = (process.argv[2] || 'GET').toUpperCase();
  let url = process.argv[3];
  if (!url) {
    console.error('usage: api.cjs <METHOD> <path-or-url> [--body-file <file>] [--header "Name: value"]...');
    process.exit(2);
  }
  if (url.startsWith('/')) url = ENV + url;
  const headers = { accept: 'application/json' };
  let bodyFile = null;
  for (let i = 4; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === '--body-file') bodyFile = process.argv[++i];
    else if (a === '--header') {
      const h = process.argv[++i];
      const idx = h.indexOf(':');
      if (idx <= 0) { console.error(`bad --header (want "Name: value"): ${h}`); process.exit(2); }
      const name = h.slice(0, idx).trim();
      const existing = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
      if (existing) delete headers[existing];
      headers[name] = h.slice(idx + 1).trim();
    } else { console.error(`unknown argument: ${a}`); process.exit(2); }
  }
  let body = null;
  if (bodyFile) {
    if (!headers['content-type']) headers['content-type'] = 'application/json';
    body = fs.readFileSync(bodyFile, 'utf8');
  }
  const r = await viaBridge({ method, url, headers, body, bodyB64: false });
  if (r.error) { console.error('browser bridge: ' + r.error); process.exit(1); }
  process.stdout.write(JSON.stringify({ status: r.status, headers: r.headers || {}, body: Buffer.from(r.body || '', 'base64').toString('utf8') }));
}

main().catch((e) => { console.error(String(e && e.message ? e.message : e)); process.exit(1); });
