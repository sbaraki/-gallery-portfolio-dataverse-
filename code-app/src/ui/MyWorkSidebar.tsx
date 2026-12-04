/** My Work panel: open by default and docked alongside the Roadmap on desktop for Members; closed by default
 *  for Admins (with PM queue triage + Assigned to me). Members see one flat due-date list ("What I owe") plus
 *  direct quick actions to log a risk/issue or raise a spending request, and quiet disclosures for Waiting / Completed. */
import { Button, DrawerBody, DrawerHeader, DrawerHeaderTitle, OverlayDrawer, Tab, TabList, Tooltip } from "@fluentui/react-components";
import { Add16Regular, ArrowRight12Regular, Dismiss20Regular, Location16Regular, Warning16Filled } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { myProjectIds } from "../domain/access.ts";
import {
  assignmentCounts, assignments, dueText, filterAssignments, type Assignment
} from "../domain/assignments.ts";
import { PRIORITY_LABEL, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import {
  approvalActions, isAwaiting, isOverdueRaid, isRaidAlert, nextReference, projectView, stageOf, STAGE_LABEL
} from "../domain/project.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, RaidForm } from "./forms.tsx";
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

type WorkTab = "todo" | "review" | "done";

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
    const list = assignments(ctx.data, ctx.data.projects.map((p) => planProject(p, ix, ctx.today)), ctx.today);
    const all = filterAssignments(list, { status: "all", owner: { kind: "person", name: me } });
    return { me, all, counts: assignmentCounts(all) };
  }, [ctx.data, ctx.today, me]);
}

/** Pending EO spending requests and high-priority/overdue RAID alerts across the shown Roadmap projects. */
export function useAdminQueue(ctx: Ctx, projectIds?: Set<string>) {
  const isAdmin = ctx.can("admin");
  const { data, today } = ctx;
  return useMemo(() => {
    if (!isAdmin) return { approvals: [] as Expense[], raids: [] as RaidItem[], total: 0 };
    const approvals = data.expenses
      .filter((e) => isAwaiting(e) && (!projectIds || projectIds.has(e.projectId)))
      .sort((a, b) => {
        const sa = stageOf(a) === "witheo" && isStale(a, today) ? 0 : 1;
        const sb = stageOf(b) === "witheo" && isStale(b, today) ? 0 : 1;
        return sa - sb || (a.submittedOn ?? a.sentToEoAt ?? "9999").localeCompare(b.submittedOn ?? b.sentToEoAt ?? "9999") || a.name.localeCompare(b.name);
      });
    const raids = data.raidItems
      .filter((r) => isRaidAlert(r, today) && (!projectIds || projectIds.has(r.projectId)))
      .sort((a, b) => {
        const oa = isOverdueRaid(a, today) ? 0 : 1;
        const ob = isOverdueRaid(b, today) ? 0 : 1;
        return oa - ob || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.name.localeCompare(b.name);
      });
    return { approvals, raids, total: approvals.length + raids.length };
  }, [isAdmin, data.expenses, data.raidItems, projectIds, today]);
}

