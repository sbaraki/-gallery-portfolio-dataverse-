/* Smoke test of the BUILT app (vite preview, sample data, loopback only): the screens that must work after any
 * release. Run: node scripts/smoke.mjs   (from code-app/, after `npm run build`; scripts/check.mjs runs it in full mode).
 * CI installs the browser (`.github/workflows/check.yml`); locally run `npx playwright install chromium` once.
 * No network beyond 127.0.0.1; closes itself. Each check names the thing it protects. */

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url)); // code-app/scripts — works from any cwd

const PORT = 3900 + (process.pid % 100);
const BASE = `http://127.0.0.1:${PORT}`;
// Set GP_SMOKE_SHOTS=<dir> to save screenshots there (CI uploads them as artifacts).
const shots = process.env.GP_SMOKE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

const failures = [];
const check = (ok, what) => {
  console.log((ok ? "PASS  " : "FAIL  ") + what);
  if (!ok) failures.push(what);
};

async function main() {
  let browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    console.log(`SMOKE SKIPPED — no local browser (${String(e && e.message ? e.message.split("\n")[0] : e)}). Run \`npx playwright install chromium\` to run it here; CI runs it either way.`);
    process.exit(0);
  }
  const vite = spawn(process.execPath, [join(here, "..", "node_modules", "vite", "bin", "vite.js"), "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], { cwd: join(here, ".."), stdio: ["ignore", "pipe", "pipe"] });
let viteLog = "";
vite.stdout.on("data", (d) => { viteLog += d; });
vite.stderr.on("data", (d) => { viteLog += d; });
  try {
    let up = false;
    for (let i = 0; i < 400 && !up; i++) { // up to a minute: cold runners are slow
      try { up = (await fetch(BASE + "/")).ok; } catch { await delay(150); }
    }
    if (!up) throw new Error(`vite preview did not start on ${BASE}${viteLog ? "\n" + viteLog.split("\n").slice(-6).join("\n") : ""}`);

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));

    // 1. The roadmap loads with the sample portfolio: the grid and its gallery lanes.
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 20000 });
    const rows = await page.locator("[role=row]").count();
    check(rows > 10, `roadmap grid renders (${rows} rows)`);
    check(await page.getByText("Gallery 408", { exact: false }).first().isVisible(), "a seeded gallery is on the roadmap");
    await shot(page, "roadmap-1440");

    // 1b. Project Inspector on Roadmap: clicking a project row opens InspectorDrawer over the visible Roadmap, then escalates.
    await page.locator(".gp-row-project .gp-namebtn").first().click();
    const peekDialog = page.getByRole("dialog").first();
    await peekDialog.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(350);
    check(await page.locator(".gp-tl[role=grid]").isVisible(), "roadmap grid remains visible behind ProjectInspector");
    check(await peekDialog.getByRole("button", { name: "Open full workspace" }).isVisible(), "ProjectInspector offers Open full workspace");
    await shot(page, "project-inspector-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "project-inspector-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await peekDialog.getByRole("button", { name: "Open full workspace" }).click();
    await page.getByRole("navigation", { name: "Breadcrumb" }).waitFor({ timeout: 15000 });
    check(await page.getByRole("navigation", { name: "Breadcrumb" }).isVisible(), "Open full workspace escalates to ProjectWorkspace");

    // 1c. Command Palette (Ctrl/Meta+K): search and navigate.
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    await page.keyboard.press("Control+k");
    const palInput = page.getByLabel("Search projects, gates, galleries, or actions");
    await palInput.waitFor({ state: "visible", timeout: 10000 });
    await palInput.fill("Gallery 408");
    await palInput.press("Enter");
    await page.waitForTimeout(300);
    check(await page.getByRole("dialog").first().isVisible().catch(() => false) || await page.getByRole("navigation", { name: "Breadcrumb" }).isVisible().catch(() => false),
      "Command Palette navigates to the selected record");

    // 2. A project opens from a deep link: full-page workspace with breadcrumb and tabs (no modal-ception).
    await page.goto(`${BASE}/?project=prj-408`, { waitUntil: "networkidle" });
    await page.getByRole("navigation", { name: "Breadcrumb" }).waitFor({ timeout: 20000 });
    for (const tab of ["Plan", "RAID", "Spending", "Team"]) {
      check(await page.getByRole("tab", { name: new RegExp(tab) }).first().isVisible(), `project workspace: ${tab} tab`);
    }
    // 2b. RAID live grid: quick-add row opens inline without a modal.
    await page.getByRole("tab", { name: /RAID/ }).first().click();
    const addRaid = page.getByRole("button", { name: "Add RAID item" });
    await addRaid.waitFor({ state: "visible", timeout: 10000 });
    await addRaid.click();
    check(await page.getByLabel("Item title").isVisible(), "RAID live grid opens inline add row");
    await page.getByLabel("Item title").press("Escape");

    // 3. A gate opens from a deep link: right-side Inspector drawer with requirements, decision trail, and actions.
    await page.goto(`${BASE}/?gate=gate-408-g3`, { waitUntil: "networkidle" });
    const gate = page.getByRole("dialog").first();
    await gate.waitFor({ timeout: 20000 });
    const gateText = await gate.innerText();
    check(/Requirements/.test(gateText), "gate inspector shows its requirements");
    check(/Decisions/.test(gateText), "gate inspector shows the decision trail");
    check(/Edit gate/.test(gateText), "gate inspector offers its actions");

    // 4. Portfolio and Assignments top-level tabs render over the same data.
    await page.goto(`${BASE}/#/?`, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: "Portfolio" }).click();
    await page.waitForURL(/#\/portfolio/, { timeout: 10000 });
    await page.waitForLoadState("networkidle");
    check((await page.locator("main").innerText()).length > 200, "portfolio screen renders its rollups");
    // 4b. CSV export on Portfolio produces a non-empty download.
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 10000 }),
      page.getByRole("button", { name: "Export CSV" }).click()
    ]);
    const csvPath = await download.path();
    const csvText = csvPath ? readFileSync(csvPath, "utf8") : "";
    check(download.suggestedFilename().endsWith(".csv") && csvText.includes("Project,Site,Gallery"),
      `portfolio CSV export downloads non-empty CSV (${download.suggestedFilename()})`);
    await page.getByRole("tab", { name: /Assignments/ }).click();
    await page.waitForURL(/#\/portfolio\/assignments/, { timeout: 10000 });
    await page.getByRole("table", { name: "Assignments" }).waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("table", { name: "Assignments" }).isVisible(), "assignments screen renders from top nav");

    // 5. The expense log grid: an approved request auto-expands inline in Spending (sample data: ex-408m-case).
    await page.goto(`${BASE}/?project=prj-408&tab=spending&item=ex-408m-case`, { waitUntil: "networkidle" });
    const grid = page.getByRole("table", { name: /Expenses for/ }).first();
    await grid.waitFor({ timeout: 20000 });
    let gridRows = await grid.getByRole("row").count();
    check(gridRows >= 3, `expense grid renders inline with header and seeded lines (${gridRows} rows)`);
    await shot(page, "expense-grid");
    // Add an expense: the add row that always ends the grid opens a row in place.
    const add = grid.getByRole("button", { name: "Add expense" });
    await add.waitFor({ state: "visible", timeout: 10000 });
    await add.click({ timeout: 20000 });
    await grid.getByLabel("Description").waitFor({ timeout: 5000 });
    await shot(page, "expense-grid-new-row");
    // Enter in any field saves (InlineText's contract): Enter in Description with no amount shows the reason by the row.
    await grid.getByLabel("Description").fill("Smoke test line");
    await grid.getByLabel("Description").press("Enter");
    check(await grid.getByText("Enter an amount above zero.").isVisible(), "an invalid row names what it needs, beside the row");
    await grid.getByLabel("Amount").fill("25");
    await grid.getByLabel("Amount").press("Enter");
    await page.waitForTimeout(500);
    gridRows = await grid.getByRole("row").count();
    check(gridRows >= 4, `the new row saved into the grid (${gridRows} rows)`);
    check(await grid.getByText("Smoke test line").first().isVisible(), "the logged expense shows in the grid");
    await shot(page, "expense-grid-saved");
    // Clicking a row opens it for editing; Escape cancels and keeps focus on the row.
    await grid.getByRole("row").filter({ hasText: "Museum-grade glass" }).first().click();
    check(await grid.getByLabel("Description").isVisible(), "clicking a row opens it for editing");
    await grid.getByLabel("Description").press("Escape");
    check(await grid.getByRole("row").filter({ hasText: "Museum-grade glass" }).first().isVisible(), "Escape closes the row");
    check(!(await grid.getByLabel("Description").isVisible().catch(() => false)), "Escape leaves no open row behind");
    // A phone-width shot: the grid scrolls horizontally inside the page.
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "expense-grid-390");

    // 5b. Member role boundaries (?role=member): scope indicator, New project hidden, assigned vs unassigned RAID editing.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/?role=member#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(await page.getByText(/Member · \d+ project/).isVisible(), "member view renders accurate assigned project scope indicator");
    check((await page.getByRole("button", { name: "New project" }).count()) === 0, "member view hides New project button");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "roadmap-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    // Assigned project (prj-408 for Sana Iqbal): RAID editing is available.
    await page.goto(`${BASE}/?role=member&project=prj-408&tab=raid`, { waitUntil: "networkidle" });
    await page.getByRole("table", { name: "RAID log" }).waitFor({ timeout: 15000 });
    check(await page.getByRole("button", { name: "Add RAID item" }).isVisible(), "member can edit RAID on an assigned project");
    // Unassigned project (prj-sga for Sana Iqbal): RAID editing is blocked.
    await page.goto(`${BASE}/?role=member&project=prj-sga&tab=raid`, { waitUntil: "networkidle" });
    await page.getByRole("table", { name: "RAID log" }).waitFor({ timeout: 15000 });
    check((await page.getByRole("button", { name: "Add RAID item" }).count()) === 0, "member cannot edit RAID on an unassigned project");

    // 6. Nothing threw while the app ran.
    check(errors.length === 0, "no page errors" + (errors.length ? ` (${errors[0]})` : ""));
  } finally {
    vite.kill("SIGKILL");
    await browser.close().catch(() => {});
  }
  console.log(failures.length ? `\n${failures.length} SMOKE CHECK(S) FAILED` : "\nALL SMOKE CHECKS PASS");
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error("SMOKE ERROR " + ((e && e.message ? e.message : String(e)))); process.exit(1); });
