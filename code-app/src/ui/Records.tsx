/** Centered 2-column Project Modal + in-modal Slide-Over Details Sheet host:
 *  - Project Modal (Plan | Spending | Log, with Team in DetailsSheet)
 *  - Slide-Over Details Sheet for inspecting/editing Gate, Phase, Spending request, RAID item, or Team
 *  - Compact centered Dialog for standalone Gallery records */
import { Button, Dialog, DialogSurface, DialogTitle, Tooltip } from "@fluentui/react-components";
import { ArrowLeft16Regular, ChevronLeft16Regular, ChevronRight16Regular, Dismiss20Regular, Edit16Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FEATURES } from "../config/features.ts";
import { tempId } from "../data/store.ts";
import { buildNonWorkingSet } from "../domain/dates.ts";
import { isWorkplanItemOpen } from "../domain/components.ts";
import { canLogExpenses, isAwaiting, nextReference, projectChecklistOptions, projectView, spentOf } from "../domain/project.ts";
import { gateName, indexPortfolio, planProject, type Index, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { Expense, ExpenseLine, Gate } from "../domain/types.ts";
import { ItemLink, UndoLink } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { Details, detailsTitle, findPlan } from "./Details.tsx";
import { ExpenseForm, ExpenseLineForm, RaidForm, WorkplanItemForm } from "./forms.tsx";
import { AddPhaseForm, ProjectDetailsForm } from "./setupForms.tsx";
import { DetailsSheet, DiscardDialog, hasAnyDrafts, ProjectModal } from "./Modal.tsx";
import { ProjectBody, ProjectMetaLine, ProjectOverviewCard, ProjectOverviewContent, ProjectOverviewSidebar, ProjectOverviewStatusPill, TeamTab, type ProjectOverviewProps, type ProjectTabCounts } from "./ProjectScreen.tsx";
import { type InspectorOpen, type Open, type ProjectTab } from "./route.ts";
import { DecisionDialogs, RequestDetails, type LineEdit } from "./SpendingTab.tsx";

export type RailRecord = Open;

const TAB_LABEL: Record<ProjectTab, string> = {
  overview: "Overview",
  plan: "Scope",
  components: "Scope",
  raid: "Log",
  spending: "Budget",
  team: "Team"
};

export function recordExists(data: Ctx["data"], rec: Open | InspectorOpen): boolean {
  return rec.type === "project" ? data.projects.some((x) => x.id === rec.id)
    : rec.type === "gate" ? data.gates.some((x) => x.id === rec.id)
    : rec.type === "phase" ? data.phases.some((x) => x.id === rec.id)
    : rec.type === "gallery" ? data.galleries.some((x) => x.id === rec.id)
    : rec.type === "request" ? data.expenses.some((x) => x.id === rec.id)
    : rec.type === "workplan" ? data.gateCriteria.some((x) => x.id === rec.id)
    : data.raidItems.some((x) => x.id === rec.id);
}

/** Shared inline inspector body for sub-project records (Gate, Phase, Gallery, Spending request, RAID item).
 *  Used inside DetailsSheet in both the Project Modal and the Assigned to Me modal. */
export function RecordInspectorBody({
  ctx, ix, programmes, sub, onSelect, onOpenProject, guardNav
}: {
  ctx: Ctx;
  ix: Index;
  programmes: Programme[];
  sub: InspectorOpen;
  onSelect(s: InspectorOpen): void;
  onOpenProject(id: string): void;
  guardNav(go: () => void): void;
}) {
  const { data, today } = ctx;
  const gatedPhase = sub.type === "phase" && !!findPlan(programmes, (pl) => pl.phase.id === sub.id)?.plan.gate;
  const canEdit = (sub.type === "phase" && !gatedPhase) || sub.type === "gallery" ? ctx.can("customizer") : ctx.can("admin");
  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const [reqDeciding, setReqDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const [expEdit, setExpEdit] = useState<Expense>();
  const [lineEdit, setLineEdit] = useState<LineEdit>();

  useEffect(() => {
    setDeciding(undefined);
    setReqDeciding(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
  }, [sub.type, sub.id]);

  const deciderSuggestions = useMemo(
    () => [...new Set([...ctx.users.map((u) => u.name), ...data.gates.flatMap((g) => (g.forum?.trim() ? [g.forum.trim()] : []))])],
    [ctx.users, data.gates]
  );

  const place = recordPlace(ctx, sub, programmes);
  const parentProject = place.project;
  const expense = sub.type === "request" ? data.expenses.find((e) => e.id === sub.id) : undefined;
  const reqProjectView = parentProject && (sub.type === "request" || reqDeciding || expEdit)
    ? projectView(data, parentProject, today)
    : undefined;

  if (sub.type === "request" && !FEATURES.spending) {
    return <p className="gp-muted">Spending is not enabled in this release.</p>;
  }
  if (sub.type === "request" && expense && reqProjectView) {
    if (expEdit) {
      return (
        <ExpenseForm
          expense={expEdit}
          projectId={parentProject!.id}
          projectMembers={data.projectMembers}
          workplanItems={projectChecklistOptions(data, parentProject!.id)}
          today={today}
          users={ctx.users}
          me={ctx.user}
          meId={ctx.me.id}
          admin={ctx.can("admin")}
          inline
          remaining={reqProjectView.budget.remaining - reqProjectView.budget.inApproval}
          refFor={(fy) => nextReference(parentProject!, fy, data.expenses)}
          onCancel={() => setExpEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })}
        />
      );
    }
    if (lineEdit) {
      return (
        <ExpenseLineForm
          expense={lineEdit.expense}
          line={lineEdit.line}
          today={today}
          users={ctx.users}
          me={ctx.user}
          inline
          committed={lineEdit.expense.amount ?? 0}
          spent={spentOf(lineEdit.expense, data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setLineEdit(undefined); } })}
        />
      );
    }
    if (reqDeciding && reqProjectView) {
      return <DecisionDialogs ctx={ctx} view={reqProjectView} d={reqDeciding} budget={reqProjectView.budget} inline onClose={() => setReqDeciding(undefined)} />;
    }
    return (
      <RequestDetails ctx={ctx} view={reqProjectView} e={expense}
        onSelect={onSelect}
        onDecide={(kind) => setReqDeciding({ expense, kind })}
        onEdit={() => setExpEdit(expense)}
        onLog={(line) => setLineEdit({ expense, line })} />
    );
  }

  if (deciding && (sub.type === "gate" || sub.type === "phase")) {
    return (
      <DecisionDialog plan={deciding.plan} programme={deciding.programme} today={today} defaultBy={deciding.plan.gate?.forum ?? ctx.user ?? "Exhibitions committee"}
        suggestions={deciderSuggestions}
        inline
        onCancel={() => setDeciding(undefined)}
        onSubmit={(out) => {
          const g = deciding.plan.gate!;
          out.creates.forEach((c) => { c.record.id = tempId("gd"); });
          ctx.apply(`${gateName(g)} decision recorded`, out, "admin", { undoHint: "removes the recorded decision" });
          setDeciding(undefined);
        }} />
    );
  }

  return (
    <Details ctx={ctx} data={data} ix={ix} programmes={programmes} selection={sub} today={today} canEdit={canEdit}
      onSelect={(s) => guardNav(() => onSelect(s))} apply={(l, c) => ctx.apply(l, c, (sub.type === "phase" && !gatedPhase) || sub.type === "gallery" ? "customizer" : "admin")} refuse={(r) => ctx.toast(r, "warning")}
      onDecide={(plan, programme) => setDeciding({ plan, programme })}
      onOpenProject={(id) => guardNav(() => onOpenProject(id))} />
  );
}

