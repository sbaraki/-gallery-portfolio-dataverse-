/* Smoke test of the BUILT app (vite preview, sample data, loopback only): the screens that must work after any
 * release. Run: node scripts/smoke.mjs   (from code-app/, after `npm run build`; scripts/check.mjs runs it in full mode).
 * CI installs the browser (`.github/workflows/check.yml`); locally run `npx playwright install chromium` once.
 * No network beyond 127.0.0.1; closes itself. Each check names the thing it protects. */

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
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

    // 1b. Clicking a project row on the Roadmap opens the wide docked Project Sidebar with far-right tabs while keeping the Roadmap live.
    await page.locator(".gp-row-project .gp-namebtn").first().click();
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await inspector.waitFor({ state: "visible", timeout: 15000 });
    check(await page.getByRole("grid", { name: "Roadmap" }).isVisible(), "Roadmap stays live beside the docked Project Sidebar");
    for (const tab of ["Overview", "Plan", "Project log", "Spending", "Team"]) {
      check(await inspector.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `project sidebar: ${tab} tab`);
    }
    await inspector.getByRole("tab", { name: /^Plan/ }).click();
    await inspector.getByRole("table", { name: "Phase schedule grid" }).waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("grid", { name: "Roadmap" }).isVisible(), "Roadmap stays live while viewing Plan inside the Project Sidebar");
    const gateBtn = inspector.locator(".gp-inline-gate").first();
    if (await gateBtn.count()) {
      await gateBtn.click();
      const backBtn = inspector.getByRole("button", { name: /Plan$/ });
      await backBtn.waitFor({ state: "visible", timeout: 10000 });
      check(await page.getByRole("grid", { name: "Roadmap" }).isVisible(), "Roadmap stays live when drilling into a gate inside the Project Sidebar");
      await backBtn.click();
      await inspector.getByRole("table", { name: "Phase schedule grid" }).waitFor({ state: "visible", timeout: 10000 });
    }
    await shot(page, "project-inspector-1440");
    await inspector.getByRole("button", { name: "Close", exact: true }).click();
    await inspector.waitFor({ state: "hidden", timeout: 5000 });

    // 1c. Admin My work sidebar opens with unified To do / Waiting / Done tabs and Needs approval / Log alerts sections.
    const myWorkBtn = page.getByRole("button", { name: /^My work/i });
    if ((await myWorkBtn.getAttribute("aria-pressed")) !== "true") await myWorkBtn.click();
    const myWorkRail = page.getByRole("complementary", { name: "My work" });
    await myWorkRail.waitFor({ state: "visible", timeout: 10000 });
    for (const tab of ["To do", "Waiting", "Done"]) {
      check(await myWorkRail.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `admin My work sidebar shows ${tab} tab`);
    }
    check(await myWorkRail.getByRole("region", { name: "Needs approval" }).isVisible(), "admin My work sidebar shows Needs approval section");
    check(await myWorkRail.getByRole("region", { name: "Log alerts" }).isVisible(), "admin My work sidebar shows Log alerts section");

    // 1d. Unified Filter popover on Roadmap filters by Site, renders a removable active chip, and clears cleanly.
    const filterBtn = page.locator(".gp-filter-trigger").first();
    await filterBtn.click();
    await page.getByRole("combobox", { name: "Site" }).click();
    await page.getByRole("option").nth(1).click();
    const activeChip = page.locator(".gp-filter-chip").first();
    await activeChip.waitFor({ state: "visible", timeout: 5000 });
    check(await activeChip.isVisible(), "Roadmap Filter popover creates a styled removable filter chip");
    await activeChip.click();
    await activeChip.waitFor({ state: "hidden", timeout: 5000 });

    // 2. A gate opens from a deep link: right-side Inspector rail with requirements, decision trail, and actions.
    await page.goto(`${BASE}/?gate=gate-408-g3`, { waitUntil: "networkidle" });
    const gate = page.getByRole("complementary", { name: "Inspector" });
    await gate.waitFor({ state: "visible", timeout: 20000 });
    const gateText = await gate.innerText();
    check(/Requirements/.test(gateText), "gate inspector shows its requirements");
    check(/Decisions/.test(gateText), "gate inspector shows the decision trail");
    check(/\bEdit\b/.test(gateText) && /Close gate|Change decision/.test(gateText), "gate inspector offers its actions");
    await shot(page, "gate-inspector-1440");

    // 3. A spending request deep link opens in the Inspector rail with its logged expenses.
    await page.goto(`${BASE}/?request=ex-408m-case`, { waitUntil: "networkidle" });
    const reqRail = page.getByRole("complementary", { name: "Inspector" });
    await reqRail.waitFor({ state: "visible", timeout: 20000 });
    check(await reqRail.getByText("Museum-grade glass", { exact: false }).first().isVisible(), "spending request inspector renders seeded logged expenses");

    // 4. Admin navigation (Roadmap | Portfolio | Team | Settings).
    await page.goto(`${BASE}/#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    const navTabs = page.locator("header .gp-nav [role=tab]");
    check((await navTabs.count()) === 4, "top nav has four admin tabs (Roadmap | Portfolio | Team | Settings)");
    const navLabels = await navTabs.allInnerTexts();
    check(navLabels[0].startsWith("Roadmap") && navLabels[1].startsWith("Portfolio") && navLabels[2].startsWith("Team") && navLabels[3].startsWith("Settings"),
      `top nav labels match admin sections (${navLabels.map((s) => s.replace(/\s+/g, " ").trim()).join(" | ")})`);
    check((await page.locator('header [role="status"][aria-live="polite"]').count()) === 1, "header keeps sr-only save-status live region");

    // 4a. Live presence cluster in header: few (default 3), many (+N overflow), solo (hidden).
    const presenceRegion = page.locator("header .gp-presence");
    await presenceRegion.waitFor({ state: "visible", timeout: 10000 });
    check((await presenceRegion.getAttribute("aria-label")) === "Active now: 3 colleagues", "presence region shows 3 active colleagues in default sample mode");
    await presenceRegion.locator(".gp-presence-avatar").first().click();
    const presencePopover = page.locator(".gp-presence-popover");
    await presencePopover.waitFor({ state: "visible", timeout: 5000 });
    check(/Active now/.test(await presencePopover.innerText()), "presence popover lists colleague recency");
    await page.keyboard.press("Escape");

    await page.goto(`${BASE}/?presence=many#/`, { waitUntil: "networkidle" });
    await page.locator("header .gp-presence").waitFor({ state: "visible", timeout: 10000 });
    check((await page.locator("header .gp-presence").getAttribute("aria-label")) === "Active now: 8 colleagues", "presence=many shows 8 active colleagues");
    check(await page.locator("header .gp-presence").getByRole("button", { name: /more active colleagues/ }).isVisible(), "presence=many renders +N overflow trigger");

    await page.goto(`${BASE}/?presence=solo#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator("header .gp-presence").count()) === 0, "presence=solo hides the header cluster");

    // 4b. Team screen: renders By exhibition, By person, Workload by month, and fits 390px without horizontal overflow.
    await page.locator("header .gp-nav [role=tab]", { hasText: "Team" }).click();
    await page.waitForURL(/#\/team/, { timeout: 10000 });
    await page.getByRole("heading", { name: "Workload by month" }).waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("heading", { name: "Workload by month" }).isVisible(), "Team screen renders Workload by month chart");
    check(await page.getByRole("button", { name: "By exhibition" }).getAttribute("aria-pressed") === "true", "Team defaults to By exhibition view");
    await page.getByRole("button", { name: "By person" }).click();
    check(await page.getByRole("heading", { name: "People & roles" }).isVisible(), "Team By person view renders People & roles");
    await shot(page, "team-1440");

    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "team-390");
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "Team screen fits 390px viewport without horizontal page overflow");
    await page.setViewportSize({ width: 1440, height: 900 });

    // 4c. Settings screen: all tabs render cleanly.
    await page.locator("header .gp-nav [role=tab]", { hasText: "Settings" }).click();
    await page.waitForURL(/#\/settings/, { timeout: 10000 });
    await page.getByRole("heading", { name: "Settings" }).waitFor({ state: "visible", timeout: 10000 });
    for (const tab of ["Sites & galleries", "Templates", "Key dates", "Archive"]) {
      check(await page.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `Settings: ${tab} tab`);
    }
    check(!(await page.getByRole("tab", { name: /^Configuration/ }).isVisible()), "Settings: Configuration tab hidden for non-customizer");
    await shot(page, "settings-1440");

    // 4d. Portfolio screen (Overview + consolidated Log tab): shows Projects table, switches to Log tab, opens inspector with Delete.
    await page.locator("header .gp-nav [role=tab]", { hasText: "Portfolio" }).click();
    await page.waitForURL(/#\/portfolio/, { timeout: 10000 });
    await page.getByRole("heading", { name: "Portfolio" }).waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("table", { name: "Projects" }).isVisible(), "Portfolio Overview renders Projects table");
    await page.getByRole("tab", { name: /^Log/ }).click();
    await page.waitForURL(/#\/portfolio\/log/, { timeout: 10000 });
    await page.getByRole("table", { name: "Portfolio log" }).waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("table", { name: "Portfolio log" }).isVisible(), "Portfolio Log tab renders portfolio log table");
    await page.locator(".gp-explog-row").first().click();
    const logInspector = page.getByRole("complementary", { name: "Inspector" });
    await logInspector.waitFor({ state: "visible", timeout: 10000 });
    check(await logInspector.getByRole("button", { name: "Delete" }).isVisible(), "admin sees Delete button in log item inspector");
    await logInspector.getByRole("button", { name: "Close", exact: true }).click();
    await logInspector.waitFor({ state: "hidden", timeout: 5000 });

    // 5. Member role boundaries (?role=member): stays on Roadmap, hides Team, Log & Settings, scope pill, New project hidden, assigned vs unassigned RAID editing.
    await page.goto(`${BASE}/?role=member#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator("header .gp-nav [role=tab]").count()) === 1, "member view shows only Roadmap tab (hides Team and Settings)");
    check(await page.getByText(/Member · \d+ project/).isVisible(), "member view renders accurate assigned project scope indicator");
    // Member pill toggles My projects filter on and off cleanly.
    const mineChip = page.getByRole("button", { name: "Remove filter: My projects" });
    const memberPill = page.getByRole("button", { name: "Show my projects on the roadmap" });
    if (!(await mineChip.isVisible())) {
      await memberPill.click();
      await mineChip.waitFor({ state: "visible", timeout: 5000 });
      check(page.url().includes("f.mine=1"), "member pill toggles My projects filter on cleanly");
    }
    await memberPill.click();
    await mineChip.waitFor({ state: "hidden", timeout: 5000 });
    check(!page.url().includes("f.mine=1"), "member pill toggles My projects filter off cleanly");
    check((await page.getByRole("button", { name: "New project" }).count()) === 0, "member view hides New project button");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "roadmap-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    // Navigating directly to #/team, #/portfolio, or #/settings as a member redirects back to Roadmap.
    await page.goto(`${BASE}/?role=member#/team`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/team"), "member visiting #/team is redirected to Roadmap");
    await page.goto(`${BASE}/?role=member#/log`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/log"), "member visiting #/log is redirected to Roadmap");
    await page.goto(`${BASE}/?role=member#/settings`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/settings"), "member visiting #/settings is redirected to Roadmap");
    // Assigned project (prj-408 for Sana Iqbal): New item is available in the Project Sidebar's Project log tab.
    await page.goto(`${BASE}/?role=member&project=prj-408&tab=raid`, { waitUntil: "networkidle" });
    const assignedRail = page.getByRole("complementary", { name: "Inspector" });
    await assignedRail.waitFor({ state: "visible", timeout: 15000 });
    check(await assignedRail.getByRole("button", { name: "New item" }).isVisible(), "member can add log item on an assigned project");
    // Unassigned project (prj-sga for Sana Iqbal): New item is hidden.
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
