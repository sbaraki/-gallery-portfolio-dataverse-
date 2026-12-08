/** My Work panel: one consolidated view with sections — no tabs, no separate "PM queue" switcher.
 *  - The PM (only) sees spending triage sections (To triage, Waiting on EO) and Flagged items at the top.
 *  - Everyone sees their own open assignments, plus quiet collapsible disclosures for Waiting / Completed.
 *  - Members on assigned projects get quick actions to raise a spending request or log a risk/issue. */
import { Button, DrawerBody, DrawerHeader, DrawerHeaderTitle, OverlayDrawer, Tooltip } from "@fluentui/react-components";
import { Add16Regular, ArrowRight12Regular, Clock12Regular, Dismiss20Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { myProjectIds } from "../domain/access.ts";
import {
  assignmentCounts, assignments, dueText, filterAssignments, type Assignment
} from "../domain/assignments.ts";
import { Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { buildNonWorkingSet, fmtDay } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import {
  canLogExpenses, isAwaiting, isOverdueRaid, isRaidAlert, nextReference, projectView, spentOf, stageOf
} from "../domain/project.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { isPm } from "./approval.ts";
import { money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm } from "./forms.tsx";
import { useDesktopDock } from "./Modal.tsx";
import { myName } from "./Requirements.tsx";
import { assignmentInspector, inspectorOfRoute, type InspectorOpen } from "./route.ts";
import { DecisionDialogs, category } from "./SpendingTab.tsx";

/* My Work rail: open by default for members (until dismissed), closed by default for admins. */
export function initialWorkOpen(role: Ctx["role"]): boolean {
  const key = role === "member" ? "gp.myWork.member" : "gp.myWork.admin";
  try {
    const saved = localStorage.getItem(key);
    return role === "member" ? saved !== "closed" : saved === "open";
  } catch { /* storage blocked */ }
  return role === "member";
}
export function rememberWorkOpen(role: Ctx["role"], open: boolean) {
  const key = role === "member" ? "gp.myWork.member" : "gp.myWork.admin";
  try { localStorage.setItem(key, open ? "open" : "closed"); } catch { /* not remembered */ }
}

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

export function MyWorkSidebar({ ctx, projectIds, onClose }: { ctx: Ctx; projectIds?: Set<string>; onClose(): void }) {
  const { data, today } = ctx;
  const isAdmin = ctx.can("admin");
  const desktopDock = useDesktopDock();
  const { me, all, counts } = useMyAssignments(ctx);
  const queue = useAdminQueue(ctx, projectIds);

  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const [addingSpend, setAddingSpend] = useState(false);
  const [addingExpense, setAddingExpense] = useState(false);

  const projectById = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);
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

  const activeProject = deciding ? projectById.get(deciding.expense.projectId) : undefined;
  const activeView = useMemo(
    () => (activeProject ? projectView(data, activeProject, today) : undefined),
    [data, activeProject, today]
  );
  const remainingFor = (pid: string) => {
    const pr = projectById.get(pid);
    if (!pr) return 0;
    const v = projectView(data, pr, today);
    return v.budget.remaining - v.budget.inApproval;
  };

  const activeInsp = inspectorOfRoute(ctx.route);
  const totalOverdue = counts.overdue + queue.raids.filter((r) => isOverdueRaid(r, today)).length;

  const subtitle = me ? (
    <>
      <span>{me}</span>
      {totalOverdue > 0 && <span className="gp-mywork-overdue"> · {totalOverdue} overdue</span>}
    </>
  ) : undefined;

  const headerControls = !isAdmin && assignedProjects.length > 0 ? (
    <div className="gp-mywork-quick" role="group" aria-label="Quick actions">
      <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setAddingSpend(true)}>
        Spending request
      </Button>
      {approvedRequests.length > 0 && (
        <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setAddingExpense(true)}>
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
    return (
      <li key={a.key} className={"gp-mywork-item" + (a.overdue ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
        <button type="button" className="gp-mywork-row" onClick={() => ctx.open(assignmentInspector(a.target))}>
          <div className="gp-mywork-row-top">
            <span className="gp-mywork-name">{a.name}</span>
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
      </li>
    );
  };

  const hasPmSections = queue.total > 0;
  const nothingOpen = !hasPmSections && todoRows.length === 0;

  const bodyContent = !me && !hasPmSections ? (
    <p className="gp-mywork-empty">Sign-in identity unavailable.</p>
  ) : (
    <>
      {queue.triage.length > 0 && (
        <section aria-label="To triage">
          <div className="gp-mywork-sechead">
            <span>To triage</span>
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
                    <button type="button" className="gp-mywork-row" onClick={() => ctx.open({ type: "request", id: e.id })}>
                      <div className="gp-mywork-row-top">
                        <span className="gp-mywork-name">{e.name}</span>
                        <span className="gp-ad-itemamt">{money(e.amount ?? 0)}</span>
                      </div>
                      <div className="gp-ad-checkmeta">
                        {pr?.name && <span>{pr.name}</span>}
                        {cat && <span>{cat}</span>}
                        {e.assignee && <span>{e.assignee}</span>}
                      </div>
                    </button>
                    <div className="gp-mywork-qacts">
                      <Button size="small" appearance="secondary" onClick={() => setDeciding({ expense: e, kind: "draft" })}>
                        Send to EO
                      </Button>
                      <Button size="small" appearance="subtle" onClick={() => setDeciding({ expense: e, kind: "return" })}>
                        Return
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {queue.withEo.length > 0 && (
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
                    <button type="button" className="gp-mywork-row" onClick={() => ctx.open({ type: "request", id: e.id })}>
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
                      <Button size="small" appearance="secondary" onClick={() => setDeciding({ expense: e, kind: "approve" })}>
                        Approve
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {queue.raids.length > 0 && (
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
                  <button type="button" className="gp-mywork-row" onClick={() => ctx.open({ type: "raid", id: r.id })}>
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
                      {r.assignee && <span>{r.assignee}</span>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {todoRows.length > 0 ? (
        hasPmSections ? (
          <section aria-label="Assigned to me">
            <div className="gp-mywork-sechead">
              <span>Assigned to me</span>
              <span className="gp-tabcount">{todoRows.length}</span>
            </div>
            <ul className="gp-mywork-list">{todoRows.map(renderAssignment)}</ul>
          </section>
        ) : (
          <ul className="gp-mywork-list" aria-label="What I owe">{todoRows.map(renderAssignment)}</ul>
        )
      ) : nothingOpen ? (
        <div className="gp-mywork-empty">
          <p>Nothing due right now.</p>
          {assignedProjects.length > 0 && (
            <div className="gp-mywork-projects">
              <div className="gp-mywork-projects-label">Your projects</div>
              <ul>
                {assignedProjects.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="gp-link-btn gp-inline-gate" onClick={() => ctx.open({ type: "project", id: p.id })}>
                      <span>{p.name}</span>
                      <ArrowRight12Regular aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : null}

      {waitingRows.length > 0 && (
        <details className="gp-mywork-fold">
          <summary>
            <span>Waiting on approval</span>
            <span className="gp-count">{waitingRows.length}</span>
          </summary>
          <ul className="gp-mywork-list">{waitingRows.map(renderAssignment)}</ul>
        </details>
      )}
      {doneRows.length > 0 && (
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

  return (
    <>
      {desktopDock ? (
        <aside className="gp-mywork gp-mywork-dock" aria-label="Assigned to Me">
          <header className="gp-mywork-head">
            <div className="gp-mywork-head-top">
              <div className="gp-mywork-titlewrap">
                <h2 className="gp-mywork-title">Assigned to Me</h2>
                {subtitle && <span className="gp-mywork-subtitle">{subtitle}</span>}
              </div>
              <Tooltip content="Hide Assigned to Me" relationship="label">
                <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close Assigned to Me" onClick={onClose} />
              </Tooltip>
            </div>
            {headerControls && <div className="gp-mywork-tabs">{headerControls}</div>}
          </header>
          <div className="gp-mywork-body">{bodyContent}</div>
        </aside>
      ) : (
        <OverlayDrawer
          open
          position="end"
          modalType="non-modal"
          className="gp-mywork gp-mywork-drawer"
          aria-label="Assigned to Me"
          onOpenChange={(_, d) => { if (!d.open) onClose(); }}
        >
          <DrawerHeader className="gp-mywork-head">
            <div className="gp-mywork-head-top">
              <div className="gp-mywork-titlewrap">
                <DrawerHeaderTitle heading={{ as: "h2", className: "gp-mywork-title" }}>
                  Assigned to Me
                </DrawerHeaderTitle>
                {subtitle && <span className="gp-mywork-subtitle">{subtitle}</span>}
              </div>
              <Tooltip content="Close" relationship="label">
                <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close Assigned to Me" onClick={onClose} />
              </Tooltip>
            </div>
            {headerControls && <div className="gp-mywork-tabs">{headerControls}</div>}
          </DrawerHeader>
          <DrawerBody className="gp-mywork-body">{bodyContent}</DrawerBody>
        </OverlayDrawer>
      )}

      {deciding && activeView && (
        <DecisionDialogs ctx={ctx} view={activeView} d={deciding} budget={activeView.budget} onClose={() => setDeciding(undefined)} />
      )}
      {addingSpend && assignedProjects.length > 0 && (
        <ExpenseForm
          projectId={assignedProjects[0].id}
          projects={assignedProjects}
          today={today}
          users={ctx.users}
          me={ctx.user}
          meId={ctx.me.id}
          remaining={remainingFor(assignedProjects[0].id)}
          remainingFor={remainingFor}
          refFor={(fy, pid) => nextReference(projectById.get(pid ?? "") ?? assignedProjects[0], fy, data.expenses)}
          onCancel={() => setAddingSpend(false)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setAddingSpend(false); } })}
        />
      )}
      {addingExpense && approvedRequests.length > 0 && (
        <ExpenseLineForm
          expense={approvedRequests[0]}
          expenses={approvedRequests}
          today={today}
          users={ctx.users}
          me={ctx.user}
          committed={approvedRequests[0].amount ?? 0}
          spent={spentOf(approvedRequests[0], data.expenseLines).spent}
          spentFor={(req) => spentOf(req, data.expenseLines).spent}
          onCancel={() => setAddingExpense(false)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setAddingExpense(false); } })}
        />
      )}
    </>
  );
}
