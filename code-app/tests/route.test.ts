import test from "node:test";
import assert from "node:assert/strict";
import { assignmentInspector, canCopyLink, formatRoute, inspectorOfRoute, itemLink, parseRoute, projectOfRoute, resolveAppBase, routeFromParams, routeFromQuery, sanitizeRoute, viewLink, withoutInspector, withOpen } from "../src/ui/route.ts";

test("route: copy-link buttons belong only on actionable records — scope, budget, and log items", () => {
  assert.equal(canCopyLink("workplan"), true);
  assert.equal(canCopyLink("request"), true);
  assert.equal(canCopyLink("raid"), true);
  assert.equal(canCopyLink("phase"), false, "a phase link lands on a schedule bar with nothing to act on");
  assert.equal(canCopyLink("gate"), false);
  assert.equal(canCopyLink("gallery"), false);
});

test("route: roadmap filters round-trip through the link, alongside a selection", () => {
  const r = { view: "roadmap" as const, filter: { site: "loc 1", gallery: "g/2" }, select: { type: "gate" as const, id: "gt-9" } };
  assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.equal(formatRoute({ view: "roadmap" }), "#/");
  assert.deepEqual(parseRoute("#/?gate=x"), { view: "roadmap", select: { type: "gate", id: "x" } });
  assert.deepEqual(parseRoute("#/?f.project=p1"), { view: "roadmap", filter: { project: "p1" } }, "a filter alone opens nothing");
});

test("route: records open over the Roadmap, and older links still land", () => {
  const onRoadmap = { view: "roadmap" as const, select: { type: "project" as const, id: "p1", tab: "spending" as const } };
  assert.equal(formatRoute(onRoadmap), "#/?project=p1&tab=spending");
  assert.deepEqual(parseRoute(formatRoute(onRoadmap)), onRoadmap);
  assert.deepEqual(parseRoute("#/?project=p1"), { view: "roadmap", select: { type: "project", id: "p1" } }, "Overview is the default tab");
  assert.equal(formatRoute({ view: "roadmap", select: { type: "project", id: "p1", tab: "overview" } }), "#/?project=p1");
  assert.deepEqual(parseRoute("#/project/p1/plan"), { view: "roadmap", select: { type: "project", id: "p1", tab: "plan" } }, "an old project link opens it over the roadmap");
  assert.deepEqual(parseRoute("#/project/p1"), { view: "roadmap", select: { type: "project", id: "p1" } });
  assert.deepEqual(parseRoute("#/?phase=ph1&f.site=s"), { view: "roadmap", filter: { site: "s" }, select: { type: "phase", id: "ph1" } });
  assert.deepEqual(parseRoute("#/?project=p1&tab=nonsense"), { view: "roadmap", select: { type: "project", id: "p1" } }, "an unknown tab falls back to Overview");
});

test("route: retired paths redirect to the Roadmap, keeping record, work, and filter params", () => {
  assert.deepEqual(parseRoute("#/portfolio"), { view: "roadmap" });
  assert.deepEqual(parseRoute("#/portfolio/team"), { view: "roadmap" });
  assert.deepEqual(parseRoute("#/portfolio/assignments?gate=g1"), { view: "roadmap", select: { type: "gate", id: "g1" } });
  assert.deepEqual(parseRoute("#/portfolio?project=p1&tab=spending&item=ex-1"), { view: "roadmap", select: { type: "project", id: "p1", tab: "spending", item: "ex-1" } });
  assert.deepEqual(parseRoute("#/log?f.site=s1&raid=r1"), { view: "roadmap", filter: { site: "s1" }, select: { type: "raid", id: "r1" } });
  assert.deepEqual(parseRoute("#/team?work=1"), { view: "roadmap", work: true });
  assert.deepEqual(parseRoute("#/settings?gallery=gal-1"), { view: "roadmap", select: { type: "gallery", id: "gal-1" } });
  assert.deepEqual(parseRoute("#/setup"), { view: "roadmap" });
  // …and they format back as plain Roadmap links.
  assert.equal(formatRoute(parseRoute("#/portfolio/log?f.site=s1&raid=r1")), "#/?f.site=s1&raid=r1");
  assert.equal(formatRoute(parseRoute("#/settings")), "#/");
});

