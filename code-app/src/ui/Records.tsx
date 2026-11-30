/** The single right-side Inspector drawer host for every sub-project record (`gate`, `phase`, `gallery`, `request`, `raid`),
 *  layered over Roadmap, Portfolio, Settings, or an open Project workspace.
 *  Closing (`✕` or `Esc`) always returns to the exact screen or Project workspace behind it (`ctx.closeInspector`).
 *  Header tools stay predictable across every record: `← Previous`, queue stepper, `Open project →`, `On roadmap`, `✕`. */
import { Button, Tooltip } from "@fluentui/react-components";
import { ArrowRight16Regular, ChevronLeft16Regular, ChevronRight16Regular, GanttChart16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { tempId } from "../data/store.ts";
import { nextReference, projectView, spentOf } from "../domain/project.ts";
import { decisionsDue, gateName, indexPortfolio, planProject, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { Expense } from "../domain/types.ts";
import { UndoLink } from "./bits.tsx";
import { saveText, type ChartSpotType, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { Details, detailsTitle } from "./Details.tsx";
import { ExpenseForm, ExpenseLineForm } from "./forms.tsx";
import { InspectorDrawer } from "./Modal.tsx";
import { projectOfRoute, type InspectorOpen, type InspectorType, type ProjectTab } from "./route.ts";
import { DecisionDialogs, RequestDetails, type LineEdit } from "./SpendingTab.tsx";

const SIZE: Record<InspectorType, "medium" | "large"> = {
  gate: "large",
  phase: "medium",
  gallery: "medium",
  request: "large",
  raid: "medium"
};

export const sameRecord = (a?: InspectorOpen, b?: InspectorOpen) => !!a && !!b && a.type === b.type && a.id === b.id;

/** Inspector records opened one from another (e.g. Phase → Gate, Gallery → Gate) remember the way back.
 *  Going back pops the trail; closing the inspector or switching the underlying project clears it. */
export function useRecordTrail(open: InspectorOpen | undefined, scopeKey?: string): InspectorOpen[] {
  const [trail, setTrail] = useState<InspectorOpen[]>([]);
  const prev = useRef<InspectorOpen | undefined>(undefined);
  const prevScope = useRef<string | undefined>(scopeKey);
  useEffect(() => {
    if (prevScope.current !== scopeKey) {
      prevScope.current = scopeKey;
      prev.current = open;
      setTrail([]);
      return;
    }
    const was = prev.current;
    prev.current = open;
    if (!open) { setTrail([]); return; }
    if (!was || sameRecord(was, open)) return;
    // Stepping from one gate to another replaces the current item rather than polluting the back stack.
    if (was.type === "gate" && open.type === "gate") return;
    setTrail((t) => (sameRecord(t[t.length - 1], open) ? t.slice(0, -1) : [...t, was]));
  }, [open, scopeKey]);
  return trail;
}

export function OpenRecord({ ctx, open, trail }: { ctx: Ctx; open: InspectorOpen; trail: InspectorOpen[] }) {
  const { data, today } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today)), [data, ix, today]);
  const agenda = useMemo(() => decisionsDue(programmes), [programmes]);
  const agendaIdx = open.type === "gate" ? agenda.findIndex((x) => x.plan.gate?.id === open.id) : -1;
  const prevGate = agendaIdx > 0 ? agenda[agendaIdx - 1] : undefined;
  const nextGate = agendaIdx >= 0 && agendaIdx < agenda.length - 1 ? agenda[agendaIdx + 1] : undefined;

  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const [reqDeciding, setReqDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const [expEdit, setExpEdit] = useState<Expense>();
  const [lineEdit, setLineEdit] = useState<LineEdit>();

  // Any child dialog belongs to the record it was opened on: stepping to another record closes it.
  useEffect(() => {
    setDeciding(undefined);
    setReqDeciding(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
  }, [open.type, open.id]);

  // Keyboard triage stepping ([ / ]) through upcoming gates while inspecting a gate drawer.
  useEffect(() => {
    if (agendaIdx < 0 || agenda.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)) return;
      if (e.key === "[" && prevGate?.plan.gate) { e.preventDefault(); ctx.open({ type: "gate", id: prevGate.plan.gate.id }); }
      else if (e.key === "]" && nextGate?.plan.gate) { e.preventDefault(); ctx.open({ type: "gate", id: nextGate.plan.gate.id }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [agendaIdx, agenda.length, prevGate, nextGate, ctx]);

  const canEdit = ctx.can("admin");
  const back = trail[trail.length - 1];
  const close = ctx.closeInspector;
  const deciderSuggestions = useMemo(
    () => [...new Set([...ctx.users.map((u) => u.name), ...data.gates.flatMap((g) => (g.forum?.trim() ? [g.forum.trim()] : []))])],
    [ctx.users, data.gates]
  );

  const exists = open.type === "gate" ? data.gates.some((x) => x.id === open.id)
    : open.type === "phase" ? data.phases.some((x) => x.id === open.id)
    : open.type === "gallery" ? data.galleries.some((x) => x.id === open.id)
    : open.type === "request" ? data.expenses.some((x) => x.id === open.id)
    : data.raidItems.some((x) => x.id === open.id);
  if (!exists) {
    return <InspectorDrawer size="medium" title="Not found" onClose={close} recordKey={`${open.type}:${open.id}`}>{null}</InspectorDrawer>;
  }

  const place = recordPlace(ctx, open, programmes);
  const project = place.project;
  const openProjectInRoute = projectOfRoute(ctx.route);
  const alreadyInThisProject = !!(project && openProjectInRoute?.id === project.id);
  const roadmapVisible = ctx.route.view === "roadmap" && !openProjectInRoute;

  const { title, kindLabel } = detailsTitle(open, data, programmes);
  const backTitle = back ? detailsTitle(back, data, programmes).title : undefined;
  const metaParts = [place.where, project?.name].filter(Boolean);
  const meta = metaParts.length ? metaParts.join(" · ") : undefined;

  const spotTarget: { type: ChartSpotType; id: string } | undefined =
    open.type === "gate" || open.type === "phase" || open.type === "gallery"
      ? { type: open.type, id: open.id }
      : project ? { type: "project", id: project.id } : undefined;

  const expense = open.type === "request" ? data.expenses.find((e) => e.id === open.id) : undefined;
  const reqProjectView = useMemo(
    () => (project && (open.type === "request" || reqDeciding || expEdit) ? projectView(data, project, today) : undefined),
    [data, project, today, open.type, reqDeciding, expEdit]
  );

  return (
    <InspectorDrawer
      size={SIZE[open.type]}
      kind={open.type}
      kindLabel={kindLabel}
      meta={meta}
      title={title}
      onClose={close}
      recordKey={`${open.type}:${open.id}`}
      onBack={back ? () => ctx.open(back) : undefined}
      backLabel={backTitle}
      actions={(
        <>
          {agendaIdx >= 0 && agenda.length > 1 && (
            <div className="gp-queue-step" role="group" aria-label="Gate triage queue">
              <span className="gp-queue-pos">{agendaIdx + 1}/{agenda.length}</span>
              <Tooltip content={prevGate ? `Previous gate ([): ${prevGate.project.name}` : "First gate in queue"} relationship="label">
                <Button appearance="subtle" size="small" icon={<ChevronLeft16Regular />} disabled={!prevGate}
                  onClick={() => prevGate?.plan.gate && ctx.open({ type: "gate", id: prevGate.plan.gate.id })} />
              </Tooltip>
              <Tooltip content={nextGate ? `Next gate (]): ${nextGate.project.name}` : "Last gate in queue"} relationship="label">
                <Button appearance="subtle" size="small" icon={<ChevronRight16Regular />} disabled={!nextGate}
                  onClick={() => nextGate?.plan.gate && ctx.open({ type: "gate", id: nextGate.plan.gate.id })} />
              </Tooltip>
            </div>
          )}
          {project && !alreadyInThisProject && (
            <Button appearance="subtle" size="small" icon={<ArrowRight16Regular />} iconPosition="after"
              onClick={() => ctx.open({ type: "project", id: project.id, tab: place.defaultTab })}>
              Open project
            </Button>
          )}
          {!roadmapVisible && spotTarget && (
            <Tooltip content="Locate on roadmap" relationship="label">
              <Button appearance="subtle" size="small" icon={<GanttChart16Regular />} aria-label="Locate on roadmap"
                onClick={() => ctx.showOnRoadmap(spotTarget)} />
            </Tooltip>
          )}
        </>
      )}
      foot={saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined}>
      {open.type === "request" && expense && reqProjectView ? (
        <RequestDetails ctx={ctx} view={reqProjectView} e={expense}
          onDecide={(kind) => setReqDeciding({ expense, kind })}
          onEdit={() => setExpEdit(expense)}
          onLog={(line) => setLineEdit({ expense, line })} />
      ) : (
        <Details ctx={ctx} data={data} ix={ix} programmes={programmes} selection={open} today={today} canEdit={canEdit}
          onSelect={(s) => ctx.open(s)} apply={(l, c) => ctx.apply(l, c, "admin")} refuse={(r) => ctx.toast(r, "warning")}
          onDecide={(plan, programme) => setDeciding({ plan, programme })}
          onOpenProject={(id) => ctx.open({ type: "project", id })} />
      )}
      {deciding && (
        <DecisionDialog plan={deciding.plan} programme={deciding.programme} today={today} defaultBy={deciding.plan.gate?.forum ?? ctx.user ?? "Exhibitions committee"}
          suggestions={deciderSuggestions}
          onCancel={() => setDeciding(undefined)}
          onSubmit={(out) => {
            const g = deciding.plan.gate!;
            out.creates.forEach((c) => { c.record.id = tempId("gd"); });
            ctx.apply(`${gateName(g)} decision recorded`, out, "admin", { undoHint: "removes the recorded decision" });
            setDeciding(undefined);
          }} />
      )}
      {reqDeciding && reqProjectView && (
        <DecisionDialogs ctx={ctx} view={reqProjectView} d={reqDeciding} budget={reqProjectView.budget} onClose={() => setReqDeciding(undefined)} />
      )}
      {expEdit && project && reqProjectView && (
        <ExpenseForm expense={expEdit} projectId={project.id} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
          remaining={reqProjectView.budget.remaining - reqProjectView.budget.inApproval} refFor={(fy) => nextReference(project, fy, data.expenses)}
          onCancel={() => setExpEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })} />
      )}
      {lineEdit && (
        <ExpenseLineForm expense={lineEdit.expense} line={lineEdit.line} today={today} users={ctx.users} me={ctx.user}
          committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setLineEdit(undefined); } })} />
      )}
    </InspectorDrawer>
  );
}

