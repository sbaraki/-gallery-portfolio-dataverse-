/** My work rail: the "Waiting On Me" stream (docs/my-work-stream/README.md) — one urgency-ordered list of what
 *  waits on the viewer, docked beside the Roadmap on wide screens and a full-screen sheet on narrow. Role is a
 *  lens over the same stream: the PM lens adds the spending decision rows, the member lens is their assignments.
 *  The stream holds only what waits on the viewer — work waiting on an approver and finished work stay out.
 *  Clicking a row or its one primary action opens the in-rail DetailsSheet — never a Project Modal. Row actions
 *  come from the domain state machine (domain/waitingOn.ts), never from feature flags. */
import { Button, Checkbox, OverlayDrawer, Tooltip } from "@fluentui/react-components";
import { ArrowLeft16Regular, ArrowRight12Regular, Dismiss20Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FEATURES } from "../config/features.ts";
import { myProjectIds } from "../domain/access.ts";
import type { AssignmentTarget } from "../domain/assignments.ts";
import { isSubtaskDone, toggleSubtask } from "../domain/components.ts";
import { buildNonWorkingSet, fmtDay } from "../domain/dates.ts";
import { projectView } from "../domain/project.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense } from "../domain/types.ts";
import { actionableCount, waitingOn, type StreamItem } from "../domain/waitingOn.ts";
import { isPm } from "./approval.ts";
import { ItemLink, money, SaveErrorBar, ShowAll, UndoLink, useShowAll } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { detailsTitle } from "./Details.tsx";
import { DetailsSheet, DiscardDialog, hasAnyDrafts, useDesktopDock } from "./Modal.tsx";
import { RecordInspectorBody, recordExists, recordPlace } from "./Records.tsx";
import { myName } from "./Requirements.tsx";
import { assignmentInspector, canCopyLink, type InspectorOpen } from "./route.ts";
import { DecisionDialogs } from "./SpendingTab.tsx";

function matchesInspector(target: AssignmentTarget, insp?: InspectorOpen): boolean {
  if (!insp) return false;
  const t = assignmentInspector(target);
  return t.type === insp.type && t.id === insp.id;
}

/** The viewer's stream plus the header badge count (only rows whose move is theirs now). */
export function useMyStream(ctx: Ctx) {
  const me = myName(ctx);
  const pm = isPm(ctx);
  return useMemo(() => {
    if (!me) return { me: undefined, items: [] as StreamItem[], badge: { total: 0, overdue: 0 } };
    const ix = indexPortfolio(ctx.data);
    const nw = buildNonWorkingSet(ctx.data.keyDates);
    const programmes = ctx.data.projects.map((p) => planProject(p, ix, ctx.today, nw));
    const items = waitingOn(ctx.data, programmes, ctx.today, me, { includeSpending: FEATURES.spending, pm });
    return { me, items, badge: actionableCount(items) };
  }, [ctx.data, ctx.today, me, pm]);
}

type WorkSheet =
  | { kind: "inspect"; item: InspectorOpen }
  | { kind: "decide"; expense: Expense; action: "draft" | "approve" | "return" };

/** Rows past this many hold back behind the existing Show all control (the vertical journey's pattern). */
const HOLD_BACK = 6;

