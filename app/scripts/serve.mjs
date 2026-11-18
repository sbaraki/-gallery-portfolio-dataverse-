/* Zero-dependency static file server for local dev / smoke tests.
 * Run: node scripts/serve.mjs [port]   (from app/) — then open http://localhost:8080/
 * PORT env var also works. For agent/edit access use `npm run api` instead (api.mjs).
 * Deployment is just: copy this folder to any static host. */

import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStaticHandler } from "./static.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.argv[2] || process.env.PORT || 8080);

createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  await createStaticHandler(root)(req, res, pathname);
}).listen(port, "127.0.0.1", () => {
  console.log("Serving app/ at http://localhost:" + port + "/  (loopback only; Ctrl+C to stop)");
});
