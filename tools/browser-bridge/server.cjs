// node tools/browser-bridge/server.cjs: lets the repo's scripts reach Dataverse through a signed-in browser
// tab, for when the Dataverse CLI is blocked (e.g. conditional access refusing CLI logins). The scripts'
// requests (preload.cjs / api.cjs) queue here; the tab (tab.js, injected into a tab on the environment
// origin) takes each one, runs it same-origin with the tab's own sign-in, and posts the response back.
// Listens on 127.0.0.1 only. Adapted from the exhibition-pmo repo's tools/browser-bridge.
//
// SECURITY: a token is generated on every run (or taken from GP_BRIDGE_TOKEN) and printed to stdout.
// api.cjs/preload.cjs and tab.js must send it (x-gp-bridge-token header / Authorization: Bearer). Requests
// with the wrong Host, Origin or token are rejected, and only <ORIGIN>/api/data/ URLs are proxied, so a
// malicious page (DNS rebinding) or another local process cannot drive writes through an open bridge.
// PROD is refused unless GP_ALLOW_PRODUCTION=1 is set alongside GP_ENV=prod.
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.GP_BRIDGE_PORT || 8787);
const ORIGIN = require('./env.cjs').ENV;
const isProd = require('./env.cjs').isProd;
const TOKEN = process.env.GP_BRIDGE_TOKEN || crypto.randomBytes(32).toString('hex');
const DATA_PREFIX = ORIGIN + '/api/data/';
const EXPECTED_HOSTS = new Set(['127.0.0.1:' + PORT, 'localhost:' + PORT, '[::1]:' + PORT]);

if (isProd() && process.env.GP_ALLOW_PRODUCTION !== '1') {
  console.error(`Refusing to start the bridge against PROD (${ORIGIN}). PROD is managed; reviewed solution imports only. Set GP_ALLOW_PRODUCTION=1 only for read-only inspection.`);
  process.exit(1);
}

const queue = []; // requests no tab has taken yet
const waiting = new Map(); // id -> the script's pending response
const tabs = []; // tabs long-polling for work
let next = 1;
let served = 0;

const cors = { 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'content-type, x-gp-bridge-token, authorization', 'Access-Control-Allow-Private-Network': 'true' };
const read = (req) => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c).toString('utf8'))); });
const send = (res, status, body) => { res.writeHead(status, { ...cors, 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
const json = async (req) => { const raw = await read(req); try { return JSON.parse(raw); } catch { throw new Error('bad JSON'); } };

function getToken(req) {
  const h = req.headers['x-gp-bridge-token'];
  if (h) return h;
  const auth = req.headers.authorization || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1] : '';
}

function isAllowed(req) {
  const host = (req.headers.host || '').toLowerCase();
  if (!EXPECTED_HOSTS.has(host)) return false;
  const origin = req.headers.origin;
  if (origin && origin !== ORIGIN) return false;
  return getToken(req) === TOKEN;
}

function reject(res, status, message) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: message }));
}

function dispatch() {
  while (queue.length && tabs.length) send(tabs.shift(), 200, queue.shift());
}

http
  .createServer(async (req, res) => {
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
    const url = new URL(req.url, 'http://x');

    // Static tab script, no token needed (it contains no secret; the token is entered in the tab itself).
    if (req.method === 'GET' && url.pathname === '/tab.js') {
      res.writeHead(200, { ...cors, 'content-type': 'application/javascript' });
      return res.end(fs.readFileSync(path.join(__dirname, 'tab.js'), 'utf8'));
    }

    if (!isAllowed(req)) return reject(res, 403, 'bridge: bad host, origin or token');

    if (req.method === 'POST' && url.pathname === '/req') {
      // From a script: hold its response until a tab answers.
      let r;
      try { r = await json(req); } catch { return reject(res, 400, 'bad JSON'); }
      if (!r.url || !r.url.startsWith(DATA_PREFIX)) return reject(res, 400, 'url must start with ' + DATA_PREFIX);
      r.id = next++;
      waiting.set(r.id, res);
      queue.push(r);
      res.setTimeout(0);
      dispatch();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/next') {
      // From the tab: the next request, or 204 after 25 s so the tab asks again.
      if (queue.length) return send(res, 200, queue.shift());
      tabs.push(res);
      const t = setTimeout(() => { const i = tabs.indexOf(res); if (i >= 0) { tabs.splice(i, 1); send(res, 204); } }, 25000);
      res.on('close', () => { clearTimeout(t); const i = tabs.indexOf(res); if (i >= 0) tabs.splice(i, 1); });
      return;
    }
    if (req.method === 'POST' && url.pathname.startsWith('/res/')) {
      // From the tab: the response to request id.
      const id = Number(url.pathname.slice(5));
      const body = await read(req);
      const out = waiting.get(id);
      waiting.delete(id);
      if (out) { out.writeHead(200, { 'content-type': 'application/json' }); out.end(body); served++; }
      if (process.env.GP_BRIDGE_LOG) {
        try { const r = JSON.parse(body); console.log(`${id} -> ${r.status}`); } catch {}
      }
      return send(res, 204);
    }
    if (url.pathname === '/status') return send(res, 200, { tabs: tabs.length, queued: queue.length, waiting: waiting.size, served, origin: ORIGIN });
    send(res, 404);
  })
  .listen(PORT, '127.0.0.1', () => console.log(`bridge on http://127.0.0.1:${PORT} for ${ORIGIN}; token: ${TOKEN}`));
