/** Distilled Project Inspector Drawer: opens over the Roadmap timeline so admins and team members can inspect
 *  health, next gate, unified triage (RAID alerts, pending spending, conditional gate conditions), and budget
 *  without losing their place on the chart. Escalates cleanly to ProjectWorkspace when deeper editing is needed. */
import { Button, Tooltip } from "@fluentui/react-components";
import { Add16Regular, ChevronRight20Regular, GanttChart20Regular, Open16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { PRIORITY_LABEL, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { scheduleHealth } from "../domain/portfolio.ts";
import {
  approvalActions, isAwaiting, isOverdueRaid, isRaidAlert, nextReference, projectView, spentOf, stageOf, STAGE_LABEL
} from "../domain/project.ts";
import { gateName, gateTiming, indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense, RaidItem } from "../domain/types.ts";
import { BudgetMeter, HealthPill, MeterKey, UndoLink, money } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm, RaidForm } from "./forms.tsx";
import { CriteriaBar, GateMark, GATE_STATE_LABEL } from "./GateMark.tsx";
import { InspectorDrawer } from "./Modal.tsx";
import { OpeningCountdown } from "./ProjectScreen.tsx";
import type { Open, PeekFocus } from "./route.ts";
import { DecisionDialogs, RequestPanel, type LineEdit } from "./SpendingTab.tsx";

export function ProjectInspector({ ctx, id, focus, back, onClose }: {
  ctx: Ctx; id: string; focus?: PeekFocus; back?: Open; onClose(): void;
}) {
  const { data, today } = ctx;
  const project = data.projects.find((p) => p.id === id);
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programme = useMemo(() => project && planProject(project, ix, today), [project, ix, today]);
  const view = useMemo(() => project && projectView(data, project, today), [data, project, today]);
  const gallery = project && data.galleries.find((g) => g.id === project.galleryId);
  const site = gallery && data.locations.find((l) => l.id === gallery.locationId);

  const [raidEdit, setRaidEdit] = useState<RaidItem | "new">();
  const [expEdit, setExpEdit] = useState<Expense | "new">();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [openReqId, setOpenReqId] = useState<string>();
  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();

  const triageRef = useRef<HTMLElement>(null);
  const budgetRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setRaidEdit(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
    setOpenReqId(undefined);
    setDeciding(undefined);
  }, [id]);

  useEffect(() => {
    if (!focus) return;
    const target = focus === "spending" ? budgetRef.current : triageRef.current;
    if (target) setTimeout(() => target.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), 60);
  }, [focus, id]);

  if (!project || !programme || !view) {
    return (
      <InspectorDrawer size="medium" title="Not found" onClose={onClose} recordKey={`project-peek:${id}`}>
        <p className="gp-muted">This project isn't in the portfolio any more.</p>
      </InspectorDrawer>
    );
  }

  const isAdmin = ctx.can("admin");
  const isMember = ctx.can("member", project.id);
  const cg = programme.currentGate;
  const b = view.budget;
  const alerts = view.raid.filter((r) => isRaidAlert(r, today));
  const waiting = view.expenses.filter(isAwaiting);
  const openConditions = programme.phases.filter(
    (pl) => pl.gate && pl.assessment?.state === "conditional" && pl.assessment.blockers.length > 0
  );
  const attentionCount = alerts.length + waiting.length + openConditions.length + (view.late ? 1 : 0);
  const kicker = [site?.name, gallery?.name].filter(Boolean).join(" · ") || "Project";
  const openReq = openReqId ? view.expenses.find((e) => e.id === openReqId) : undefined;

  return (
    <>
      <InspectorDrawer
        size="large"
        kicker={kicker}
        title={project.name}
        onClose={onClose}
        onBack={back ? () => ctx.open(back) : undefined}
        recordKey={`project-peek:${project.id}`}
        actions={(
          <>
            <Tooltip content="Show on roadmap" relationship="label">
              <Button appearance="subtle" size="small" icon={<GanttChart20Regular />}
                onClick={() => ctx.showOnRoadmap({ type: "project", id: project.id })} />
            </Tooltip>
            <Button appearance="primary" size="small" icon={<Open16Regular />}
              onClick={() => ctx.open({ type: "project", id: project.id, tab: focus === "spending" ? "spending" : focus === "raid" ? "raid" : "overview" })}>
              Open full workspace
            </Button>
          </>
        )}
        foot={saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined}>

        <div className="gp-peek">
          {/* 1. Compact status strip: OpeningCountdown + Schedule & Budget health */}
          <div className="gp-peek-status">
            <OpeningCountdown programme={programme} today={today} />
            <div className="gp-page-pills">
              <HealthPill health={scheduleHealth(view.schedule, programme)} label="Schedule" />
              <HealthPill health={b.health} label="Budget" />
            </div>
          </div>

          {/* 2. Next Gate card (drills into Gate Inspector with Back trail to this Project Inspector) */}
          {cg?.gate && cg.assessment && (() => {
            const a = cg.assessment!;
            const t = gateTiming(cg, today, programme)!;
            const name = gateName(cg.gate!);
            const sub = [
              name.toLowerCase().startsWith(cg.phase.name.toLowerCase()) ? "" : cg.phase.name,
              t.date ? `${t.dateLabel.toLowerCase()} ${fmtDay(t.date, true)}` : "",
            ].filter(Boolean).join(" · ");
            return (
              <button type="button" className={"gp-stagebar is-" + a.state}
                onClick={() => ctx.open({ type: "gate", id: cg.gate!.id })}>
                <GateMark state={a.state} readiness={a.readiness} size={22} />
                <span className="gp-stagebar-main">
                  <span className="gp-stagebar-gate">Next: <b>{name}</b> <span className={"gp-rel is-" + a.state}>{t.phrase}</span></span>
                  {sub && <span className="gp-stagebar-sub">{sub}</span>}
                </span>
                <span className="gp-stagebar-progress">
                  {a.total ? <>
                    <CriteriaBar met={a.met} waived={a.waived} notMet={a.notMet} pending={a.pending} />
                    <span>{a.met + a.waived} of {a.total} complete</span>
                  </> : <span>{GATE_STATE_LABEL[a.state]}</span>}
                </span>
                <span className="gp-stagebar-link"><span className="gp-sr-only">Open gate</span><ChevronRight20Regular aria-hidden="true" /></span>
              </button>
            );
          })()}

          {/* 3. Needs Attention (unified triage: conditional gate conditions, RAID alerts, pending approvals) */}
          <section className={"gp-panel gp-peek-sec" + (focus === "raid" ? " is-focused" : "")} ref={triageRef} aria-label="Needs attention">
            <header>
              <h3>Needs attention</h3>
              <span className="gp-count">{attentionCount}</span>
            </header>
            {attentionCount === 0 ? (
              <p className="gp-muted">All clear — no open alerts, pending approvals, or gate conditions.</p>
            ) : (
              <ul className="gp-attn gp-peek-attn">
                {view.late && (
                  <li>
                    <span className="gp-pill is-bad">Late</span>
                    <span>Past its end date ({fmtDay(project.end)})</span>
                  </li>
                )}
                {openConditions.map((pl) => (
                  <li key={"cond:" + pl.gate!.id}>
                    <span className="gp-pill is-warn">Condition</span>
                    <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "gate", id: pl.gate!.id })}>
                      {gateName(pl.gate!)}
                    </button>
                    <span className="gp-muted">
                      {pl.assessment!.blockers.length} open {pl.assessment!.blockers.length === 1 ? "requirement" : "requirements"}
                    </span>
                  </li>
                ))}
                {alerts.map((r) => (
                  <li key={r.id}>
                    <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : "is-warn")}>
                      {RAID_TYPE_LABEL[r.type ?? 100000000]}
                    </span>
                    <button type="button" className="gp-link-btn" onClick={() => setRaidEdit(r)}>{r.name}</button>
                    <span className="gp-muted">
                      {isOverdueRaid(r, today) ? relDays(daysBetween(today, r.due!)) : `${PRIORITY_LABEL[r.priority ?? 0] ?? ""} priority`}
                    </span>
                  </li>
                ))}
                {waiting.map((e) => {
                  const acts = isAdmin ? approvalActions(e).filter((a) => a.key === "draft" || a.key === "approve" || a.key === "return") : [];
                  return (
                    <li key={e.id} className="gp-peek-spendrow">
                      <span className="gp-pill is-neutral">{STAGE_LABEL[stageOf(e)]}</span>
                      <button type="button" className="gp-link-btn" onClick={() => setOpenReqId(e.id)}>{e.name}</button>
                      <span className="gp-muted gp-num">{money(e.amount ?? 0)}</span>
                      {acts.length > 0 && (
                        <span className="gp-peek-rowacts">
                          {acts.map((a) => (
                            <Button key={a.key} size="small"
                              appearance={a.key === "return" ? "subtle" : a.key === acts[0].key ? "primary" : "secondary"}
                              onClick={() => setDeciding({ expense: e, kind: a.key as "draft" | "approve" | "return" })}>
                              {a.key === "draft" ? "Draft EO" : a.label}
                            </Button>
                          ))}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 4. Budget strip + quick actions */}
          <section className={"gp-panel gp-peek-sec" + (focus === "spending" ? " is-focused" : "")} ref={budgetRef} aria-label="Budget">
            <header>
              <h3>Budget</h3>
              <span className="gp-spacer" />
              {isMember && (
                <div className="gp-peek-quickacts">
                  <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setExpEdit("new")}>Request</Button>
                  <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setRaidEdit("new")}>RAID</Button>
                </div>
              )}
            </header>
            <div className="gp-budgetstrip-meter">
              <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
              {b.budget <= 0 && <span className="gp-muted gp-small">No budget recorded</span>}
            </div>
            <dl className="gp-figs gp-figs-4">
              <div><dt>Budget</dt><dd>{money(b.budget)}</dd></div>
              <div><dt><MeterKey kind="committed" health={b.health} />Committed</dt><dd>{money(b.committed)}</dd></div>
              <div><dt><MeterKey kind="spent" health={b.health} />Spent</dt><dd>{money(b.spent)}</dd></div>
              <div><dt>Left</dt><dd className={b.remaining < 0 ? "is-bad" : undefined}>{money(b.remaining)}</dd></div>
            </dl>
          </section>
        </div>
      </InspectorDrawer>

      {openReq && (
        <RequestPanel ctx={ctx} view={view} e={openReq} onClose={() => setOpenReqId(undefined)}
          onDecide={(kind) => setDeciding({ expense: openReq, kind })}
          onEdit={() => { setOpenReqId(undefined); setExpEdit(openReq); }}
          onLog={(line) => setLineEdit({ expense: openReq, line })} />
      )}
      {deciding && (
        <DecisionDialogs ctx={ctx} view={view} d={deciding} budget={b} onClose={() => setDeciding(undefined)} />
      )}
      {raidEdit && (
        <RaidForm item={raidEdit === "new" ? undefined : raidEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user}
          onCancel={() => setRaidEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setRaidEdit(undefined); } })} />
      )}
      {expEdit && (
        <ExpenseForm expense={expEdit === "new" ? undefined : expEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={b.remaining - b.inApproval} refFor={(fy) => nextReference(project, fy, data.expenses)}
          onCancel={() => setExpEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })} />
      )}
      {lineEdit && (
        <ExpenseLineForm expense={lineEdit.expense} line={lineEdit.line} today={today} users={ctx.users} me={ctx.user}
          committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setLineEdit(undefined); } })} />
      )}
    </>
  );
}
