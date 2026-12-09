/** My hub centered modal: two-column self-contained daily workspace with an in-modal DetailsSheet.
 *  - Left column: Portfolio work — PM triage (To triage, Pending, Flagged items) + personal Assigned to me (with 1-click requirement check-offs).
 *  - Right column: My tasks — private per-user scratchpad (User-owned `muse_personaltasks` in Dataverse) with quick capture, Today pinning, due chips, and Promote to project log.
 *  - Clicking any item or quick action opens it in a slide-over DetailsSheet inside this modal — never kicking you into a Project Modal. */
import {
  Button, Checkbox, Dialog, DialogBody, DialogSurface, DialogTitle, Dropdown, Field, Input, Option, Textarea, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowLeft16Regular, ArrowRight12Regular, ArrowUndo16Regular, Checkmark16Regular,
  Clock12Regular, Delete16Regular, Dismiss20Regular, Edit16Regular, LockClosed12Regular, Star16Filled, Star16Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { tempId } from "../data/store.ts";
import { myProjectIds } from "../domain/access.ts";
import {
  assignmentCounts, assignments, dueText, filterAssignments, type Assignment
} from "../domain/assignments.ts";
import { CriterionStatus, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { buildNonWorkingSet, daysBetween, fmtDay, relDays } from "../domain/dates.ts";
import { isStale, waitingDays } from "../domain/emailApproval.ts";
import { isFinished } from "../domain/list.ts";
import {
  addPersonalTask, parseQuickTask, removePersonalTask, sortPersonalTasks,
  togglePersonalTaskDone, togglePersonalTaskPinned, updatePersonalTask
} from "../domain/personalTasks.ts";
import {
  canLogExpenses, isAwaiting, isOverdueRaid, isRaidAlert, nextReference, projectView, spentOf, stageOf
} from "../domain/project.ts";
import { markRequirement, statusOf } from "../domain/requirements.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Expense, ISODay, PersonalTask, Project, RaidItem } from "../domain/types.ts";
import { isPm } from "./approval.ts";
import { money, UndoLink } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { detailsTitle } from "./Details.tsx";
import { ExpenseForm, ExpenseLineForm } from "./forms.tsx";
import { DetailsSheet, DiscardDialog, FormModal, hasAnyDrafts, SaveRefusedNote, useFormSave } from "./Modal.tsx";
import { ConfirmDialog } from "./setupForms.tsx";
import { RecordInspectorBody, recordExists, recordPlace } from "./Records.tsx";
import { myName } from "./Requirements.tsx";
import { assignmentInspector, type InspectorOpen } from "./route.ts";
import { DecisionDialogs, category } from "./SpendingTab.tsx";

function firstNameOf(fullName?: string): string | undefined {
  const clean = fullName?.trim();
  if (!clean) return undefined;
  return clean.split(/\s+/)[0];
}

function timeGreeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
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

type WorkSheet =
  | { kind: "inspect"; item: InspectorOpen }
  | { kind: "task"; id: string }
  | { kind: "decide"; expense: Expense; action: "draft" | "approve" | "return" }
  | { kind: "new-spend" }
  | { kind: "new-expense" };

export function MyWorkSidebar({ ctx, projectIds, onClose }: { ctx: Ctx; projectIds?: Set<string>; onClose(): void }) {
  const { data, today } = ctx;
  const isAdmin = ctx.can("admin");
  const { me, all, counts } = useMyAssignments(ctx);
  const queue = useAdminQueue(ctx, projectIds);

  const [sheet, setSheet] = useState<WorkSheet>();
  const [leaving, setLeaving] = useState<() => void>();
  const [quickTitle, setQuickTitle] = useState("");
  const [quickProjectId, setQuickProjectId] = useState("");
  const [quickPinned, setQuickPinned] = useState(false);
  const [quickExpanded, setQuickExpanded] = useState(false);

  const headRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLElement>(null);
  const quickInputRef = useRef<HTMLInputElement>(null);

  const guardNav = useCallback((go: () => void) => {
    if (hasAnyDrafts()) setLeaving(() => go);
    else go();
  }, []);

  const closeModal = useCallback(() => {
    guardNav(onClose);
  }, [guardNav, onClose]);

  const closeSheet = useCallback(() => {
    setSheet(undefined);
  }, []);

  useEffect(() => {
    const inert = !!sheet;
    if (headRef.current) headRef.current.inert = inert;
    if (listRef.current) listRef.current.inert = inert;
    if (footRef.current) footRef.current.inert = inert;
  }, [sheet]);

  // Power-user shortcut: press N inside My hub (when not typing and no sheet open) to focus quick-add.
  useEffect(() => {
    if (sheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== "n" && e.key !== "N") return;
      const t = e.target as HTMLElement | null;
      if (t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable || t.closest("[role=listbox], [role=menu]"))) return;
      e.preventDefault();
      quickInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet]);

  const ix = useMemo(() => indexPortfolio(data), [data]);
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today, nonWorking)), [data, ix, today, nonWorking]);

  const projectById = useMemo(() => new Map(data.projects.map((p) => [p.id, p])), [data.projects]);
  const activeProjects = useMemo(
    () => data.projects.filter((p) => !isFinished(p)).sort((a, b) => a.name.localeCompare(b.name)),
    [data.projects]
  );
  const gateById = useMemo(() => new Map(data.gates.map((g) => [g.id, g])), [data.gates]);
  const criterionById = useMemo(() => new Map(data.gateCriteria.map((c) => [c.id, c])), [data.gateCriteria]);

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

  const { open: openTasks, done: doneTasks } = useMemo(
    () => sortPersonalTasks(data.personalTasks ?? [], today),
    [data.personalTasks, today]
  );
  const overduePersonal = useMemo(
    () => openTasks.filter((t) => !!t.due && t.due < today).length,
    [openTasks, today]
  );

  const remainingFor = (pid: string) => {
    const pr = projectById.get(pid);
    if (!pr) return 0;
    const v = projectView(data, pr, today);
    return v.budget.remaining - v.budget.inApproval;
  };

  const activeInsp = sheet?.kind === "inspect" ? sheet.item : undefined;
  const activeTaskId = sheet?.kind === "task" ? sheet.id : undefined;
  const totalOverdue = counts.overdue + queue.raids.filter((r) => isOverdueRaid(r, today)).length + overduePersonal;
  const who = me || ctx.user?.trim() || "Team member";

  const toggleRequirement = (reqId: string, projectId: string) => {
    if (!ctx.can("member", projectId)) return;
    const req = criterionById.get(reqId);
    const gate = req ? gateById.get(req.gateId) : undefined;
    if (!req || !gate) return;
    const st = statusOf(req);
    const done = st === CriterionStatus.Met || st === CriterionStatus.Waived;
    const out = markRequirement(gate, req, !done, { by: who, today });
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`${req.name} ${done ? "reopened" : "completed"}`, out, "member");
  };

  const submitQuickTask = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseQuickTask(quickTitle, today);
    const out = addPersonalTask(
      {
        name: parsed.name,
        due: parsed.due,
        pinned: parsed.pinned ?? quickPinned,
        projectId: quickProjectId || undefined
      },
      tempId("pt")
    );
    if (!out.ok) {
      ctx.toast(out.reason, "warning");
      return;
    }
    ctx.apply(`Added "${parsed.name}"`, out, "member");
    setQuickTitle("");
    setQuickPinned(false);
    setQuickProjectId("");
    quickInputRef.current?.focus();
  };

  const openProject = useCallback((projectId: string) => {
    guardNav(() => {
      setSheet(undefined);
      ctx.open({ type: "project", id: projectId });
    });
  }, [ctx, guardNav]);

  const subtitle = me ? (
    <>
      <span>{me}</span>
      {totalOverdue > 0 && <span className="gp-mywork-overdue"> · {totalOverdue} overdue</span>}
    </>
  ) : undefined;

  const headerControls = !isAdmin && assignedProjects.length > 0 ? (
    <div className="gp-mywork-quick" role="group" aria-label="Quick actions">
      <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setSheet({ kind: "new-spend" })}>
        Spending request
      </Button>
      {approvedRequests.length > 0 && (
        <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setSheet({ kind: "new-expense" })}>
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
    const reqId = a.kind === "requirement" && a.key.startsWith("req:") ? a.key.slice(4) : undefined;
    const req = reqId ? criterionById.get(reqId) : undefined;
    const reqDone = req ? (statusOf(req) === CriterionStatus.Met || statusOf(req) === CriterionStatus.Waived) : false;
    const canToggleReq = !!(req && ctx.can("member", a.projectId));

    return (
      <li key={a.key} className={"gp-mywork-item" + (a.overdue ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
        {reqId && (
          <div className="gp-mywork-check">
            <Checkbox
              checked={reqDone}
              disabled={!canToggleReq}
              aria-label={`Mark ${a.name} ${reqDone ? "incomplete" : "complete"}`}
              onChange={() => toggleRequirement(reqId, a.projectId)}
            />
          </div>
        )}
        <button type="button" className={"gp-mywork-row" + (reqId ? " has-check" : "")} onClick={() => setSheet({ kind: "inspect", item: assignmentInspector(a.target) })}>
          <div className="gp-mywork-row-top">
            <span className={"gp-mywork-name" + (reqDone ? " is-done" : "")}>{a.name}</span>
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

  const renderPersonalTask = (t: PersonalTask) => {
    const pr = t.projectId ? projectById.get(t.projectId) : undefined;
    const overdue = !t.done && !!t.due && t.due < today;
    const due = t.due ? dueText(t.due, today) : undefined;
    const dueSoon = !t.done && !overdue && due === "today";
    const dueLabel = overdue && t.due ? `${fmtDay(t.due, true)} · late` : due;
    const isSelected = activeTaskId === t.id;
    return (
      <li key={t.id} className={"gp-mywork-item gp-pt-item" + (overdue ? " is-overdue" : "") + (isSelected ? " is-selected" : "")}>
        <div className="gp-mywork-check">
          <Checkbox
            checked={!!t.done}
            aria-label={`Mark ${t.name} ${t.done ? "incomplete" : "complete"}`}
            onChange={() => ctx.apply(t.done ? `Reopened "${t.name}"` : `Completed "${t.name}"`, togglePersonalTaskDone(t, today), "member")}
          />
        </div>
        <button type="button" className="gp-mywork-row has-check" onClick={() => setSheet({ kind: "task", id: t.id })}>
          <span className={"gp-mywork-name" + (t.done ? " is-done" : "")}>{t.name}</span>
          {(dueLabel || pr || t.notes) && (
            <div className="gp-ad-checkmeta">
              {dueLabel && (
                <span className={"gp-req-due" + (overdue ? " is-late" : dueSoon ? " gp-mywork-due is-soon" : "")}>
                  {dueLabel}
                </span>
              )}
              {pr && <span>{pr.name}</span>}
              {t.notes && <span className="gp-muted">Notes</span>}
            </div>
          )}
        </button>
        {!t.done && (
          <div className="gp-pt-pin">
            <Tooltip content={t.pinned ? "Unpin from Today" : "Pin to Today"} relationship="label">
              <Button
                size="small"
                appearance="subtle"
                className={"gp-pt-star" + (t.pinned ? " is-pinned" : "")}
                icon={t.pinned ? <Star16Filled /> : <Star16Regular />}
                aria-label={t.pinned ? `Unpin ${t.name}` : `Pin ${t.name} to Today`}
                onClick={() => ctx.apply(t.pinned ? `Unpinned "${t.name}"` : `Pinned "${t.name}"`, togglePersonalTaskPinned(t), "member")}
              />
            </Tooltip>
          </div>
        )}
      </li>
    );
  };

  const hasPmSections = queue.total > 0;
  const nothingOpen = !hasPmSections && todoRows.length === 0;
  const firstName = firstNameOf(me);
  const greeting = `${timeGreeting(new Date().getHours())}${firstName ? `, ${firstName}` : ""}.`;
  const summaryParts: string[] = [];
  if (queue.triage.length > 0) summaryParts.push(`${plural(queue.triage.length, "request")} to triage`);
  if (queue.withEo.length > 0) summaryParts.push(`${queue.withEo.length} awaiting EO`);
  if (queue.raids.length > 0) summaryParts.push(plural(queue.raids.length, "flagged item"));
  if (todoRows.length > 0) summaryParts.push(plural(todoRows.length, "assigned item"));
  if (openTasks.length > 0) summaryParts.push(plural(openTasks.length, "private task"));
  const greetingSummary = summaryParts.length > 0
    ? `You have ${joinList(summaryParts)}.`
    : waitingRows.length > 0
      ? `You're all caught up — ${plural(waitingRows.length, "item")} waiting on approval.`
      : "You're all caught up — nothing needs your attention right now.";

  const portfolioColumn = !me && !hasPmSections ? (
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
                    <button type="button" className="gp-mywork-row" onClick={() => setSheet({ kind: "inspect", item: { type: "request", id: e.id } })}>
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
                      <Button size="small" appearance="secondary" onClick={() => setSheet({ kind: "decide", expense: e, action: "draft" })}>
                        Send to EO
                      </Button>
                      <Button size="small" appearance="subtle" onClick={() => setSheet({ kind: "decide", expense: e, action: "return" })}>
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
                    <button type="button" className="gp-mywork-row" onClick={() => setSheet({ kind: "inspect", item: { type: "request", id: e.id } })}>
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
                      <Button size="small" appearance="secondary" onClick={() => setSheet({ kind: "decide", expense: e, action: "approve" })}>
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
                  <button type="button" className="gp-mywork-row" onClick={() => setSheet({ kind: "inspect", item: { type: "raid", id: r.id } })}>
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
        <section aria-label="Assigned to me">
          <div className="gp-mywork-sechead">
            <span>Assigned to me</span>
            <span className="gp-tabcount">{todoRows.length}</span>
          </div>
          <ul className="gp-mywork-list">{todoRows.map(renderAssignment)}</ul>
        </section>
      ) : nothingOpen ? (
        <div className="gp-mywork-empty">
          <p>Nothing due on your projects right now.</p>
          {assignedProjects.length > 0 && (
            <div className="gp-mywork-projects">
              <div className="gp-mywork-projects-label">Your projects</div>
              <ul>
                {assignedProjects.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="gp-link-btn gp-inline-gate" onClick={() => openProject(p.id)}>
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

  const quickProjectLabel = quickProjectId ? (projectById.get(quickProjectId)?.name ?? "Project") : "No project";
  const tasksColumn = (
    <section className="gp-myhub-tasks" aria-label="My tasks">
      <div className="gp-mywork-sechead gp-myhub-tasks-head">
        <span className="gp-myhub-tasks-title">
          <span>My tasks</span>
          {openTasks.length > 0 && <span className="gp-tabcount">{openTasks.length}</span>}
        </span>
        <span className="gp-myhub-private" title="Only you can see these tasks">
          <LockClosed12Regular aria-hidden="true" /> Private to you
        </span>
      </div>

      <form className="gp-myhub-add" onSubmit={submitQuickTask}>
        <div className="gp-myhub-add-row">
          <Input
            ref={quickInputRef}
            size="small"
            className="gp-myhub-add-input"
            value={quickTitle}
            placeholder="Add a private task…"
            aria-label="Add a private task"
            onFocus={() => setQuickExpanded(true)}
            onChange={(_, d) => setQuickTitle(d.value)}
          />
          <Button type="submit" size="small" appearance="primary" disabled={!quickTitle.trim()}>
            Add
          </Button>
        </div>
        {(quickExpanded || quickTitle.trim() || quickProjectId || quickPinned) && (
          <div className="gp-myhub-add-meta">
            {activeProjects.length > 0 && (
              <Dropdown
                size="small"
                className="gp-myhub-add-proj"
                aria-label="Link task to project"
                value={quickProjectLabel}
                selectedOptions={[quickProjectId]}
                onOptionSelect={(_, d) => setQuickProjectId(d.optionValue ?? "")}
              >
                <Option value="">No project</Option>
                {activeProjects.map((p) => (
                  <Option key={p.id} value={p.id}>{p.name}</Option>
                ))}
              </Dropdown>
            )}
            <Button
              type="button"
              size="small"
              appearance={quickPinned ? "secondary" : "subtle"}
              icon={quickPinned ? <Star16Filled /> : <Star16Regular />}
              aria-pressed={quickPinned}
              onClick={() => setQuickPinned((v) => !v)}
            >
              {quickPinned ? "Today" : "Pin to Today"}
            </Button>
          </div>
        )}
      </form>

      {openTasks.length > 0 ? (
        <ul className="gp-mywork-list" aria-label="Open private tasks">
          {openTasks.map(renderPersonalTask)}
        </ul>
      ) : (
        <div className="gp-mywork-empty">
          <p>Jot down personal reminders here — only you can see them.</p>
        </div>
      )}

      {doneTasks.length > 0 && (
        <details className="gp-mywork-fold">
          <summary>
            <span>Completed</span>
            <span className="gp-count">{doneTasks.length}</span>
          </summary>
          <ul className="gp-mywork-list">{doneTasks.map(renderPersonalTask)}</ul>
        </details>
      )}
    </section>
  );

  // Build in-modal slide-over DetailsSheet when an item, personal task, or quick action is active
  let sheetNode: React.ReactNode = undefined;
  if (sheet?.kind === "inspect") {
    const sub = sheet.item;
    const exists = recordExists(data, sub);
    const info = detailsTitle(sub, data, programmes);
    const place = recordPlace(ctx, sub, programmes);
    const parentProject = place.project;
    const crumb = (
      <>
        <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
          <ArrowLeft16Regular aria-hidden="true" /> My hub
        </button>
        {parentProject && (
          <>
            <span className="gp-crumb-sep" aria-hidden="true">›</span>
            <button type="button" className="gp-crumb-btn" onClick={() => openProject(parentProject.id)}>
              {parentProject.name}
            </button>
          </>
        )}
      </>
    );
    sheetNode = (
      <DetailsSheet
        crumb={crumb}
        title={exists ? info.title : "Not found"}
        subtitle={exists ? info.subtitle : undefined}
        onClose={closeSheet}
        recordKey={`myhub:${sub.type}:${sub.id}`}
        ariaLabel={exists ? info.title : "Item details"}
      >
        {exists ? (
          <RecordInspectorBody
            ctx={ctx}
            ix={ix}
            programmes={programmes}
            sub={sub}
            onSelect={(next) => setSheet({ kind: "inspect", item: next })}
            onOpenProject={openProject}
            guardNav={guardNav}
          />
        ) : (
          <p className="gp-muted">This record was removed.</p>
        )}
      </DetailsSheet>
    );
  } else if (sheet?.kind === "task") {
    const task = (data.personalTasks ?? []).find((t) => t.id === sheet.id);
    sheetNode = (
      <DetailsSheet
        crumb={
          <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
            <ArrowLeft16Regular aria-hidden="true" /> My hub
          </button>
        }
        title={task ? task.name : "Not found"}
        subtitle={task ? "Private task" : undefined}
        onClose={closeSheet}
        recordKey={`myhub:task:${sheet.id}`}
        ariaLabel={task ? task.name : "Private task"}
      >
        {task ? (
          <PersonalTaskDetails
            ctx={ctx}
            task={task}
            today={today}
            projects={activeProjects}
            onDeleted={closeSheet}
          />
        ) : (
          <p className="gp-muted">This task was deleted.</p>
        )}
      </DetailsSheet>
    );
  } else if (sheet?.kind === "decide") {
    const exp = data.expenses.find((e) => e.id === sheet.expense.id) ?? sheet.expense;
    const pr = projectById.get(exp.projectId);
    const view = pr ? projectView(data, pr, today) : undefined;
    if (view) {
      const actionTitle = sheet.action === "draft" ? "Send to EO" : sheet.action === "approve" ? "Record approval" : "Return request";
      sheetNode = (
        <DetailsSheet
          crumb={
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
              <ArrowLeft16Regular aria-hidden="true" /> My hub
            </button>
          }
          title={exp.name}
          subtitle={pr?.name}
          onClose={closeSheet}
          recordKey={`myhub:decide:${exp.id}:${sheet.action}`}
          ariaLabel={actionTitle}
        >
          <DecisionDialogs ctx={ctx} view={view} d={{ expense: exp, kind: sheet.action }} budget={view.budget} inline onClose={closeSheet} />
        </DetailsSheet>
      );
    }
  } else if (sheet?.kind === "new-spend" && assignedProjects.length > 0) {
    sheetNode = (
      <DetailsSheet
        crumb={
          <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
            <ArrowLeft16Regular aria-hidden="true" /> My hub
          </button>
        }
        title="New spending request"
        onClose={closeSheet}
        recordKey="myhub:new-spend"
        ariaLabel="New spending request"
      >
        <ExpenseForm
          projectId={assignedProjects[0].id}
          projects={assignedProjects}
          today={today}
          users={ctx.users}
          me={ctx.user}
          meId={ctx.me.id}
          inline
          remaining={remainingFor(assignedProjects[0].id)}
          remainingFor={remainingFor}
          refFor={(fy, pid) => nextReference(projectById.get(pid ?? "") ?? assignedProjects[0], fy, data.expenses)}
          onCancel={closeSheet}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) closeSheet(); } })}
        />
      </DetailsSheet>
    );
  } else if (sheet?.kind === "new-expense" && approvedRequests.length > 0) {
    sheetNode = (
      <DetailsSheet
        crumb={
          <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
            <ArrowLeft16Regular aria-hidden="true" /> My hub
          </button>
        }
        title="New expense"
        onClose={closeSheet}
        recordKey="myhub:new-expense"
        ariaLabel="New expense"
      >
        <ExpenseLineForm
          expense={approvedRequests[0]}
          expenses={approvedRequests}
          today={today}
          users={ctx.users}
          me={ctx.user}
          inline
          committed={approvedRequests[0].amount ?? 0}
          spent={spentOf(approvedRequests[0], data.expenseLines).spent}
          spentFor={(req) => spentOf(req, data.expenseLines).spent}
          onCancel={closeSheet}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) closeSheet(); } })}
        />
      </DetailsSheet>
    );
  }

  const foot = saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined;

  return (
    <>
      <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !(sheetNode && d.type === "escapeKeyDown")) closeModal(); }}>
        <DialogSurface className="gp-modal gp-mywork gp-mywork-dialog" aria-label="My hub">
          <header className="gp-modal-head" ref={headRef}>
            <div className="gp-modal-titles">
              <DialogTitle as="h2" className="gp-modal-title">My hub</DialogTitle>
              {subtitle && <div className="gp-modal-sub">{subtitle}</div>}
            </div>
            <div className="gp-modal-tools">
              {headerControls}
              <Tooltip content="Close (Esc)" relationship="label">
                <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close My hub" onClick={closeModal} />
              </Tooltip>
            </div>
          </header>
          <div className="gp-mywork-stage">
            <DialogBody className="gp-mywork-body" ref={listRef}>
              <div className="gp-mywork-greeting" role="region" aria-label="Daily summary">
                <div className="gp-mywork-greeting-main">
                  <p className="gp-mywork-greeting-hi">{greeting}</p>
                  <p className="gp-mywork-greeting-sub">
                    {greetingSummary}
                    {totalOverdue > 0 && (
                      <> <span className="gp-mywork-overdue">{plural(totalOverdue, "item")} overdue.</span></>
                    )}
                  </p>
                </div>
                <span className="gp-mywork-greeting-date">{fmtDay(today)}</span>
              </div>
              <div className="gp-myhub-cols">
                <div className="gp-myhub-col gp-myhub-col-work" aria-label="Portfolio work">
                  {portfolioColumn}
                </div>
                <div className="gp-myhub-col gp-myhub-col-tasks">
                  {tasksColumn}
                </div>
              </div>
            </DialogBody>
            {sheetNode}
          </div>
          {foot !== undefined && <footer className="gp-modal-foot" ref={footRef}>{foot}</footer>}
        </DialogSurface>
      </Dialog>
      {leaving && <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />}
    </>
  );
}

