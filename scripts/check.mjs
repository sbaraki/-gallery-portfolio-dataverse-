/* One-command repo health check — the entry point for agents and CI.
 *
 *   node scripts/check.mjs           full check
 *   node scripts/check.mjs --quick   tests only
 *
 * Steps (full): code-app tests, type-check, Vite build, schema generation matches model.json,
 * code-app sample data in sync with data/seed.json, and a Playwright smoke of the built app
 * (skipped with a notice when no local browser is installed). Prints PASS/FAIL per step; exit code = number of failures. */

import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const quick = process.argv.includes("--quick");
let failures = 0;

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  return { code: r.status ?? 1, out: (r.stdout || "") + (r.stderr || "") };
}

async function step(name, fn) {
  try {
    const detail = await fn();
    console.log("PASS  " + name + (detail ? "  (" + detail + ")" : ""));
  } catch (e) {
    failures++;
    console.log("FAIL  " + name + "  — " + String(e && e.message ? e.message : e).split("\n")[0]);
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

await step("code-app tests (stage-gate rules, Dataverse mapping, paging, errors; dist layout if built)", async () => {
  const r = run(process.execPath, ["--experimental-strip-types", "--test"], join(root, "code-app"));
  assert(r.code === 0, r.out.split("\n").filter((l) => l.startsWith("not ok") || /# fail [1-9]/.test(l)).join(" | ") || "exit " + r.code);
  const m = r.out.match(/# pass (\d+)/);
  return m ? m[1] + " passed" : "";
});

await step("code-app type-check and Vite build (needs `npm install` in code-app/)", async () => {
  // Run the tools' JS entry points through node: node_modules/.bin/* are shell shims that
  // spawnSync cannot execute on Windows (there they are .cmd files).
  const mods = join(root, "code-app", "node_modules");
  const tscJs = join(mods, "typescript", "bin", "tsc"), viteJs = join(mods, "vite", "bin", "vite.js");
  assert(existsSync(tscJs) && existsSync(viteJs), "run `npm install` in code-app/ first");
  const tsc = run(process.execPath, [tscJs, "--noEmit"], join(root, "code-app"));
  assert(tsc.code === 0, tsc.out.trim().split("\n").slice(0, 3).join(" | "));
  if (quick) return "types ok";
  const vite = run(process.execPath, [viteJs, "build", "--logLevel", "error"], join(root, "code-app"));
  assert(vite.code === 0, vite.out.trim().split("\n").slice(-3).join(" | "));
  return "types ok, dist built";
});

if (!quick) {
  await step("schema generation matches schema/model.json", async () => {
    const r = run(process.execPath, [join("scripts", "generate-schema.mjs")], root);
    assert(r.code === 0, "generator exited " + r.code);
    const opsFile = join(root, "schema", "generated", "operations.json");
    assert(existsSync(opsFile), "operations.json not generated");
    const ops = JSON.parse(readFileSync(opsFile, "utf8")).operations;
    const model = JSON.parse(readFileSync(join(root, "schema", "model.json"), "utf8"));
    const columns = model.tables.reduce((n, t) => n + t.attributes.length, 0);
    const options = model.choices.reduce((n, c) => n + c.options.length, 0);
    const retired = model.retired?.relationships?.length ?? 0;
    const expected = model.choices.length + 2 * options + model.tables.length + columns + model.relationships.length + retired + 1; // insert + relabel per option, + retire, + publish
    assert(ops.length === expected, "expected " + expected + " operations, got " + ops.length);
    return ops.length + " operations";
  });

  await step("powerbi PBIP/TMDL/PBIR matches schema/model.json and DESIGN.md", async () => {
    const r = run(process.execPath, [join("scripts", "check-powerbi.mjs")], root);
    assert(r.code === 0, r.out.trim().split("\n")[0] || "exit " + r.code);
    return r.out.trim().replace(/^Power BI PBIP check OK:\s*/, "");
  });

  await step("smoke: the built app loads and its core screens render (needs the Playwright browser)", async () => {
    const r = run(process.execPath, [join("code-app", "scripts", "smoke.mjs")], root);
    if (r.out.includes("SMOKE SKIPPED")) return "skipped (no local browser; CI runs it)";
    if (r.code !== 0) console.log(r.out.trim().split("\n").slice(-40).join("\n")); // the full Playwright call log, unswallowed
    assert(r.code === 0, r.out.split("\n").filter((l) => l.startsWith("FAIL")).join(" | ") || "exit " + r.code);
    return "ALL SMOKE CHECKS PASS";
  });

  await step("code-app sample data in sync with data/seed.json", async () => {
    const r = run(process.execPath, [join("code-app", "scripts", "from-seed.mjs")], root);
    assert(r.code === 0, "from-seed exited " + r.code);
    const d = run("git", ["diff", "--exit-code", "--quiet", "--", "code-app/src/data/sample-portfolio.json"], root);
    assert(d.code === 0, "sample-portfolio.json drifted — run `cd code-app && npm run sample` and commit the result");
    return "in sync";
  });
}

console.log("");
console.log(failures === 0 ? "ALL CHECKS PASS" : failures + " CHECK(S) FAILED");
process.exit(failures ? 1 : 0);
