/** Home: the stage-gated roadmap, the decisions strip, the side panel and the decision dialog. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Drawer, DrawerBody, DrawerHeader, DrawerHeaderTitle,
  Dropdown, Link, MessageBar, MessageBarBody, Option, Tab, TabList, Tooltip
} from "@fluentui/react-components";
import {
  Add20Regular, ArrowUndo20Regular, ChevronDoubleDown20Regular, ChevronDoubleUp20Regular, Dismiss20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearPersistedUndo, tempId } from "../data/store.ts";
import { fmtDay } from "../domain/dates.ts";
import { buildModel, type Focus, type Zoom } from "../domain/roadmap.ts";
import { decisionsDue, indexPortfolio, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { GateStatus } from "../domain/choices.ts";
import { saveText, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { DecisionsStrip } from "./DecisionsStrip.tsx";
import { Details, detailsTitle } from "./Details.tsx";
import { GateMark } from "./GateMark.tsx";
import { UndoLink, useReturnFocus } from "./bits.tsx";
import { escapeClosesPanel } from "./keys.ts";
import type { Route } from "./route.ts";
import { Timeline, type Selection } from "./Timeline.tsx";

export function useWide(min = 900) {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= min);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= min);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [min]);
  return wide;
}

export function RoadmapScreen({ ctx, route, active }: { ctx: Ctx; route: Route; active: boolean }) {
  const { data, today } = ctx;
  const [zoom, setZoom] = useState<Zoom>("quarter");
  const [focus, setFocus] = useState<Focus>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    // Projects with an undecided gate start expanded: the work in flight is what the roadmap is for.
    const ix = indexPortfolio(data);
    const open = new Set<string>();
    for (const pr of data.projects) {
      const phases = ix.phasesByProject.get(pr.id) ?? [];
      if (phases.some((ph) => { const gate = ix.gateByPhase.get(ph.id); return gate && gate.status !== GateStatus.Passed; })) open.add(pr.id);
    }
    return open;
  });
  const [selection, setSelection] = useState<Selection>();
  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const canEdit = ctx.can("admin");
  const [stripCollapsed, setStripCollapsed] = useState(initialStripCollapsed);
  const [resetting, setResetting] = useState(false);
  const toggleStrip = () => setStripCollapsed((c) => { rememberStrip(!c); return !c; });

  const model = useMemo(() => buildModel(data, { today, zoom, collapsed, expanded, focus }), [data, today, zoom, collapsed, expanded, focus]);
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const agenda = useMemo(() => decisionsDue(model.programmes), [model]);

  const scrolled = useRef(false);
  useEffect(() => {
    if (!active || scrolled.current || !scrollRef.current) return;
    scrolled.current = true;
    scrollRef.current.scrollLeft = Math.max(0, model.scale.x(today) - scrollRef.current.clientWidth * 0.35);
  }, [model, today, active]);

  const selectionRef = useRef<Selection>(undefined);
  const openerRef = useRef<HTMLElement | null>(null);
  const select = useCallback((s: Selection) => {
    // Track who opened the drawer so closing returns focus there (keyboard flow).
    if (s && !selectionRef.current) openerRef.current = document.activeElement as HTMLElement | null;
    selectionRef.current = s;
    setSelection(s);
    if (s) {
      const projectId = s.type === "project" ? s.id
        : s.type === "phase" ? data.phases.find((p) => p.id === s.id)?.projectId
          : s.type === "gate" ? data.gates.find((g) => g.id === s.id)?.projectId : undefined;
      if (projectId) setExpanded((e) => (e.has(projectId) ? e : new Set([...e, projectId])));
    }
  }, [data]);
  useEffect(() => {
    selectionRef.current = selection;
    if (!selection && openerRef.current?.isConnected) { openerRef.current.focus?.(); openerRef.current = null; }
  }, [selection]);

  // Deep links: #/?gate=<id> opens that gate (from the portfolio and project pages).
  const routeSel = route.view === "roadmap" ? route.select : undefined;
  // Identity, not type/id: after closing the drawer, going to the same deep link re-requests it.
  useEffect(() => { if (routeSel) select(routeSel); }, [routeSel]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (selection && !deciding && escapeClosesPanel(e)) setSelection(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, deciding, active]);

  const goToday = () => { if (scrollRef.current) scrollRef.current.scrollTo({ left: Math.max(0, model.scale.x(today) - scrollRef.current.clientWidth * 0.35), behavior: "smooth" }); };
  const allExpanded = model.programmes.every((p) => expanded.has(p.project.id));

  const t = selection ? detailsTitle(selection, data, model.programmes) : undefined;
  const panel = selection && t && (
    <Drawer type={wide ? "inline" : "overlay"} position="end" open size="medium" separator className="gp-drawer"
      onOpenChange={(_, d) => { if (!d.open) setSelection(undefined); }}>
      <DrawerHeader>
        <DrawerHeaderTitle action={<Button appearance="subtle" aria-label="Close" icon={<Dismiss20Regular />} onClick={() => setSelection(undefined)} />}>
          <span className="gp-kicker">{t.kicker}</span>
          <span className="gp-drawer-title">{t.title}</span>
        </DrawerHeaderTitle>
      </DrawerHeader>
      <DrawerBody>
        <Details data={data} ix={ix} programmes={model.programmes} selection={selection} today={today} canEdit={canEdit}
          onSelect={select} apply={(l, c) => ctx.apply(l, c, "admin")} refuse={(r) => ctx.toast(r, "warning")}
          onDecide={(plan, programme) => setDeciding({ plan, programme })}
          onOpenProject={(id) => ctx.go({ view: "project", id, tab: "overview" })} />
      </DrawerBody>
    </Drawer>
  );

  const nextOpening = model.programmes.map((p) => p.project.opening).filter((d): d is string => !!d && d >= today).sort()[0];

  return (
    <div className="gp-main" hidden={!active}>
      <div className="gp-work">
        <div className="gp-toolbar" role="toolbar" aria-label="Roadmap tools">
          <h1 className="gp-title">Roadmap</h1>
          <TabList size="small" selectedValue={focus} onTabSelect={(_, d) => setFocus(d.value as Focus)} aria-label="Focus">
            <Tab value="all">All</Tab>
            <Tab value="decisions">Decisions due</Tab>
            <Tab value="risk">At risk</Tab>
          </TabList>
          <span className="gp-spacer" />
          {/* View: how the timeline is framed. */}
          <div className="gp-toolgroup" role="group" aria-label="View">
            <Tooltip content={allExpanded ? "Collapse all projects" : "Expand all projects"} relationship="label">
              <Button appearance="subtle" size="small" icon={allExpanded ? <ChevronDoubleUp20Regular /> : <ChevronDoubleDown20Regular />}
                onClick={() => setExpanded(allExpanded ? new Set() : new Set(model.programmes.map((p) => p.project.id)))} />
            </Tooltip>
            <Button appearance="subtle" size="small" onClick={goToday}>Today</Button>
            <Dropdown size="small" className="gp-zoom" aria-label="Zoom" value={ZOOM_LABEL[zoom]}
              selectedOptions={[zoom]} onOptionSelect={(_, d) => setZoom(d.optionValue as Zoom)}>
              {ZOOMS.map((z) => <Option key={z} value={z} text={ZOOM_LABEL[z]}>{ZOOM_LABEL[z]}</Option>)}
            </Dropdown>
          </div>
          {/* Edit: changes to the plan. */}
          <div className="gp-toolgroup" role="group" aria-label="Edit">
            <Tooltip content={ctx.canUndo ? `Undo: ${ctx.undoLabel}` : "Nothing to undo"} relationship="label">
              <Button appearance="subtle" size="small" icon={<ArrowUndo20Regular />} disabled={!ctx.canUndo} onClick={ctx.undo} />
            </Tooltip>
            {canEdit && <Button appearance="primary" size="small" icon={<Add20Regular />} onClick={() => ctx.newProject()}>New project</Button>}
          </div>
        </div>
        {ctx.save.kind === "error" && (
          <MessageBar intent="error"><MessageBarBody>{ctx.save.message}. The change was undone.</MessageBarBody></MessageBar>
        )}
        {focus === "all" && <DecisionsStrip items={agenda} selection={selection} today={today} collapsed={stripCollapsed} onToggle={toggleStrip} onSelect={select} />}
        <Timeline model={model} zoom={zoom} today={today} selection={selection} onSelect={select} scrollRef={scrollRef}
          collapsed={collapsed}
          onToggleLocation={(id) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
          onToggleProject={(id) => setExpanded((e) => { const n = new Set(e); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />
        <footer className="gp-status" role="status">
          <span>{saveText(ctx.save)}</span>
          <UndoLink ctx={ctx} />
          <span>{model.shown === model.total ? `${model.total} projects` : `${model.shown} of ${model.total} projects`}</span>
          {nextOpening && <span className="gp-status-next">Next opening {fmtDay(nextOpening)}</span>}
          <span className="gp-spacer" />
          <Legend />
          {!canEdit && <span className="gp-readonly">Read-only</span>}
          {ctx.source.kind === "sample" && <Link as="button" onClick={() => setResetting(true)}>Reset sample</Link>}
        </footer>
      </div>
      {panel}
      {resetting && <ResetSampleDialog onCancel={() => setResetting(false)} onReset={() => {
        clearPersistedUndo(); // the journal holds seed-row ids: stale undo would re-edit the fresh rows
        (ctx.source.adapter as { reset?: () => void }).reset?.();
        location.reload();
      }} />}
      {deciding && (
        <DecisionDialog plan={deciding.plan} programme={deciding.programme} today={today} defaultBy={ctx.user ?? "Exhibitions committee"}
          onCancel={() => setDeciding(undefined)}
          onSubmit={(out) => {
            const g = deciding.plan.gate!;
            out.creates.forEach((c) => { c.record.id = tempId("gd"); });
            ctx.apply(`${g.label ?? g.name} decision recorded`, out, "admin");
            setDeciding(undefined);
          }} />
      )}
    </div>
  );
}

/** Confirms the one destructive action on the roadmap; closing returns focus to the link that opened it. */
function ResetSampleDialog({ onCancel, onReset }: { onCancel(): void; onReset(): void }) {
  useReturnFocus();
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <DialogBody>
          <DialogTitle>Reset the sample data?</DialogTitle>
          <DialogContent>Edits made in this browser are cleared and the seeded portfolio is loaded again. This can't be undone.</DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onCancel}>Cancel</Button>
            <Button className="gp-btn-danger" onClick={onReset}>Reset sample</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

const ZOOMS: Zoom[] = ["day", "month", "quarter", "year"];
const ZOOM_LABEL: Record<Zoom, string> = { day: "Days", month: "Months", quarter: "Quarters", year: "Years" };

/* The decisions strip remembers being collapsed per browser (a viewer convenience, not shared state). Until the
   viewer chooses, it starts collapsed on short screens, where the cards would leave the timeline a few rows. */
const STRIP_KEY = "gp.decisionsStrip";
function initialStripCollapsed(): boolean {
  try {
    const v = localStorage.getItem(STRIP_KEY);
    if (v === "collapsed") return true;
    if (v === "open") return false;
  } catch { /* storage blocked: fall back to the screen-height default */ }
  return typeof window !== "undefined" && window.innerHeight < 820;
}
function rememberStrip(collapsed: boolean) {
  try { localStorage.setItem(STRIP_KEY, collapsed ? "collapsed" : "open"); } catch { /* not remembered; still works */ }
}

function Legend() {
  return (
    <details className="gp-legend">
      <summary>Key</summary>
      <div className="gp-legend-pop">
        <span><i className="gp-key-bar is-done" />Phase, gate passed</span>
        <span><i className="gp-key-bar is-active" />Phase in flight</span>
        <span><i className="gp-key-bar is-locked" />Locked until the gate before it passes</span>
        <span><i className="gp-key-bar is-ghost" />Planned dates, before a slip</span>
        <span><i className="gp-key-bar gp-key-run" />Open to public</span>
        <span className="gp-legend-gates">
          <span><GateMark state="passed" size={14} /> Passed</span>
          <span><GateMark state="conditional" size={14} /> Conditional go</span>
          <span><GateMark state="upcoming" readiness={40} size={14} /> Fills as criteria are met</span>
          <span><GateMark state="overdue" size={14} /> Overdue or on hold</span>
        </span>
        <span className="gp-legend-gates">
          <span><i className="gp-key-kd is-closure" /> Closure</span>
          <span><i className="gp-key-kd is-holiday" /> Holiday</span>
          <span><i className="gp-key-kd is-event" /> Special event</span>
          <span><i className="gp-key-kd is-other" /> Other key date</span>
        </span>
      </div>
    </details>
  );
}
