// node -r ./tools/browser-bridge/preload.cjs <script>: sends the script's fetch calls to the environment through
// the bridge (server.cjs) instead of the network; everything else goes out as usual. The tab signs the requests
// with its own session, so the Authorization header is dropped. Set GP_BRIDGE_TOKEN to the token printed when the
// bridge server started.
//
// SECURITY: preload.cjs must know the bridge token for this run. Set GP_BRIDGE_TOKEN to the token printed when the
// bridge server started. If the token is missing, preload.cjs refuses to start so it cannot be used to bypass the guard.
'use strict';
const { viaBridge } = require('./client.cjs');
const { ENV: ORIGIN } = require('./env.cjs');

const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith(ORIGIN)) return realFetch(input, init);
  const headers = {};
  for (const [k, v] of Object.entries(init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init.headers || {})) if (k.toLowerCase() !== 'authorization') headers[k] = v;
  let body = null;
  let bodyB64 = false;
  if (init.body != null) {
    if (typeof init.body === 'string') body = init.body;
    else { body = Buffer.from(init.body).toString('base64'); bodyB64 = true; }
  }
  const r = await viaBridge({ method: init.method || 'GET', url, headers, body, bodyB64 });
  if (r.error) throw new Error(`browser bridge: ${r.error}`);
  return new Response(r.status === 204 || r.status === 304 ? null : Buffer.from(r.body, 'base64'), { status: r.status, headers: r.headers });
};
