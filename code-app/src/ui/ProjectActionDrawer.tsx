/** Frameless 440px Action Drawer for Roadmap projects:
 *  - Quick-add triggers (+ Log item · + Spending · + Expense) that open the data-input modals.
 *  - Section 1: Current gate checklist with 1-click check-offs.
 *  - Section 2: Open items (1-click resolve RAID items + pending spending requests). */
import { Checkbox } from "@fluentui/react-components";
import { Add16Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import {
  BUDGET_LINE_LABEL, CriterionStatus, Priority, RAID_TYPE_LABEL, RaidStatus, RaidType
} from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  canLogExpenses, isAwaiting, isOpenRaid, isRaidAlert, nextReference,
  saveRaid, spentOf, stageOf, STAGE_LABEL, type ProjectView
} from "../domain/project.ts";
import { markRequirement, statusOf } from "../domain/requirements.ts";
import { gateName, gateTiming, sortCriteria, type Programme } from "../domain/stageGate.ts";
import type { RaidItem } from "../domain/types.ts";
import { money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { myName } from "./Requirements.tsx";
import type { ProjectTab } from "./route.ts";

type ModalKind = "raid" | "spending" | "expense";

export function ProjectActionDrawer({
  ctx,
  view,
  programme,
  onOpenTab,
}: {
  ctx: Ctx;
  view: ProjectView;
  programme: Programme;
  onOpenTab(tab: ProjectTab): void;
}) {
  const { data, today } = ctx;
  const project = view.project;
  const who = myName(ctx) || ctx.user?.trim() || "Team member";
  const canWork = ctx.can("member", project.id);

  const [modal, setModal] = useState<ModalKind>();

  const approvedRequests = useMemo(() => view.expenses.filter(canLogExpenses), [view.expenses]);
  const pendingRequests = useMemo(() => view.expenses.filter(isAwaiting), [view.expenses]);
  const openRaids = useMemo(() => view.raid.filter(isOpenRaid), [view.raid]);

  const curPlan = programme.currentGate;
  const curGate = curPlan?.gate;
  const curAssessment = curPlan?.assessment;
  const curTiming = curPlan && curGate && curAssessment ? gateTiming(curPlan, today, programme) : undefined;
  const gateStopped = curAssessment?.state === "hold" || curAssessment?.state === "failed" || curAssessment?.state === "overdue";

  const gateReqs = useMemo(() => {
    if (!curGate) return [];
    return sortCriteria(data.gateCriteria.filter((c) => c.gateId === curGate.id));
  }, [curGate, data.gateCriteria]);

  const checksByReq = useMemo(() => {
    const map = new Map<string, NonNullable<typeof data.acceptanceCriteria>>();
    for (const c of data.acceptanceCriteria ?? []) {
      const list = map.get(c.requirementId);
      if (list) list.push(c);
      else map.set(c.requirementId, [c]);
    }
    return map;
  }, [data.acceptanceCriteria]);

  const toggleRequirement = (reqId: string) => {
    if (!curGate || !canWork) return;
    const req = gateReqs.find((r) => r.id === reqId);
    if (!req) return;
    const checks = checksByReq.get(req.id) ?? [];
    const st = statusOf(req);
    const done = st === CriterionStatus.Met || st === CriterionStatus.Waived;
    const out = markRequirement(curGate, req, checks, !done, { by: who, today });
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`${req.name} ${done ? "reopened" : "completed"}`, out, "member");
  };

  const resolveRaid = (item: RaidItem) => {
    if (!canWork) return;
    const out = saveRaid(item, project.id, {
      name: item.name,
      type: item.type ?? RaidType.Action,
      priority: item.priority ?? Priority.Medium,
      status: RaidStatus.Closed,
      assignee: item.assignee ?? who,
      due: item.due,
      details: item.details
    }, () => tempId("raid"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`Resolved “${item.name}”`, out, "member");
  };

  return (
    <div className="gp-action-drawer">
      {/* Top strip: quiet borderless quick-add triggers (open full modals) */}
      {canWork && (
        <section className="gp-ad-section gp-ad-quick" aria-label="Quick add">
          <div className="gp-ad-quickbar">
            <button type="button" className="gp-ad-qbtn" onClick={() => setModal("raid")}>
              <Add16Regular /> Log item
            </button>
            <button type="button" className="gp-ad-qbtn" onClick={() => setModal("spending")}>
              <Add16Regular /> Spending
            </button>
            {approvedRequests.length > 0 && (
              <button type="button" className="gp-ad-qbtn" onClick={() => setModal("expense")}>
                <Add16Regular /> Expense
              </button>
            )}
          </div>
        </section>
      )}

      {/* Section 1: Current Gate Checklist */}
      <section className="gp-ad-section" aria-label="Current gate checklist">
        {curPlan && curGate && curAssessment ? (
          <>
            <div className={"gp-ad-gatehead" + (gateStopped ? " is-stopped" : "")}>
              <div className="gp-ad-gatetitle">
                <GateMark state={curAssessment.state} readiness={curAssessment.readiness} size={15} />
                <h3 className="gp-ad-h3">{gateName(curGate)}</h3>
              </div>
              <div className="gp-ad-gatemeta">
                <span className={gateStopped ? "gp-cell-bad" : "gp-muted"}>
                  {GATE_STATE_LABEL[curAssessment.state]}
                  {curTiming ? ` · ${curTiming.short}` : ""}
                </span>
                {curGate.due && <span className="gp-muted"> · Due {fmtDay(curGate.due)}</span>}
              </div>
              {curAssessment.total > 0 && (
                <div className="gp-ad-critbar">
                  <CriteriaBar met={curAssessment.met} waived={curAssessment.waived} notMet={curAssessment.notMet} pending={curAssessment.pending} />
                  <span className="gp-ad-critcount">{curAssessment.met + curAssessment.waived}/{curAssessment.total}</span>
                </div>
              )}
            </div>

            {gateReqs.length > 0 ? (
              <ul className="gp-ad-checklist">
                {gateReqs.map((r) => {
                  const st = statusOf(r);
                  const done = st === CriterionStatus.Met || st === CriterionStatus.Waived;
                  const late = !done && !!r.due && r.due < today;
                  const hasMeta = !!(r.due || r.category || r.assignee);
                  return (
                    <li key={r.id} className={"gp-ad-checkrow" + (done ? " is-done" : "")}>
                      <Checkbox
                        checked={done}
                        disabled={!canWork}
                        label={
                          <span className="gp-ad-checklabel">
                            <span className="gp-ad-checktitle">{r.name}</span>
                            {hasMeta && (
                              <span className="gp-ad-checkmeta">
                                {r.due && (
                                  <span className={late ? "gp-req-due is-late" : undefined}>
                                    {fmtDay(r.due, true)}{late && " · late"}
                                  </span>
                                )}
                                {r.category && <span className="gp-req-cat">{r.category}</span>}
                                {r.assignee && <span>{r.assignee}</span>}
                              </span>
                            )}
                          </span>
                        }
                        onChange={() => toggleRequirement(r.id)}
                      />
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="gp-ad-empty">No requirements.</p>
            )}
          </>
        ) : programme.phases.length === 0 ? (
          <div className="gp-ad-gatehead">
            <h3 className="gp-ad-h3">No phases yet</h3>
            {ctx.can("admin") ? (
              <p className="gp-ad-empty">
                <button type="button" className="gp-link-btn" onClick={() => onOpenTab("plan")}>
                  Set up schedule
                </button>
              </p>
            ) : (
              <p className="gp-ad-empty">No schedule set.</p>
            )}
          </div>
        ) : (
          <div className="gp-ad-gatehead">
            <h3 className="gp-ad-h3">All gates passed</h3>
            <p className="gp-ad-empty">
              {project.opening ? `Opens ${fmtDay(project.opening)}.` : "Complete."}
            </p>
          </div>
        )}
      </section>

      {/* Section 2: Open Items (RAID + Pending Spending) */}
      <section className="gp-ad-section" aria-label="Open items">
        <div className="gp-ad-sechead">
          <h3 className="gp-ad-h3">Open items</h3>
          <span className="gp-muted">{openRaids.length + pendingRequests.length}</span>
        </div>

        {openRaids.length === 0 && pendingRequests.length === 0 ? (
          <p className="gp-ad-empty">No open items.</p>
        ) : (
          <ul className="gp-ad-items">
            {openRaids.map((item) => {
              const alert = isRaidAlert(item, today);
              const overdue = !!item.due && item.due < today;
              const high = item.priority === Priority.High;
              return (
                <li key={item.id} className={"gp-ad-itemrow" + (alert ? " is-alert" : "")}>
                  <Checkbox
                    className="gp-ad-itemcheck"
                    aria-label={`Resolve ${item.name}`}
                    disabled={!canWork}
                    onChange={() => resolveRaid(item)}
                  />
                  <button type="button" className="gp-ad-itembtn" onClick={() => ctx.open({ type: "raid", id: item.id })}>
                    <span className="gp-ad-checktitle">{item.name}</span>
                    <span className="gp-ad-checkmeta">
                      {item.due && (
                        <span className={overdue ? "gp-req-due is-late" : undefined}>
                          {fmtDay(item.due, true)}{overdue && " · late"}
                        </span>
                      )}
                      {high && <span className="gp-req-cat is-bad">High</span>}
                      <span className="gp-req-cat">{RAID_TYPE_LABEL[item.type ?? RaidType.Action]}</span>
                      {item.assignee && <span>{item.assignee}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
            {pendingRequests.map((exp) => {
              const st = stageOf(exp);
              const cat = BUDGET_LINE_LABEL[exp.budgetLine ?? -1];
              const stageTone = st === "witheo" ? "is-warn" : st === "submitted" ? "is-info" : st === "returned" ? "is-bad" : "";
              return (
                <li key={exp.id} className="gp-ad-itemrow gp-ad-spendrow">
                  <button type="button" className="gp-ad-itembtn" onClick={() => ctx.open({ type: "request", id: exp.id })}>
                    <span className="gp-ad-itemhead">
                      <span className="gp-ad-checktitle">{exp.name}</span>
                      <span className="gp-ad-itemamt">{money(exp.amount ?? 0)}</span>
                    </span>
                    <span className="gp-ad-checkmeta">
                      <span className={"gp-req-cat " + stageTone}>{STAGE_LABEL[st]}</span>
                      {cat && <span className="gp-req-cat">{cat}</span>}
                      {exp.assignee && <span>{exp.assignee}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {modal === "raid" && (
        <RaidForm
          projectId={project.id}
          projectName={project.name}
          today={today}
          users={ctx.users}
          me={ctx.user}
          onCancel={() => setModal(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setModal(undefined); } })}
        />
      )}
      {modal === "spending" && (
        <ExpenseForm
          projectId={project.id}
          today={today}
          users={ctx.users}
          me={ctx.user}
          meId={ctx.me.id}
          admin={ctx.can("admin")}
          remaining={view.budget.remaining - view.budget.inApproval}
          refFor={(fy) => nextReference(project, fy, data.expenses)}
          onCancel={() => setModal(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setModal(undefined); } })}
        />
      )}
      {modal === "expense" && approvedRequests[0] && (
        <ExpenseLineForm
          expense={approvedRequests[0]}
          expenses={approvedRequests}
          today={today}
          users={ctx.users}
          me={ctx.user}
          committed={approvedRequests[0].amount ?? 0}
          spent={spentOf(approvedRequests[0], data.expenseLines).spent}
          spentFor={(req) => spentOf(req, data.expenseLines).spent}
          onCancel={() => setModal(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setModal(undefined); } })}
        />
      )}
    </div>
  );
}