test("route: withOpen preserves the underlying screen and layers inspector drawers over an open project", () => {
  const r = { view: "roadmap" as const, filter: { site: "s" } };
  assert.deepEqual(withOpen(r, { type: "gate", id: "g" }), { ...r, select: { type: "gate", id: "g" } });
  assert.deepEqual(withOpen({ ...r, select: { type: "gate", id: "g" } }, undefined), r);

  // Layering an inspector drawer over an open project workspace:
  const inProj = { view: "roadmap" as const, select: { type: "project" as const, id: "p1", tab: "plan" as const } };
  const layered = withOpen(inProj, { type: "gate", id: "g1" });
  assert.deepEqual(layered, { view: "roadmap", select: { type: "project", id: "p1", tab: "plan", inspect: { type: "gate", id: "g1" } } });
  assert.equal(formatRoute(layered), "#/?project=p1&tab=plan&gate=g1");
  assert.deepEqual(parseRoute("#/?project=p1&tab=plan&gate=g1"), layered);

  // A standalone inspector record over the Roadmap:
  const reqOnRoadmap = withOpen({ view: "roadmap" }, { type: "request", id: "ex-1" });
  assert.equal(formatRoute(reqOnRoadmap), "#/?request=ex-1");
  assert.deepEqual(parseRoute("#/?request=ex-1"), reqOnRoadmap);
  // Legacy full=1 and /project/:id/:tab links resolve cleanly to the unified Project Sidebar without emitting full=1:
  assert.deepEqual(parseRoute("#/?project=p1&full=1"), { view: "roadmap", select: { type: "project", id: "p1" } });
  assert.equal(formatRoute({ view: "roadmap", select: { type: "project", id: "p1", tab: "plan" } }), "#/?project=p1&tab=plan");

  // Replacing an open project with a standalone inspector (e.g., clicking another project's gate on the live Roadmap):
  assert.deepEqual(withOpen(inProj, { type: "gate", id: "g2" }, true), { view: "roadmap", select: { type: "gate", id: "g2" } });

  const raidOnRoadmap = withOpen({ view: "roadmap", work: true }, { type: "raid", id: "r-9" });
  assert.equal(formatRoute(raidOnRoadmap), "#/?work=1&raid=r-9");
  assert.deepEqual(parseRoute("#/?work=1&raid=r-9"), raidOnRoadmap);
});

test("route: a deep link's query parameters open the record over the Roadmap (the emailed button's form)", () => {
  assert.deepEqual(routeFromQuery("?gate=g1"), { view: "roadmap", select: { type: "gate", id: "g1" } });
  assert.deepEqual(routeFromQuery("?phase=ph1"), { view: "roadmap", select: { type: "phase", id: "ph1" } });
  assert.deepEqual(routeFromQuery("?project=p1&tab=raid&item=x1"), { view: "roadmap", select: { type: "project", id: "p1", tab: "raid", item: "x1" } });
  assert.deepEqual(routeFromQuery("?work=1&project=p1&tab=spending&item=ex-1"), { view: "roadmap", work: true, select: { type: "project", id: "p1", tab: "spending", item: "ex-1" } });
  assert.deepEqual(routeFromQuery("?work=1&gate=g1"), { view: "roadmap", work: true, select: { type: "gate", id: "g1" } });
  // Retired view params no longer route anywhere special:
  assert.equal(routeFromQuery("?view=team"), undefined);
  assert.equal(routeFromQuery("?view=portfolio"), undefined);
  assert.deepEqual(routeFromQuery("?view=team&gate=g1"), { view: "roadmap", select: { type: "gate", id: "g1" } }, "a record param still opens, the retired view is ignored");
  assert.equal(routeFromQuery(""), undefined, "no parameters: nothing to open");
  assert.equal(routeFromQuery("?source=dataverse"), undefined, "the host's own parameters stay out of the route");
});

