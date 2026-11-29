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
    // 1c. The inspector's Team tab renders the shared member rows (TeamMembers), as the workspace's Team tab does.
    await peekDialog.getByRole("tab", { name: /^Team/ }).click();
    await peekDialog.locator(".gp-peek-teamrow").first().waitFor({ state: "visible", timeout: 10000 });
    check((await peekDialog.locator(".gp-peek-teamrow").count()) > 0, "inspector Team tab renders the shared member rows");
    await peekDialog.getByRole("button", { name: "Open full workspace" }).click();
    await page.getByRole("navigation", { name: "Breadcrumb" }).waitFor({ timeout: 15000 });
    check(await page.getByRole("navigation", { name: "Breadcrumb" }).isVisible(), "Open full workspace escalates to ProjectWorkspace");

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
    check(/Requirements/.test(gateText), "gate inspector shows its requirements");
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
    check((await navTabs.nth(1).locator(".gp-tabcount").count()) === 0, "Portfolio badge is hidden when signed-in user has 0 open assignments");

    // Personal Portfolio badge counts only the signed-in user's open assignments (Avery Chen has 3 in sample data).
    await page.goto(`${BASE}/?user=Avery%20Chen#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator("header .gp-nav [role=tab]").nth(1).locator(".gp-tabcount").first().innerText()).trim() === "3",
      "Portfolio badge shows viewer's own open assignments (3 for Avery Chen)");

    // Return to default user and open Portfolio via top tab.
    await page.goto(`${BASE}/#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    await page.locator("header .gp-nav [role=tab]", { hasText: "Portfolio" }).click();
    await page.waitForURL(/#\/portfolio/, { timeout: 10000 });
    const portfolioTabs = page.getByRole("tablist", { name: "Portfolio sections" });
    await portfolioTabs.waitFor({ state: "visible", timeout: 10000 });
    check((await page.locator("main").innerText()).length > 200, "portfolio screen renders its rollups");
    check((await portfolioTabs.getByRole("tab", { name: "Overview" }).isVisible()) && (await portfolioTabs.getByRole("tab", { name: "Assignments" }).isVisible()),
      "Portfolio page header shows Overview and Assignments tabs");

    // 4b. CSV export on Portfolio produces a non-empty download.
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 10000 }),
      page.getByRole("button", { name: "Export CSV" }).click()
    ]);
    const csvPath = await download.path();
    const csvText = csvPath ? readFileSync(csvPath, "utf8") : "";
    check(download.suggestedFilename().endsWith(".csv") && csvText.includes("Project,Site,Gallery"),
      `portfolio CSV export downloads non-empty CSV (${download.suggestedFilename()})`);

    // 4c. KPI tile "To approve" navigates to Needs approval saved view with focus managed and quick actions present.
    await page.getByRole("button", { name: /To approve/ }).click();
    await page.waitForURL(/#\/portfolio\/assignments\?view=needs-approval/, { timeout: 10000 });
    const needsTable = page.getByRole("table", { name: "Assignments — Needs approval" });
    await needsTable.waitFor({ state: "visible", timeout: 10000 });
    check((await needsTable.locator("tbody tr").count()) > 0, "Needs approval saved view renders pending request rows");
    check((await needsTable.getByRole("button", { name: /^(Draft EO email|Approve)$/ }).count()) > 0, "Needs approval rows expose inline quick actions");
    check(await page.evaluate(() => document.activeElement?.getAttribute("aria-pressed") === "true" && /^Needs approval/.test(document.activeElement?.getAttribute("aria-label") ?? "")),
      "cross-screen KPI navigation moves focus to the selected admin saved-view chip");

    // 4d. Switch to RAID alerts and To do saved views, plus Filter popover and removable chips.
    await page.getByRole("button", { name: /^RAID alerts/ }).click();
    await page.waitForURL(/#\/portfolio\/assignments\?view=raid-alerts/, { timeout: 10000 });
    const raidTable = page.getByRole("table", { name: "Assignments — RAID alerts" });
    await raidTable.waitFor({ state: "visible", timeout: 10000 });
    check((await raidTable.locator("tbody tr").count()) > 0, "RAID alerts saved view renders alert rows");

    await page.getByRole("tab", { name: /To do/ }).click();
    await page.getByRole("table", { name: "Assignments — To do" }).waitFor({ state: "visible", timeout: 10000 });
    await page.getByRole("button", { name: /^Filter/ }).click();
    await page.getByLabel("Who").click();
    await page.getByRole("option", { name: "Avery Chen" }).click();
    await page.keyboard.press("Escape");
    const removeWhoChip = page.getByRole("button", { name: "Remove filter: Who = Avery Chen" });
    check(await removeWhoChip.isVisible(), "Filter popover produces a removable labelled Who chip");
    await removeWhoChip.click();
    check((await removeWhoChip.count()) === 0, "clicking the filter chip removes the Who filter");

    // 4e. Mobile 390px: Portfolio Assignments saved-view tabs stay inside viewport without page-level horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "assignments-390");
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "Assignments view tabs fit 390px viewport without horizontal page overflow");
    await page.setViewportSize({ width: 1440, height: 900 });

    // 4f. Roadmap queue chip opens the Roadmap queue drawer over the Roadmap (keeping admins on Roadmap).
    await page.goto(`${BASE}/#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    await page.locator(".gp-strip-navchip", { hasText: "Approvals" }).click();
    const triageDrawer = page.getByRole("dialog", { name: "Roadmap queue" });
    await triageDrawer.waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("grid", { name: "Roadmap" }).isVisible(), "Roadmap grid stays visible behind Roadmap queue drawer");
    const bodyPadTop = await triageDrawer.locator(".gp-inspector-body").evaluate((el) => parseFloat(getComputedStyle(el).paddingTop));
    check(bodyPadTop >= 16, `InspectorDrawer body has top breathing room (${bodyPadTop}px)`);
    await triageDrawer.getByRole("tab", { name: /RAID alerts/ }).click();
    check(await triageDrawer.getByRole("tab", { name: /RAID alerts/, selected: true }).isVisible(), "Roadmap queue drawer switches to RAID alerts tab");
    await triageDrawer.getByRole("button", { name: "Close", exact: true }).click();
    await triageDrawer.waitFor({ state: "hidden", timeout: 5000 });

    // 4g. Deep links (?view=assignments and #/portfolio/assignments?mine=1) still land cleanly.
    await page.goto(`${BASE}/?view=assignments`, { waitUntil: "networkidle" });
    await page.getByRole("table", { name: /Assignments — / }).waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("table", { name: /Assignments — / }).isVisible(), "?view=assignments deep link lands on Assignments");
    await page.goto(`${BASE}/#/portfolio/assignments?mine=1`, { waitUntil: "networkidle" });
    check(await page.getByRole("button", { name: /Remove filter: Who = Me/ }).isVisible(),
      "#/portfolio/assignments?mine=1 deep link activates the Me filter chip");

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

    // 5b. Member role boundaries (?role=member): landing, scope pill, brand button, New project hidden, assigned vs unassigned RAID editing.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/?role=member#/`, { waitUntil: "networkidle" });
    const memberWork = page.getByRole("table", { name: /Assignments — / });
    await memberWork.waitFor({ state: "visible", timeout: 15000 });
    check(await memberWork.isVisible(), "member opening on a bare URL lands on their work list (Assignments)");
    const meChip = page.getByRole("button", { name: /Remove filter: Who = Me/ });
    await meChip.waitFor({ state: "visible", timeout: 10000 });
    check(await meChip.isVisible(), "member landing scopes the list to the viewer (Me filter chip)");
    // The member scope pill on the roadmap is a link to their projects, not a read-only label.
    await page.locator("header .gp-nav [role=tab]", { hasText: "Roadmap" }).click();
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(await page.getByText(/Member · \d+ project/).isVisible(), "member view renders accurate assigned project scope indicator");
    const memberPill = page.getByRole("button", { name: "Show my projects on the roadmap" });
    await memberPill.click();
    const mineChip = page.getByRole("button", { name: "Remove filter: My projects" });
    await mineChip.waitFor({ state: "visible", timeout: 10000 });
    check(page.url().includes("f.mine=1"), "member pill shows the roadmap filtered to their projects");
    // The brand button is a member's way back to their work list (the live roadmap filter rides along in the link).
    await page.getByRole("button", { name: "Exhibitions Roadmap Home" }).click();
    await memberWork.waitFor({ state: "visible", timeout: 10000 });
    check(page.url().includes("#/portfolio/assignments") && page.url().includes("mine=1"), "brand button returns a member to their work list");
    // Roadmap checks for a member: no New project, and the narrow-viewport shot.
    await page.locator("header .gp-nav [role=tab]", { hasText: "Roadmap" }).click();
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.getByRole("button", { name: "New project" }).count()) === 0, "member view hides New project button");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "roadmap-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    // Member role hides admin-only saved views in Assignments (neither tabs nor chips may render).
    await page.goto(`${BASE}/?role=member#/portfolio/assignments`, { waitUntil: "networkidle" });
    await page.getByRole("table", { name: /Assignments — / }).waitFor({ timeout: 15000 });
    check((await page.getByRole("tab", { name: /Needs approval|RAID alerts/ }).count()) === 0
      && (await page.getByRole("button", { name: /^Needs approval|^RAID alerts/ }).count()) === 0, "member view hides admin saved-view controls in Assignments");
    // A member's portfolio offers their own to-do, not the admin approvals queue.
    await page.getByRole("tab", { name: "Overview" }).click();
    await page.getByRole("button", { name: /My to do/ }).waitFor({ state: "visible", timeout: 10000 });
    check((await page.getByRole("button", { name: /To approve/ }).count()) === 0 && (await page.getByRole("button", { name: /My to do/ }).count()) === 1, "member portfolio offers My to do, not To approve");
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
