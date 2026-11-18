// Shared bridge client: sends one request to the local bridge server (server.cjs), which queues it until a
// signed-in tab (tab.js) executes it same-origin and posts the response back.
//
// SECURITY: the bridge token for this run must be set (GP_BRIDGE_TOKEN). It is printed when the server starts;
// without it this module refuses to run, so it cannot be used to bypass the bridge's guard.
'use strict';
const http = require('http');

const PORT = Number(process.env.GP_BRIDGE_PORT || 8787);
const TOKEN = process.env.GP_BRIDGE_TOKEN;

if (!TOKEN) {
  console.error('GP_BRIDGE_TOKEN is not set. Start the bridge (node tools/browser-bridge/server.cjs) and set GP_BRIDGE_TOKEN to the printed token.');
  process.exit(1);
}

function viaBridge(payload) {
  return new Promise((ok, fail) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/req', method: 'POST', agent: false, headers: { 'content-type': 'application/json', 'x-gp-bridge-token': TOKEN } }, (res) => {
      const c = [];
      res.on('data', (d) => c.push(d));
      res.on('end', () => {
        const raw = Buffer.concat(c).toString('utf8');
        try { ok(JSON.parse(raw)); } catch (e) { fail(new Error(`bridge returned non-JSON: ${raw.slice(0, 200)}`)); }
      });
    });
    req.on('error', (e) => fail(new Error(`browser bridge not running on 127.0.0.1:${PORT} (node tools/browser-bridge/server.cjs): ${e.message}`)));
    req.setTimeout(0);
    req.end(JSON.stringify(payload));
  });
}

module.exports = { viaBridge, PORT, TOKEN };
