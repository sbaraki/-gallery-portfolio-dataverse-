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

    // 1b. Clicking a project row on the Roadmap opens ProjectWorkspace directly; inspecting a Gate inside it layers a
    //     drawer OVER ProjectWorkspace without unmounting it, and ← Roadmap returns cleanly.
    await page.locator(".gp-row-project .gp-namebtn").first().click();
    await page.getByRole("navigation", { name: "Breadcrumb" }).waitFor({ timeout: 15000 });
    check(await page.getByRole("navigation", { name: "Breadcrumb" }).isVisible(), "clicking a project row opens ProjectWorkspace");
    await shot(page, "project-workspace-1440");
    const firstFlowGate = page.locator(".gp-flow-gatebar:not(.is-empty)").first();
    if (await firstFlowGate.isVisible()) {
      await firstFlowGate.click();
      const layeredDrawer = page.getByRole("dialog").first();
      await layeredDrawer.waitFor({ state: "visible", timeout: 10000 });
      await page.waitForTimeout(260);
      await shot(page, "layered-gate-drawer-1440");
      check((await page.locator(".gp-project-crumbs").count()) === 1 && page.url().includes("project="), "gate drawer layers over ProjectWorkspace without unmounting it");
      await layeredDrawer.getByRole("button", { name: "Close", exact: true }).click();
      await layeredDrawer.waitFor({ state: "hidden", timeout: 5000 });
      check(await page.getByRole("navigation", { name: "Breadcrumb" }).isVisible(), "closing layered drawer leaves ProjectWorkspace open");
    }
    await page.getByRole("button", { name: "Roadmap" }).first().click();
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 10000 });
    check(await page.locator(".gp-tl[role=grid]").isVisible(), "← Roadmap returns seamlessly to the Roadmap grid");

    // 1c. Admin Roadmap sidebar switches cleanly between My Work and Queue (Approvals / RAID alerts).
    const myWorkBtn = page.getByRole("button", { name: /^My Work/ });
    if ((await myWorkBtn.getAttribute("aria-pressed")) !== "true") await myWorkBtn.click();
    const queueBtn = page.getByRole("button", { name: /^Queue/ });
    await queueBtn.waitFor({ state: "visible", timeout: 10000 });
    await queueBtn.click();
    check(await page.getByRole("tab", { name: /^Approvals/ }).isVisible(), "admin Roadmap sidebar Queue shows Approvals tab");
    check(await page.getByRole("tab", { name: /^RAID alerts/ }).isVisible(), "admin Roadmap sidebar Queue shows RAID alerts tab");

    // 2. A project opens from a deep link: full-page workspace with breadcrumb and tabs (no modal-ception).
    await page.goto(`${BASE}/?project=prj-408`, { waitUntil: "networkidle" });
    await page.getByRole("navigation", { name: "Breadcrumb" }).waitFor({ timeout: 20000 });
    for (const tab of ["Plan", "RAID", "Spending", "Team"]) {
      check(await page.getByRole("tab", { name: new RegExp(tab) }).first().isVisible(), `project workspace: ${tab} tab`);
    }
    // 2b. RAID live grid: quick-add row opens inline without a modal.
    await page.getByRole("tab", { name: /RAID/ }).first().click();
    const addRaid = page.getByRole("button", { name: "Add risk, action, issue, or decision" });
    await addRaid.waitFor({ state: "visible", timeout: 10000 });
    await addRaid.click();
    check(await page.getByLabel("Item title").isVisible(), "RAID live grid opens inline add row");
    await page.getByLabel("Item title").press("Escape");
    // 2c. Team tab: the shared member rows, and taking someone off asks first — the quiet Remove trigger
    //     opens ConfirmDialog naming the person (cancelled here, so nothing changes).
    await page.getByRole("tab", { name: /^Team/ }).first().click();
    const teamTable = page.getByRole("table", { name: "Project team" });
    await teamTable.waitFor({ state: "visible", timeout: 10000 });
    check((await teamTable.getByRole("row").count()) > 2, "team tab renders the project's shared member rows");
    await teamTable.getByRole("button", { name: "Remove" }).first().click();
    // ConfirmDialog is modalType="alert", so it carries role="alertdialog" and its title as the name.
    const removeConfirm = page.getByRole("alertdialog", { name: /^Remove .+\?$/ });
    await removeConfirm.waitFor({ state: "visible", timeout: 10000 });
    check(await removeConfirm.getByRole("button", { name: "Remove" }).isVisible(), "removing a member asks first, in the confirm dialog");
    await removeConfirm.getByRole("button", { name: "Cancel" }).click();
    await removeConfirm.waitFor({ state: "hidden", timeout: 5000 });

    // 3. A gate opens from a deep link: right-side Inspector drawer with requirements, decision trail, and actions.
    await page.goto(`${BASE}/?gate=gate-408-g3`, { waitUntil: "networkidle" });
    const gate = page.getByRole("dialog").first();
    await gate.waitFor({ timeout: 20000 });
    const gateText = await gate.innerText();
    check(/Deliverables/.test(gateText), "gate inspector shows its deliverables");
    check(/Decisions/.test(gateText), "gate inspector shows the decision trail");
    check(/Edit gate/.test(gateText), "gate inspector offers its actions");

    // 4. Three Doors navigation (Roadmap | Portfolio | Settings), personal badge, page tabs, saved views, filters, and deep links.
    await page.goto(`${BASE}/#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    const navTabs = page.locator("header .gp-nav [role=tab]");
    check((await navTabs.count()) === 3, "top nav has exactly three tabs (Roadmap | Portfolio | Settings)");
    const navLabels = await navTabs.allInnerTexts();
    check(navLabels[0].startsWith("Roadmap") && navLabels[1].startsWith("Portfolio") && navLabels[2].startsWith("Settings"),
      `top nav labels match Three Doors (${navLabels.map((s) => s.replace(/\s+/g, " ").trim()).join(" | ")})`);
    check((await page.locator('header [role="status"][aria-live="polite"]').count()) === 1, "header keeps sr-only save-status live region");
    check((await navTabs.nth(1).locator(".gp-tabcount").count()) === 0, "Portfolio tab has no assignment count pill");

    // Open Portfolio via top tab.
    await page.locator("header .gp-nav [role=tab]", { hasText: "Portfolio" }).click();
    await page.waitForURL(/#\/portfolio/, { timeout: 10000 });
    const capacityPanel = page.getByRole("region", { name: "Assignments" });
    await capacityPanel.waitFor({ state: "visible", timeout: 10000 });
    check((await page.locator("main").innerText()).length > 200, "portfolio screen renders its rollups");
    check(await capacityPanel.isVisible(), "Portfolio overview renders Assignments chart");

    // 4b. CSV export on Portfolio produces a non-empty download.
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 10000 }),
      page.getByRole("button", { name: "Export CSV" }).click()
    ]);
    const csvPath = await download.path();
    const csvText = csvPath ? readFileSync(csvPath, "utf8") : "";
    check(download.suggestedFilename().endsWith(".csv") && csvText.includes("Project,Site,Gallery"),
      `portfolio CSV export downloads non-empty CSV (${download.suggestedFilename()})`);

    // 4c. Team capacity row expands to show a person's actionable open assignments, and clicking one opens its Inspector drawer over Portfolio.
    const firstCapRow = capacityPanel.locator(".gp-cap-row").first();
    await firstCapRow.click();
    check((await capacityPanel.locator(".gp-cap-detail").count()) === 1, "clicking a Team capacity row expands that person's workload");
    check((await capacityPanel.locator(".gp-cap-open").count()) > 0, "expanded Team capacity row shows single-row inspect affordance");
    await capacityPanel.locator("button.gp-cap-work").first().click();
    const capDrawer = page.getByRole("dialog").first();
    await capDrawer.waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(260);
    await shot(page, "portfolio-inspector-1440");
    check(page.url().includes("#/portfolio"), "clicking a workload item inspects it in a drawer without leaving Portfolio");
    await capDrawer.getByRole("button", { name: "Close", exact: true }).click();
    await capDrawer.waitFor({ state: "hidden", timeout: 5000 });

    // 4e. Mobile 390px: Portfolio & Team capacity stay inside viewport without page-level horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "portfolio-390");
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "Portfolio overview fits 390px viewport without horizontal page overflow");
    await page.setViewportSize({ width: 1440, height: 900 });

    // 4f. Roadmap Upcoming gates strip has no retired Approvals / RAID alerts queue pills.
    await page.goto(`${BASE}/#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator(".gp-strip-navchip").count()) === 0, "Roadmap strip retires Approvals and RAID alerts queue pills");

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

    // 5b. Member role boundaries (?role=member): stays on Roadmap, hides Portfolio & Settings, scope pill, New project hidden, assigned vs unassigned RAID editing.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/?role=member#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator("header .gp-nav [role=tab]").count()) === 1, "member view shows only Roadmap tab (hides Portfolio and Settings)");
    check(await page.getByText(/Member · \d+ project/).isVisible(), "member view renders accurate assigned project scope indicator");
    // Member with 0 open tasks auto-filters to My projects on landing, and can toggle it off.
    const mineChip = page.getByRole("button", { name: "Remove filter: My projects" });
    await mineChip.waitFor({ state: "visible", timeout: 10000 });
    check(page.url().includes("f.mine=1"), "member with 0 tasks lands with My projects filter active");
    const memberPill = page.getByRole("button", { name: "Show my projects on the roadmap" });
    await memberPill.click();
    await mineChip.waitFor({ state: "hidden", timeout: 5000 });
    check(!page.url().includes("f.mine=1"), "member pill toggles My projects filter off cleanly");
    check((await page.getByRole("button", { name: "New project" }).count()) === 0, "member view hides New project button");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "roadmap-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    // Navigating directly to #/portfolio or #/settings as a member redirects back to Roadmap.
    await page.goto(`${BASE}/?role=member#/portfolio`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/portfolio"), "member visiting #/portfolio is redirected to Roadmap");
    await page.goto(`${BASE}/?role=member#/settings`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/settings"), "member visiting #/settings is redirected to Roadmap");
    // Assigned project (prj-408 for Sana Iqbal): RAID editing is available.
    await page.goto(`${BASE}/?role=member&project=prj-408&tab=raid`, { waitUntil: "networkidle" });
    await page.getByRole("table", { name: "RAID log" }).waitFor({ timeout: 15000 });
    check(await page.getByRole("button", { name: "Add risk, action, issue, or decision" }).isVisible(), "member can edit RAID on an assigned project");
    // Unassigned project (prj-sga for Sana Iqbal): RAID editing is blocked.
    await page.goto(`${BASE}/?role=member&project=prj-sga&tab=raid`, { waitUntil: "networkidle" });
    await page.getByRole("table", { name: "RAID log" }).waitFor({ timeout: 15000 });
    check((await page.getByRole("button", { name: "Add risk, action, issue, or decision" }).count()) === 0, "member cannot edit RAID on an unassigned project");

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