export function MyWorkSidebar({ ctx, projectIds, onClose }: { ctx: Ctx; projectIds?: Set<string>; onClose(): void }) {
  const { data, today } = ctx;
  const isAdmin = ctx.can("admin");
  const desktopDock = useDesktopDock();
  const { me, all, counts } = useMyAssignments(ctx);
  const queue = useAdminQueue(ctx, projectIds);

  const [scope, setScope] = useState<"queue" | "mine">(() => (queue.total > 0 ? "queue" : "mine"));
  const activeScope = isAdmin ? scope : "mine";
  const [tab, setTab] = useState<WorkTab>("todo");

  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const [addingSpend, setAddingSpend] = useState(false);
  const [addingRaid, setAddingRaid] = useState(false);

  const projectById = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);
  const assignedProjects = useMemo(() => {
    const ids = myProjectIds(data, ctx.me);
    return data.projects.filter((p) => ids.has(p.id));
  }, [data, ctx.me]);

  const todoRows = useMemo(() => filterAssignments(all, { status: "todo", owner: { kind: "all" } }), [all]);
  const waitingRows = useMemo(() => filterAssignments(all, { status: "review", owner: { kind: "all" } }), [all]);
  const doneRows = useMemo(() => filterAssignments(all, { status: "done", owner: { kind: "all" } }), [all]);
  const adminRows = useMemo(
    () => (tab === "todo" ? todoRows : tab === "review" ? waitingRows : doneRows),
    [tab, todoRows, waitingRows, doneRows]
  );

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

  const locate = (a: Assignment) => {
    const t = a.target;
    ctx.showOnRoadmap(t.type === "project" ? { type: "project", id: t.id } : { type: t.type, id: t.id });
  };

  const queueOverdue = queue.raids.filter((r) => isOverdueRaid(r, today)).length;

  const subtitle = activeScope === "queue" ? (
    queueOverdue > 0 ? (
      <>
        <span>PM queue</span>
        <span className="gp-mywork-overdue"> · {queueOverdue} overdue</span>
      </>
    ) : (
      <span>Portfolio triage</span>
    )
  ) : me ? (
    <>
      <span>{me}</span>
      {counts.overdue > 0 && <span className="gp-mywork-overdue"> · {counts.overdue} overdue</span>}
    </>
  ) : undefined;

  const headerControls = isAdmin ? (
    <>
      <div className="gp-mywork-scope">
        <div className="gp-seg gp-viewpop-seg" role="group" aria-label="Work view">
          <button type="button" className="gp-seg-btn" aria-pressed={activeScope === "queue"} onClick={() => setScope("queue")}>
            PM queue{queue.total > 0 && <span className="gp-tabcount">{queue.total}</span>}
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={activeScope === "mine"} onClick={() => setScope("mine")}>
            Assigned to me{counts.todo > 0 && <span className="gp-tabcount">{counts.todo}</span>}
          </button>
        </div>
      </div>
      {activeScope === "mine" && (
        <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as WorkTab)} aria-label="My work status">
          <Tab value="todo">To do{counts.todo > 0 && <span className="gp-tabcount">{counts.todo}</span>}</Tab>
          <Tab value="review">Waiting{counts.review > 0 && <span className="gp-tabcount">{counts.review}</span>}</Tab>
          <Tab value="done">Done{counts.done > 0 && <span className="gp-tabcount">{counts.done}</span>}</Tab>
        </TabList>
      )}
    </>
  ) : assignedProjects.length > 0 ? (
    <div className="gp-mywork-quick" role="group" aria-label="Quick actions">
      <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setAddingSpend(true)}>
        Spend request
      </Button>
      <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setAddingRaid(true)}>
        Log risk/issue
      </Button>
    </div>
  ) : undefined;

  const renderAssignment = (a: Assignment) => {
    const isSelected = matchesInspector(a, activeInsp);
    const due = a.when ?? (a.due ? dueText(a.due, today) : undefined);
    const dueSoon = !a.overdue && a.due && due === "today";
    const meta = [a.project, a.partOf].filter(Boolean);
    if (a.amount !== undefined) meta.push(money(a.amount));
    return (
      <li key={a.key} className={"gp-mywork-item" + (a.overdue ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
        <button type="button" className="gp-mywork-row" onClick={() => ctx.open(assignmentInspector(a.target))}>
          <div className="gp-mywork-row-top">
            <span className="gp-mywork-name">{a.name}</span>
            {due ? (
              <Tooltip content={a.due ? fmtDay(a.due) : due} relationship="label">
                <span className={"gp-mywork-due" + (a.overdue ? " is-bad" : dueSoon ? " is-soon" : "")}>
                  {due}
                </span>
              </Tooltip>
            ) : (
              <span className={"gp-mywork-status" + (a.state === "returned" ? " is-bad" : "")}>
                {a.status}
              </span>
            )}
          </div>
          <div className="gp-mywork-meta">
            {meta.join(" · ")}
            {a.overBudget && <span className="gp-mywork-overbudget"> · Over budget</span>}
          </div>
        </button>
        <Tooltip content="Locate on roadmap" relationship="label">
          <Button
            appearance="subtle"
            size="small"
            className="gp-mywork-locate"
            icon={<Location16Regular />}
            aria-label={`Locate ${a.name} on roadmap`}
            onClick={() => locate(a)}
          />
        </Tooltip>
      </li>
    );
  };

  const bodyContent = activeScope === "queue" ? (
            queue.total === 0 ? (
              <div className="gp-mywork-empty">
                <p>Nothing in the PM queue right now.</p>
              </div>
            ) : (
              <>
                {queue.approvals.length > 0 && (
                  <section aria-label="Needs approval">
                    <div className="gp-mywork-sechead">
                      <span>Needs approval</span>
                      <span className="gp-tabcount is-due">{queue.approvals.length}</span>
                    </div>
                    <ul className="gp-mywork-list">
                      {queue.approvals.map((e) => {
                        const pr = projectById.get(e.projectId);
                        const st = stageOf(e);
                        const stale = st === "witheo" && isStale(e, today);
                        const isSelected = activeInsp?.type === "request" && activeInsp.id === e.id;
                        const acts = approvalActions(e).filter((a) => a.key === "draft" || a.key === "approve" || a.key === "return");
                        return (
                          <li key={e.id} className={"gp-mywork-item" + (stale ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
                            <div className="gp-mywork-qcard">
                              <button type="button" className="gp-mywork-row" onClick={() => ctx.open({ type: "request", id: e.id })}>
                                <div className="gp-mywork-row-top">
                                  <span className="gp-mywork-kind">
                                    <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                                    {stale && (
                                      <Tooltip relationship="description" content={`Waiting ${waitingDays(e, today)} days`}>
                                        <Warning16Filled className="gp-record-flag" aria-label={`Waiting ${waitingDays(e, today)} days`} />
                                      </Tooltip>
                                    )}
                                  </span>
                                  <span className="gp-mywork-due gp-num">{money(e.amount ?? 0)}</span>
                                </div>
                                <div className="gp-mywork-name">{e.name}</div>
                                <div className="gp-mywork-meta">
                                  {[pr?.name, e.reference, category(e)].filter(Boolean).join(" · ")}
                                </div>
                              </button>
                              {acts.length > 0 && (
                                <div className="gp-mywork-qacts">
                                  {acts.map((a) => (
                                    <Button key={a.key} size="small"
                                      appearance={a.key === "return" ? "subtle" : "secondary"}
                                      onClick={() => setDeciding({ expense: e, kind: a.key as "draft" | "approve" | "return" })}>
                                      {a.key === "draft" ? "Draft EO" : a.label}
                                    </Button>
                                  ))}
                                </div>
                              )}
                            </div>
                            {pr && (
                              <Tooltip content="Locate on roadmap" relationship="label">
                                <Button appearance="subtle" size="small" className="gp-mywork-locate"
                                  icon={<Location16Regular />} aria-label={`Locate ${pr.name} on roadmap`}
                                  onClick={() => ctx.showOnRoadmap({ type: "project", id: pr.id })} />
                              </Tooltip>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
                {queue.raids.length > 0 && (
                  <section aria-label="Log alerts">
                    <div className="gp-mywork-sechead">
                      <span>Log alerts</span>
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
                              <div className="gp-mywork-row-top">
                                <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>
                                  {RAID_TYPE_LABEL[r.type ?? 100000000]}
                                </span>
                                <span className={"gp-mywork-due" + (overdue ? " is-bad" : "")}>
                                  {overdue ? relDays(daysBetween(today, r.due!)) : r.due ? fmtDay(r.due, true) : `${PRIORITY_LABEL[r.priority ?? 0] ?? ""} priority`}
                                </span>
                              </div>
                              <div className="gp-mywork-name">{r.name}</div>
                              <div className="gp-mywork-meta">
                                {[pr?.name, r.assignee].filter(Boolean).join(" · ")}
                              </div>
                            </button>
                            {pr && (
                              <Tooltip content="Locate on roadmap" relationship="label">
                                <Button appearance="subtle" size="small" className="gp-mywork-locate"
                                  icon={<Location16Regular />} aria-label={`Locate ${pr.name} on roadmap`}
                                  onClick={() => ctx.showOnRoadmap({ type: "project", id: pr.id })} />
                              </Tooltip>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
              </>
            )
          ) : !me ? (
            <p className="gp-mywork-empty">Sign-in identity unavailable.</p>
          ) : !isAdmin ? (
            <>
              {todoRows.length === 0 ? (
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
              ) : (
                <ul className="gp-mywork-list" aria-label="What I owe">{todoRows.map(renderAssignment)}</ul>
              )}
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
          ) : adminRows.length === 0 ? (
            <div className="gp-mywork-empty">
              <p>
                {tab === "todo"
                  ? "Nothing to do right now."
                  : tab === "review"
                    ? "No requests waiting on approval."
                    : "No completed assignments yet."}
              </p>
              {tab === "todo" && counts.review > 0 && (
                <p className="gp-muted gp-small">{counts.review} {counts.review === 1 ? "request" : "requests"} waiting on approval.</p>
              )}
              {tab === "todo" && assignedProjects.length > 0 && (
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
          ) : (
            <ul className="gp-mywork-list">{adminRows.map(renderAssignment)}</ul>
          );

  return (
    <>
      {desktopDock ? (
        <aside className="gp-mywork gp-mywork-dock" aria-label="My work">
          <header className="gp-mywork-head">
            <div className="gp-mywork-head-top">
              <div className="gp-mywork-titlewrap">
                <h2 className="gp-mywork-title">My work</h2>
                {subtitle && <span className="gp-mywork-subtitle">{subtitle}</span>}
              </div>
              <Tooltip content="Hide My work" relationship="label">
                <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close My work" onClick={onClose} />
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
          aria-label="My work"
          onOpenChange={(_, d) => { if (!d.open) onClose(); }}
        >
          <DrawerHeader className="gp-mywork-head">
            <div className="gp-mywork-head-top">
              <div className="gp-mywork-titlewrap">
                <DrawerHeaderTitle heading={{ as: "h2", className: "gp-mywork-title" }}>
                  My work
                </DrawerHeaderTitle>
                {subtitle && <span className="gp-mywork-subtitle">{subtitle}</span>}
              </div>
              <Tooltip content="Close" relationship="label">
                <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Close My work" onClick={onClose} />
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
      {addingRaid && assignedProjects.length > 0 && (
        <RaidForm
          projectId={assignedProjects[0].id}
          projects={assignedProjects}
          today={today}
          users={ctx.users}
          me={ctx.user}
          onCancel={() => setAddingRaid(false)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setAddingRaid(false); } })}
        />
      )}
    </>
  );
}
