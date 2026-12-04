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

    // 1. Admin Monday PMO loop: Roadmap | Portfolio nav, corner Settings gear, docked right-side Project Sidebar.
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 20000 });
    const navTabs = page.locator("header .gp-nav [role=tab]");
    check((await navTabs.count()) === 2, "top nav has two admin tabs (Roadmap | Portfolio)");
    const navLabels = await navTabs.allInnerTexts();
    check(navLabels[0].startsWith("Roadmap") && navLabels[1].startsWith("Portfolio"),
      `top nav labels are Roadmap | Portfolio (${navLabels.map((s) => s.replace(/\s+/g, " ").trim()).join(" | ")})`);
    check(await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).isVisible(),
      "admin header shows Settings gear icon in right corner");
    check((await page.locator('header [role="status"][aria-live="polite"]').count()) === 1, "header keeps sr-only save-status live region");
    check((await page.locator("header .gp-presence").count()) === 0, "header omits PresenceBar");

    const rows = await page.locator("[role=row]").count();
    check(rows >= 9, `roadmap grid renders collapsed summary rows (${rows} rows)`);
    check(await page.getByText("Gallery 408", { exact: false }).first().isVisible(), "a seeded gallery is on the roadmap");
    check(await page.getByRole("region", { name: "Next gates" }).isVisible(), "Next gates agenda bar renders cleanly");

    const editDatesBtn = page.getByRole("button", { name: "Edit timeline dates" });
    check((await editDatesBtn.getAttribute("aria-pressed")) === "false", "admin Roadmap starts read-only (Edit dates off)");
    await editDatesBtn.click();
    check((await editDatesBtn.getAttribute("aria-pressed")) === "true", "Edit dates toggles timeline editing on");
    await editDatesBtn.click();
    await shot(page, "admin-roadmap-1440");

    // 1b. Clicking a project opens the docked Project Sidebar beside the live Roadmap, landing on executive Overview.
    await page.locator(".gp-row-project .gp-namebtn", { hasText: "408 special exhibition" }).click();
    const sidebar = page.getByRole("complementary", { name: "Inspector" });
    await sidebar.waitFor({ state: "visible", timeout: 15000 });
    check(await page.getByRole("grid", { name: "Roadmap" }).isVisible(), "Roadmap stays live beside the docked Project Sidebar");
    for (const tab of ["Overview", "Schedule", "Spending", "Log"]) {
      check(await sidebar.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `project sidebar: ${tab} tab`);
    }
    check((await sidebar.getByRole("tab", { name: /Team/ }).count()) === 0, "project sidebar omits Team tab (Portfolio only)");
    const nextGateCard = sidebar.getByRole("region", { name: "Next gate" });
    await nextGateCard.waitFor({ state: "visible", timeout: 10000 });
    check(await nextGateCard.isVisible(), "Overview shows executive Next gate card");
    check(await sidebar.getByRole("region", { name: "Stage-gate process flow" }).isVisible(), "Overview shows stage-gate process flow");
    await shot(page, "admin-project-overview-1440");

    // Schedule tab + Gate drill-in + tucked empty Milestones
    await sidebar.getByRole("tab", { name: /^Schedule/ }).click();
    await sidebar.getByRole("list", { name: "Project phases" }).waitFor({ state: "visible", timeout: 10000 });
    const gateBtn = sidebar.locator(".gp-inline-gate").first();
    if (await gateBtn.count()) {
      await gateBtn.click();
      const backBtn = sidebar.getByRole("button", { name: /Schedule$/ });
      await backBtn.waitFor({ state: "visible", timeout: 10000 });
      check(await backBtn.isVisible(), "drilling into a gate shows back button to Schedule");
      await backBtn.click();
      await sidebar.getByRole("list", { name: "Project phases" }).waitFor({ state: "visible", timeout: 10000 });
    }

    // Spending tab (open pending request in centered modal; EO approve never blocks on attachment)
    await sidebar.getByRole("tab", { name: /^Spending/ }).click();
    const pendingRow = sidebar.locator(".gp-sb-spend-row.is-witheo .gp-sb-rowbtn").first();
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

    // Log tab (Team lives in Portfolio only)
    await sidebar.getByRole("tab", { name: /^Log/ }).click();
    await sidebar.getByRole("list", { name: "Project log" }).waitFor({ state: "visible", timeout: 10000 });
    check(await sidebar.getByRole("list", { name: "Project log" }).isVisible(), "Log tab shows Project log");
    check((await sidebar.getByRole("heading", { name: "Project team" }).count()) === 0, "Log tab omits Project team");
    await sidebar.getByRole("button", { name: "Close", exact: true }).click();
    await sidebar.waitFor({ state: "hidden", timeout: 5000 });

    // 1c. Next gates agenda click opens docked Gate inspector; Escape closes it.
    await page.locator(".gp-agenda-item").first().click();
    const gateSidebar = page.getByRole("complementary", { name: "Inspector" });
    await gateSidebar.waitFor({ state: "visible", timeout: 10000 });
    check(/Phase checklist/.test(await gateSidebar.innerText()), "clicking Next gates item opens docked Gate inspector");
    await page.keyboard.press("Escape");
    await gateSidebar.waitFor({ state: "hidden", timeout: 5000 });

    // 1d. Admin My work starts closed, opens to PM queue and switches to Assigned to me.
    const myWorkBtn = page.getByRole("button", { name: /^My work/i });
    check((await myWorkBtn.getAttribute("aria-pressed")) === "false", "My work starts closed for admin");
    await myWorkBtn.click();
    const myWorkPanel = page.getByRole("complementary", { name: "My work" });
    await myWorkPanel.waitFor({ state: "visible", timeout: 10000 });
    check(await myWorkPanel.getByRole("region", { name: "Needs approval" }).isVisible(), "admin PM queue shows Needs approval section");
    check(await myWorkPanel.getByRole("region", { name: "Log alerts" }).isVisible(), "admin PM queue shows Log alerts section");
    await myWorkPanel.getByRole("button", { name: /^Assigned to me/ }).click();
    for (const tab of ["To do", "Waiting", "Done"]) {
      check(await myWorkPanel.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `admin Assigned to me shows ${tab} tab`);
    }
    await myWorkPanel.getByRole("button", { name: "Close My work", exact: true }).click();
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

    // 2. Portfolio route works cleanly for Admins + opens full-screen spreadsheet Project Workbench.
    await page.getByRole("tab", { name: /^Portfolio/ }).click();
    await page.getByRole("heading", { name: "Portfolio", exact: true }).waitFor({ state: "visible", timeout: 15000 });
    for (const tab of ["Overview", "Log", "Team"]) {
      check(await page.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `Portfolio: ${tab} tab`);
    }
    await page.locator(".gp-proj-row").first().click();
    await page.getByRole("heading", { name: "Budget breakdown by category" }).waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("table", { name: "Spending requests ledger" }).isVisible(), "Portfolio full-screen workbench renders spreadsheet spending ledger");
    for (const tab of ["Budget & Spending", "Schedule & Checklist", "Project Log", "Team"]) {
      check(await page.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `Project workbench: ${tab} tab`);
    }
    await page.getByRole("button", { name: "Portfolio", exact: true }).click();
    await page.getByRole("heading", { name: "Portfolio", exact: true }).waitFor({ state: "visible", timeout: 10000 });

    // 2b. Header role preview switcher switches Admin into Member view cleanly and back.
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    const viewToggle = page.locator("header .gp-header-end .gp-preview-toggle");
    await viewToggle.click();
    await page.getByRole("complementary", { name: "My work" }).waitFor({ state: "visible", timeout: 10000 });
    check((await page.locator("header .gp-nav [role=tab]").count()) === 1, "previewing member view hides Portfolio tab");
    await viewToggle.click();
    check((await page.locator("header .gp-nav [role=tab]").count()) === 2, "toggling back restores Admin tabs");
    await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).click();
    await page.getByRole("heading", { name: "Settings" }).waitFor({ state: "visible", timeout: 10000 });
    for (const tab of ["Sites & galleries", "Templates", "Key dates", "Archive"]) {
      check(await page.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `Settings: ${tab} tab`);
    }
    check(!(await page.getByRole("tab", { name: /^Configuration/ }).isVisible()), "Settings: Configuration tab hidden for non-customizer");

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

    // 5. Member 10-minute loop (?role=member): Roadmap only, My work OPEN by default with flat list + quick actions.
    await page.goto(`${BASE}/?role=member#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator("header .gp-nav [role=tab]").count()) === 1, "member view shows only Roadmap tab");
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).count()) === 0,
      "member view hides Settings gear icon");
    check((await page.getByRole("button", { name: /^My work/i }).getAttribute("aria-pressed")) === "true",
      "My work panel starts OPEN by default for members");
    const memberWork = page.getByRole("complementary", { name: "My work" });
    await memberWork.waitFor({ state: "visible", timeout: 10000 });
    check((await memberWork.getByRole("tab").count()) === 0, "member My work drops the 3-tab wall in favour of a flat list");
    check(await memberWork.getByRole("button", { name: "Spend request" }).isVisible(), "member My work offers direct Spend request action");
    check(await memberWork.getByRole("button", { name: "Log risk/issue" }).isVisible(), "member My work offers direct Log risk/issue action");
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
