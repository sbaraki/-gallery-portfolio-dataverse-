// Run in a tab signed in to the environment origin (DevTools console, or injected via browser-mcp): takes the
// bridge's requests, runs each same-origin with the tab's session, posts the response back.
// Stop: window.__gpBridgeStop = true.
//
// The tab must be on the environment origin itself (e.g. https://ts-htg-project-dev.crm3.dynamics.com/),
// NOT on make.powerapps.com — the tab only proxies same-origin /api/data/ URLs.
//
// The bridge token is read from window.__gpBridgeToken, else prompted for. Set it before evaluating this script:
//   window.__gpBridgeToken = '<token printed when the bridge server started>';
//
// SECURITY: this tab is a privileged proxy. It only fetches same-origin /api/data/ URLs (so a compromised
// bridge server cannot make the tab POST to arbitrary sites), and it requires the bridge token for this run.
(async () => {
  const BRIDGE = 'http://127.0.0.1:' + (window.__gpBridgePort || 8787);
  if (window.__gpBridge) return 'already running';
  const TOKEN = window.__gpBridgeToken || prompt('GP bridge token (printed when the bridge started):');
  if (!TOKEN) return 'token required';
  window.__gpBridge = true;
  window.__gpBridgeStop = false;
  window.__gpBridgeCount = 0;
  const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

  function isSameOriginDataApi(url) {
    try {
      const u = new URL(url, location.href);
      return u.origin === location.origin && u.pathname.startsWith('/api/data/');
    } catch {
      return false;
    }
  }

  const one = async (r) => {
    let out;
    try {
      if (!isSameOriginDataApi(r.url)) throw new Error('refused: tab only proxies same-origin /api/data/ URLs');
      const res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body == null ? undefined : r.bodyB64 ? unb64(r.body) : r.body, credentials: 'include' });
      const headers = {};
      res.headers.forEach((v, k) => (headers[k] = v));
      out = { status: res.status, headers, body: b64(await res.arrayBuffer()) };
    } catch (e) {
      out = { error: String(e) };
    }
    await fetch(`${BRIDGE}/res/${r.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gp-bridge-token': TOKEN }, body: JSON.stringify(out) });
    window.__gpBridgeCount++;
  };

  (async () => {
    while (!window.__gpBridgeStop) {
      try {
        const n = await fetch(`${BRIDGE}/next`, { headers: { 'x-gp-bridge-token': TOKEN } });
        if (n.status === 200) {
          let r;
          try { r = await n.json(); } catch { continue; }
          one(r);
        }
      } catch (e) {
        await new Promise((ok) => setTimeout(ok, 2000));
      }
    }
    window.__gpBridge = false;
  })();
  return 'bridge running';
})();
