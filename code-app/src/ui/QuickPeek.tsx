/** Layer 2 — Anchored Quick-Peek Popover for Roadmap timeline rows, phase bars, and gate diamonds.
 *  Renders via a portal to document.body so no chart container clips it, clamps inside the viewport,
 *  and lets users scan facts, mark simple gate requirements complete, or launch directly into WorkspaceModal. */
import { Button, Checkbox, Tooltip } from "@fluentui/react-components";
import { ChevronDown16Regular, ChevronUp16Regular, Dismiss16Regular, Open12Regular } from "@fluentui/react-icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CRITERION_LABEL, CriterionStatus, PROJECT_TYPE_LABEL, ProjectType, RECORD_STATUS_LABEL } from "../domain/choices.ts";
import { daysBetween, fmtDay, fmtRange } from "../domain/dates.ts";
import { isAwaiting, projectView } from "../domain/project.ts";
import { checksOf, markRequirement, requirementActions, statusOf, type Actor } from "../domain/requirements.ts";
import { galleryCollisions } from "../domain/roadmap.ts";
import { isMilestoneDone, setMilestoneDone } from "../domain/setup.ts";
import {
  gateMarkDay, gateName, gateTiming, indexPortfolio, planProject, sortCriteria, type PhasePlan, type Programme
} from "../domain/stageGate.ts";
import { BudgetMeter, gateTitle, money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { findPlan } from "./Details.tsx";
import { GATE_STATE_LABEL, GateMark } from "./GateMark.tsx";
import type { Selection } from "./Timeline.tsx";

export type PeekAnchorRect = { left: number; top: number; right: number; bottom: number };
export interface PeekState { sel: NonNullable<Selection>; rect: PeekAnchorRect }

export function QuickPeek({
  ctx, peek, expanded, onToggleExpand, onSwitch, onClose, onRecordDecision
}: {
  ctx: Ctx;
  peek?: PeekState;
  expanded: Set<string>;
  onToggleExpand(projectId: string): void;
  onSwitch(sel: NonNullable<Selection>): void;
  onClose(): void;
  onRecordDecision?(plan: PhasePlan, programme: Programme): void;
}) {
  const cardRef = useRef<HTMLElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: -9999, left: -9999 });
  const { data, today } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);

  useLayoutEffect(() => {
    if (!peek) return;
    const place = () => {
      const box = cardRef.current?.getBoundingClientRect();
      const w = box?.width || 390;
      const h = box?.height || 380;
      const margin = 12;
      const gap = 6;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let top = peek.rect.bottom + gap;
      if (top + h > vh - margin) {
        const above = peek.rect.top - gap - h;
        top = above >= margin ? above : Math.max(margin, vh - margin - h);
      }
      const left = Math.max(margin, Math.min(peek.rect.left, vw - margin - w));
      setPos({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [peek, data]);

  useEffect(() => {
    if (!peek) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector("[role=dialog][aria-modal=true], [role=alertdialog], [role=menu], [role=listbox]")) return;
      e.preventDefault();
      onClose();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(".gp-peek")) return;
      if (target.closest(
        "[role=dialog], [role=alertdialog], [role=menu], [role=listbox], .gp-row-project .gp-namebtn, .gp-gatebtn, .gp-phasebar, .gp-run, .gp-agenda-item"
      )) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [peek, onClose]);

  if (!peek) return null;

  let content: ReactNode;
  let ariaLabel = "Quick peek";

  if (peek.sel.type === "project") {
    const pr = data.projects.find((p) => p.id === peek.sel.id);
    if (!pr) {
      content = (
        <>
          <header className="gp-peek-head">
            <div className="gp-peek-titles"><h3>Project not found</h3></div>
            <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />
          </header>
        </>
      );
    } else {
      ariaLabel = pr.name;
      const programme = planProject(pr, ix, today);
      const view = projectView(data, pr, today, programme.end);
      const gallery = data.galleries.find((g) => g.id === pr.galleryId);
      const site = data.locations.find((l) => l.id === gallery?.locationId);
      const subtitle = [site?.name, gallery?.name, PROJECT_TYPE_LABEL[pr.type ?? ProjectType.Traveller]].filter(Boolean).join(" · ");

      const roomConflicts = pr.galleryId
        ? (() => {
            const siblings = data.projects
              .filter((p) => p.galleryId === pr.galleryId)
              .map((p) => (p.id === pr.id ? programme : planProject(p, ix, today)));
            return (galleryCollisions(siblings).get(pr.galleryId) ?? [])
              .filter((c) => c.a.id === pr.id || c.b.id === pr.id);
          })()
        : [];

      const holdGates = programme.phases.filter((pl) => pl.assessment?.state === "hold");
      const waiting = ctx.can("admin") ? view.expenses.filter(isAwaiting) : [];
      const hasExceptions = roomConflicts.length > 0 || view.late || holdGates.length > 0 || view.counts.alerts > 0 || waiting.length > 0;

      const scheduleNode = (() => {
        if (pr.opening) {
          const toOpen = daysBetween(today, pr.opening);
          if (toOpen > 0) {
            return (
              <>
                Opens {fmtDay(pr.opening, true)}{" "}
                <span className="gp-peek-muted">({toOpen === 1 ? "in 1 day" : `in ${toOpen} days`})</span>
              </>
            );
          }
          if (pr.type !== ProjectType.Permanent && pr.closing && pr.closing >= pr.opening) {
            return `Run ${fmtRange(pr.opening, pr.closing)}`;
          }
          return `Opens ${fmtDay(pr.opening, true)}`;
        }
        if (programme.start || programme.end) return fmtRange(programme.start, programme.end);
        return "No dates yet";
      })();

      const ng = programme.currentGate?.gate;
      const na = programme.currentGate?.assessment;
      const nt = programme.currentGate ? gateTiming(programme.currentGate, today, programme) : undefined;
      const b = view.budget;
      const isExpanded = expanded.has(pr.id);

      content = (
        <>
          <header className="gp-peek-head">
            <div className="gp-peek-titles">
              <h3>{pr.name}</h3>
              {subtitle && <p className="gp-peek-sub">{subtitle}</p>}
            </div>
            <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />
          </header>

          <dl className="gp-peek-facts">
            <div>
              <dt>Schedule</dt>
              <dd>{scheduleNode}</dd>
            </div>
            <div>
              <dt>Next gate</dt>
              <dd>
                {ng && na ? (
                  <button type="button" className="gp-peek-gatebtn" onClick={() => onSwitch({ type: "gate", id: ng.id })}>
                    <GateMark state={na.state} readiness={na.readiness} size={14} locked={programme.currentGate?.locked} />
                    <span className="gp-peek-gatename">{gateName(ng)}</span>
                    <span className="gp-peek-muted">
                      {nt?.date ? fmtDay(nt.date, true) : "Undated"}
                      {na.total > 0 ? ` · ${na.met + na.waived}/${na.total} complete` : ""}
                    </span>
                  </button>
                ) : (
                  <span className="gp-peek-muted">All gates passed</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Budget</dt>
              <dd>
                {b.budget > 0 ? (
                  <div className="gp-peek-budget">
                    <span>
                      {money(b.committed)} committed of {money(b.budget)}{" "}
                      <span className="gp-peek-muted">({money(b.spent)} spent)</span>
                    </span>
                    <BudgetMeter pctCommitted={b.pctCommitted} pctInApproval={b.pctInApproval} pctSpent={b.pctSpent} health={b.health} />
                  </div>
                ) : (
                  <span className="gp-peek-muted">No budget</span>
                )}
              </dd>
            </div>
            {hasExceptions && (
              <div>
                <dt>Exceptions</dt>
                <dd className="gp-peek-excs">
                  {roomConflicts.length > 0 && (
                    <span className="gp-peek-exc is-warn">
                      {roomConflicts.length === 1 ? "Gallery conflict" : `${roomConflicts.length} gallery conflicts`}
                    </span>
                  )}
                  {view.late && <span className="gp-peek-exc is-bad">Past end date</span>}
                  {holdGates.length > 0 && (
                    <span className="gp-peek-exc is-bad">
                      {holdGates.length === 1 ? `${gateName(holdGates[0].gate!)} on hold` : `${holdGates.length} gates on hold`}
                    </span>
                  )}
                  {view.counts.alerts > 0 && (
                    <span className="gp-peek-exc is-bad">
                      {view.counts.alerts} {view.counts.alerts === 1 ? "log alert" : "log alerts"}
                    </span>
                  )}
                  {waiting.length > 0 && (
                    <span className="gp-peek-exc is-warn">
                      {waiting.length} {waiting.length === 1 ? "spending request pending" : "spending requests pending"}
                    </span>
                  )}
                </dd>
              </div>
            )}
          </dl>

          <footer className="gp-peek-foot">
            <Button size="small" appearance="primary" onClick={() => { onClose(); ctx.open({ type: "project", id: pr.id, tab: "plan" }); }}>
              Open project
            </Button>
            <Button size="small" appearance="subtle" onClick={() => { onClose(); ctx.open({ type: "project", id: pr.id, tab: "spending" }); }}>
              Spending
            </Button>
            <Button size="small" appearance="subtle" onClick={() => { onClose(); ctx.open({ type: "project", id: pr.id, tab: "raid" }); }}>
              Log &amp; Team
            </Button>
            <span className="gp-spacer" />
            <Button
              size="small"
              appearance="subtle"
              icon={isExpanded ? <ChevronUp16Regular /> : <ChevronDown16Regular />}
              aria-expanded={isExpanded}
              onClick={() => onToggleExpand(pr.id)}
            >
              {isExpanded ? "Hide phases" : "Phases"}
            </Button>
          </footer>
        </>
      );
    }
  } else if (peek.sel.type === "gate" || peek.sel.type === "phase") {
    const ownerId = peek.sel.type === "gate"
      ? data.gates.find((g) => g.id === peek.sel.id)?.projectId
      : data.phases.find((p) => p.id === peek.sel.id)?.projectId;
    const ownerProject = ownerId ? data.projects.find((p) => p.id === ownerId) : undefined;
    const programmes = ownerProject ? [planProject(ownerProject, ix, today)] : [];
    const found = peek.sel.type === "gate"
      ? findPlan(programmes, (pl) => pl.gate?.id === peek.sel.id)
      : findPlan(programmes, (pl) => pl.phase.id === peek.sel.id);

    if (!found) {
      content = (
        <>
          <header className="gp-peek-head">
            <div className="gp-peek-titles"><h3>Phase not found</h3></div>
            <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />
          </header>
        </>
      );
    } else {
      const { plan, programme } = found;
      const pr = programme.project;
      const g = plan.gate;
      const a = plan.assessment;
      const title = g ? gateName(g) : plan.phase.name;
      ariaLabel = title;
      const admin = ctx.can("admin");
      const member = ctx.can("member", pr.id);
      const who: Actor = { by: ctx.user ?? ctx.me.name ?? "", today };

      const phaseEnd = g && gateMarkDay(plan) !== plan.gateForecast ? plan.workEnd ?? plan.forecastEnd : plan.forecastEnd;
      const t = g ? gateTiming(plan, today, programme) : undefined;
      const statePhrase = g && a
        ? (a.state === "hold"
            ? (t?.date ? `On hold since ${fmtDay(t.date, true)}` : "On hold")
            : t?.short ? `${GATE_STATE_LABEL[a.state]} · ${t.short}` : GATE_STATE_LABEL[a.state])
        : (RECORD_STATUS_LABEL[plan.phase.status ?? 0] ?? "Not started");
      const criteria = g ? sortCriteria(ix.criteriaByGate.get(g.id) ?? []) : [];

      content = (
        <>
          <header className="gp-peek-head">
            <div className="gp-peek-titles">
              <h3>{title}</h3>
              <p className="gp-peek-sub">
                <button type="button" className="gp-link-btn" onClick={() => onSwitch({ type: "project", id: pr.id })}>
                  {pr.name}
                </button>
                {g ? ` · ${plan.phase.name}` : " · Phase"}
              </p>
            </div>
            <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />
          </header>

          <div className="gp-peek-status">
            {g && a && <GateMark state={a.state} readiness={a.readiness} size={16} locked={plan.locked} />}
            <span className={"gp-peek-state" + (a ? ` is-${a.state}` : "")}>{statePhrase}</span>
            <span className="gp-peek-dates">{fmtRange(plan.forecastStart, phaseEnd)}</span>
            {g?.forum && <span className="gp-peek-forum">{g.forum}</span>}
          </div>

          {g ? (
            criteria.length > 0 ? (
              <ul className="gp-peek-reqs" aria-label="Requirements">
                {criteria.map((r) => {
                  const checks = checksOf(r, data.acceptanceCriteria);
                  const status = statusOf(r);
                  const act = requirementActions(g, r, checks, { admin, member });
                  const statusCls = status === CriterionStatus.Met ? "is-ok"
                    : status === CriterionStatus.NotMet ? "is-bad"
                    : status === CriterionStatus.Waived ? "is-waived"
                    : "is-open";
                  return (
                    <li key={r.id} className="gp-peek-req">
                      <span className={"gp-peek-reqstat " + statusCls}>{CRITERION_LABEL[status] ?? "Open"}</span>
                      <span className="gp-peek-reqname">
                        {r.name}
                        {r.documentUrl && (
                          <a
                            className="gp-peek-ref"
                            href={r.documentUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Open reference document for ${r.name}`}
                            title="Open reference document"
                          >
                            <Open12Regular aria-hidden="true" />
                          </a>
                        )}
                      </span>
                      {r.assignee && <span className="gp-peek-assignee">{r.assignee}</span>}
                      {act.mark && status !== CriterionStatus.Met && (
                        <Button
                          size="small"
                          appearance="subtle"
                          className="gp-peek-markbtn"
                          onClick={() => {
                            const out = markRequirement(g, r, checks, true, who);
                            if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
                            ctx.apply(`${r.name} complete`, out, "admin");
                          }}
                        >
                          Mark complete
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="gp-peek-empty">No requirements.</p>
            )
          ) : (
            plan.milestones.length > 0 ? (
              <ul className="gp-peek-ms" aria-label="Milestones">
                {plan.milestones.map((m) => (
                  <li key={m.milestone.id} className={m.done ? "is-done" : undefined}>
                    {member ? (
                      <Checkbox
                        checked={isMilestoneDone(m.milestone)}
                        label={m.milestone.name}
                        onChange={(_, d) => {
                          const out = setMilestoneDone(m.milestone, !!d.checked);
                          if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
                          ctx.apply(`${m.milestone.name}: ${d.checked ? "done" : "reopened"}`, out, "member");
                        }}
                      />
                    ) : (
                      <span className="gp-peek-msname">{m.milestone.name}</span>
                    )}
                    {m.milestone.date && <span className="gp-peek-muted">{fmtDay(m.milestone.date, true)}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="gp-peek-empty">No milestones.</p>
            )
          )}

          <footer className="gp-peek-foot">
            {admin && g && a && onRecordDecision && (
              plan.locked ? (
                <Tooltip content={`Locked — waits on ${gateTitle(plan.waitsOn)}`} relationship="description">
                  <Button size="small" appearance="primary" disabledFocusable onClick={(e) => e.preventDefault()}>
                    {a.open ? "Change decision" : "Record decision"}
                  </Button>
                </Tooltip>
              ) : (
                <Button size="small" appearance="primary" onClick={() => onRecordDecision(plan, programme)}>
                  {a.open ? "Change decision" : "Record decision"}
                </Button>
              )
            )}
            <Button size="small" appearance="subtle" onClick={() => {
              onClose();
              ctx.open(g ? { type: "gate", id: g.id } : { type: "phase", id: plan.phase.id });
            }}>
              Full details
            </Button>
            <Button size="small" appearance="subtle" onClick={() => {
              onClose();
              ctx.open({ type: "project", id: pr.id, tab: "plan" });
            }}>
              Open project
            </Button>
          </footer>
        </>
      );
    }
  } else {
    const gallery = data.galleries.find((g) => g.id === peek.sel.id);
    const site = data.locations.find((l) => l.id === gallery?.locationId);
    const count = gallery ? data.projects.filter((p) => p.galleryId === gallery.id).length : 0;
    ariaLabel = gallery?.name ?? "Gallery";
    content = (
      <>
        <header className="gp-peek-head">
          <div className="gp-peek-titles">
            <h3>{gallery?.name ?? "Gallery not found"}</h3>
            {site && <p className="gp-peek-sub">{site.name}</p>}
          </div>
          <Button appearance="subtle" size="small" icon={<Dismiss16Regular />} aria-label="Close" onClick={onClose} />
        </header>
        {gallery && (
          <dl className="gp-peek-facts">
            <div>
              <dt>Projects</dt>
              <dd>{count}</dd>
            </div>
          </dl>
        )}
        <footer className="gp-peek-foot">
          {gallery && (
            <Button size="small" appearance="primary" onClick={() => { onClose(); ctx.open({ type: "gallery", id: gallery.id }); }}>
              Full details
            </Button>
          )}
        </footer>
      </>
    );
  }

  const portalRoot = typeof document !== "undefined" ? (document.querySelector(".gp-theme") ?? document.body) : null;
  if (!portalRoot) return null;

  return createPortal(
    <section
      ref={cardRef}
      className="gp-peek"
      role="dialog"
      aria-modal="false"
      aria-label={ariaLabel}
      data-peek={peek.sel.type}
      style={{ top: pos.top, left: pos.left }}
    >
      {content}
    </section>,
    portalRoot
  );
}