/** Read-first inspector + inline FormModal editor for one private personal task, matching RaidDetails in Details.tsx. */
function PersonalTaskDetails({
  ctx, task, today, projects, onDeleted
}: {
  ctx: Ctx;
  task: PersonalTask;
  today: ISODay;
  projects: Project[];
  onDeleted(): void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (editing) {
    return (
      <PersonalTaskEditForm
        ctx={ctx}
        task={task}
        projects={projects}
        onCancel={() => setEditing(false)}
      />
    );
  }

  const done = !!task.done;
  const overdue = !done && !!task.due && task.due < today;
  const band = done ? "is-passed" : overdue ? "is-hold" : task.pinned ? "is-due-soon" : "is-quiet";
  const when = !task.due ? undefined : !done ? relDays(daysBetween(today, task.due)) : fmtDay(task.due, true);
  const linkedProject = task.projectId ? projects.find((p) => p.id === task.projectId) : undefined;

  return (
    <div className="gp-details has-foot">
      <div className={"gp-stage-strip " + band}>
        <div className="gp-stage-strip-row">
          <span className="gp-pill is-neutral">Private</span>
          <span className="gp-stage-strip-state">{done ? "Completed" : "Open"}</span>
          {when && <span className="gp-stage-strip-when">{when}</span>}
          {!done && task.pinned && (
            <span className="gp-pill is-warn" style={{ marginLeft: "auto" }}>Today</span>
          )}
        </div>
      </div>

      <dl className="gp-meta-grid">
        <div><dt>Due</dt><dd>{task.due ? fmtDay(task.due, true) : "—"}</dd></div>
        <div><dt>Project</dt><dd>{linkedProject ? linkedProject.name : "—"}</dd></div>
      </dl>

      <section className="gp-sec">
        <h3>Notes</h3>
        {task.notes ? (
          <p className="gp-request-why">{task.notes}</p>
        ) : (
          <p className="gp-muted">No notes yet.</p>
        )}
      </section>

      <div className="gp-panel-foot">
        {!done ? (
          <Button
            appearance="primary"
            icon={<Checkmark16Regular />}
            onClick={() => ctx.apply(`Completed "${task.name}"`, togglePersonalTaskDone(task, today), "member")}
          >
            Mark complete
          </Button>
        ) : (
          <Button
            appearance="secondary"
            icon={<ArrowUndo16Regular />}
            onClick={() => ctx.apply(`Reopened "${task.name}"`, togglePersonalTaskDone(task, today), "member")}
          >
            Reopen
          </Button>
        )}
        <Button icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit</Button>
        {!done && (
          <Button
            appearance="subtle"
            icon={task.pinned ? <Star16Filled /> : <Star16Regular />}
            onClick={() => ctx.apply(task.pinned ? `Unpinned "${task.name}"` : `Pinned "${task.name}"`, togglePersonalTaskPinned(task), "member")}
          >
            {task.pinned ? "Unpin" : "Pin to Today"}
          </Button>
        )}
        <Button
          appearance="subtle"
          icon={<Delete16Regular />}
          style={{ marginLeft: "auto" }}
          onClick={() => setConfirmDelete(true)}
        >
          Delete
        </Button>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${task.name}?`}
          action="Delete task"
          body="Can't be undone."
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            ctx.apply(`Deleted "${task.name}"`, removePersonalTask(task), "member", {
              onDone: (ok) => { if (ok) onDeleted(); }
            });
          }}
        />
      )}
    </div>
  );
}

/** Inline FormModal editor for one private personal task, matching RaidForm / EditPhaseForm. */
function PersonalTaskEditForm({
  ctx, task, projects, onCancel
}: {
  ctx: Ctx;
  task: PersonalTask;
  projects: Project[];
  onCancel(): void;
}) {
  const [name, setName] = useState(task.name);
  const [due, setDue] = useState(task.due ?? "");
  const [projectId, setProjectId] = useState(task.projectId ?? "");
  const [notes, setNotes] = useState(task.notes ?? "");
  const [tried, setTried] = useState(false);
  const { saving, failed, run } = useFormSave(onCancel);

  const dirty = name !== task.name || (due || undefined) !== task.due
    || (projectId || undefined) !== task.projectId || (notes.trim() || undefined) !== task.notes;
  const out = useMemo(() => updatePersonalTask(task, {
    name,
    due: due || undefined,
    projectId: projectId || undefined,
    notes: notes.trim() || undefined
  }), [task, name, due, projectId, notes]);

  const pickedProjName = projectId ? (projects.find((p) => p.id === projectId)?.name ?? "Project") : "None";

  return (
    <FormModal
      title="Edit task"
      inline
      dirty={dirty}
      busy={saving}
      onCancel={onCancel}
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!out.ok) return;
        if (!out.patches.length) { onCancel(); return; }
        run((done) => ctx.apply(out.summary[0] ?? "Updated task", out, "member", { onDone: done }));
      }}
      actions={
        <Button type="submit" appearance="primary" disabled={saving || !out.ok || !dirty}>
          {saving ? "Saving…" : "Save"}
        </Button>
      }
    >
      {failed && <SaveRefusedNote />}
      <Field label="Task" required validationMessage={tried && !out.ok ? out.reason : undefined}>
        <Input value={name} onChange={(_, d) => setName(d.value)} />
      </Field>
      <Field label="Due date">
        <Input type="date" value={due} onChange={(_, d) => setDue(d.value)} />
      </Field>
      {projects.length > 0 && (
        <Field label="Linked project (private)">
          <Dropdown
            value={pickedProjName}
            selectedOptions={[projectId]}
            onOptionSelect={(_, d) => setProjectId(d.optionValue ?? "")}
          >
            <Option value="">None</Option>
            {projects.map((p) => (
              <Option key={p.id} value={p.id}>{p.name}</Option>
            ))}
          </Dropdown>
        </Field>
      )}
      <Field label="Notes">
        <Textarea rows={4} value={notes} placeholder="Private scratchpad notes…" onChange={(_, d) => setNotes(d.value)} />
      </Field>
    </FormModal>
  );
}