export function OpenRecord({ ctx, open, onClose, onBackToProject, fromMyWork, onReturnMyWork }: {
  ctx: Ctx;
  open: RailRecord;
  onClose(): void;
  onBackToProject?(): void;
  fromMyWork?: boolean;
  onReturnMyWork?(): void;
}) {
  const { data, today } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today, nonWorking)), [data, ix, today, nonWorking]);

  type SheetForm =
    | "project"
    | "new-phase"
    | "new-raid"
    | "new-expense"
    | "new-line"
    | { type: "new-workplan"; defaultPhaseId?: string }
    | { type: "edit-expense"; expense: Expense }
    | { type: "edit-line"; expense: Expense; line?: ExpenseLine };
  const [sheetForm, setSheetForm] = useState<SheetForm>();
  const [raidCriterionId, setRaidCriterionId] = useState<string>();

  const [leaving, setLeaving] = useState<() => void>();
  const guardNav = useCallback((go: () => void) => {
    if (hasAnyDrafts()) setLeaving(() => go);
    else go();
  }, []);
  const discardDialog = leaving ? (
    <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />
  ) : null;

  const inspectKey = open.type === "project" && open.inspect ? `${open.inspect.type}:${open.inspect.id}` : "";
  const projTabKey = open.type === "project" ? open.tab : undefined;
  useEffect(() => {
    setSheetForm(undefined);
    setRaidCriterionId(undefined);
  }, [open.type, open.id, projTabKey, inspectKey]);

  const canSchedule = ctx.can("customizer");

  const activeSub: InspectorOpen | undefined = open.type === "project" ? open.inspect : open;

  const guardedCtx = useMemo<Ctx>(() => ({
    ...ctx,
    open: (o) => guardNav(() => ctx.open(o))
  }), [ctx, guardNav]);

  const renderInspectorBody = (sub: InspectorOpen) => (
    <RecordInspectorBody
      ctx={guardedCtx}
      ix={ix}
      programmes={programmes}
      sub={sub}
      onSelect={(s) => guardedCtx.open(s)}
      onOpenProject={(id) => guardedCtx.open({ type: "project", id })}
      guardNav={guardNav}
    />
  );

  // Stage stepper helper for Gate / Phase records
  const stageMeta = (sub: InspectorOpen) => {
    const stageFound = sub.type === "gate"
      ? findPlan(programmes, (pl) => pl.gate?.id === sub.id)
      : sub.type === "phase"
        ? findPlan(programmes, (pl) => pl.phase.id === sub.id)
        : undefined;
    const stageList = stageFound?.programme.phases ?? [];
    const stageIdx = stageFound ? stageFound.plan.index : -1;
    const prevStage = stageIdx > 0 ? stageList[stageIdx - 1] : undefined;
    const nextStage = stageIdx >= 0 && stageIdx < stageList.length - 1 ? stageList[stageIdx + 1] : undefined;
    const openStage = (pl: PhasePlan) => guardNav(() => ctx.open(pl.gate ? { type: "gate", id: pl.gate.id } : { type: "phase", id: pl.phase.id }));
    return { stageFound, stageList, stageIdx, prevStage, nextStage, openStage };
  };

  const [managingTeam, setManagingTeam] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [overviewCollapsed, setOverviewCollapsed] = useState(false);
  const [sheetOrigin, setSheetOrigin] = useState<"overview" | "tab">("tab");
  const [journeyFocusKey, setJourneyFocusKey] = useState<string>();
  useEffect(() => {
    setManagingTeam(open.type === "project" && open.tab === "team");
    setOverviewOpen(false);
    setJourneyFocusKey(undefined);
  }, [open.type, open.id, projTabKey]);

  const foot = <><span>{saveText(ctx.save) || "All changes saved"}</span><UndoLink ctx={ctx} /></>;

  // Resolve parent project for both project opens and standalone sub-record opens (gate, phase, request, raid)
  const resolvedProjectId = open.type === "project"
    ? open.id
    : open.type !== "gallery"
      ? recordPlace(ctx, open, programmes).project?.id
      : undefined;

  const project = resolvedProjectId ? data.projects.find((p) => p.id === resolvedProjectId) : undefined;
  const programme = resolvedProjectId ? programmes.find((p) => p.project.id === resolvedProjectId) : undefined;

  // 1) Centered 2-Column Project Modal (also hosts standalone Gate, Phase, Request, RAID opens in its DetailsSheet)
  if (open.type === "project" || (resolvedProjectId && project && programme)) {
    if (!project || !programme) {
      return (
        <ProjectModal title="Not found" onClose={onClose}>
          <div className="gp-pm-notfound"><p className="gp-muted">This project was removed.</p></div>
        </ProjectModal>
      );
    }

    // Institutional viewer / non-team member: calm compact read-only Exhibition Card instead of the full 2-column working modal.
    if (ctx.role === "member" && !ctx.can("member", project.id)) {
      const gallery = data.galleries.find((g) => g.id === project.galleryId);
      const site = data.locations.find((l) => l.id === gallery?.locationId);
      const placeLabel = [site?.name, gallery?.name].filter(Boolean).join(" · ");
      const roCrumb = fromMyWork && onReturnMyWork ? (
        <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(onReturnMyWork)}>
          <ArrowLeft16Regular aria-hidden="true" /> My work
        </button>
      ) : undefined;
      const roSubtitle = (placeLabel || project.opening) ? (
        <>
          {placeLabel && <span>{placeLabel}</span>}
          {project.opening && <ProjectMetaLine project={project} />}
        </>
      ) : undefined;
      return (
        <>
          <ProjectModal
            compact
            title={project.name}
            subtitle={roSubtitle}
            crumb={roCrumb}
            actions={<ItemLink ctx={ctx} target={{ type: "project", id: project.id }} label={project.name} />}
            onClose={onClose}
            ariaLabel={project.name}
          >
            <ProjectOverviewCard ctx={ctx} project={project} gallery={gallery} site={site} />
          </ProjectModal>
          {discardDialog}
        </>
      );
    }

    const inferredSubTab: ProjectTab = FEATURES.spending && open.type === "request" ? "spending" : open.type === "raid" ? "raid" : "plan";
    const rawTab = open.type === "project" ? (open.tab ?? "plan") : inferredSubTab;
    const activeTab: ProjectTab = (FEATURES.spending && rawTab === "spending") || rawTab === "raid" ? rawTab : "plan";

    const view = projectView(data, project, today, programme.end);
    const approvedRequests = view.expenses.filter(canLogExpenses);

    const selectTab = (next: ProjectTab) => {
      setManagingTeam(false);
      setOverviewOpen(false);
      setJourneyFocusKey(undefined);
      setSheetForm(undefined);
      if (open.type === "project" && next === activeTab && !open.inspect) return;
      guardNav(() => ctx.open({ type: "project", id: project.id, tab: next }));
    };

    const subInspect: InspectorOpen | undefined = open.type === "project" ? open.inspect : open;

    const closeSheet = () => {
      if (subInspect) {
        if (open.type === "project") {
          onBackToProject ? onBackToProject() : ctx.open({ type: "project", id: project.id, tab: activeTab });
        } else {
          ctx.open({ type: "project", id: project.id, tab: activeTab });
        }
      } else if (sheetForm) {
        setSheetForm(undefined);
        setRaidCriterionId(undefined);
      } else if (managingTeam) {
        setManagingTeam(false);
      } else if (overviewOpen) {
        setOverviewOpen(false);
        setJourneyFocusKey(undefined);
      }
    };

    let sheetNode: React.ReactNode = undefined;
    if (subInspect) {
      const subExists = recordExists(data, subInspect);
      const info = detailsTitle(subInspect, data, programmes);
      const { stageFound, stageList, stageIdx, prevStage, nextStage, openStage } = stageMeta(subInspect);

      const backLabel = sheetOrigin === "overview" ? "Project overview" : TAB_LABEL[activeTab];
      const backCrumb = (
        <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
          <ArrowLeft16Regular aria-hidden="true" /> {backLabel}
        </button>
      );
      const sheetCrumb = stageFound
        ? `Phase ${stageIdx + 1}/${stageList.length}`
        : subInspect.type === "request"
          ? "Spending request"
          : info.kindLabel;

      const sheetActions = (
        <>
          {subExists && <ItemLink ctx={ctx} target={subInspect} label={info.title} />}
          {stageFound && stageList.length > 1 && (
            <div className="gp-stage-stepper" role="group" aria-label="Switch phase">
              <Tooltip content={prevStage ? `Previous: ${prevStage.phase.name}` : "First phase"} relationship="label">
                <Button appearance="subtle" size="small" icon={<ChevronLeft16Regular />} disabled={!prevStage}
                  aria-label="Previous phase" onClick={() => prevStage && openStage(prevStage)} />
              </Tooltip>
              <Tooltip content={nextStage ? `Next: ${nextStage.phase.name}` : "Last phase"} relationship="label">
                <Button appearance="subtle" size="small" icon={<ChevronRight16Regular />} disabled={!nextStage}
                  aria-label="Next phase" onClick={() => nextStage && openStage(nextStage)} />
              </Tooltip>
            </div>
          )}
        </>
      );

      sheetNode = (
        <DetailsSheet
          overlayCrumb={backCrumb}
          crumb={sheetCrumb}
          title={subExists ? info.title : "Not found"}
          subtitle={subExists ? info.subtitle : undefined}
          actions={sheetActions}
          onClose={closeSheet}
          closeLabel={`Back to ${backLabel}`}
          recordKey={`project:${project.id}:sheet:${subInspect.type}:${subInspect.id}`}
          ariaLabel={subExists ? info.title : "Record details"}
        >
          {subExists ? renderInspectorBody(subInspect) : <p className="gp-muted">This record was removed.</p>}
        </DetailsSheet>
      );
    } else if (sheetForm) {
      const formTitle = sheetForm === "project" ? "Edit project"
        : sheetForm === "new-phase" ? "Add phase"
        : sheetForm === "new-raid" ? "New log item"
        : sheetForm === "new-expense" ? "New budget item"
        : sheetForm === "new-line" ? "New expense"
        : sheetForm.type === "new-workplan" ? "New scope"
        : sheetForm.type === "edit-expense" ? "Edit request"
        : sheetForm.line ? "Edit expense" : "New expense";
      const formKey = typeof sheetForm === "string"
        ? sheetForm
        : sheetForm.type === "new-workplan"
          ? `new-workplan:${sheetForm.defaultPhaseId ?? "any"}`
          : sheetForm.type === "edit-expense"
            ? `edit-expense:${sheetForm.expense.id}`
            : `edit-line:${sheetForm.expense.id}:${sheetForm.line?.id ?? "new"}`;
      sheetNode = (
        <DetailsSheet
          overlayCrumb={
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
              <ArrowLeft16Regular aria-hidden="true" /> {sheetOrigin === "overview" ? "Project overview" : TAB_LABEL[activeTab]}
            </button>
          }
          title={formTitle}
          onClose={closeSheet}
          closeLabel={`Back to ${sheetOrigin === "overview" ? "Project overview" : TAB_LABEL[activeTab]}`}
          recordKey={`project:${project.id}:sheet:${formKey}`}
          ariaLabel={formTitle}
        >
          {sheetForm === "project" && (
            <ProjectDetailsForm ctx={ctx} project={project} inline onCancel={() => setSheetForm(undefined)}
              onDeleted={() => { setSheetForm(undefined); onClose(); }} />
          )}
          {sheetForm === "new-phase" && (
            <AddPhaseForm ctx={ctx} project={project} inline onCancel={() => setSheetForm(undefined)} />
          )}
          {typeof sheetForm !== "string" && sheetForm.type === "new-workplan" && (
            <WorkplanItemForm
              project={project}
              projectId={project.id}
              projectMembers={data.projectMembers}
              gates={data.gates}
              phases={data.phases}
              openPhases={programme.phases.filter((pl): pl is PhasePlan & { gate: Gate } => !!pl.gate && !(pl.assessment?.open || pl.assessment?.state === "failed"))}
              defaultPhaseId={sheetForm.defaultPhaseId}
              allCriteria={data.gateCriteria}
              today={today}
              users={ctx.users}
              me={ctx.user}
              inline
              onCancel={() => setSheetForm(undefined)}
              onSave={(l, c, done) => ctx.apply(l, c, "admin", { onDone: (ok) => { done(ok); if (ok) setSheetForm(undefined); } })}
            />
          )}
          {sheetForm === "new-raid" && (
            <RaidForm projectId={project.id} projectMembers={data.projectMembers} checklist={projectChecklistOptions(data, project.id)} initialCriterionId={raidCriterionId}
              today={today} users={ctx.users} me={ctx.user} inline
              onCancel={() => { setSheetForm(undefined); setRaidCriterionId(undefined); }}
              onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) { setSheetForm(undefined); setRaidCriterionId(undefined); } } })} />
          )}
          {sheetForm === "new-expense" && (
            <ExpenseForm projectId={project.id} projectMembers={data.projectMembers} workplanItems={projectChecklistOptions(data, project.id)} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id} inline
              remaining={view.budget.remaining - view.budget.inApproval} refFor={(fy) => nextReference(project, fy, data.expenses)}
              onCancel={() => setSheetForm(undefined)}
              onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setSheetForm(undefined); } })} />
          )}
          {sheetForm === "new-line" && approvedRequests[0] && (
            <ExpenseLineForm expense={approvedRequests[0]} expenses={approvedRequests} today={today} users={ctx.users} me={ctx.user} inline
              committed={approvedRequests[0].amount ?? 0} spent={spentOf(approvedRequests[0], data.expenseLines).spent}
              spentFor={(req) => spentOf(req, data.expenseLines).spent}
              onCancel={() => setSheetForm(undefined)}
              onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setSheetForm(undefined); } })} />
          )}
          {typeof sheetForm !== "string" && sheetForm.type === "edit-expense" && (
            <ExpenseForm expense={sheetForm.expense} projectId={project.id} projectMembers={data.projectMembers} workplanItems={projectChecklistOptions(data, project.id)} today={today} users={ctx.users} me={ctx.user} meId={ctx.me.id} inline
              remaining={view.budget.remaining - view.budget.inApproval} refFor={(fy) => nextReference(project, fy, data.expenses)}
              onCancel={() => setSheetForm(undefined)}
              onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setSheetForm(undefined); } })} />
          )}
          {typeof sheetForm !== "string" && sheetForm.type === "edit-line" && (
            <ExpenseLineForm expense={sheetForm.expense} expenses={!sheetForm.line ? approvedRequests : undefined} line={sheetForm.line}
              today={today} users={ctx.users} me={ctx.user} inline
              committed={sheetForm.expense.amount ?? 0} spent={spentOf(sheetForm.expense, data.expenseLines).spent}
              spentFor={(req) => spentOf(req, data.expenseLines).spent}
              onCancel={() => setSheetForm(undefined)}
              onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setSheetForm(undefined); } })} />
          )}
        </DetailsSheet>
      );
    } else if (managingTeam) {
      sheetNode = (
        <DetailsSheet
          overlayCrumb={
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
              <ArrowLeft16Regular aria-hidden="true" /> {sheetOrigin === "overview" ? "Project overview" : TAB_LABEL[activeTab]}
            </button>
          }
          title="Project team"
          onClose={closeSheet}
          closeLabel={`Back to ${sheetOrigin === "overview" ? "Project overview" : TAB_LABEL[activeTab]}`}
          recordKey={`project:${project.id}:sheet:team`}
          ariaLabel="Project team"
        >
          <TeamTab ctx={ctx} project={project} />
        </DetailsSheet>
      );
    }

    const gallery = data.galleries.find((g) => g.id === project.galleryId);
    const site = data.locations.find((l) => l.id === gallery?.locationId);
    const placeLabel = [site?.name, gallery?.name].filter(Boolean).join(" · ");

    const crumb = fromMyWork && onReturnMyWork ? (
      <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(onReturnMyWork)}>
        <ArrowLeft16Regular aria-hidden="true" /> My work
      </button>
    ) : undefined;

    const subtitle = (placeLabel || project.opening) ? (
      <>
        {placeLabel && <span>{placeLabel}</span>}
        {project.opening && <ProjectMetaLine project={project} />}
      </>
    ) : undefined;

    const actions = (
      <>
        <ItemLink ctx={ctx} target={{ type: "project", id: project.id, tab: activeTab }} label={project.name} />
        {canSchedule && (
          <Tooltip content="Edit project details" relationship="label">
            <Button appearance="subtle" size="small" icon={<Edit16Regular />} aria-label="Edit project"
              onClick={() => guardNav(() => { setManagingTeam(false); setSheetForm("project"); })} />
          </Tooltip>
        )}
      </>
    );

    const projectGateIds = new Set(data.gates.filter((g) => g.projectId === project.id).map((g) => g.id));
    const openScope = data.gateCriteria
      .filter((c) => projectGateIds.has(c.gateId) && isWorkplanItemOpen(c))
      .length;
    const tabCounts: ProjectTabCounts = {
      openScope,
      openRaid: view.counts.open,
      raidAlerts: view.counts.alerts,
      spending: view.expenses.length,
      waitingSpend: view.expenses.filter(isAwaiting).length
    };

    const overviewProps: ProjectOverviewProps = {
      ctx: guardedCtx,
      project,
      programme,
      counts: tabCounts,
      onOpenPhase: (pl) => guardNav(() => {
        setSheetOrigin("overview");
        setJourneyFocusKey(pl.phase.id);
        setManagingTeam(false);
        setSheetForm(undefined);
        ctx.open(pl.gate ? { type: "gate", id: pl.gate.id } : { type: "phase", id: pl.phase.id });
      }),
      onSelectTab: selectTab,
      onManageTeam: () => guardNav(() => {
        setSheetOrigin("overview");
        setJourneyFocusKey(undefined);
        setSheetForm(undefined);
        setManagingTeam(true);
      }),
      journeyFocusKey,
      onJourneyFocused: () => setJourneyFocusKey(undefined)
    };
    const defaultSheetNode = overviewCollapsed ? undefined : <ProjectOverviewSidebar {...overviewProps} />;
    if (overviewOpen && !sheetNode) {
      sheetNode = (
        <DetailsSheet
          overlayCrumb={
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={closeSheet}>
              <ArrowLeft16Regular aria-hidden="true" /> {TAB_LABEL[activeTab]}
            </button>
          }
          title="Project overview"
          actions={<ProjectOverviewStatusPill project={project} />}
          onClose={closeSheet}
          recordKey={`project:${project.id}:sheet:overview`}
          ariaLabel="Project overview"
        >
          <div className="gp-details">
            <ProjectOverviewContent {...overviewProps} />
          </div>
        </DetailsSheet>
      );
    }

    const openOverview = () => guardNav(() => {
      if (open.type === "project" && open.inspect) onBackToProject?.();
      setSheetForm(undefined);
      setManagingTeam(false);
      setJourneyFocusKey(undefined);
      setOverviewCollapsed(false);
      setOverviewOpen(!window.matchMedia("(min-width: 1280px)").matches);
    });

    return (
      <>
        <ProjectModal
          title={
            <button type="button" className="gp-pm-title-btn" onClick={openOverview}>
              {project.name}
            </button>
          }
          subtitle={subtitle}
          crumb={crumb}
          actions={actions}
          foot={foot}
          onClose={onClose}
          sheet={sheetNode}
          defaultSheet={defaultSheetNode}
        >
          <ProjectBody
            ctx={guardedCtx}
            project={project}
            programme={programme}
            tab={activeTab}
            item={open.type === "project" ? open.item : undefined}
            counts={tabCounts}
            onTabChange={selectTab}
            overviewOpen={!overviewCollapsed && !sheetNode}
            onToggleOverview={() => guardNav(() => {
              const isWide = window.matchMedia("(min-width: 1280px)").matches;
              if (isWide) {
                if (sheetNode) {
                  if (open.type === "project" && open.inspect) onBackToProject?.();
                  setSheetForm(undefined);
                  setManagingTeam(false);
                  setJourneyFocusKey(undefined);
                  setOverviewCollapsed(false);
                } else {
                  setOverviewCollapsed((v) => !v);
                }
              } else {
                setSheetForm(undefined);
                setManagingTeam(false);
                setJourneyFocusKey(undefined);
                setOverviewOpen(true);
              }
            })}
            onAddPhase={() => guardNav(() => { setSheetOrigin("tab"); setManagingTeam(false); setSheetForm("new-phase"); })}
            onNewWorkplan={(defaultPhaseId) => guardNav(() => { setSheetOrigin("tab"); setManagingTeam(false); setSheetForm({ type: "new-workplan", defaultPhaseId }); })}
            onNewRaid={(criterionId) => guardNav(() => { setSheetOrigin("tab"); setManagingTeam(false); setRaidCriterionId(typeof criterionId === "string" ? criterionId : undefined); setSheetForm("new-raid"); })}
            onNewExpense={() => guardNav(() => { setSheetOrigin("tab"); setManagingTeam(false); setSheetForm("new-expense"); })}
            onNewLine={() => guardNav(() => { setSheetOrigin("tab"); setManagingTeam(false); setSheetForm("new-line"); })}
            onEditExpense={(expense) => guardNav(() => { setSheetOrigin("tab"); setManagingTeam(false); setSheetForm({ type: "edit-expense", expense }); })}
            onEditLine={(edit) => guardNav(() => { setSheetOrigin("tab"); setManagingTeam(false); setSheetForm({ type: "edit-line", expense: edit.expense, line: edit.line }); })}
          />
        </ProjectModal>
        {discardDialog}
      </>
    );
  }

  // 2) Compact centered Dialog for standalone Gallery records (or missing records)
  const exists = activeSub ? recordExists(data, activeSub) : false;
  const place = activeSub ? recordPlace(ctx, activeSub, programmes) : { where: "" };
  const info = activeSub ? detailsTitle(activeSub, data, programmes) : { title: "Not found" };

  return (
    <>
      <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) guardNav(onClose); }}>
        <DialogSurface className="gp-modal is-small" aria-label="Inspector">
          <header className="gp-modal-head">
            <div className="gp-modal-titles">
              <DialogTitle as="h2" className="gp-modal-title">{exists ? info.title : "Not found"}</DialogTitle>
              {place.where && <div className="gp-modal-sub">{place.where}</div>}
            </div>
            <div className="gp-modal-tools">
              {exists && activeSub && <ItemLink ctx={ctx} target={activeSub} label={info.title} />}
              <Tooltip content="Close (Esc)" relationship="label">
                <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close" onClick={() => guardNav(onClose)} />
              </Tooltip>
            </div>
          </header>
          <div className="gp-modal-body">
            {exists && activeSub ? renderInspectorBody(activeSub) : <p className="gp-muted">This record was removed.</p>}
          </div>
          {foot && <footer className="gp-modal-foot">{foot}</footer>}
        </DialogSurface>
      </Dialog>
      {discardDialog}
    </>
  );
}

