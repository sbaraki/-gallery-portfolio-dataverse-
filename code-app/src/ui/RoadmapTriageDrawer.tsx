/** Roadmap Queue Drawer: lets admins clear pending spending approvals and RAID alerts across the
 *  filtered Roadmap projects right over the timeline, without navigating away to Portfolio. */
import { Button, Tab, TabList, Tooltip } from "@fluentui/react-components";
import { Open16Regular, Warning16Filled } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { PRIORITY_LABEL, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import {
  approvalActions, isAwaiting, isOverdueRaid, isRaidAlert, nextReference, projectView, spentOf, stageOf, STAGE_LABEL
} from "../domain/project.ts";
import { isFiltered } from "../domain/roadmap.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { UndoLink, money } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { InspectorDrawer } from "./Modal.tsx";
import { DecisionDialogs, RequestPanel, category, type LineEdit } from "./SpendingTab.tsx";

export type TriageMode = "approvals" | "raid";

export function RoadmapTriageDrawer({ ctx, projectIds, mode, onMode, onClose }: {
  ctx: Ctx;
  projectIds: Set<string>;
  mode: TriageMode;
  onMode(m: TriageMode): void;
  onClose(): void;
}) {
  const { data, today } = ctx;
  const isAdmin = ctx.can("admin");
  const projectById = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);

  const approvals = useMemo(() =>
    data.expenses
      .filter((e) => isAwaiting(e) && projectIds.has(e.projectId))
      .sort((a, b) => {
        const sa = stageOf(a) === "witheo" && isStale(a, today) ? 0 : 1;
        const sb = stageOf(b) === "witheo" && isStale(b, today) ? 0 : 1;
        return sa - sb || (a.submittedOn ?? a.sentToEoAt ?? "9999").localeCompare(b.submittedOn ?? b.sentToEoAt ?? "9999") || a.name.localeCompare(b.name);
      }),
  [data.expenses, projectIds, today]);

  const raids = useMemo(() =>
    data.raidItems
      .filter((r) => isRaidAlert(r, today) && projectIds.has(r.projectId))
      .sort((a, b) => {
        const oa = isOverdueRaid(a, today) ? 0 : 1;
        const ob = isOverdueRaid(b, today) ? 0 : 1;
        return oa - ob || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.name.localeCompare(b.name);
      }),
  [data.raidItems, projectIds, today]);

  const [openReqId, setOpenReqId] = useState<string>();
  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const [expEdit, setExpEdit] = useState<Expense>();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [raidEdit, setRaidEdit] = useState<RaidItem>();

  const openReq = openReqId ? data.expenses.find((e) => e.id === openReqId) : undefined;
  const activeExpense = deciding?.expense ?? openReq ?? expEdit ?? lineEdit?.expense;
  const activeProject = activeExpense ? projectById.get(activeExpense.projectId) : undefined;
  const activeView = useMemo(
    () => (activeProject ? projectView(data, activeProject, today) : undefined),
    [data, activeProject, today]
  );

  const openInPortfolio = () => {
    onClose();
    ctx.go({
      view: "portfolio",
      tab: "assignments",
      assignView: mode === "approvals" ? "needs-approval" : "raid-alerts",
      filter: isFiltered(ctx.filter) ? ctx.filter : undefined
    });
  };

  return (
    <>
      <InspectorDrawer
        size="large"
        kind="triage"
        title="Roadmap queue"
        onClose={onClose}
        recordKey={`roadmap-triage:${mode}`}
        actions={(
          <Tooltip content="Open full queue in Portfolio" relationship="label">
            <Button appearance="subtle" size="small" icon={<Open16Regular />} onClick={openInPortfolio} />
          </Tooltip>
        )}
        subHeader={(
          <TabList size="small" selectedValue={mode} onTabSelect={(_, d) => onMode(d.value as TriageMode)} aria-label="Triage queues">
            <Tab value="approvals">
              Approvals {approvals.length > 0 && <span className="gp-tabcount is-due">{approvals.length}</span>}
            </Tab>
            <Tab value="raid">
              RAID alerts {raids.length > 0 && <span className="gp-tabcount is-bad">{raids.length}</span>}
            </Tab>
          </TabList>
        )}
        foot={saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined}>

        <div className="gp-peek">
          {mode === "approvals" && (
            approvals.length === 0 ? (
              <p className="gp-muted">No spending requests awaiting approval across the shown projects.</p>
            ) : (
              <ul className="gp-peek-list">
                {approvals.map((e) => {
                  const pr = projectById.get(e.projectId);
                  const st = stageOf(e);
                  const stale = st === "witheo" && isStale(e, today);
                  const acts = isAdmin ? approvalActions(e).filter((a) => a.key === "draft" || a.key === "approve" || a.key === "return") : [];
                  return (
                    <li key={e.id} className="gp-peek-item">
                      <div className="gp-peek-itemrow">
                        <div className="gp-peek-itembody">
                          <button type="button" className="gp-peek-itembtn" onClick={() => setOpenReqId(e.id)}>
                            <span className="gp-peek-itemtop">
                              <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
                              {stale && (
                                <Tooltip relationship="description" content={`Waiting ${waitingDays(e, today)} days`}>
                                  <Warning16Filled className="gp-record-flag" aria-label={`Waiting ${waitingDays(e, today)} days`} />
                                </Tooltip>
                              )}
                              <span className="gp-peek-itemname">{e.name}</span>
                              <span className="gp-peek-itemmeta gp-num">{money(e.amount ?? 0)}</span>
                            </span>
                          </button>
                          <div className="gp-peek-itemsub">
                            {pr && (
                              <button type="button" className="gp-link-btn gp-small" onClick={() => {
                                onClose();
                                ctx.open({ type: "project-peek", id: pr.id, focus: "spending" });
                              }}>{pr.name}</button>
                            )}
                            {[e.reference, category(e), e.vendor].filter(Boolean).length > 0 && (
                              <span>{pr ? " · " : ""}{[e.reference, category(e), e.vendor].filter(Boolean).join(" · ")}</span>
                            )}
                          </div>
                        </div>
                        {acts.length > 0 && (
                          <div className="gp-peek-rowacts">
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
                    </li>
                  );
                })}
              </ul>
            )
          )}

          {mode === "raid" && (
            raids.length === 0 ? (
              <p className="gp-muted">No overdue or high-priority RAID alerts across the shown projects.</p>
            ) : (
              <ul className="gp-peek-list">
                {raids.map((r) => {
                  const pr = projectById.get(r.projectId);
                  const overdue = isOverdueRaid(r, today);
                  return (
                    <li key={r.id} className="gp-peek-item is-alert">
                      <div className="gp-peek-itemrow">
                        <div className="gp-peek-itembody">
                          <button type="button" className="gp-peek-itembtn" onClick={() => setRaidEdit(r)}>
                            <span className="gp-peek-itemtop">
                              <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>
                                {RAID_TYPE_LABEL[r.type ?? 100000000]}
                              </span>
                              <span className="gp-peek-itemname">{r.name}</span>
                              <span className={"gp-peek-itemmeta" + (overdue ? " is-bad" : "")}>
                                {overdue ? relDays(daysBetween(today, r.due!)) : r.due ? fmtDay(r.due, true) : `${PRIORITY_LABEL[r.priority ?? 0] ?? ""} priority`}
                              </span>
                            </span>
                          </button>
                          <div className="gp-peek-itemsub">
                            {pr && (
                              <button type="button" className="gp-link-btn gp-small" onClick={() => {
                                onClose();
                                ctx.open({ type: "project-peek", id: pr.id, focus: "raid" });
                              }}>{pr.name}</button>
                            )}
                            {[r.assignee, r.details].filter(Boolean).length > 0 && (
                              <span>{pr ? " · " : ""}{[r.assignee, r.details].filter(Boolean).join(" · ")}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          )}
        </div>
      </InspectorDrawer>

      {openReq && activeView && (
        <RequestPanel ctx={ctx} view={activeView} e={openReq} onClose={() => setOpenReqId(undefined)}
          onDecide={(kind) => setDeciding({ expense: openReq, kind })}
          onEdit={() => { setOpenReqId(undefined); setExpEdit(openReq); }}
          onLog={(line) => setLineEdit({ expense: openReq, line })} />
      )}
      {deciding && activeView && (
        <DecisionDialogs ctx={ctx} view={activeView} d={deciding} budget={activeView.budget} onClose={() => setDeciding(undefined)} />
      )}
      {expEdit && activeProject && activeView && (
        <ExpenseForm expense={expEdit} projectId={activeProject.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={activeView.budget.remaining - activeView.budget.inApproval} refFor={(fy) => nextReference(activeProject, fy, data.expenses)}
          onCancel={() => setExpEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })} />
      )}
      {lineEdit && (
        <ExpenseLineForm expense={lineEdit.expense} line={lineEdit.line} today={today} users={ctx.users} me={ctx.user}
          committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setLineEdit(undefined); } })} />
      )}
      {raidEdit && (
        <RaidForm item={raidEdit} projectId={raidEdit.projectId} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setRaidEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setRaidEdit(undefined); } })} />
      )}
    </>
  );
}
