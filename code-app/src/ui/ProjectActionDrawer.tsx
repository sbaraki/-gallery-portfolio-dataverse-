/** Right-column Project Summary Rail inside the centered 2-column Project Modal:
 *  - Card 1: Current gate checklist with 1-click check-offs (or empty-schedule prompt).
 *  - Card 2: Budget pulse (BudgetMeter + awaiting-approval summary).
 *  - Card 3: Open items (1-click resolve RAID items + pending spending requests).
 *  - Card 4: Project team roster with Manage trigger (opens Team in DetailsSheet). */
import { Button, Checkbox } from "@fluentui/react-components";
import { Clock12Regular } from "@fluentui/react-icons";
import { useMemo } from "react";
import { teamOf } from "../domain/access.ts";
import {
  BUDGET_LINE_LABEL, CriterionStatus, Priority, RAID_TYPE_LABEL, RaidType
} from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  isAwaiting, isOpenRaid, isRaidAlert, stageOf, STAGE_LABEL, type ProjectView
} from "../domain/project.ts";
import { markRequirement, parseLabel, statusOf } from "../domain/requirements.ts";
import { gateName, gateTiming, sortCriteria, type Programme } from "../domain/stageGate.ts";
import { BudgetMeter, MeterKey, money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { myName } from "./Requirements.tsx";
import type { ProjectTab } from "./route.ts";

export function ProjectSummaryRail({
  ctx,
  view,
  programme,
  activeTab,
  onOpenTab,
  onManageTeam,
}: {
  ctx: Ctx;
  view: ProjectView;
  programme: Programme;
  activeTab?: ProjectTab;
  onOpenTab(tab: ProjectTab): void;
  onManageTeam(): void;
}) {
  const { data, today } = ctx;
  const project = view.project;
  const who = myName(ctx) || ctx.user?.trim() || "Team member";
  const canWork = ctx.can("member", project.id);
  const canAdmin = ctx.can("admin");

  const pendingRequests = useMemo(() => view.expenses.filter(isAwaiting), [view.expenses]);
  const openRaids = useMemo(() => view.raid.filter(isOpenRaid), [view.raid]);
  const team = useMemo(() => teamOf(data, project.id), [data, project.id]);

  const curPlan = programme.currentGate;
  const curGate = curPlan?.gate;
  const curAssessment = curPlan?.assessment;
  const curTiming = curPlan && curGate && curAssessment ? gateTiming(curPlan, today, programme) : undefined;
  const gateStopped = curAssessment?.state === "hold" || curAssessment?.state === "failed" || curAssessment?.state === "overdue";

  const gateReqs = useMemo(() => {
    if (!curGate) return [];
    return sortCriteria(data.gateCriteria.filter((c) => c.gateId === curGate.id));
  }, [curGate, data.gateCriteria]);

  const toggleRequirement = (reqId: string) => {
    if (!curGate || !canWork) return;
    const req = gateReqs.find((r) => r.id === reqId);
    if (!req) return;
    const st = statusOf(req);
    const done = st === CriterionStatus.Met || st === CriterionStatus.Waived;
    const out = markRequirement(curGate, req, !done, { by: who, today });
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`${req.name} ${done ? "reopened" : "completed"}`, out, "member");
  };

  const b = view.budget;
  const showBudgetCard = activeTab !== "spending";
  const shownPending = activeTab === "spending" ? [] : pendingRequests;
  const shownRaids = activeTab === "raid" ? [] : openRaids;
  const showOpenItemsCard = activeTab !== "raid" || shownPending.length > 0;

  return (
    <div className="gp-pm-rail">
      {/* 1. Current Gate Checklist */}
      <section className="gp-pm-card" aria-label="Current gate checklist">
        {curPlan && curGate && curAssessment ? (
          <>
            <div className={"gp-ad-gatehead" + (gateStopped ? " is-stopped" : "")}>
              <div className="gp-ad-gatetitle">
                <GateMark state={curAssessment.state} readiness={curAssessment.readiness} size={15} />
                <button type="button" className="gp-ad-gatelink" onClick={() => ctx.open({ type: "gate", id: curGate.id })}>
                  {gateName(curGate)}
                </button>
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
                  const label = parseLabel(r.category);
                  const hasMeta = !!(r.due || label.text || r.assignee || r.waitingOnExternal);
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
                                {r.waitingOnExternal && <span className="gp-req-cat is-ext" aria-label="Waiting on external"><Clock12Regular aria-hidden="true" /> External</span>}
                                {label.text && <span className={"gp-req-cat" + (label.tone ? ` is-tone-${label.tone}` : "")}>{label.text}</span>}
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
            {canAdmin ? (
              <p className="gp-ad-empty">Use the Schedule tab to add phases.</p>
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

      {/* 2. Budget Pulse (hidden on Spending tab where the full Budget summary is at the top) */}
      {showBudgetCard && (
        <section className="gp-pm-card" aria-label="Budget summary">
        <div className="gp-ad-sechead">
          <h3 className="gp-ad-h3">Budget</h3>
          <span className="gp-pm-tnum gp-muted">
            {b.budget > 0 ? `${money(b.committed)} / ${money(b.budget)}` : `${money(b.committed)} committed`}
          </span>
        </div>
        {b.budget > 0 && (
          <>
            <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
            <div className="gp-sb-budget-key" style={{ marginTop: 6 }}>
              <span><MeterKey kind="committed" health={b.health} />Committed</span>
              <span><MeterKey kind="spent" health={b.health} />Spent {money(b.spent)}</span>
              {b.inApproval > 0 && <span><MeterKey kind="pending" />Pending</span>}
            </div>
          </>
        )}
        <div className="gp-pm-budget-meta">
          <span className={b.remaining < 0 ? "gp-cell-bad" : "gp-muted"}>
            {b.budget > 0
              ? (b.remaining < 0 ? `${money(-b.remaining)} over budget` : `${money(b.remaining)} remaining`)
              : "No budget set"}
          </span>
          {pendingRequests.length > 0 && (
            <button type="button" className="gp-link-btn" onClick={() => onOpenTab("spending")}>
              {pendingRequests.length} awaiting ({money(b.inApproval)}) →
            </button>
          )}
        </div>
      </section>
      )}

      {/* 3. Open Items (cross-tab context: omits items already listed on the active tab) */}
      {showOpenItemsCard && (
      <section className="gp-pm-card" aria-label="Open items">
        <div className="gp-ad-sechead">
          <h3 className="gp-ad-h3">Open items</h3>
          <span className="gp-muted gp-pm-tnum">{shownRaids.length + shownPending.length}</span>
        </div>

        {shownRaids.length === 0 && shownPending.length === 0 ? (
          <p className="gp-ad-empty">No open items.</p>
        ) : (() => {
          const MAX_OPEN = 8;
          const raidCap = shownRaids.slice(0, MAX_OPEN);
          const spendCap = shownPending.slice(0, Math.max(0, MAX_OPEN - raidCap.length));
          const hiddenRaids = shownRaids.length - raidCap.length;
          const hiddenSpend = shownPending.length - spendCap.length;
          return (
            <>
              <ul className="gp-ad-items">
                {raidCap.map((item) => {
                  const alert = isRaidAlert(item, today);
                  const overdue = !!item.due && item.due < today;
                  const high = item.priority === Priority.High;
                  return (
                    <li key={item.id} className={"gp-ad-itemrow" + (alert ? " is-alert" : "")}>
                      <button type="button" className="gp-ad-itembtn" onClick={() => ctx.open({ type: "raid", id: item.id })}>
                        <span className="gp-ad-checktitle">{item.name}</span>
                        <span className="gp-ad-checkmeta">
                          {item.due && (
                            <span className={overdue ? "gp-req-due is-late" : undefined}>
                              {fmtDay(item.due, true)}{overdue && " · late"}
                            </span>
                          )}
                          {high && <span className="gp-req-cat is-bad">High</span>}
                          {item.waitingOnExternal && <span className="gp-req-cat is-ext" aria-label="Waiting on external"><Clock12Regular aria-hidden="true" /> External</span>}
                          <span className="gp-req-cat">{RAID_TYPE_LABEL[item.type ?? RaidType.Action]}</span>
                          {item.assignee && <span>{item.assignee}</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
                {spendCap.map((exp) => {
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
              {(hiddenRaids > 0 || hiddenSpend > 0) && (
                <div className="gp-pm-budget-meta" style={{ marginTop: 6 }}>
                  {hiddenRaids > 0 && (
                    <button type="button" className="gp-link-btn" onClick={() => onOpenTab("raid")}>
                      View all in Log →
                    </button>
                  )}
                  {hiddenSpend > 0 && (
                    <button type="button" className="gp-link-btn" onClick={() => onOpenTab("spending")}>
                      View all in Spending →
                    </button>
                  )}
                </div>
              )}
            </>
          );
        })()}
      </section>
      )}

      {/* 4. Team Roster */}
      <section className="gp-pm-card" aria-label="Team">
        <div className="gp-ad-sechead">
          <h3 className="gp-ad-h3">Team <span className="gp-muted gp-pm-tnum">({team.length})</span></h3>
          <Button size="small" appearance="subtle" className="gp-pm-manage-btn" onClick={onManageTeam}>
            {canAdmin ? "Manage" : "View"}
          </Button>
        </div>
        {team.length > 0 ? (
          <div className="gp-pm-team-chips">
            {team.map((m) => (
              <span key={m.id} className="gp-pm-member-chip">
                <span className="gp-pm-member-name">{m.name}</span>
                {m.role && <span className="gp-pm-member-role">{m.role}</span>}
              </span>
            ))}
          </div>
        ) : (
          <p className="gp-ad-empty">No team members yet.</p>
        )}
      </section>
    </div>
  );
}