test("route: triage filter flags f.mine and f.attention round-trip", () => {
  const r = { view: "roadmap" as const, filter: { site: "s1", mine: true, attention: true } };
  assert.equal(formatRoute(r), "#/?f.site=s1&f.mine=1&f.attention=1");
  assert.deepEqual(parseRoute(formatRoute(r)), r);
});

test("route: My Work sidebar round-trips through hash and query deep links", () => {
  const work = { view: "roadmap" as const, work: true };
  assert.equal(formatRoute(work), "#/?work=1");
  assert.deepEqual(parseRoute(formatRoute(work)), work);
  assert.deepEqual(parseRoute("#/my-work"), work);

  const withGate = { view: "roadmap" as const, work: true, select: { type: "gate" as const, id: "g1" } };
  assert.equal(formatRoute(withGate), "#/?work=1&gate=g1");
  assert.deepEqual(parseRoute(formatRoute(withGate)), withGate);

  assert.deepEqual(routeFromQuery("?work=1"), work);
  assert.deepEqual(routeFromQuery("?view=my-work"), work);
  assert.deepEqual(routeFromQuery("?work=1&gate=g1"), withGate);
});

test("route: withoutInspector closes only the drawer while preserving an open project workspace", () => {
  const layered = parseRoute("#/?project=p1&tab=plan&gate=g1");
  assert.equal(projectOfRoute(layered)?.id, "p1");
  assert.deepEqual(inspectorOfRoute(layered), { type: "gate", id: "g1" });
  const closedDrawer = withoutInspector(layered);
  assert.equal(formatRoute(closedDrawer), "#/?project=p1&tab=plan");
  assert.equal(inspectorOfRoute(closedDrawer), undefined);
  assert.equal(projectOfRoute(closedDrawer)?.id, "p1");

  const standalone = parseRoute("#/portfolio/team?request=ex-2");
  assert.deepEqual(standalone, { view: "roadmap", select: { type: "request", id: "ex-2" } });
  assert.deepEqual(withoutInspector(standalone), { view: "roadmap" });
  assert.equal(formatRoute(withoutInspector(standalone)), "#/");

  const onRetired = parseRoute("#/settings?gallery=gal-1");
  assert.deepEqual(onRetired, { view: "roadmap", select: { type: "gallery", id: "gal-1" } });
  assert.equal(formatRoute(onRetired), "#/?gallery=gal-1");
  assert.equal(formatRoute(withoutInspector(onRetired)), "#/");
});

test("route: itemLink builds Power-Apps- and hash-compatible deep links without forcing My Hub", () => {
  const playUrl = "https://apps.powerapps.com/play/e/env-1/a/app-1/";
  const raidUrl = itemLink(playUrl, { type: "raid", id: "rd 1" });
  assert.equal(raidUrl, "https://apps.powerapps.com/play/e/env-1/a/app-1?raid=rd+1#/?raid=rd+1");
  const u = new URL(raidUrl);
  assert.deepEqual(routeFromQuery(u.search), { view: "roadmap", select: { type: "raid", id: "rd 1" } });
  assert.deepEqual(parseRoute(u.hash), { view: "roadmap", select: { type: "raid", id: "rd 1" } });

  const projUrl = itemLink("https://apps.powerapps.com/play/e/env-1/a/app-1?tenantId=t1#/", { type: "project", id: "p1", tab: "spending" });
  assert.equal(projUrl, "https://apps.powerapps.com/play/e/env-1/a/app-1?tenantId=t1&project=p1&tab=spending#/?project=p1&tab=spending");
  const pu = new URL(projUrl);
  assert.deepEqual(routeFromQuery(pu.search), { view: "roadmap", select: { type: "project", id: "p1", tab: "spending" } });

  assert.equal(resolveAppBase("  https://example.com/app  "), "https://example.com/app");
  assert.equal(resolveAppBase("   "), "");
});

