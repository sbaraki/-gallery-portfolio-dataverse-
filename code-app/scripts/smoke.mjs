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

    // 1. Admin Roadmap loads collapsed, read-only by default, with Roadmap nav tab and corner Settings gear (Portfolio hidden).
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 20000 });
    const navTabs = page.locator("header .gp-nav [role=tab]");
    check((await navTabs.count()) === 1, "top nav has one primary tab (Roadmap; Portfolio hidden, Settings in corner)");
    const navLabels = await navTabs.allInnerTexts();
    check(navLabels[0].startsWith("Roadmap"),
      `top nav label is Roadmap (${navLabels.map((s) => s.replace(/\s+/g, " ").trim()).join(" | ")})`);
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
    await shot(page, "roadmap-1440");

    // 1b. Option A progressive disclosure: click project -> Quick-Peek popover -> Open project -> Centered 3-tab WorkspaceModal.
    await page.locator(".gp-row-project .gp-namebtn", { hasText: "408 special exhibition" }).click();
    const projPeek = page.locator('.gp-peek[data-peek="project"]');
    await projPeek.waitFor({ state: "visible", timeout: 10000 });
    check(await page.getByRole("grid", { name: "Roadmap" }).isVisible(), "Roadmap stays full-width behind Project Quick-Peek");
    await shot(page, "project-peek-1440");

    await projPeek.getByRole("button", { name: "Open project" }).click();
    const modal = page.getByRole("dialog", { name: "Inspector" });
    await modal.waitFor({ state: "visible", timeout: 15000 });
    for (const tab of ["Schedule & Gates", "Spending", "Log & Team"]) {
      check(await modal.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `project modal: ${tab} tab`);
    }
    await modal.getByRole("list", { name: "Project phases" }).waitFor({ state: "visible", timeout: 10000 });
    const gateBtn = modal.locator(".gp-inline-gate").first();
    if (await gateBtn.count()) {
      await gateBtn.click();
      const backBtn = modal.getByRole("button", { name: /Schedule & Gates$/ });
      await backBtn.waitFor({ state: "visible", timeout: 10000 });
      check(await backBtn.isVisible(), "drilling into a gate shows back button to Schedule & Gates");
      await backBtn.click();
      await modal.getByRole("list", { name: "Project phases" }).waitFor({ state: "visible", timeout: 10000 });
    }
    await modal.getByRole("tab", { name: /^Spending/ }).click();
    const approveBtn = modal.getByRole("button", { name: "Approve", exact: true }).first();
    await approveBtn.waitFor({ state: "visible", timeout: 5000 });
    await approveBtn.click();
    const dlg = page.getByRole("dialog").last();
    const confirmApprove = dlg.getByRole("button", { name: /^Approve / });
    await confirmApprove.waitFor({ state: "visible", timeout: 5000 });
    check(!(await confirmApprove.isDisabled()), "Approve EO dialog does not block on file attachment");
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await confirmApprove.waitFor({ state: "hidden", timeout: 5000 });
    await modal.getByRole("tab", { name: /^Log & Team/ }).click();
    await modal.getByRole("heading", { name: "Project log" }).waitFor({ state: "visible", timeout: 10000 });
    check(await modal.getByRole("heading", { name: "Project log" }).isVisible(), "Log & Team tab shows Project log");
    check(await modal.getByRole("heading", { name: "Project team" }).isVisible(), "Log & Team tab shows Project team");
    await shot(page, "project-modal-1440");
    await modal.getByRole("button", { name: "Close", exact: true }).click();
    await modal.waitFor({ state: "hidden", timeout: 5000 });

    // 1c. Gate Quick-Peek from Next gates agenda bar, dismisses on Escape.
    await page.locator(".gp-agenda-item").first().click();
    const gatePeek = page.locator('.gp-peek[data-peek="gate"]');
    await gatePeek.waitFor({ state: "visible", timeout: 10000 });
    check(await gatePeek.getByRole("button", { name: "Full details" }).isVisible(), "Gate Quick-Peek offers Full details");
    await page.keyboard.press("Escape");
    await gatePeek.waitFor({ state: "hidden", timeout: 5000 });

    // 1d. Admin My work floating drawer starts closed, opens to PM queue and switches to Assigned to me.
    const myWorkBtn = page.getByRole("button", { name: /^My work/i });
    check((await myWorkBtn.getAttribute("aria-pressed")) === "false", "My work drawer starts closed for admin");
    await myWorkBtn.click();
    const myWorkDrawer = page.getByRole("dialog", { name: "My work" });
    await myWorkDrawer.waitFor({ state: "visible", timeout: 10000 });
    check(await myWorkDrawer.getByRole("region", { name: "Needs approval" }).isVisible(), "admin PM queue shows Needs approval section");
    check(await myWorkDrawer.getByRole("region", { name: "Log alerts" }).isVisible(), "admin PM queue shows Log alerts section");
    await myWorkDrawer.getByRole("button", { name: /^Assigned to me/ }).click();
    for (const tab of ["To do", "Waiting", "Done"]) {
      check(await myWorkDrawer.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `admin Assigned to me shows ${tab} tab`);
    }
    await myWorkDrawer.getByRole("button", { name: "Close My work", exact: true }).click();
    await myWorkDrawer.waitFor({ state: "hidden", timeout: 5000 });

    // 1e. Unified Filter popover on Roadmap filters by Site, renders a removable active chip, and clears cleanly.
    const filterBtn = page.locator(".gp-filter-trigger").first();
    await filterBtn.click();
    await page.getByRole("combobox", { name: "Site" }).click();
    await page.getByRole("option").nth(1).click();
    const activeChip = page.locator(".gp-filter-chip").first();
    await activeChip.waitFor({ state: "visible", timeout: 5000 });
    check(await activeChip.isVisible(), "Roadmap Filter popover creates a styled removable filter chip");
    await activeChip.click();
    await activeChip.waitFor({ state: "hidden", timeout: 5000 });

    // 1f. Portfolio route redirects quietly to Roadmap while Portfolio is hidden.
    await page.goto(BASE + "/#/portfolio", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/portfolio"), "hidden Portfolio redirects quietly to Roadmap");

    // 2. A gate deep link opens in the centered WorkspaceModal with requirements, decision trail, and actions.
    await page.goto(`${BASE}/?gate=gate-408-g3`, { waitUntil: "networkidle" });
    const gateModal = page.getByRole("dialog", { name: "Inspector" });
    await gateModal.waitFor({ state: "visible", timeout: 20000 });
    const gateText = await gateModal.innerText();
    check(/Requirements/.test(gateText), "gate modal shows its requirements");
    check(/Decisions/.test(gateText), "gate modal shows the decision trail");
    check(/\bEdit\b/.test(gateText) && /Record decision|Change decision/.test(gateText), "gate modal offers its actions");
    await shot(page, "gate-modal-1440");

    // 3. A spending request deep link opens in the centered WorkspaceModal with its logged expenses.
    await page.goto(`${BASE}/?request=ex-408m-case`, { waitUntil: "networkidle" });
    const reqModal = page.getByRole("dialog", { name: "Inspector" });
    await reqModal.waitFor({ state: "visible", timeout: 20000 });
    check(await reqModal.getByText("Museum-grade glass", { exact: false }).first().isVisible(), "spending request modal renders seeded logged expenses");

    // 4. Settings screen: opens via corner Settings gear icon and all tabs render cleanly.
    await page.goto(BASE + "/#/", { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).click();
    await page.getByRole("heading", { name: "Settings" }).waitFor({ state: "visible", timeout: 10000 });
    for (const tab of ["Sites & galleries", "Templates", "Key dates", "Archive"]) {
      check(await page.getByRole("tab", { name: new RegExp("^" + tab) }).isVisible(), `Settings: ${tab} tab`);
    }
    check(!(await page.getByRole("tab", { name: /^Configuration/ }).isVisible()), "Settings: Configuration tab hidden for non-customizer");
    await shot(page, "settings-1440");

    // 5. Member role boundaries (?role=member): stays on Roadmap, My work closed by default, My projects toggle, New project hidden, assigned vs unassigned RAID editing.
    await page.goto(`${BASE}/?role=member#/`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check((await page.locator("header .gp-nav [role=tab]").count()) === 1, "member view shows only Roadmap tab");
    check((await page.locator("header .gp-header-end").getByRole("button", { name: "Settings" }).count()) === 0,
      "member view hides Settings gear icon");
    check((await page.getByRole("button", { name: /^My work/i }).getAttribute("aria-pressed")) === "false", "My work drawer starts closed for member");
    check(await page.getByText(/My projects \(\d+\)/).isVisible(), "member view renders clear My projects toggle");
    const mineChip = page.getByRole("button", { name: "Remove filter: My projects" });
    const memberPill = page.getByRole("button", { name: "Filter to my projects" });
    if (!(await mineChip.isVisible())) {
      await memberPill.click();
      await mineChip.waitFor({ state: "visible", timeout: 5000 });
      check(page.url().includes("f.mine=1"), "My projects toggle turns My projects filter on cleanly");
    }
    await memberPill.click();
    await mineChip.waitFor({ state: "hidden", timeout: 5000 });
    check(!page.url().includes("f.mine=1"), "My projects toggle turns My projects filter off cleanly");
    check((await page.getByRole("button", { name: "New project" }).count()) === 0, "member view hides New project button");
    await page.setViewportSize({ width: 390, height: 844 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "Roadmap fits 390px viewport without horizontal page overflow");
    await shot(page, "roadmap-390");
    await page.setViewportSize({ width: 1440, height: 900 });

    // Direct URLs to #/portfolio or #/settings redirect to Roadmap for members.
    await page.goto(`${BASE}/?role=member#/settings`, { waitUntil: "networkidle" });
    await page.getByRole("grid", { name: "Roadmap" }).waitFor({ timeout: 15000 });
    check(!page.url().includes("#/settings"), "member visiting #/settings is redirected to Roadmap");

    // Assigned project (prj-408 for Sana Iqbal): New item is available in Log & Team tab.
    await page.goto(`${BASE}/?role=member&project=prj-408&tab=raid`, { waitUntil: "networkidle" });
    const assignedModal = page.getByRole("dialog", { name: "Inspector" });
    await assignedModal.waitFor({ state: "visible", timeout: 15000 });
    check(await assignedModal.getByRole("button", { name: "New item" }).isVisible(), "member can add log item on an assigned project");

    // Unassigned project (prj-sga for Sana Iqbal): New item is hidden.
    await page.goto(`${BASE}/?role=member&project=prj-sga&tab=raid`, { waitUntil: "networkidle" });
    const unassignedModal = page.getByRole("dialog", { name: "Inspector" });
    await unassignedModal.waitFor({ state: "visible", timeout: 15000 });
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
