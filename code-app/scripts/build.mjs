/* Builds the code app's dist/ (power.config.json buildPath). No bundler:
 *   1. ../app (renderer, pure modules, styles, sample data/portfolio.json) minus tests/scripts;
 *   2. ./src (main.js entry + dataverse.js loader) over dist/src;
 *   3. the Power Apps SDK (@microsoft/power-apps, zero-dependency ESM) vendored to dist/vendor/power-apps;
 *   4. an index.html that boots src/main.js (data-boot="external" stops app.js self-booting). */
import { cpSync, rmSync, mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const codeApp = join(here, "..");
const appDir = join(codeApp, "..", "app");
const dist = join(codeApp, "dist");
const sdkDir = join(codeApp, "node_modules", "@microsoft", "power-apps");

if (!existsSync(join(sdkDir, "dist"))) {
  console.error("Missing @microsoft/power-apps — run `npm install` in code-app/ first.");
  process.exit(1);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const SKIP = new Set(["tests", "scripts", "package.json", "README.md", "index.html"]);
cpSync(appDir, dist, {
  recursive: true,
  filter: (src) => {
    const top = relative(appDir, src).split(sep)[0];
    return !top || !SKIP.has(top);
  }
});
cpSync(join(codeApp, "src"), join(dist, "src"), { recursive: true });
cpSync(join(sdkDir, "dist"), join(dist, "vendor", "power-apps"), {
  recursive: true,
  filter: (src) => !/\.(d\.ts|map)$/.test(src)
});

const sdkVersion = JSON.parse(readFileSync(join(sdkDir, "package.json"), "utf8")).version;
writeFileSync(join(dist, "index.html"), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="generator" content="gallery-portfolio code-app build; @microsoft/power-apps ${sdkVersion}" />
<title>Gallery Portfolio</title>
<link rel="stylesheet" href="styles.css" />
</head>
<body>
<div id="app" data-boot="external"></div>
<noscript>Gallery Portfolio needs JavaScript enabled.</noscript>
<script type="module" src="src/main.js"></script>
</body>
</html>
`);
console.log("built " + dist + " (app/ + code-app/src + @microsoft/power-apps " + sdkVersion + ")");
