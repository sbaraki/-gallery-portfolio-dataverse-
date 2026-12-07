/* Smoke test of the BUILT app (vite preview, sample data, loopback only): the two core loops
 *  (Admin Monday PMO check + Member 10-minute check-in). Run: node scripts/smoke.mjs (after `npm run build`). */

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url)); // code-app/scripts — works from any cwd

const PORT = 3900 + (process.pid % 100);
const BASE = `http://127.0.0.1:${PORT}`;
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
    for (let i = 0; i < 400 && !up; i++) {
      try { up = (await fetch(BASE + "/")).ok; } catch { await delay(150); }
    }
    if (!up) throw new Error(`vite preview did not start on ${BASE}${viteLog ? "\n" + viteLog.split("\n").slice(-6).join("\n") : ""}`);

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));

    // 1. Admin Monday PMO loop: Roadmap is the app — wordmark home, no Portfolio nav, corner Settings gear, docked rail.
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 20000 });
    check((await page.locator("header [role=tab]").count()) === 0, "top nav has no tabs — the Roadmap is the only screen");
    check(await page.locator("header .gp-topnav-home").getByText("Exhibitions Roadmap").isVisible(),
      "top nav shows the wordmark Home (Roadmap)");
    check((await page.locator("header").getByRole("button", { name: "Portfolio" }).count()) === 0, "no Portfolio nav anywhere");
    check(await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).isVisible(),
      "admin header shows Settings gear icon in right corner");
    check((await page.locator('header [role="status"][aria-live="polite"]').count()) === 1, "header keeps sr-only save-status live region");
    check((await page.locator("header .gp-presence").count()) === 0, "header omits PresenceBar");

    const rows = await page.locator("[role=row]").count();
    check(rows >= 9, `roadmap grid renders collapsed summary rows (${rows} rows)`);
    check(await page.getByText("Gallery 408", { exact: false }).first().isVisible(), "a seeded gallery is on the roadmap");
    check(await page.getByRole("region", { name: "Next" }).isVisible(), "Next agenda bar renders cleanly");

    const editDatesBtn = page.locator("header .gp-header-end").getByRole("button", { name: "Edit timeline dates" });
    check((await editDatesBtn.getAttribute("aria-pressed")) === "false", "admin Roadmap starts read-only (header lock closed)");
    await editDatesBtn.click();
    check((await editDatesBtn.getAttribute("aria-pressed")) === "true", "header lock icon toggles timeline editing on");
    await editDatesBtn.click();
    await shot(page, "admin-roadmap-1440");

    // 1a. Export PDF dialog opens and downloads a valid Tabloid Landscape PDF snapshot.
    await page.getByRole("button", { name: "Export PDF" }).click();
    const pdfDlg = page.getByRole("dialog", { name: "Export roadmap PDF" });
    await pdfDlg.waitFor({ state: "visible", timeout: 10000 });
    check(await pdfDlg.getByText(/11×17 Tabloid Landscape/).isVisible(), "Export PDF dialog shows 11x17 Tabloid Landscape summary");
    const [dl] = await Promise.all([
      page.waitForEvent("download", { timeout: 15000 }),
      pdfDlg.getByRole("button", { name: "Export PDF" }).click()
    ]);
    check(dl.suggestedFilename().endsWith(".pdf"), `Export PDF downloads a .pdf file (${dl.suggestedFilename()})`);
    await pdfDlg.waitFor({ state: "hidden", timeout: 10000 });

    // 1b. Clicking a project opens the 440px Frameless Action Drawer beside the live Roadmap.
    const projRow408 = page.locator(".gp-row-project", { hasText: "408 special exhibition" });
    await projRow408.locator(".gp-namebtn").click();
    const sidebar = page.getByRole("complementary", { name: "Inspector" });
    await sidebar.waitFor({ state: "visible", timeout: 15000 });
    check(await page.getByRole("grid", { name: "Roadmap" }).isVisible(), "Roadmap stays live beside the Project Drawer");
    check((await sidebar.getByRole("tab").count()) === 5, "Project Drawer shows all 5 tabs (Overview, Schedule, Spending, Log, Team)");
    check((await sidebar.getByRole("region", { name: "Quick add" }).count()) === 0, "Project Drawer Overview omits redundant Quick add strip");
    check(await sidebar.getByRole("region", { name: "Current gate checklist" }).isVisible(), "Project Drawer Overview shows Current gate checklist");
    check(await sidebar.getByRole("region", { name: "Open items" }).isVisible(), "Project Drawer Overview shows Open items");
    await sidebar.getByRole("tab", { name: /^Schedule/ }).click();
    const addPhaseBtn = sidebar.getByRole("button", { name: "Add phase" });
    await addPhaseBtn.waitFor({ state: "visible", timeout: 5000 });
    check(await addPhaseBtn.isVisible(), "Schedule tab is reachable directly from the Project Drawer");
    await sidebar.getByRole("tab", { name: /^Spending/ }).click();
    const newExpBtn = sidebar.getByRole("button", { name: "New expense" });
    await newExpBtn.waitFor({ state: "visible", timeout: 5000 });
    check(await newExpBtn.isVisible() && await sidebar.getByRole("button", { name: "New request" }).isVisible(),
      "Spending tab shows New expense next to New request");
    await sidebar.getByRole("tab", { name: /^Team/ }).click();
    await sidebar.getByRole("heading", { name: /^Team/ }).waitFor({ state: "visible", timeout: 5000 });
    check(await sidebar.getByRole("heading", { name: /^Team/ }).isVisible(), "Team tab renders project members");
    await sidebar.getByRole("tab", { name: /^Overview/ }).click();
    await sidebar.getByRole("region", { name: "Open items" }).waitFor({ state: "visible", timeout: 5000 });
    await shot(page, "admin-project-action-drawer-1440");

    // Inspect gate button is removed from Action Drawer overview
    check((await sidebar.getByRole("button", { name: "Inspect gate" }).count()) === 0, "Action Drawer omits Inspect gate button");
    // A RAID open item in the Action Drawer opens its record as a centred modal over the live Roadmap + drawer
    const raidItemBtn = sidebar.locator(".gp-ad-items .gp-ad-itemrow:not(.gp-ad-spendrow) .gp-ad-itembtn").first();
    if (await raidItemBtn.count()) {
      await raidItemBtn.click();
      const raidModal = page.getByRole("dialog", { name: "Inspector" });
      await raidModal.waitFor({ state: "visible", timeout: 10000 });
      check(await page.locator('.gp-tl[role="grid"]').isVisible(), "RAID record opens as a modal; Roadmap + drawer stay live");
      await raidModal.getByRole("button", { name: "Close", exact: true }).click();
      await raidModal.waitFor({ state: "hidden", timeout: 5000 });
      await sidebar.getByRole("region", { name: "Current gate checklist" }).waitFor({ state: "visible", timeout: 10000 });
      check(true, "RAID open item drills into its record modal and closes back to the drawer");
    } else {
      check(false, "Action Drawer Open items lists a RAID item to drill into");
    }

    // Pending spending request from Action Drawer opens modal + Approve EO dialog
    const pendingRow = sidebar.locator(".gp-ad-spendrow .gp-ad-itembtn").first();
    await pendingRow.waitFor({ state: "visible", timeout: 5000 });
    await pendingRow.click();
    const reqModal = page.getByRole("dialog").last();
    const approveBtn = reqModal.getByRole("button", { name: "Approve", exact: true }).first();
    await approveBtn.waitFor({ state: "visible", timeout: 5000 });
    await approveBtn.click();
    const dlg = page.getByRole("dialog").last();
    const confirmApprove = dlg.getByRole("button", { name: /^Approve / });
    await confirmApprove.waitFor({ state: "visible", timeout: 5000 });
    check(!(await confirmApprove.isDisabled()), "Approve EO dialog does not block on file attachment");
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await confirmApprove.waitFor({ state: "hidden", timeout: 5000 });
    await reqModal.getByRole("button", { name: "Close" }).click();
    await reqModal.waitFor({ state: "hidden", timeout: 5000 });
    await sidebar.getByRole("button", { name: "Close", exact: true }).click();
    await sidebar.waitFor({ state: "hidden", timeout: 5000 });

    // 1b2. New project flow: lands on Schedule (1 top Add phase button, simplified duration input), Overview shows No phases yet, and reopening returns to Schedule cleanly.
    await page.getByRole("button", { name: "New project" }).click();
    const newProjDlg = page.getByRole("dialog", { name: "New project" });
    await newProjDlg.waitFor({ state: "visible", timeout: 10000 });
    await newProjDlg.getByLabel("Name").fill("Smoke test exhibition");
    await newProjDlg.getByRole("combobox", { name: "Gallery" }).click();
    await page.getByRole("option").first().click();
    await newProjDlg.getByRole("button", { name: "Create project" }).click();
    await newProjDlg.waitFor({ state: "hidden", timeout: 10000 });
    const newProjRail = page.getByRole("complementary", { name: "Inspector" });
    await newProjRail.waitFor({ state: "visible", timeout: 10000 });
    check(await newProjRail.getByText("No phases yet.").isVisible(), "new project opens on Schedule tab showing empty state");
    check((await newProjRail.getByRole("button", { name: "Add phase" }).count()) === 1, "empty Schedule shows only the top Add phase button");
    await newProjRail.getByRole("button", { name: "Add phase" }).click();
    const addPhaseDlg = page.getByRole("dialog", { name: "Add phase" });
    await addPhaseDlg.waitFor({ state: "visible", timeout: 10000 });
    check(await addPhaseDlg.getByRole("textbox", { name: "Duration amount" }).isVisible(), "Add phase uses a simple numeric duration input");
    check((await addPhaseDlg.locator(".gp-chip").count()) === 0, "Add phase removes duration preset chips");
    await addPhaseDlg.getByRole("textbox", { name: "Duration amount" }).fill("4");
    const endVal = await addPhaseDlg.getByLabel("End").inputValue();
    check(/^\d{4}-\d{2}-\d{2}$/.test(endVal), "typing a duration fills Start and End dates");
    await addPhaseDlg.getByRole("button", { name: "Add phase" }).click();
    await addPhaseDlg.waitFor({ state: "hidden", timeout: 10000 });
    await newProjRail.getByRole("button", { name: "Close", exact: true }).click();
    await newProjRail.waitFor({ state: "hidden", timeout: 5000 });
    await page.locator(".gp-row-project", { hasText: "Smoke test exhibition" }).locator(".gp-namebtn").click();
    await newProjRail.waitFor({ state: "visible", timeout: 10000 });
    await newProjRail.getByRole("tab", { name: /^Schedule/ }).click();
    check(await newProjRail.getByText("Idea development").isVisible(), "reopening a project from Roadmap lets you return to Schedule to continue adding phases");
    await newProjRail.getByRole("button", { name: "Close", exact: true }).click();
    await newProjRail.waitFor({ state: "hidden", timeout: 5000 });

    // 1c. Next gates agenda click opens docked Gate inspector; Escape closes it.
    await page.locator(".gp-agenda-item").first().click();
    const gateSidebar = page.getByRole("complementary", { name: "Inspector" });
    await gateSidebar.waitFor({ state: "visible", timeout: 10000 });
    check(/Phase checklist/.test(await gateSidebar.innerText()), "clicking Next gates item opens docked Gate inspector");
    await page.keyboard.press("Escape");
    await gateSidebar.waitFor({ state: "hidden", timeout: 5000 });

    // 1d. Admin Assignments starts closed, opens as one consolidated list with sections (no PM queue tab or 3-tab wall).
    const myWorkBtn = page.getByRole("button", { name: /^Assignments/i });
    check((await myWorkBtn.getAttribute("aria-pressed")) === "false", "Assignments starts closed for admin");
    await myWorkBtn.click();
    const myWorkPanel = page.getByRole("complementary", { name: "Assignments" });
    await myWorkPanel.waitFor({ state: "visible", timeout: 10000 });
    const hasTriage = await myWorkPanel.getByRole("region", { name: "To triage" }).isVisible();
    const hasWithEo = await myWorkPanel.getByRole("region", { name: "Pending" }).isVisible();
    check(hasTriage || hasWithEo, "Assignments shows To triage / Pending section for PM");
    check(await myWorkPanel.getByRole("region", { name: "Flagged items" }).isVisible(), "Assignments shows Flagged items section for PM");
    check((await myWorkPanel.getByRole("tab").count()) === 0, "Assignments has no tab bar");
    await myWorkPanel.getByRole("button", { name: "Close Assignments", exact: true }).click();
    await myWorkPanel.waitFor({ state: "hidden", timeout: 5000 });

    // 1e. Unified Filter popover on Roadmap creates and clears a Site filter chip.
    const filterBtn = page.locator(".gp-filter-trigger").first();
    await filterBtn.click();
    await page.getByRole("combobox", { name: "Site" }).click();
    await page.getByRole("option").nth(1).click();
    const activeChip = page.locator(".gp-filter-chip").first();
    await activeChip.waitFor({ state: "visible", timeout: 5000 });
    check(await activeChip.isVisible(), "Roadmap Filter popover creates a styled removable filter chip");
    await activeChip.click();
    await activeChip.waitFor({ state: "hidden", timeout: 5000 });

    // 2. Admin visiting retired paths (#/portfolio, #/settings) lands on the Roadmap, query params intact.
    await page.goto(`${BASE}/#/portfolio`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/portfolio"), "admin visiting #/portfolio is redirected to #/");
    await page.goto(`${BASE}/#/settings?gallery=gal-408`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/settings"), "admin visiting #/settings is redirected to #/");
    const galRail = page.getByRole("complementary", { name: "Inspector" });
    await galRail.waitFor({ state: "visible", timeout: 15000 });
    check(/Gallery 408/.test(await galRail.innerText()), "the #/settings query param still opens the gallery record over the Roadmap");
    await page.keyboard.press("Escape");

    // 2b. Header gear opens the centred admin Settings dialog (not a navigation); role preview still works.
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).click();
    const settingsDlg = page.getByRole("dialog", { name: "Settings" });
    await settingsDlg.waitFor({ state: "visible", timeout: 10000 });
    check(await page.locator('.gp-tl[role="grid"]').isVisible(), "Roadmap stays live behind the Settings dialog");
    for (const tab of ["Sites & galleries", "Key dates", "Templates", "Archive", "Email & notifications"]) {
      check(await settingsDlg.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `Settings dialog: ${tab} tab`);
    }
    await settingsDlg.getByRole("tab", { name: /^Email & notifications/ }).click();
    check(await settingsDlg.getByText(/PM|EO/, { exact: false }).first().isVisible().catch(() => false), "Settings dialog: EO/PM email settings render");
    await settingsDlg.getByRole("button", { name: "Close Settings" }).click();
    await settingsDlg.waitFor({ state: "hidden", timeout: 5000 });
    check(!page.url().includes("#/settings"), "closing the Settings dialog does not navigate");

    // 2c. Header role preview switcher switches Admin into Member view cleanly and back.
    const viewToggle = page.locator("header .gp-header-end .gp-preview-toggle");
    await viewToggle.click();
    await page.getByRole("complementary", { name: "Assignments" }).waitFor({ state: "visible", timeout: 10000 });
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).count()) === 0,
      "previewing member view hides the Settings gear");
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Edit timeline dates" }).count()) === 0,
      "previewing member view hides the timeline lock icon");
    await viewToggle.click();
    check(await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).isVisible(),
      "toggling back restores the admin Settings gear");

    // 4. Deep links (gate + request) open in docked Inspector rail.
    await page.goto(`${BASE}/?gate=gate-408-g3`, { waitUntil: "networkidle" });
    const gateDeep = page.getByRole("complementary", { name: "Inspector" });
    await gateDeep.waitFor({ state: "visible", timeout: 20000 });
    const gateText = await gateDeep.innerText();
    check(/Phase checklist/.test(gateText), "gate deep link shows its phase checklist");
    check(/Decisions/.test(gateText), "gate deep link shows the decision trail");

    await page.goto(`${BASE}/?request=ex-408m-case`, { waitUntil: "networkidle" });
    const reqDeep = page.getByRole("dialog", { name: "Inspector" });
    await reqDeep.waitFor({ state: "visible", timeout: 20000 });
    check(await reqDeep.getByText("Museum-grade glass", { exact: false }).first().isVisible(), "spending request deep link opens in centered modal with logged expenses");

    // 4b. Flow-style deep link (?work=1&project=…&tab=spending&item=…) resolves: project rail on Spending, My Work behind it.
    await page.goto(`${BASE}/?work=1&project=prj-408&tab=spending&item=ex-408m-case`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(page.url().includes("work=1"), "?work=1 stays in the link");
    const flowRail = page.getByRole("complementary", { name: "Inspector" });
    await flowRail.waitFor({ state: "visible", timeout: 15000 });
    check(/Spending/i.test(await flowRail.innerText()), "flow deep link opens the project rail on its Spending tab");
    await page.keyboard.press("Escape");
    const flowWork = page.getByRole("complementary", { name: "Assignments" });
    await flowWork.waitFor({ state: "visible", timeout: 10000 });
    check((await page.getByRole("button", { name: /^Assignments/i }).getAttribute("aria-pressed")) === "true", "with the rail closed, ?work=1 shows Assignments");

    // 5. Member 10-minute loop (?role=member): Roadmap only, Assignments OPEN by default with flat list + quick actions.
    await page.goto(`${BASE}/?role=member#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator("header [role=tab]").count()) === 0, "member view has no nav tabs (Roadmap only)");
    check((await page.locator("header").getByRole("button", { name: "Portfolio" }).count()) === 0, "member view has no Portfolio nav");
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).count()) === 0,
      "member view hides Settings gear icon");
    check((await page.getByRole("button", { name: /^Assignments/i }).getAttribute("aria-pressed")) === "true",
      "Assignments panel starts OPEN by default for members");
    const memberWork = page.getByRole("complementary", { name: "Assignments" });
    await memberWork.waitFor({ state: "visible", timeout: 10000 });
    check((await memberWork.getByRole("tab").count()) === 0, "member My work drops the 3-tab wall in favour of a flat list");
    check(await memberWork.getByRole("button", { name: "Spending request" }).isVisible(), "member My work offers direct Spending request action");
    check(await memberWork.getByRole("button", { name: "Expense" }).isVisible(), "member My work offers direct Expense action");
    check((await memberWork.getByRole("button", { name: "Log risk/issue" }).count()) === 0, "member My work omits Log risk/issue action");
    await shot(page, "member-roadmap-mywork-1440");

    // Member filter + zero disabled controls
    check(await page.getByText(/My projects \(\d+\)/).isVisible(), "member view renders My projects toggle");
    check((await page.getByRole("button", { name: "New project" }).count()) === 0, "member view hides New project button");
    await page.setViewportSize({ width: 390, height: 844 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Roadmap fits 390px viewport without horizontal page overflow");
    await page.setViewportSize({ width: 1440, height: 900 });

    // Members visiting #/portfolio or #/settings redirect quietly to Roadmap.
    await page.goto(`${BASE}/?role=member#/settings`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/settings"), "member visiting #/settings is redirected to Roadmap");

    await page.goto(`${BASE}/?role=member#/portfolio`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/portfolio"), "member visiting #/portfolio is redirected to Roadmap");

    // Assigned vs unassigned RAID editing holds cleanly.
    await page.goto(`${BASE}/?role=member&project=prj-408&tab=raid`, { waitUntil: "networkidle" });
    const assignedRail = page.getByRole("complementary", { name: "Inspector" });
    await assignedRail.waitFor({ state: "visible", timeout: 15000 });
    check(await assignedRail.getByRole("button", { name: "New item" }).isVisible(), "member can add log item on an assigned project");

    await page.goto(`${BASE}/?role=member&project=prj-sga&tab=raid`, { waitUntil: "networkidle" });
    const unassignedRail = page.getByRole("complementary", { name: "Inspector" });
    await unassignedRail.waitFor({ state: "visible", timeout: 15000 });
    check((await unassignedRail.getByRole("button", { name: "New item" }).count()) === 0, "member cannot add log item on an unassigned project");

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
