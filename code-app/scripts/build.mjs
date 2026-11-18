/* Builds the code app's dist/ from the standalone Gantt in ../app (power.config.json buildPath).
 * Until the React port lands, the code app ships the same UI as app/. Excludes app tests/scripts. */
import { cpSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..", "..", "app");
const dist = join(here, "..", "dist");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(appDir, dist, {
  recursive: true,
  filter: (src) => {
    const rel = src.slice(appDir.length);
    return !(rel.includes("tests") || rel.includes("scripts") || rel.endsWith("package.json"));
  }
});
console.log("built " + dist + " from " + appDir);