export function MyWorkSidebar({ ctx, onClose }: { ctx: Ctx; onClose(): void }) {
  const { data, today } = ctx;
  const isAdmin = ctx.can("admin");
  const { me, items } = useMyStream(ctx);
  const dock = useDesktopDock();

  const [sheet, setSheet] = useState<WorkSheet>();
  const [leaving, setLeaving] = useState<() => void>();

  const headRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const id = setTimeout(() => {
      if (headRef.current?.inert) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && listRef.current?.contains(active)) return;
      headRef.current?.querySelector<HTMLElement>(".gp-mywork-title")?.focus({ preventScroll: true });
    }, 50);
    return () => clearTimeout(id);
  }, []);

  const guardNav = useCallback((go: () => void) => {
    if (hasAnyDrafts()) setLeaving(() => go);
    else go();
  }, []);

  const closeRail = useCallback(() => guardNav(onClose), [guardNav, onClose]);
  const closeSheet = useCallback(() => setSheet(undefined), []);

  // Escape closes the docked rail when no sheet or dialog is open (the sheet handles its own Escape first).
  useEffect(() => {
    if (!dock) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || sheet) return;
      const t = e.target as HTMLElement | null;
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable
        || t.closest("[role=dialog], [role=alertdialog], [role=listbox], [role=menu]"))) return;
      if (document.querySelector("[role=dialog], [role=alertdialog]")) return;
      e.preventDefault();
      closeRail();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dock, sheet, closeRail]);

  // The rail's regions go inert behind an open sheet, like the modal's did.
  useEffect(() => {
    const inert = !!sheet;
    if (headRef.current) headRef.current.inert = inert;
    if (listRef.current) listRef.current.inert = inert;
    if (footRef.current) footRef.current.inert = inert;
  }, [sheet]);

  const ix = useMemo(() => indexPortfolio(data), [data]);
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today, nonWorking)), [data, ix, today, nonWorking]);
  const projectById = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);
  const subtaskById = useMemo(() => new Map(data.acceptanceCriteria.map((s) => [s.id, s])), [data.acceptanceCriteria]);
  const assignedProjects = useMemo(() => {
    const ids = myProjectIds(data, ctx.me);
    return data.projects.filter((p) => ids.has(p.id));
  }, [data, ctx.me]);

  const [showAll, setShowAll] = useShowAll(items);
  const shown = showAll ? items : items.slice(0, HOLD_BACK);

  const toggleSubtaskItem = (subId: string) => {
    const sub = subtaskById.get(subId);
    if (!sub) return;
    const done = isSubtaskDone(sub);
    const out = toggleSubtask(sub, ix.gateByPhase);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`${sub.name} ${done ? "reopened" : "completed"}`, out, isAdmin ? "admin" : "member");
  };

  const openProject = useCallback((projectId: string) => {
    guardNav(() => {
      setSheet(undefined);
      ctx.open({ type: "project", id: projectId });
    });
  }, [ctx, guardNav]);

  const openDecide = (item: StreamItem) => {
    if (!item.action) return;
    const expense = data.expenses.find((e) => e.id === item.action!.expenseId);
    if (expense) setSheet({ kind: "decide", expense, action: item.action.key });
  };

  const activeInsp = sheet?.kind === "inspect" ? sheet.item : undefined;

  const renderItem = (item: StreamItem) => {
    const insp = assignmentInspector(item.target);
    const isSelected = matchesInspector(item.target, activeInsp);
    const sub = item.checkoff ? subtaskById.get(item.checkoff.subtaskId) : undefined;
    const canToggleSub = !!(sub && (isAdmin || ctx.can("member", item.projectId)));
    const checked = sub ? isSubtaskDone(sub) : false;
    const dueLabel = item.dueLabel ?? item.status;
    return (
      <li key={item.key} className={"gp-mywork-item" + (item.overdue || item.stale ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
        <div className="gp-mywork-item-main">
          {item.checkoff && canToggleSub && (
            <div className="gp-mywork-check">
              <Checkbox
                checked={checked}
                aria-label={`Mark ${item.name} ${checked ? "open" : "complete"}`}
                onChange={() => toggleSubtaskItem(item.checkoff!.subtaskId)}
              />
            </div>
          )}
          <button type="button" className={"gp-mywork-row" + (item.checkoff && canToggleSub ? " has-check" : "")} onClick={() => setSheet({ kind: "inspect", item: insp })}>
            <div className="gp-mywork-row-top">
              <span className={"gp-mywork-name" + (checked ? " is-done" : "")}>{item.name}</span>
              {item.amount !== undefined && <span className="gp-ad-itemamt">{money(item.amount)}</span>}
            </div>
            <div className="gp-ad-checkmeta">
              <span className="gp-req-cat">{item.kindLabel}</span>
              {item.waitLabel ? (
                <span className={item.stale ? "gp-req-due is-late" : "gp-muted"}>{item.waitLabel}</span>
              ) : dueLabel ? (
                <span className={"gp-req-due" + (item.overdue ? " is-late" : dueLabel === "today" ? " gp-mywork-due is-soon" : "")}>
                  {dueLabel}
                </span>
              ) : null}
              {item.overBudget && <span className="gp-req-cat is-bad">Over budget</span>}
              <span>{item.project}</span>
              {item.partOf && <span>{item.partOf}</span>}
            </div>
          </button>
        </div>
        {(item.action || canCopyLink(insp.type)) && (
          <div className={"gp-mywork-item-foot" + (item.checkoff && canToggleSub ? " has-check" : "")}>
            {item.action ? (
              <Button size="small" appearance="primary" onClick={() => openDecide(item)}>
                {item.action.label}
              </Button>
            ) : <span />}
            {canCopyLink(insp.type) && <ItemLink className="gp-item-link-row" ctx={ctx} target={insp} label={item.name} />}
          </div>
        )}
      </li>
    );
  };

  // The in-rail slide-over DetailsSheet for a row or its primary action.
  let sheetNode: React.ReactNode = undefined;
  if (sheet?.kind === "inspect") {
    const sub = sheet.item;
    const exists = recordExists(data, sub);
    const info = detailsTitle(sub, data, programmes);
    const place = recordPlace(ctx, sub, programmes);
    const parentProject = place.project;
    const crumb = (
      <>
        <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
          <ArrowLeft16Regular aria-hidden="true" /> My work
        </button>
        {parentProject && (
          <>
            <span className="gp-crumb-sep" aria-hidden="true">›</span>
            <button type="button" className="gp-crumb-btn" onClick={() => openProject(parentProject.id)}>
              {parentProject.name}
            </button>
          </>
        )}
      </>
    );
    sheetNode = (
      <DetailsSheet
        crumb={crumb}
        title={exists ? info.title : "Not found"}
        subtitle={exists ? info.subtitle : undefined}
        actions={exists && canCopyLink(sub.type) ? <ItemLink ctx={ctx} target={sub} label={info.title} /> : undefined}
        onClose={closeSheet}
        recordKey={`myhub:${sub.type}:${sub.id}`}
        ariaLabel={exists ? info.title : "Item details"}
      >
        {exists ? (
          <RecordInspectorBody
            ctx={ctx}
            ix={ix}
            programmes={programmes}
            sub={sub}
            onSelect={(next) => setSheet({ kind: "inspect", item: next })}
            onOpenProject={openProject}
            guardNav={guardNav}
          />
        ) : (
          <p className="gp-muted">This record was removed.</p>
        )}
      </DetailsSheet>
    );
  } else if (FEATURES.spending && sheet?.kind === "decide") {
    const exp = data.expenses.find((e) => e.id === sheet.expense.id) ?? sheet.expense;
    const pr = projectById.get(exp.projectId);
    const view = pr ? projectView(data, pr, today) : undefined;
    if (view) {
      const actionTitle = sheet.action === "draft" ? "Send to EO" : sheet.action === "approve" ? "Record approval" : "Return request";
      sheetNode = (
        <DetailsSheet
          crumb={
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
              <ArrowLeft16Regular aria-hidden="true" /> My work
            </button>
          }
          title={exp.name}
          subtitle={pr?.name}
          onClose={closeSheet}
          recordKey={`myhub:decide:${exp.id}:${sheet.action}`}
          ariaLabel={actionTitle}
        >
          <DecisionDialogs ctx={ctx} view={view} d={{ expense: exp, kind: sheet.action }} budget={view.budget} inline onClose={closeSheet} />
        </DetailsSheet>
      );
    }
  }

  const head = (
    <header className="gp-rail-head" ref={headRef}>
      <div className="gp-rail-hero">
        <div className="gp-rail-hero-main">
          <h2 className="gp-rail-title gp-mywork-title" tabIndex={-1}>My work</h2>
          <p className="gp-inspector-meta">{fmtDay(today)}</p>
        </div>
        <div className="gp-modal-tools gp-rail-hero-tools">
          <Tooltip content="Close (Esc)" relationship="label">
            <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close My work" onClick={closeRail} />
          </Tooltip>
        </div>
      </div>
    </header>
  );

  const stream = me ? (
    items.length === 0 ? (
      <div className="gp-mywork-empty">
        <p>You're all caught up.</p>
        {assignedProjects.length > 0 && (
          <div className="gp-mywork-projects">
            <div className="gp-mywork-projects-label">Your projects</div>
            <ul>
              {assignedProjects.map((p) => (
                <li key={p.id}>
                  <button type="button" className="gp-link-btn gp-inline-gate" onClick={() => openProject(p.id)}>
                    <span>{p.name}</span>
                    <ArrowRight12Regular aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    ) : (
      <>
        <ul className="gp-mywork-list" aria-label="Waiting on me">
          {shown.map(renderItem)}
        </ul>
        <ShowAll more={items.length - shown.length} total={items.length} onShow={setShowAll} />
      </>
    )
  ) : (
    <p className="gp-mywork-empty">Couldn't tell who's signed in. Refresh the app and try again.</p>
  );

  const stage = (
    <div className="gp-mywork-stage">
      <div className="gp-rail-body gp-mywork-body" ref={listRef}>
        {stream}
      </div>
      {sheetNode}
    </div>
  );

  const foot = (
    <footer className="gp-rail-foot" ref={footRef}>
      <span role="status" aria-live="polite">{saveText(ctx.save) || "All changes saved"}</span>
      <UndoLink ctx={ctx} />
    </footer>
  );

  return (
    <>
      {dock ? (
        <aside className="gp-rail gp-mywork" aria-label="My work">
          {!sheet && head}
          {stage}
          <SaveErrorBar ctx={ctx} />
          {foot}
        </aside>
      ) : (
        <OverlayDrawer open position="end" size="full" className="gp-mywork-overlay" aria-label="My work"
          onOpenChange={(_, d) => { if (!d.open) closeRail(); }}>
          <div className="gp-mywork-drawer">
            {!sheet && head}
            {stage}
            <SaveErrorBar ctx={ctx} />
            {foot}
          </div>
        </OverlayDrawer>
      )}
      {leaving && <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />}
    </>
  );
}
