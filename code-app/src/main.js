/* Code app entry point. Picks the data adapter, then boots the shared app (src/app.js, copied
 * from ../app at build time) with it:
 *   - inside the Power Apps host (the app runs in the player's iframe): live Dataverse, read and
 *     written through the SDK (native Dataverse, as the signed-in user, so security roles apply);
 *   - opened directly (npm run serve, no host): the bundled sample data with edits kept in this
 *     browser, clearly badged.
 * Override with ?source=dataverse or ?source=sample. */

import { createApp } from "./app.js";
import { DATA_SOURCES_INFO, createDataverseAdapter, withTimeout } from "./dataverse.js";

const HOST_TIMEOUT_MS = 10000;

function pickSource() {
  const forced = new URLSearchParams(location.search).get("source");
  if (forced === "sample" || forced === "dataverse") return forced;
  let framed = true;
  try { framed = window.self !== window.top; } catch { framed = true; }
  return framed ? "dataverse" : "sample";
}

function dataverseSource() {
  let sdk; // lazy: the SDK posts to window.parent on first use
  async function host() {
    if (!sdk) {
      const [app, data] = await Promise.all([
        import("../vendor/power-apps/app/index.js"),
        import("../vendor/power-apps/data/index.js")
      ]);
      sdk = { getContext: app.getContext, client: data.getClient(DATA_SOURCES_INFO) };
    }
    return sdk;
  }
  // The client is only usable once the host answers; the adapter awaits this before every call.
  let hostReady;
  const ensureHost = () => (hostReady ??= host().then((s) =>
    withTimeout(s.getContext(), HOST_TIMEOUT_MS, "Connecting to the Power Apps host").then(() => s)
  ).catch((e) => {
    hostReady = undefined;
    throw Object.assign(new Error(e.message), {
      hint: "this page isn't running inside Power Apps. Open Gallery Portfolio from make.powerapps.com (Apps), or add ?source=sample for the offline demo."
    });
  }));
  // Proxy client: resolves the real SDK client lazily so the adapter can be created synchronously.
  const client = {};
  for (const m of ["retrieveMultipleRecordsAsync", "createRecordAsync", "updateRecordAsync", "deleteRecordAsync"]) {
    client[m] = async (...args) => (await ensureHost()).client[m](...args);
  }
  return {
    adapter: createDataverseAdapter(client, { before: ensureHost }),
    source: {
      badge: { label: "Live · Dataverse", kind: "live", title: "Reading and saving muse_ tables in this environment's Dataverse" },
      errorHint: "check that your security role can open the app's Dataverse tables (muse_locations, muse_galleries, muse_projects, muse_gates, muse_raiditems, muse_expenses, muse_expenselines) and press Try again.",
      emptyHint: "No active locations yet. Create a location to start the portfolio."
    },
    async context() {
      const s = await ensureHost();
      return withTimeout(s.getContext(), HOST_TIMEOUT_MS, "Connecting to the Power Apps host");
    }
  };
}

function sampleSource() {
  return {
    adapter: undefined, // app.js default: sample data/portfolio.json + edits kept in this browser
    source: {
      badge: { label: "Sample data", kind: "sample", title: "Not running inside Power Apps: edits are kept in this browser only" }
    },
    context: async () => undefined
  };
}

const root = document.getElementById("app");
if (root) {
  const ds = pickSource() === "dataverse" ? dataverseSource() : sampleSource();
  const app = createApp(root, { adapter: ds.adapter, source: ds.source });
  app.load();
  ds.context().then((ctx) => {
    const name = ctx && ctx.user && (ctx.user.fullName || ctx.user.userPrincipalName);
    if (name) { app.source.user = name; app.render(); }
  }).catch(() => { /* surfaced by load() */ });
}
