/* Serves the built dist/ on loopback at the power.config.json localAppUrl port (3000), so the same
 * server works for `pac code run` (player loads localhost:3000 with live connections) and for a
 * plain browser preview (no host -> sample data). Run `npm run build` first. */
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStaticHandler } from "../../app/scripts/static.mjs";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const port = Number(process.argv[2] || process.env.PORT || 3000);
if (!existsSync(join(dist, "index.html"))) {
  console.error("dist/ is empty — run `npm run build` first.");
  process.exit(1);
}
const handler = createStaticHandler(dist);
createServer((req, res) => handler(req, res, new URL(req.url, "http://localhost").pathname))
  .listen(port, "127.0.0.1", () => console.log("Serving code-app/dist at http://localhost:" + port + "/  (loopback only)"));