test("route: assignmentInspector maps every assignment target to its inspector drawer", () => {
  assert.deepEqual(assignmentInspector({ type: "gate", id: "g1" }), { type: "gate", id: "g1" });
  assert.deepEqual(assignmentInspector({ type: "phase", id: "ph1" }), { type: "phase", id: "ph1" });
  assert.deepEqual(assignmentInspector({ type: "project", id: "p1", tab: "raid", item: "r1" }), { type: "raid", id: "r1" });
  assert.deepEqual(assignmentInspector({ type: "project", id: "p1", tab: "spending", item: "e1" }), { type: "request", id: "e1" });
});

test("checklist item deep links carry gate + item through itemLink, parseRoute and routeFromQuery", () => {
  const url = itemLink("https://apps.powerapps.com/play/e/env/a/app", { type: "gate", id: "g1", item: "crit-1" });
  assert.equal(url, "https://apps.powerapps.com/play/e/env/a/app?gate=g1&item=crit-1#/?gate=g1&item=crit-1");
  assert.deepEqual(parseRoute("#/?gate=g1&item=crit-1"), { view: "roadmap", select: { type: "gate", id: "g1", item: "crit-1" } });
  assert.deepEqual(routeFromQuery("?gate=g1&item=crit-1"), { view: "roadmap", select: { type: "gate", id: "g1", item: "crit-1" } });
});

test("routeFromParams extracts Power Apps host queryParams into a deep-link route", () => {
  assert.equal(routeFromParams(undefined), undefined);
  assert.equal(routeFromParams({ tenantId: "t1", hidenavbar: "true" }), undefined);
  assert.deepEqual(
    routeFromParams({ work: "1", gate: "g-1", tenantId: "t1" }),
    { view: "roadmap", work: true, select: { type: "gate", id: "g-1" } }
  );
  assert.deepEqual(
    routeFromParams({ work: "1", project: "p-1", tab: "raid", item: "r-1" }),
    { view: "roadmap", work: true, select: { type: "project", id: "p-1", tab: "raid", item: "r-1" } }
  );
  assert.deepEqual(
    routeFromParams({ "f.site": "loc-ram", "f.mine": "1", tenantId: "t1" }),
    { view: "roadmap", filter: { site: "loc-ram", mine: true } }
  );
});

test("route: viewLink builds Power-Apps- and hash-compatible filtered Roadmap links", () => {
  const playUrl = "https://apps.powerapps.com/play/e/env-1/a/app-1/";
  const url = viewLink(playUrl, { site: "loc-ram", mine: true });
  assert.equal(url, "https://apps.powerapps.com/play/e/env-1/a/app-1?f.site=loc-ram&f.mine=1#/?f.site=loc-ram&f.mine=1");
  const u = new URL(url);
  assert.deepEqual(routeFromQuery(u.search), { view: "roadmap", filter: { site: "loc-ram", mine: true } });
  assert.deepEqual(parseRoute(u.hash), { view: "roadmap", filter: { site: "loc-ram", mine: true } });
  assert.equal(viewLink(playUrl, {}), "https://apps.powerapps.com/play/e/env-1/a/app-1#/");
});

test("sanitizeRoute falls back cleanly when spending feature flag is off", () => {
  const off = { spending: false, emailAutomation: false };
  const on = { spending: true, emailAutomation: false };
  const spendTab = parseRoute("#/?project=p1&tab=spending&item=e1");
  assert.deepEqual(sanitizeRoute(spendTab, off), { view: "roadmap", select: { type: "project", id: "p1", tab: "plan" } });
  assert.deepEqual(sanitizeRoute(spendTab, on), spendTab);

  const reqSub = parseRoute("#/?project=p1&tab=plan&request=e1");
  assert.deepEqual(sanitizeRoute(reqSub, off), { view: "roadmap", select: { type: "project", id: "p1", tab: "plan" } });

  const standaloneReq = parseRoute("#/?request=e1");
  assert.deepEqual(sanitizeRoute(standaloneReq, off), { view: "roadmap" });
});
