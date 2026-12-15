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

    // 1a. Export PDF dialog opens (from the View popover) and downloads a valid Tabloid Landscape PDF snapshot.
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("button", { name: "Export PDF" }).click();
    const pdfDlg = page.getByRole("dialog", { name: "Export roadmap PDF" });
    await pdfDlg.waitFor({ state: "visible", timeout: 10000 });
    check(await pdfDlg.getByRole("radio", { name: "Match current view" }).isVisible(), "Export PDF dialog shows Detail options");
    const [dl] = await Promise.all([
      page.waitForEvent("download", { timeout: 15000 }),
      pdfDlg.getByRole("button", { name: "Export PDF" }).click()
    ]);
    check(dl.suggestedFilename().endsWith(".pdf"), `Export PDF downloads a .pdf file (${dl.suggestedFilename()})`);
    await pdfDlg.waitFor({ state: "hidden", timeout: 10000 });

    // 1b. Clicking a project opens the full-screen Project Page below the persistent header.
    const projRow408 = page.locator(".gp-row-project", { hasText: "408 special exhibition" });
    await projRow408.locator(".gp-namebtn").click();
    const projModal = page.getByRole("region", { name: /408 special exhibition/i });
    await projModal.waitFor({ state: "visible", timeout: 15000 });
    check(await page.getByRole("button", { name: "Exhibitions Roadmap" }).isVisible(), "Exhibitions Roadmap header link stays visible on full-screen Project Page");
    check((await projModal.getByRole("tab").count()) === 3, "Project Page shows 3 workspace tabs (Workplan, Spending, Log)");
    const addItemBtn = projModal.getByRole("button", { name: "Add item" });
    await addItemBtn.waitFor({ state: "visible", timeout: 5000 });
    check(await addItemBtn.isVisible(), "Project Page lands on Workplan tab by default");
    check(await projModal.getByText("Central feature vitrines & plinths").isVisible(), "Workplan shows unified deliverable items");
    await projModal.getByRole("button", { name: /Central feature vitrines/i }).click();
    const wpSheet = projModal.locator(".gp-details-sheet");
    await wpSheet.waitFor({ state: "visible", timeout: 5000 });
    check(await wpSheet.getByRole("heading", { name: /Success criteria/i }).isVisible(), "Workplan item opens in the shared Slide-Over Details Sheet");
    await wpSheet.getByRole("button", { name: "Close details" }).click();
    await wpSheet.waitFor({ state: "hidden", timeout: 5000 });
    check((await projModal.getByRole("complementary", { name: "Project summary" }).count()) === 0,
      "Project Page omits the right-hand summary rail");
    await projModal.getByRole("tab", { name: /^Spending/ }).click();
    const newExpBtn = projModal.getByRole("button", { name: "New expense" });
    await newExpBtn.waitFor({ state: "visible", timeout: 5000 });
    check(await projModal.getByRole("region", { name: "Budget summary" }).isVisible(),
      "Spending tab shows Budget summary");
    check(await newExpBtn.isVisible() && await projModal.getByRole("button", { name: "New request" }).isVisible(),
      "Spending tab shows New expense next to New request");
    await projModal.getByRole("button", { name: /^Project team/ }).click();
    const teamSheet = projModal.getByRole("region", { name: "Project team" });
    await teamSheet.waitFor({ state: "visible", timeout: 5000 });
    check(await teamSheet.getByRole("heading", { name: /^Team/ }).isVisible(), "Team button opens Team in the Slide-Over Details Sheet");
    await teamSheet.getByRole("button", { name: "Close details" }).click();
    await teamSheet.waitFor({ state: "hidden", timeout: 5000 });
    await projModal.getByRole("tab", { name: /^Workplan/ }).click();
    await shot(page, "admin-project-modal-1440");

    // A RAID item on the Log tab opens inside the Slide-Over Details Sheet
    await projModal.getByRole("tab", { name: /^Log/ }).click();
    const raidItemBtn = projModal.locator(".gp-log-list .gp-sb-rowbtn").first();
    await raidItemBtn.waitFor({ state: "visible", timeout: 5000 });
    await raidItemBtn.click();
    const raidSheet = projModal.locator(".gp-details-sheet");
    await raidSheet.waitFor({ state: "visible", timeout: 10000 });
    check(await raidSheet.isVisible(), "RAID record opens in the Slide-Over Details Sheet inside the Project Modal");
    await raidSheet.getByRole("button", { name: "Close details" }).click();
    await raidSheet.waitFor({ state: "hidden", timeout: 5000 });
    check(await projModal.isVisible(), "Closing Details Sheet leaves the 2-column Project Modal open");

    // Pending spending request on the Spending tab opens Details Sheet + Approve EO dialog
    await projModal.getByRole("tab", { name: /^Spending/ }).click();
    await projModal.getByRole("button", { name: /^Pending/ }).click();
    const pendingRow = projModal.locator(".gp-sb-spend-list .gp-sb-rowbtn").first();
    await pendingRow.waitFor({ state: "visible", timeout: 5000 });
    await pendingRow.click();
    const reqSheet = projModal.locator(".gp-details-sheet");
    await reqSheet.waitFor({ state: "visible", timeout: 5000 });
    const approveBtn = reqSheet.getByRole("button", { name: "Approve", exact: true }).first();
    await approveBtn.waitFor({ state: "visible", timeout: 5000 });
    await approveBtn.click();
    const confirmApprove = reqSheet.getByRole("button", { name: /^Approve / });
    await confirmApprove.waitFor({ state: "visible", timeout: 5000 });
    check(!(await confirmApprove.isDisabled()), "Approve EO dialog does not block on file attachment");
    await reqSheet.getByRole("button", { name: "Cancel" }).click();
    await confirmApprove.waitFor({ state: "hidden", timeout: 5000 });
    await reqSheet.getByRole("button", { name: "Close details" }).click();
    await reqSheet.waitFor({ state: "hidden", timeout: 5000 });
    await page.getByRole("button", { name: "Exhibitions Roadmap" }).click();
    await projModal.waitFor({ state: "hidden", timeout: 5000 });
    check(await page.getByRole("grid", { name: "Roadmap" }).isVisible(), "clicking Exhibitions Roadmap title returns to the Gantt chart");

    // 1b2. New project flow: only created in Settings (not in toolbar), lands on Plan (1 top Add phase button, simplified duration input), reopening returns to Plan cleanly.
    check((await page.getByRole("button", { name: "New project" }).count()) === 0, "toolbar hides New project button");
    await page.getByRole("button", { name: "Settings" }).click();
    const newProjSettings = page.getByRole("dialog", { name: "Settings" });
    await newProjSettings.waitFor({ state: "visible", timeout: 10000 });
    await newProjSettings.getByRole("button", { name: "+ Project" }).first().click();
    const newProjDlg = page.getByRole("dialog", { name: "New project" });
    await newProjDlg.waitFor({ state: "visible", timeout: 10000 });
    await newProjDlg.getByLabel("Name").fill("Smoke test exhibition");
    await newProjDlg.getByRole("combobox", { name: "Gallery" }).click();
    await page.getByRole("option").first().click();
    await newProjDlg.getByRole("button", { name: "Create project" }).click();
    await newProjDlg.waitFor({ state: "hidden", timeout: 10000 });
    const newProjModal = page.getByRole("region", { name: "Smoke test exhibition" });
    await newProjModal.waitFor({ state: "visible", timeout: 10000 });
    check(await newProjModal.getByText("No phases yet.").isVisible(), "new project opens on Plan tab showing empty state");
    check((await newProjModal.getByRole("button", { name: "Add phase" }).count()) === 1, "empty Plan shows only the top Add phase button");
    await newProjModal.getByRole("button", { name: "Add phase" }).click();
    const addPhaseDlg = newProjModal.getByRole("region", { name: "Add phase" });
    await addPhaseDlg.waitFor({ state: "visible", timeout: 10000 });
    check(await addPhaseDlg.getByRole("textbox", { name: "Duration amount" }).isVisible(), "Add phase uses a simple numeric duration input");
    check((await addPhaseDlg.locator(".gp-chip").count()) === 0, "Add phase removes duration preset chips");
    await addPhaseDlg.getByRole("textbox", { name: "Duration amount" }).fill("4");
    const endVal = await addPhaseDlg.getByLabel("End").inputValue();
    check(/^\d{4}-\d{2}-\d{2}$/.test(endVal), "typing a duration fills Start and End dates");
    await addPhaseDlg.getByRole("button", { name: "Add phase" }).click();
    await addPhaseDlg.waitFor({ state: "hidden", timeout: 10000 });
    await newProjModal.getByRole("button", { name: "Close", exact: true }).click();
    await newProjModal.waitFor({ state: "hidden", timeout: 5000 });
    await page.locator(".gp-row-project", { hasText: "Smoke test exhibition" }).locator(".gp-namebtn").click();
    await newProjModal.waitFor({ state: "visible", timeout: 10000 });
    check(await newProjModal.getByText("Idea development").first().isVisible(), "reopening a project from Roadmap lands on Plan with the new phase");
    await newProjModal.getByRole("button", { name: "Close", exact: true }).click();
    await newProjModal.waitFor({ state: "hidden", timeout: 5000 });

    // 1c. Next gates agenda click opens Project Modal + Gate Details Sheet; Escape closes sheet then modal.
    await page.locator(".gp-agenda-item").first().click();
    const gateModal = page.locator(".gp-project-page");
    await gateModal.waitFor({ state: "visible", timeout: 10000 });
    const gateSheet = gateModal.locator(".gp-details-sheet");
    await gateSheet.waitFor({ state: "visible", timeout: 10000 });
    check(/Phase checklist/.test(await gateSheet.innerText()), "clicking Next gates item opens Gate inside the Details Sheet");
    await page.keyboard.press("Escape");
    await gateSheet.waitFor({ state: "hidden", timeout: 5000 });
    check(await gateModal.isVisible(), "1st Escape closes Details Sheet while keeping Project Modal open");
    await page.keyboard.press("Escape");
    await gateModal.waitFor({ state: "hidden", timeout: 5000 });

    // 1d. Admin My hub starts closed, opens as a two-column centered modal (Portfolio work + private My tasks).
    const myWorkBtn = page.getByRole("button", { name: /^My hub/i });
    check((await myWorkBtn.getAttribute("aria-pressed")) === "false", "My hub starts closed for admin");
    await myWorkBtn.click();
    const myWorkPanel = page.getByRole("dialog", { name: "My hub" });
    await myWorkPanel.waitFor({ state: "visible", timeout: 10000 });
    const hasReview = await myWorkPanel.getByRole("region", { name: "Needs review" }).isVisible();
    const hasWithEo = await myWorkPanel.getByRole("region", { name: "Pending" }).isVisible();
    check(hasReview || hasWithEo, "My hub shows Needs review / Pending section for PM");
    check(await myWorkPanel.getByRole("region", { name: "Flagged items" }).isVisible(), "My hub shows Flagged items section for PM");
    check(await myWorkPanel.getByRole("region", { name: "Private tasks" }).isVisible(), "My hub shows Private tasks column");
    check((await myWorkPanel.getByRole("tab").count()) === 0, "My hub has no tab bar");
    // Adding a private task uses the inline 1-line quick-add form.
    const quickAdd = myWorkPanel.getByRole("form", { name: "Add a private task" });
    await quickAdd.getByLabel("Private task").fill("Confirm crate dimensions");
    await quickAdd.getByRole("button", { name: "Add", exact: true }).click();
    await myWorkPanel.getByText("Confirm crate dimensions").waitFor({ state: "visible", timeout: 5000 });
    check(await myWorkPanel.getByText("Confirm crate dimensions").isVisible(), "My hub adds a private task via inline quick-add");
    // Clicking an item opens it in an in-modal DetailsSheet without leaving My hub.
    await myWorkPanel.getByRole("region", { name: "Flagged items" }).locator(".gp-mywork-row").first().click();
    const workSheet = myWorkPanel.locator(".gp-details-sheet");
    await workSheet.waitFor({ state: "visible", timeout: 5000 });
    check((await page.locator(".gp-project-page").count()) === 0, "clicking an item in My hub keeps you in My hub (no Project Page)");
    await page.keyboard.press("Escape");
    await workSheet.waitFor({ state: "hidden", timeout: 5000 });
    check(await myWorkPanel.isVisible(), "1st Escape closes Details Sheet while keeping My hub open");
    await myWorkPanel.getByRole("button", { name: "Close My hub", exact: true }).click();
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
    const galDlg = page.getByRole("dialog", { name: "Inspector" });
    await galDlg.waitFor({ state: "visible", timeout: 15000 });
    check(/Gallery 408/.test(await galDlg.innerText()), "the #/settings query param still opens the gallery record in a centered modal");
    await page.keyboard.press("Escape");

    // 2b. Header gear opens the centred admin Settings dialog (not a navigation); role preview still works.
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).click();
    const settingsDlg = page.getByRole("dialog", { name: "Settings" });
    await settingsDlg.waitFor({ state: "visible", timeout: 10000 });
    check(await page.locator('.gp-tl[role="grid"]').isVisible(), "Roadmap stays live behind the Settings dialog");
    for (const tab of ["Sites & galleries", "Org dates", "Templates", "Project archive", "Configuration"]) {
      check(await settingsDlg.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `Settings dialog: ${tab} tab`);
    }
    await settingsDlg.getByRole("tab", { name: /^Configuration/ }).click();
    check(await settingsDlg.getByText(/PM|EO/, { exact: false }).first().isVisible().catch(() => false), "Settings dialog: EO/PM email settings render");
    await settingsDlg.getByRole("button", { name: "Close Settings" }).click();
    await settingsDlg.waitFor({ state: "hidden", timeout: 5000 });
    check(!page.url().includes("#/settings"), "closing the Settings dialog does not navigate");

    // 2c. Header role preview menu switches Customizer into Admin/Member views cleanly and back.
    const viewToggle = page.locator("header .gp-header-end .gp-preview-toggle");
    await viewToggle.click();
    await page.getByRole("menuitemradio", { name: /Admin view/ }).click();
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).count()) === 0,
      "previewing admin view hides the Settings gear");
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Edit timeline dates" }).count()) === 0,
      "previewing admin view hides the timeline lock icon");
    await viewToggle.click();
    await page.getByRole("menuitemradio", { name: /Assigned member/ }).click();
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).count()) === 0,
      "previewing member view hides the Settings gear");
    await viewToggle.click();
    await page.getByRole("menuitemradio", { name: /Customizer view/ }).click();
    check(await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).isVisible(),
      "switching back restores the Customizer Settings gear");

    // 4. Deep links (gate + request) open in Project Modal + Details Sheet.
    await page.goto(`${BASE}/?gate=gate-408-g3`, { waitUntil: "networkidle" });
    const gateDeepModal = page.locator(".gp-project-page");
    await gateDeepModal.waitFor({ state: "visible", timeout: 20000 });
    const gateDeep = gateDeepModal.locator(".gp-details-sheet");
    await gateDeep.waitFor({ state: "visible", timeout: 20000 });
    const gateText = await gateDeep.innerText();
    check(/Phase checklist/.test(gateText), "gate deep link shows its phase checklist");
    check(/Decisions/.test(gateText), "gate deep link shows the decision trail");

    await page.goto(`${BASE}/?request=ex-408m-case`, { waitUntil: "networkidle" });
    const reqDeepModal = page.locator(".gp-project-page");
    await reqDeepModal.waitFor({ state: "visible", timeout: 20000 });
    const reqDeep = reqDeepModal.locator(".gp-details-sheet");
    await reqDeep.waitFor({ state: "visible", timeout: 20000 });
    check(await reqDeep.getByText("Museum-grade glass", { exact: false }).first().isVisible(), "spending request deep link opens in Details Sheet with logged expenses");

    // 4b. Flow-style deep link (?work=1&project=…&tab=spending&item=…) resolves: project modal on Spending, My hub behind it.
    await page.goto(`${BASE}/?work=1&project=prj-408&tab=spending&item=ex-408m-case`, { waitUntil: "networkidle" });
    await page.locator('.gp-tl[role="grid"]').waitFor({ state: "visible", timeout: 15000 });
    check(page.url().includes("work=1"), "?work=1 stays in the link");
    const flowModal = page.locator(".gp-project-page");
    await flowModal.waitFor({ state: "visible", timeout: 15000 });
    check(/Spending/i.test(await flowModal.innerText()), "flow deep link opens the project modal on its Spending tab");
    await page.keyboard.press("Escape");
    const flowWork = page.getByRole("dialog", { name: "My hub" });
    await flowWork.waitFor({ state: "visible", timeout: 10000 });
    check(await flowWork.isVisible(), "with the modal closed, ?work=1 shows My hub");
    await page.keyboard.press("Escape");
    await flowWork.waitFor({ state: "hidden", timeout: 5000 });

    // 5. Member 10-minute loop (?role=member): Roadmap full-width by default, My hub opens as a centered modal with flat list + quick actions.
    await page.goto(`${BASE}/?role=member#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator("header [role=tab]").count()) === 0, "member view has no nav tabs (Roadmap only)");
    check((await page.locator("header").getByRole("button", { name: "Portfolio" }).count()) === 0, "member view has no Portfolio nav");
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).count()) === 0,
      "member view hides Settings gear icon");
    const memberWorkBtn = page.getByRole("button", { name: /^My hub/i });
    check((await memberWorkBtn.getAttribute("aria-pressed")) === "false",
      "My hub modal starts closed by default for members");
    await memberWorkBtn.click();
    const memberWork = page.getByRole("dialog", { name: "My hub" });
    await memberWork.waitFor({ state: "visible", timeout: 10000 });
    check((await memberWork.getByRole("tab").count()) === 0, "member My work drops the 3-tab wall in favour of a flat list");
    check(await memberWork.getByRole("button", { name: "Spending request" }).isVisible(), "member My work offers direct Spending request action");
    check(await memberWork.getByRole("button", { name: "Expense" }).isVisible(), "member My work offers direct Expense action");
    check((await memberWork.getByRole("button", { name: "Log risk/issue" }).count()) === 0, "member My work omits Log risk/issue action");
    await shot(page, "member-roadmap-mywork-1440");
    await page.keyboard.press("Escape");
    await memberWork.waitFor({ state: "hidden", timeout: 5000 });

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
    const assignedModal = page.locator(".gp-project-page");
    await assignedModal.waitFor({ state: "visible", timeout: 15000 });
    check(await assignedModal.getByRole("button", { name: "New item" }).isVisible(), "member can add log item on an assigned project");

    // Adding one actually saves: the button's click must not leak into the record (it once became the checklist link).
    const newTitle = `Smoke log item ${Date.now()}`;
    await assignedModal.getByRole("button", { name: "New item" }).click();
    const raidForm = assignedModal.locator(".gp-details-sheet");
    await raidForm.waitFor({ state: "visible", timeout: 10000 });
    await raidForm.getByRole("textbox", { name: /Title/ }).fill(newTitle);
    await raidForm.getByRole("button", { name: "Add", exact: true }).click();
    await raidForm.waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
    const added = assignedModal.locator(".gp-log-list").getByText(newTitle);
    await added.first().waitFor({ state: "visible", timeout: 10000 }).catch(() => {});
    check(await added.count() > 0, "New item → Add saves the log item and lists it");
    check((await page.getByText("Not saved").count()) === 0 && (await page.getByText(/failed:/).count()) === 0, "adding a log item shows no save error");

    await page.goto(`${BASE}/?role=member&project=prj-408&tab=spending`, { waitUntil: "networkidle" });
    const memberSpendModal = page.locator(".gp-project-page");
    await memberSpendModal.waitFor({ state: "visible", timeout: 15000 });
    check((await memberSpendModal.getByRole("region", { name: "Budget plan" }).count()) === 0, "member view hides Budget plan chart");

    await page.goto(`${BASE}/?role=member&project=prj-sga&tab=raid`, { waitUntil: "networkidle" });
    const unassignedModal = page.locator(".gp-project-modal");
    await unassignedModal.waitFor({ state: "visible", timeout: 15000 });
    check(await unassignedModal.evaluate((el) => el.classList.contains("is-compact")), "unassigned project opens as compact read-only Exhibition Card");
    check((await unassignedModal.getByRole("button", { name: "New item" }).count()) === 0, "member cannot add log item on an unassigned project");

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