/** Where a sub-project record lives: its site, gallery, and parent project. */
export function recordPlace(ctx: Ctx, open: InspectorOpen, programmes: Programme[]): { project?: Programme["project"]; where: string } {
  const { data } = ctx;
  const projectId = open.type === "gate" ? data.gates.find((g) => g.id === open.id)?.projectId
    : open.type === "phase" ? data.phases.find((p) => p.id === open.id)?.projectId
    : open.type === "request" ? data.expenses.find((e) => e.id === open.id)?.projectId
    : open.type === "raid" ? data.raidItems.find((r) => r.id === open.id)?.projectId
    : open.type === "workplan" ? (() => {
        const c = data.gateCriteria.find((x) => x.id === open.id);
        return c ? data.gates.find((g) => g.id === c.gateId)?.projectId : undefined;
      })()
    : undefined;
  const project = projectId ? (programmes.find((p) => p.project.id === projectId)?.project ?? data.projects.find((p) => p.id === projectId)) : undefined;
  const galleryId = open.type === "gallery" ? open.id : project?.galleryId;
  const gallery = data.galleries.find((g) => g.id === galleryId);
  const site = data.locations.find((l) => l.id === gallery?.locationId);
  const where = [site?.name, open.type === "gallery" ? undefined : gallery?.name].filter(Boolean).join(" · ");
  return { project, where };
}