/** Where a sub-project record lives: its site, gallery, parent project, and natural project tab. */
function recordPlace(ctx: Ctx, open: InspectorOpen, programmes: Programme[]): { project?: Programme["project"]; where: string; defaultTab?: ProjectTab } {
  const { data } = ctx;
  const projectId = open.type === "gate" ? data.gates.find((g) => g.id === open.id)?.projectId
    : open.type === "phase" ? data.phases.find((p) => p.id === open.id)?.projectId
    : open.type === "request" ? data.expenses.find((e) => e.id === open.id)?.projectId
    : open.type === "raid" ? data.raidItems.find((r) => r.id === open.id)?.projectId
    : undefined;
  const defaultTab: ProjectTab | undefined = open.type === "request" ? "spending"
    : open.type === "raid" ? "raid"
    : open.type === "gate" || open.type === "phase" ? "plan"
    : undefined;
  const project = projectId ? (programmes.find((p) => p.project.id === projectId)?.project ?? data.projects.find((p) => p.id === projectId)) : undefined;
  const galleryId = open.type === "gallery" ? open.id : project?.galleryId;
  const gallery = data.galleries.find((g) => g.id === galleryId);
  const site = data.locations.find((l) => l.id === gallery?.locationId);
  const where = [site?.name, open.type === "gallery" ? undefined : gallery?.name].filter(Boolean).join(" · ");
  return { project, where, defaultTab };
}
