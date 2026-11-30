/** My Work sidebar: docked beside the roadmap so members (and admins) see their own assignments
 *  simultaneously while browsing the timeline. Clicking an item opens its record; "Show on roadmap"
 *  scrolls and highlights it on the chart without leaving My Work. */
import { Button, Tab, TabList, Tooltip } from "@fluentui/react-components";
import {
  CheckmarkCircle16Regular, ClipboardTaskListLtrRegular, Dismiss20Regular,
  Flag16Regular, Location16Regular, Money16Regular, Warning16Regular
} from "@fluentui/react-icons";
import { useMemo, useState, type ReactNode } from "react";
import {
  assignmentCounts, assignments, dueText, filterAssignments, KIND_LABEL,
  type Assignment, type AssignmentKind
} from "../domain/assignments.ts";
import { fmtDay } from "../domain/dates.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import { money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { GateMark } from "./GateMark.tsx";
import { myName } from "./Requirements.tsx";
import type { Open } from "./route.ts";

type WorkTab = "todo" | "review" | "done";

const KIND_ICON: Record<AssignmentKind, ReactNode> = {
  gate: <CheckmarkCircle16Regular />,
  requirement: <ClipboardTaskListLtrRegular fontSize={16} />,
  milestone: <Flag16Regular />,
  raid: <Warning16Regular />,
  request: <Money16Regular />
};

function matchesOpen(a: Assignment, sel?: { type: Open["type"]; id: string; tab?: string; item?: string; focus?: string }): boolean {
  if (!sel) return false;
  if (a.target.type === "gate" && sel.type === "gate") return a.target.id === sel.id;
  if (a.target.type === "phase" && sel.type === "phase") return a.target.id === sel.id;
  if (a.target.type === "project" && sel.type === "project") {
    if (sel.item) return a.target.item === sel.item;
    return a.target.id === sel.id && (!sel.tab || sel.tab === a.target.tab);
  }
  if (a.target.type === "project" && sel.type === "project-peek") {
    return a.target.id === sel.id && (!sel.focus || (sel.focus === "raid" && a.target.tab === "raid") || (sel.focus === "spending" && a.target.tab === "spending"));
  }
  return false;
}

function openTarget(a: Assignment): Open {
  if (a.target.type === "project" && a.target.tab === "raid") {
    return { type: "project-peek", id: a.target.id, focus: "raid" };
  }
  return a.target;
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

export function MyWorkSidebar({ ctx, onClose }: { ctx: Ctx; onClose(): void }) {
  const { me, all, counts } = useMyAssignments(ctx);
  const [tab, setTab] = useState<WorkTab>("todo");

  const rows = useMemo(
    () => filterAssignments(all, { status: tab, owner: { kind: "all" } }),
    [all, tab]
  );

  const selected = ctx.route.view === "settings" ? undefined : (ctx.route.select ?? ctx.spot);

  const locate = (a: Assignment) => {
    const t = a.target;
    ctx.showOnRoadmap(t.type === "project" ? { type: "project", id: t.id } : { type: t.type, id: t.id });
  };

  return (
    <aside className="gp-mywork" aria-label="My Work">
      <div className="gp-mywork-head">
        <div className="gp-mywork-titlebar">
          <div className="gp-mywork-titlewrap">
            <h2 className="gp-mywork-title">My Work</h2>
            {counts.todo > 0 && (
              <span className={"gp-tabcount" + (counts.overdue > 0 ? " is-bad" : " is-due")} aria-label={`${counts.todo} open`}>
                {counts.todo}
              </span>
            )}
          </div>
          <Tooltip content="Hide My Work" relationship="label">
            <Button appearance="subtle" size="small" icon={<Dismiss20Regular />} aria-label="Hide My Work" onClick={onClose} />
          </Tooltip>
        </div>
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
      </div>

      <div className="gp-mywork-body">
        {!me ? (
          <p className="gp-mywork-empty">Sign-in identity is unavailable. Open a project from the roadmap to work on it.</p>
        ) : rows.length === 0 ? (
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
          </div>
        ) : (
          <ul className="gp-mywork-list">
            {rows.map((a) => {
              const isSelected = matchesOpen(a, selected);
              const due = a.when ?? (a.due ? dueText(a.due, ctx.today) : undefined);
              const dueSoon = !a.overdue && a.due && due === "today";
              return (
                <li key={a.key} className={"gp-mywork-item" + (a.overdue ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
                  <button type="button" className="gp-mywork-row" onClick={() => ctx.open(openTarget(a))}>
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
                  <Tooltip content="Show on roadmap" relationship="label">
                    <Button
                      appearance="subtle"
                      size="small"
                      className="gp-mywork-locate"
                      icon={<Location16Regular />}
                      aria-label={`Show ${a.name} on roadmap`}
                      onClick={() => locate(a)}
                    />
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
