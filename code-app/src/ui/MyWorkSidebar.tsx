/** Roadmap sidebar: docked beside the timeline so members see My Work and admins can switch
 *  between My Work and their cross-project Queue (pending EO approvals + RAID alerts) without
 *  leaving the chart. Clicking any item opens its right-side Inspector drawer over the Roadmap;
 *  "Locate on roadmap" scrolls to and highlights its row on the chart. */
import { Button, Tab, TabList, Tooltip } from "@fluentui/react-components";
import {
  ArrowRight12Regular, CheckmarkCircle16Regular, ClipboardTaskListLtrRegular, Dismiss20Regular,
  Flag16Regular, Location16Regular, Money16Regular, Warning16Filled, Warning16Regular
} from "@fluentui/react-icons";
import { useMemo, useState, type ReactNode } from "react";
import { myProjectIds } from "../domain/access.ts";
import {
  assignmentCounts, assignments, dueText, filterAssignments, KIND_LABEL,
  type Assignment, type AssignmentKind
} from "../domain/assignments.ts";
import { PRIORITY_LABEL, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import {
  approvalActions, isAwaiting, isOverdueRaid, isRaidAlert, projectView, stageOf, STAGE_LABEL
} from "../domain/project.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { GateMark } from "./GateMark.tsx";
import { myName } from "./Requirements.tsx";
import { assignmentInspector, inspectorOfRoute, type InspectorOpen } from "./route.ts";
import { DecisionDialogs, category } from "./SpendingTab.tsx";

type WorkTab = "todo" | "review" | "done";
type SidebarMode = "work" | "queue";
type QueueTab = "approvals" | "raid";

const KIND_ICON: Record<AssignmentKind, ReactNode> = {
  gate: <CheckmarkCircle16Regular />,
  requirement: <ClipboardTaskListLtrRegular fontSize={16} />,
  milestone: <Flag16Regular />,
  raid: <Warning16Regular />,
  request: <Money16Regular />
};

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
  const isAdmin = ctx.can("admin");
  const { data, today } = ctx;
  const { me, all, counts } = useMyAssignments(ctx);
  const queue = useAdminQueue(ctx, projectIds);

  const [mode, setMode] = useState<SidebarMode>("work");
  const [tab, setTab] = useState<WorkTab>("todo");
  const [queueTab, setQueueTab] = useState<QueueTab>("approvals");
  const activeMode: SidebarMode = isAdmin ? mode : "work";

  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();

  const projectById = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);
  const assignedProjects = useMemo(() => {
    const ids = myProjectIds(data, ctx.me);
    return data.projects.filter((p) => ids.has(p.id));
  }, [data, ctx.me]);

  const rows = useMemo(
    () => filterAssignments(all, { status: tab, owner: { kind: "all" } }),
    [all, tab]
  );

  const activeProject = deciding ? projectById.get(deciding.expense.projectId) : undefined;
  const activeView = useMemo(
    () => (activeProject ? projectView(data, activeProject, today) : undefined),
    [data, activeProject, today]
  );

  const activeInsp = inspectorOfRoute(ctx.route);

  const locate = (a: Assignment) => {
    const t = a.target;
    ctx.showOnRoadmap(t.type === "project" ? { type: "project", id: t.id } : { type: t.type, id: t.id });
  };

  return (
    <>
      <aside className="gp-mywork" aria-label={activeMode === "queue" ? "Admin Queue" : "My Work"}>
        <div className="gp-mywork-head">
          <div className="gp-mywork-titlebar">
            {isAdmin ? (
              <div className="gp-seg gp-mywork-modes" role="group" aria-label="Sidebar mode">
                <button type="button" className="gp-seg-btn" aria-pressed={activeMode === "work"} onClick={() => setMode("work")}>
                  My Work{counts.todo > 0 && <span className={"gp-tabcount" + (counts.overdue > 0 ? " is-bad" : " is-due")}>{counts.todo}</span>}
                </button>
                <button type="button" className="gp-seg-btn" aria-pressed={activeMode === "queue"} onClick={() => setMode("queue")}>
                  Queue{queue.total > 0 && <span className={"gp-tabcount" + (queue.raids.length > 0 ? " is-bad" : " is-due")}>{queue.total}</span>}
                </button>
              </div>
            ) : (
              <div className="gp-mywork-titlewrap">
                <h2 className="gp-mywork-title">My Work</h2>
                {counts.todo > 0 && (
                  <span className={"gp-tabcount" + (counts.overdue > 0 ? " is-bad" : " is-due")} aria-label={`${counts.todo} open`}>
                    {counts.todo}
                  </span>
                )}
              </div>
            )}
            <Tooltip content="Hide sidebar" relationship="label">
              <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Hide sidebar" onClick={onClose} />
            </Tooltip>
          </div>

          {activeMode === "work" ? (
            <>
              {me && (
                <div className="gp-mywork-sub">
                  <span>{me}</span>
                  {counts.overdue > 0 && (
                    <span className="gp-mywork-overdue">· {counts.overdue} overdue</span>
                  )}
                </div>
              )}
              <TabList className="gp-mywork-tabs" size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as WorkTab)} aria-label="My Work status">
                <Tab value="todo">
                  To do{counts.todo > 0 && <span className="gp-tabcount">{counts.todo}</span>}
                </Tab>
                <Tab value="review">
                  Waiting{counts.review > 0 && <span className="gp-tabcount">{counts.review}</span>}
                </Tab>
                <Tab value="done">
                  Done{counts.done > 0 && <span className="gp-tabcount">{counts.done}</span>}
                </Tab>
              </TabList>
            </>
          ) : (
            <TabList className="gp-mywork-tabs" size="small" selectedValue={queueTab} onTabSelect={(_, d) => setQueueTab(d.value as QueueTab)} aria-label="Admin queue">
              <Tab value="approvals">
                Approvals{queue.approvals.length > 0 && <span className="gp-tabcount is-due">{queue.approvals.length}</span>}
              </Tab>
              <Tab value="raid">
                RAID alerts{queue.raids.length > 0 && <span className="gp-tabcount is-bad">{queue.raids.length}</span>}
              </Tab>
            </TabList>
          )}
        </div>

        <div className="gp-mywork-body">
          {activeMode === "work" ? (
            !me ? (
              <p className="gp-mywork-empty">Sign-in identity is unavailable. Open a project from the roadmap to work on it.</p>
            ) : rows.length === 0 ? (
              <div className="gp-mywork-empty">
                <p>
                  {tab === "todo"
                    ? (!isAdmin && assignedProjects.length > 0
                      ? "Nothing assigned right now — showing your projects on the roadmap."
                      : "Nothing to do right now.")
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
                {tab === "todo" && (
                  <p className="gp-muted gp-small">Deliverables, milestones, RAID items, and spending you own appear here.</p>
                )}
              </div>
            ) : (
              <ul className="gp-mywork-list">
                {rows.map((a) => {
                  const isSelected = matchesInspector(a, activeInsp);
                  const due = a.when ?? (a.due ? dueText(a.due, today) : undefined);
                  const dueSoon = !a.overdue && a.due && due === "today";
                  return (
                    <li key={a.key} className={"gp-mywork-item" + (a.overdue ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
                      <button type="button" className="gp-mywork-row" onClick={() => ctx.open(assignmentInspector(a.target))}>
                        <div className="gp-mywork-row-top">
                          <span className="gp-mywork-kind">
                            {a.gateState ? <GateMark state={a.gateState} /> : KIND_ICON[a.kind]}
                            <span>{KIND_LABEL[a.kind]}</span>
                          </span>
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
                        <div className="gp-mywork-name">{a.name}</div>
                        <div className="gp-mywork-meta">
                          {a.project}{a.partOf ? ` · ${a.partOf}` : ""}
                        </div>
                        {(a.progress || a.amount !== undefined || a.state === "returned") && (
                          <div className="gp-mywork-extra">
                            {a.progress && <span>{a.progress}</span>}
                            {a.amount !== undefined && (
                              <span className="gp-num">
                                {money(a.amount)}
                                {a.overBudget && <span className="gp-mywork-overbudget"> · Over budget</span>}
                              </span>
                            )}
                            {a.state === "returned" && a.kind !== "request" && (
                              <span className="gp-mywork-returned">{a.status}</span>
                            )}
                          </div>
                        )}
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
                })}
              </ul>
            )
          ) : queueTab === "approvals" ? (
            queue.approvals.length === 0 ? (
              <div className="gp-mywork-empty">
                <p>No spending requests awaiting approval across the shown projects.</p>
              </div>
            ) : (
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
                                appearance={a.key === "return" ? "subtle" : a.key === acts[0].key ? "primary" : "secondary"}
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
            )
          ) : queue.raids.length === 0 ? (
            <div className="gp-mywork-empty">
              <p>No overdue or high-priority RAID alerts across the shown projects.</p>
            </div>
          ) : (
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
          )}
        </div>
      </aside>

      {deciding && activeView && (
        <DecisionDialogs ctx={ctx} view={activeView} d={deciding} budget={activeView.budget} onClose={() => setDeciding(undefined)} />
      )}
    </>
  );
}
