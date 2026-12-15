/** My work centered modal: self-contained daily workspace with an in-modal DetailsSheet.
 *  - Portfolio work — PM queue (Needs review, Pending, Flagged items) + personal Assigned to me (with 1-click workplan check-offs).
 *  - Clicking any item or quick action opens it in a slide-over DetailsSheet inside this modal — never kicking you into a Project Modal. */
import {
  Button, Checkbox, Dialog, DialogBody, DialogSurface, DialogTitle, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowLeft16Regular, ArrowRight12Regular, Clock12Regular, Dismiss20Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { myProjectIds } from "../domain/access.ts";
import {
  assignmentCounts, assignments, dueText, filterAssignments, type Assignment
} from "../domain/assignments.ts";
import { CriterionStatus, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { buildNonWorkingSet, fmtDay } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import {
  canLogExpenses, isAwaiting, isOverdueRaid, isRaidAlert, nextReference, projectView, spentOf, stageOf
} from "../domain/project.ts";
import { markRequirement, requirementActions, statusOf } from "../domain/requirements.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { isPm } from "./approval.ts";
import { ItemLink, money, Person, UndoLink } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { detailsTitle } from "./Details.tsx";
import { ExpenseForm, ExpenseLineForm } from "./forms.tsx";
import { DetailsSheet, DiscardDialog, hasAnyDrafts } from "./Modal.tsx";
import { RecordInspectorBody, recordExists, recordPlace } from "./Records.tsx";
import { myName } from "./Requirements.tsx";
import { assignmentInspector, type InspectorOpen } from "./route.ts";
import { DecisionDialogs, category } from "./SpendingTab.tsx";

function matchesInspector(a: Assignment, insp?: InspectorOpen): boolean {
  if (!insp) return false;
  const target = assignmentInspector(a.target);
  return target.type === insp.type && target.id === insp.id;
}

export function useMyAssignments(ctx: Ctx) {
  const me = myName(ctx);
  return useMemo(() => {
    if (!me) return { me: undefined, all: [] as Assignment[], counts: { todo: 0, overdue: 0, review: 0, done: 0 } };
    const ix = indexPortfolio(ctx.data);
    const nw = buildNonWorkingSet(ctx.data.keyDates);
    const list = assignments(ctx.data, ctx.data.projects.map((p) => planProject(p, ix, ctx.today, nw)), ctx.today);
    const all = filterAssignments(list, { status: "all", owner: { kind: "person", name: me } });
    return { me, all, counts: assignmentCounts(all) };
  }, [ctx.data, ctx.today, me]);
}

/** Pending spending requests (To triage / Waiting on EO) and RAID alerts — visible ONLY to the PM. */
export function useAdminQueue(ctx: Ctx, projectIds?: Set<string>) {
  const pm = isPm(ctx);
  const { data, today } = ctx;
  return useMemo(() => {
    if (!pm) return { triage: [] as Expense[], withEo: [] as Expense[], approvals: [] as Expense[], raids: [] as RaidItem[], total: 0 };
    const awaiting = data.expenses.filter((e) => isAwaiting(e) && (!projectIds || projectIds.has(e.projectId)));
    const triage = awaiting
      .filter((e) => stageOf(e) === "submitted")
      .sort((a, b) => (a.submittedOn ?? "9999").localeCompare(b.submittedOn ?? "9999") || a.name.localeCompare(b.name));
    const withEo = awaiting
      .filter((e) => stageOf(e) === "witheo")
      .sort((a, b) => {
        const sa = isStale(a, today) ? 0 : 1;
        const sb = isStale(b, today) ? 0 : 1;
        return sa - sb || (a.sentToEoAt ?? a.submittedOn ?? "9999").localeCompare(b.sentToEoAt ?? b.submittedOn ?? "9999") || a.name.localeCompare(b.name);
      });
    const approvals = [...triage, ...withEo];
    const raids = data.raidItems
      .filter((r) => isRaidAlert(r, today) && (!projectIds || projectIds.has(r.projectId)))
      .sort((a, b) => {
        const oa = isOverdueRaid(a, today) ? 0 : 1;
        const ob = isOverdueRaid(b, today) ? 0 : 1;
        return oa - ob || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.name.localeCompare(b.name);
      });
    return { triage, withEo, approvals, raids, total: approvals.length + raids.length };
  }, [pm, data.expenses, data.raidItems, projectIds, today]);
}

type WorkSheet =
  | { kind: "inspect"; item: InspectorOpen }
  | { kind: "decide"; expense: Expense; action: "draft" | "approve" | "return" }
  | { kind: "new-spend" }
  | { kind: "new-expense" };

export function MyWorkSidebar({ ctx, projectIds, onClose }: { ctx: Ctx; projectIds?: Set<string>; onClose(): void }) {
  const { data, today } = ctx;
  const isAdmin = ctx.can("admin");
  const { me, all } = useMyAssignments(ctx);
  const queue = useAdminQueue(ctx, projectIds);

  const [sheet, setSheet] = useState<WorkSheet>();
  const [leaving, setLeaving] = useState<() => void>();
  const [section, setSection] = useState<"all" | "approvals" | "flagged" | "assigned">("all");

  const headRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const id = setTimeout(() => {
      if (headRef.current?.inert) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && listRef.current?.contains(active)) return;
      headRef.current?.querySelector<HTMLElement>(".gp-modal-title")?.focus({ preventScroll: true });
    }, 50);
    return () => clearTimeout(id);
  }, []);

  const guardNav = useCallback((go: () => void) => {
    if (hasAnyDrafts()) setLeaving(() => go);
    else go();
  }, []);

  const closeModal = useCallback(() => {
    guardNav(onClose);
  }, [guardNav, onClose]);

  const closeSheet = useCallback(() => {
    setSheet(undefined);
  }, []);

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
  const gateById = useMemo(() => new Map(data.gates.map((g) => [g.id, g])), [data.gates]);
  const criterionById = useMemo(() => new Map(data.gateCriteria.map((c) => [c.id, c])), [data.gateCriteria]);

  const assignedProjects = useMemo(() => {
    const ids = myProjectIds(data, ctx.me);
    return data.projects.filter((p) => ids.has(p.id));
  }, [data, ctx.me]);
  const assignedIds = useMemo(() => new Set(assignedProjects.map((p) => p.id)), [assignedProjects]);
  const approvedRequests = useMemo(
    () => data.expenses.filter((e) => assignedIds.has(e.projectId) && canLogExpenses(e)),
    [data.expenses, assignedIds]
  );

  const todoRows = useMemo(() => filterAssignments(all, { status: "todo", owner: { kind: "all" } }), [all]);
  const waitingRows = useMemo(() => filterAssignments(all, { status: "review", owner: { kind: "all" } }), [all]);
  const doneRows = useMemo(() => filterAssignments(all, { status: "done", owner: { kind: "all" } }), [all]);

  const remainingFor = (pid: string) => {
    const pr = projectById.get(pid);
    if (!pr) return 0;
    const v = projectView(data, pr, today);
    return v.budget.remaining - v.budget.inApproval;
  };

  const activeInsp = sheet?.kind === "inspect" ? sheet.item : undefined;
  const who = me || ctx.user?.trim() || "Team member";

  const toggleRequirement = (reqId: string) => {
    if (!isAdmin) return;
    const req = criterionById.get(reqId);
    const gate = req ? gateById.get(req.gateId) : undefined;
    if (!req || !gate) return;
    const st = statusOf(req);
    const done = st === CriterionStatus.Met || st === CriterionStatus.Waived;
    const out = markRequirement(gate, req, !done, { by: who, today });
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`${req.name} ${done ? "reopened" : "completed"}`, out, "admin");
  };

  const openProject = useCallback((projectId: string) => {
    guardNav(() => {
      setSheet(undefined);
      ctx.open({ type: "project", id: projectId });
    });
  }, [ctx, guardNav]);

  const headerControls = !isAdmin && assignedProjects.length > 0 ? (
    <div className="gp-mywork-quick" role="group" aria-label="Quick actions">
      <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setSheet({ kind: "new-spend" })}>
        Spending request
      </Button>
      {approvedRequests.length > 0 && (
        <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setSheet({ kind: "new-expense" })}>
          Expense
        </Button>
      )}
    </div>
  ) : undefined;

  const renderAssignment = (a: Assignment) => {
    const isSelected = matchesInspector(a, activeInsp);
    const due = a.when ?? (a.due ? dueText(a.due, today) : undefined);
    const dueSoon = !a.overdue && a.due && due === "today";
    const dueLabel = a.overdue && a.due ? `${fmtDay(a.due, true)} · late` : due;
    const reqId = a.kind === "requirement" && a.key.startsWith("req:") ? a.key.slice(4) : undefined;
    const req = reqId ? criterionById.get(reqId) : undefined;
    const reqGate = req ? gateById.get(req.gateId) : undefined;
    const reqDone = req ? (statusOf(req) === CriterionStatus.Met || statusOf(req) === CriterionStatus.Waived) : false;
    const canToggleReq = !!(req && reqGate && isAdmin && requirementActions(reqGate, req, { admin: true, member: false }).mark);

    return (
      <li key={a.key} className={"gp-mywork-item" + (a.overdue ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
        {reqId && canToggleReq && (
          <div className="gp-mywork-check">
            <Checkbox
              checked={reqDone}
              aria-label={`Mark ${a.name} ${reqDone ? "incomplete" : "complete"}`}
              onChange={() => toggleRequirement(reqId)}
            />
          </div>
        )}
        <button type="button" className={"gp-mywork-row" + (reqId && canToggleReq ? " has-check" : "")} onClick={() => setSheet({ kind: "inspect", item: assignmentInspector(a.target) })}>
          <div className="gp-mywork-row-top">
            <span className={"gp-mywork-name" + (reqDone ? " is-done" : "")}>{a.name}</span>
            {a.amount !== undefined && <span className="gp-ad-itemamt">{money(a.amount)}</span>}
          </div>
          <div className="gp-ad-checkmeta">
            {dueLabel ? (
              <Tooltip content={a.due ? fmtDay(a.due) : dueLabel} relationship="label">
                <span className={"gp-req-due" + (a.overdue ? " is-late" : dueSoon ? " gp-mywork-due is-soon" : "")}>
                  {dueLabel}
                </span>
              </Tooltip>
            ) : a.status ? (
              <span className={"gp-req-cat" + (a.state === "returned" ? " is-bad" : "")}>
                {a.status}
              </span>
            ) : null}
            {a.overBudget && <span className="gp-req-cat is-bad">Over budget</span>}
            {a.waitingOnExternal && <span className="gp-req-cat is-ext" aria-label="Waiting on external"><Clock12Regular aria-hidden="true" /> External</span>}
            {a.project && <span>{a.project}</span>}
            {a.partOf && <span>{a.partOf}</span>}
          </div>
        </button>
        <ItemLink className="gp-item-link-row" ctx={ctx} target={assignmentInspector(a.target)} label={a.name} />
      </li>
    );
  };

  const hasPmSections = queue.total > 0;
  const nothingOpen = !hasPmSections && todoRows.length === 0;
  const showApprovals = section === "all" || section === "approvals";
  const showFlagged = section === "all" || section === "flagged";
  const showAssigned = section === "all" || section === "assigned";

  const portfolioColumn = !me && !hasPmSections ? (
    <p className="gp-mywork-empty">Sign-in identity unavailable.</p>
  ) : (
    <>
      {showApprovals && queue.triage.length > 0 && (
        <section aria-label="Needs review">
          <div className="gp-mywork-sechead">
            <span>Needs review</span>
            <span className="gp-tabcount is-due">{queue.triage.length}</span>
          </div>
          <ul className="gp-mywork-list">
            {queue.triage.map((e) => {
              const pr = projectById.get(e.projectId);
              const cat = category(e);
              const isSelected = activeInsp?.type === "request" && activeInsp.id === e.id;
              return (
                <li key={e.id} className={"gp-mywork-item" + (isSelected ? " is-selected" : "")}>
                  <div className="gp-mywork-qcard">
                    <button type="button" className="gp-mywork-row" onClick={() => setSheet({ kind: "inspect", item: { type: "request", id: e.id } })}>
                      <div className="gp-mywork-row-top">
                        <span className="gp-mywork-name">{e.name}</span>
                        <span className="gp-ad-itemamt">{money(e.amount ?? 0)}</span>
                      </div>
                      <div className="gp-ad-checkmeta">
                        {pr?.name && <span>{pr.name}</span>}
                        {cat && <span>{cat}</span>}
                        {e.assignee && <Person name={e.assignee} users={ctx.users} size={16} />}
                      </div>
                    </button>
                    <div className="gp-mywork-qacts">
                      <Button size="small" appearance="secondary" onClick={() => setSheet({ kind: "decide", expense: e, action: "draft" })}>
                        Send to EO
                      </Button>
                      <Button size="small" appearance="subtle" onClick={() => setSheet({ kind: "decide", expense: e, action: "return" })}>
                        Return
                      </Button>
                      <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "request", id: e.id }} label={e.name} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {showApprovals && queue.withEo.length > 0 && (
        <section aria-label="Pending">
          <div className="gp-mywork-sechead">
            <span>Pending</span>
            <span className="gp-tabcount">{queue.withEo.length}</span>
          </div>
          <ul className="gp-mywork-list">
            {queue.withEo.map((e) => {
              const pr = projectById.get(e.projectId);
              const days = waitingDays(e, today);
              const stale = isStale(e, today);
              const isSelected = activeInsp?.type === "request" && activeInsp.id === e.id;
              return (
                <li key={e.id} className={"gp-mywork-item" + (stale ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
                  <div className="gp-mywork-qcard">
                    <button type="button" className="gp-mywork-row" onClick={() => setSheet({ kind: "inspect", item: { type: "request", id: e.id } })}>
                      <div className="gp-mywork-row-top">
                        <span className="gp-mywork-name">{e.name}</span>
                        <span className="gp-ad-itemamt">{money(e.amount ?? 0)}</span>
                      </div>
                      <div className="gp-ad-checkmeta">
                        {days !== undefined && (
                          <span className={stale ? "gp-req-due is-late" : "gp-muted"}>
                            {days === 0 ? "Sent today" : `${days}d waiting`}
                          </span>
                        )}
                        {pr?.name && <span>{pr.name}</span>}
                      </div>
                    </button>
                    <div className="gp-mywork-qacts">
                      <Button size="small" appearance="secondary" onClick={() => setSheet({ kind: "decide", expense: e, action: "approve" })}>
                        Approve
                      </Button>
                      <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "request", id: e.id }} label={e.name} />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {showFlagged && queue.raids.length > 0 && (
        <section aria-label="Flagged items">
          <div className="gp-mywork-sechead">
            <span>Flagged items</span>
            <span className="gp-tabcount is-bad">{queue.raids.length}</span>
          </div>
          <ul className="gp-mywork-list">
            {queue.raids.map((r) => {
              const pr = projectById.get(r.projectId);
              const overdue = isOverdueRaid(r, today);
              const isSelected = activeInsp?.type === "raid" && activeInsp.id === r.id;
              return (
                <li key={r.id} className={"gp-mywork-item" + (overdue ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
                  <button type="button" className="gp-mywork-row" onClick={() => setSheet({ kind: "inspect", item: { type: "raid", id: r.id } })}>
                    <div className="gp-mywork-name">{r.name}</div>
                    <div className="gp-ad-checkmeta">
                      {r.due && (
                        <span className={"gp-req-due" + (overdue ? " is-late" : "")}>
                          {overdue ? `${fmtDay(r.due, true)} · late` : fmtDay(r.due, true)}
                        </span>
                      )}
                      {r.priority === Priority.High && <span className="gp-req-cat is-bad">High</span>}
                      <span>{RAID_TYPE_LABEL[r.type ?? 100000000]}</span>
                      {pr?.name && <span>{pr.name}</span>}
                      {r.assignee && <Person name={r.assignee} users={ctx.users} size={16} />}
                    </div>
                  </button>
                  <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "raid", id: r.id }} label={r.name} />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {showAssigned && (todoRows.length > 0 ? (
        <section aria-label="Assigned to me">
          <div className="gp-mywork-sechead">
            <span>Assigned to me</span>
            <span className="gp-tabcount">{todoRows.length}</span>
          </div>
          <ul className="gp-mywork-list">{todoRows.map(renderAssignment)}</ul>
        </section>
      ) : nothingOpen ? (
        <div className="gp-mywork-empty">
          <p>Nothing yet.</p>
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
      ) : null)}

      {showAssigned && waitingRows.length > 0 && (
        <details className="gp-mywork-fold">
          <summary>
            <span>Waiting on approval</span>
            <span className="gp-count">{waitingRows.length}</span>
          </summary>
          <ul className="gp-mywork-list">{waitingRows.map(renderAssignment)}</ul>
        </details>
      )}
      {showAssigned && doneRows.length > 0 && (
        <details className="gp-mywork-fold">
          <summary>
            <span>Completed</span>
            <span className="gp-count">{doneRows.length}</span>
          </summary>
          <ul className="gp-mywork-list">{doneRows.map(renderAssignment)}</ul>
        </details>
      )}
    </>
  );

  // Build in-modal slide-over DetailsSheet when an item or quick action is active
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
        actions={exists ? <ItemLink ctx={ctx} target={sub} label={info.title} /> : undefined}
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
  } else if (sheet?.kind === "decide") {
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
  } else if (sheet?.kind === "new-spend" && assignedProjects.length > 0) {
    sheetNode = (
      <DetailsSheet
        crumb={
          <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
            <ArrowLeft16Regular aria-hidden="true" /> My work
          </button>
        }
        title="New spending request"
        onClose={closeSheet}
        recordKey="myhub:new-spend"
        ariaLabel="New spending request"
      >
        <ExpenseForm
          projectId={assignedProjects[0].id}
          projects={assignedProjects}
          projectMembers={data.projectMembers}
          today={today}
          users={ctx.users}
          me={ctx.user}
          meId={ctx.me.id}
          inline
          remaining={remainingFor(assignedProjects[0].id)}
          remainingFor={remainingFor}
          refFor={(fy, pid) => nextReference(projectById.get(pid ?? "") ?? assignedProjects[0], fy, data.expenses)}
          onCancel={closeSheet}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) closeSheet(); } })}
        />
      </DetailsSheet>
    );
  } else if (sheet?.kind === "new-expense" && approvedRequests.length > 0) {
    sheetNode = (
      <DetailsSheet
        crumb={
          <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
            <ArrowLeft16Regular aria-hidden="true" /> My work
          </button>
        }
        title="New expense"
        onClose={closeSheet}
        recordKey="myhub:new-expense"
        ariaLabel="New expense"
      >
        <ExpenseLineForm
          expense={approvedRequests[0]}
          expenses={approvedRequests}
          today={today}
          users={ctx.users}
          me={ctx.user}
          inline
          committed={approvedRequests[0].amount ?? 0}
          spent={spentOf(approvedRequests[0], data.expenseLines).spent}
          spentFor={(req) => spentOf(req, data.expenseLines).spent}
          onCancel={closeSheet}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) closeSheet(); } })}
        />
      </DetailsSheet>
    );
  }

  const foot = <><span>{saveText(ctx.save) || "All changes saved"}</span><UndoLink ctx={ctx} /></>;

  return (
    <>
      <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !(sheetNode && d.type === "escapeKeyDown")) closeModal(); }}>
        <DialogSurface className="gp-modal gp-mywork gp-mywork-dialog" aria-label="My work">
          <header className="gp-modal-head" ref={headRef}>
            <div className="gp-modal-titles">
              <DialogTitle as="h2" className="gp-modal-title" tabIndex={-1}>My work</DialogTitle>
              <div className="gp-modal-sub">{fmtDay(today)}</div>
            </div>
            <div className="gp-modal-tools">
              {headerControls}
              <Tooltip content="Close (Esc)" relationship="label">
                <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close My work" onClick={closeModal} />
              </Tooltip>
            </div>
          </header>
          <div className="gp-myhub-filters" role="group" aria-label="Filter My work sections">
            <div className="gp-seg">
              <button type="button" className="gp-seg-btn" aria-pressed={section === "all"} onClick={() => setSection("all")}>
                All
              </button>
              {queue.approvals.length > 0 && (
                <button type="button" className="gp-seg-btn" aria-pressed={section === "approvals"} onClick={() => setSection("approvals")}>
                  Approvals <span className="gp-count">{queue.approvals.length}</span>
                </button>
              )}
              {queue.raids.length > 0 && (
                <button type="button" className="gp-seg-btn" aria-pressed={section === "flagged"} onClick={() => setSection("flagged")}>
                  Flagged <span className="gp-count">{queue.raids.length}</span>
                </button>
              )}
              {todoRows.length > 0 && (
                <button type="button" className="gp-seg-btn" aria-pressed={section === "assigned"} onClick={() => setSection("assigned")}>
                  Assigned <span className="gp-count">{todoRows.length}</span>
                </button>
              )}
            </div>
          </div>
          <div className="gp-mywork-stage">
            <DialogBody className="gp-mywork-body" ref={listRef}>
              <div className="gp-myhub-stream" aria-label="Portfolio work">
                {portfolioColumn}
              </div>
            </DialogBody>
            {sheetNode}
          </div>
          {foot !== undefined && <footer className="gp-modal-foot" ref={footRef}>{foot}</footer>}
        </DialogSurface>
      </Dialog>
      {leaving && <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />}
    </>
  );
}
