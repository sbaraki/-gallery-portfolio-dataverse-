/* Code app entry point. Picks the data source, then boots the shared renderer (src/app.js, copied
 * from ../app at build time) with it:
 *   - inside the Power Apps host (the app runs in the player's iframe): live Dataverse rows through
 *     the SDK + the ram2_dataverse connection reference;
 *   - opened directly (npm run serve, no host): the bundled sample data/portfolio.json, clearly badged.
 * Override with ?source=dataverse or ?source=sample. */

import { createApp } from "./app.js";
import { DATA_SOURCES_INFO, loadPortfolio, withTimeout } from "./dataverse.js";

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
  return {
    source: {
      badge: { label: "Live · Dataverse", kind: "live", title: "Reading muse_ tables through the ram2_dataverse connection reference" },
      errorHint: "check that you can open the app's Dataverse tables (muse_locations, muse_galleries, muse_projects, muse_gates) and press Try again.",
      emptyHint: "No active locations yet. Add locations, galleries and projects in Dataverse (or run scripts/seed-data.ps1 in DEV), then press Refresh.",
      editHint: "Read-only roadmap of live Dataverse data. Edit records in Dataverse, then press Refresh."
    },
    async context() {
      const { getContext } = await host();
      return withTimeout(getContext(), HOST_TIMEOUT_MS, "Connecting to the Power Apps host");
    },
    async loadData() {
      const s = await host();
      // getContext answers within ms inside the player; with no host it never resolves, hence the timeout.
      await withTimeout(s.getContext(), HOST_TIMEOUT_MS, "Connecting to the Power Apps host")
        .catch((e) => {
          throw Object.assign(new Error(e.message), {
            hint: "this page isn't running inside Power Apps. Open Gallery Portfolio from make.powerapps.com (Apps), or add ?source=sample for the offline demo."
          });
        });
      const data = await loadPortfolio(s.client);
      if (data.dropped) console.warn("[gallery-portfolio] skipped " + data.dropped + " row(s) whose parent record is inactive or not readable");
      return data;
    }
  };
}

function sampleSource() {
  return {
    source: {
      badge: { label: "Sample data", kind: "sample", title: "Not running inside Power Apps: showing the bundled data/portfolio.json" },
      editHint: "Sample data (data/portfolio.json). Open the app in Power Apps to see live Dataverse records."
    },
    context: async () => undefined,
    loadData: undefined // app.js default: fetch ./data/portfolio.json
  };
}

const root = document.getElementById("app");
if (root) {
  const ds = pickSource() === "dataverse" ? dataverseSource() : sampleSource();
  const app = createApp(root, { loadData: ds.loadData, source: ds.source });
  app.load();
  ds.context().then((ctx) => {
    const name = ctx && ctx.user && (ctx.user.fullName || ctx.user.userPrincipalName);
    if (name) { app.source.user = name; app.render(); }
  }).catch(() => { /* surfaced by load() */ });
}
