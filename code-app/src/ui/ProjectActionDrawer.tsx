/** Frameless 440px Action Drawer for Roadmap projects:
 *  - Quick-add triggers (+ Log item · + Spending · + Expense) with inline capture.
 *  - Section 1: Current gate checklist with 1-click check-offs, Record decision, Inspect gate.
 *  - Section 2: Open items (1-click resolve RAID items + pending spending requests). */
import { Button, Checkbox, Dropdown, Input, Option } from "@fluentui/react-components";
import { Add16Regular, Checkmark16Regular, Dismiss16Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import {
  BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, CriterionStatus, PaymentMethod,
  PRIORITY_LABEL, Priority, RAID_TYPE_LABEL, RaidStatus, RaidType
} from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  canLogExpenses, isAwaiting, isOpenRaid, isRaidAlert, nextReference,
  requestYear, saveExpense, saveLine, saveRaid, stageOf, STAGE_LABEL, type ProjectView
} from "../domain/project.ts";
import { markRequirement, statusOf } from "../domain/requirements.ts";
import { gateName, gateTiming, sortCriteria, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { useInPlaceDraft } from "./InlineEdit.tsx";
import { myName } from "./Requirements.tsx";

type QuickKind = "raid" | "spending" | "expense";

const DEFAULT_BUDGET_LINE = BUDGET_LINE_ORDER[0] ?? Number(Object.keys(BUDGET_LINE_LABEL)[0]);

export function ProjectActionDrawer({
  ctx,
  view,
  programme,
  onDecide,
}: {
  ctx: Ctx;
  view: ProjectView;
  programme: Programme;
  onDecide(plan: PhasePlan, programme: Programme): void;
}) {
  const { data, today } = ctx;
  const project = view.project;
  const who = myName(ctx) || ctx.user?.trim() || "Team member";
  const isAdmin = ctx.can("admin");
  const canWork = ctx.can("member", project.id);
  const defaultFy = Number(today.slice(5, 7)) >= 4 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;

  const [quick, setQuick] = useState<QuickKind>();
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [vendor, setVendor] = useState("");
  const [raidType, setRaidType] = useState<number>(RaidType.Action);
  const [priority, setPriority] = useState<number>(Priority.Medium);
  const [expenseId, setExpenseId] = useState<string>("");
  const [err, setErr] = useState<string>();

  useInPlaceDraft(!!quick);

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

  const openQuick = (kind: QuickKind) => {
    if (quick === kind) { setQuick(undefined); setErr(undefined); return; }
    setQuick(kind);
    setTitle("");
    setAmount("");
    setVendor("");
    setRaidType(RaidType.Action);
    setPriority(Priority.Medium);
    setExpenseId(approvedRequests[0]?.id ?? "");
    setErr(undefined);
  };

  const closeQuick = () => {
    setQuick(undefined);
    setErr(undefined);
  };

  const submitQuick = () => {
    if (quick === "raid") {
      const out = saveRaid(undefined, project.id, {
        name: title,
        type: raidType,
        priority,
        status: RaidStatus.Open,
        assignee: who
      }, () => tempId("raid"));
      if (!out.ok) { setErr(out.reason); return; }
      ctx.apply(`Add log item to ${project.name}`, out, "member");
      closeQuick();
      return;
    }
    if (quick === "spending") {
      const amt = Number(amount.replace(/[$,\s]/g, ""));
      const ref = nextReference(project, defaultFy, data.expenses);
      const out = saveExpense(undefined, project.id, {
        name: title,
        amount: amt,
        assignee: who,
        paymentMethod: PaymentMethod.PO,
        budgetLine: DEFAULT_BUDGET_LINE,
        fiscalYear: defaultFy,
        vendor: vendor || undefined,
        date: today,
        reference: ref
      }, () => tempId("exp"));
      if (!out.ok) { setErr(out.reason); return; }
      ctx.apply(`Add spending request to ${project.name}`, out, "member");
      closeQuick();
      return;
    }
    if (quick === "expense") {
      const req = approvedRequests.find((e) => e.id === expenseId) ?? approvedRequests[0];
      if (!req) { setErr("Choose an approved spending request."); return; }
      const amt = Number(amount.replace(/[$,\s]/g, ""));
      const out = saveLine(req, {
        name: title,
        amount: amt,
        date: today,
        assignee: who,
        vendor: vendor || req.vendor,
        fiscalYear: requestYear(req, today)
      }, () => tempId("line"));
      if (!out.ok) { setErr(out.reason); return; }
      ctx.apply(`Log expense on ${req.name}`, out, "member");
      closeQuick();
    }
  };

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
      {/* Top strip: quiet borderless quick-add triggers */}
      {canWork && (
        <section className="gp-ad-section gp-ad-quick" aria-label="Quick add">
          <div className="gp-ad-quickbar">
            <button type="button" className={"gp-ad-qbtn" + (quick === "raid" ? " is-active" : "")} onClick={() => openQuick("raid")}>
              <Add16Regular /> Log item
            </button>
            <button type="button" className={"gp-ad-qbtn" + (quick === "spending" ? " is-active" : "")} onClick={() => openQuick("spending")}>
              <Add16Regular /> Spending
            </button>
            {approvedRequests.length > 0 && (
              <button type="button" className={"gp-ad-qbtn" + (quick === "expense" ? " is-active" : "")} onClick={() => openQuick("expense")}>
                <Add16Regular /> Expense
              </button>
            )}
          </div>

          {quick && (
            <div className="gp-ad-capture" onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeQuick(); }
              else if (e.key === "Enter" && !(e.target as HTMLElement).closest("button")) { e.preventDefault(); submitQuick(); }
            }}>
              <div className="gp-ad-capture-row">
                <Input
                  size="small"
                  autoFocus
                  placeholder={quick === "expense" ? "Description" : "Title"}
                  aria-label="Title"
                  value={title}
                  onChange={(_, d) => { setTitle(d.value); setErr(undefined); }}
                />
                {quick !== "raid" && (
                  <Input
                    size="small"
                    className="gp-num-input"
                    placeholder="Amount"
                    aria-label="Amount"
                    value={amount}
                    onChange={(_, d) => { setAmount(d.value); setErr(undefined); }}
                  />
                )}
              </div>
              <div className="gp-ad-capture-row">
                {quick === "raid" ? (
                  <>
                    <Dropdown size="small" aria-label="Type" value={RAID_TYPE_LABEL[raidType]} selectedOptions={[String(raidType)]}
                      onOptionSelect={(_, d) => setRaidType(Number(d.optionValue))}>
                      {[RaidType.Risk, RaidType.Action, RaidType.Issue, RaidType.Decision].map((t) => (
                        <Option key={t} value={String(t)}>{RAID_TYPE_LABEL[t]}</Option>
                      ))}
                    </Dropdown>
                    <Dropdown size="small" aria-label="Priority" value={PRIORITY_LABEL[priority]} selectedOptions={[String(priority)]}
                      onOptionSelect={(_, d) => setPriority(Number(d.optionValue))}>
                      {[Priority.High, Priority.Medium, Priority.Low].map((p) => (
                        <Option key={p} value={String(p)}>{PRIORITY_LABEL[p]}</Option>
                      ))}
                    </Dropdown>
                  </>
                ) : quick === "expense" ? (
                  <Dropdown size="small" aria-label="Approved request"
                    value={approvedRequests.find((e) => e.id === expenseId)?.name ?? approvedRequests[0]?.name ?? ""}
                    selectedOptions={[expenseId || approvedRequests[0]?.id || ""]}
                    onOptionSelect={(_, d) => setExpenseId(d.optionValue ?? "")}>
                    {approvedRequests.map((e: Expense) => (
                      <Option key={e.id} value={e.id}>{e.name}</Option>
                    ))}
                  </Dropdown>
                ) : (
                  <Input size="small" placeholder="Vendor" aria-label="Vendor" value={vendor}
                    onChange={(_, d) => setVendor(d.value)} />
                )}
                <span className="gp-spacer" />
                <Button size="small" appearance="primary" icon={<Checkmark16Regular />} onClick={submitQuick}>Save</Button>
                <Button size="small" appearance="subtle" icon={<Dismiss16Regular />} aria-label="Cancel" onClick={closeQuick} />
              </div>
              {err && <p className="gp-cell-err">{err}</p>}
            </div>
          )}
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

            <div className="gp-ad-gateactions">
              {isAdmin && (
                <Button size="small" appearance="primary" onClick={() => onDecide(curPlan, programme)}>
                  Record decision
                </Button>
              )}
              <Button size="small" appearance="subtle" onClick={() => ctx.open({ type: "gate", id: curGate.id })}>
                Inspect gate
              </Button>
            </div>
          </>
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
    </div>
  );
}
