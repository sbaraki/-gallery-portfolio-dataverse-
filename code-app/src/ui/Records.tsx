/** Single docked right-rail Inspector host for Roadmap & Portfolio records:
 *  - Project Sidebar (Overview | Schedule | Spending | Log via top horizontal tabs)
 *    with in-place sub-record drill-in (Gate, Phase, Spending request, RAID item)
 *  - Standalone records (Gate, Phase, Gallery, Spending request, RAID item) at the same fixed width */
import { Button, Dialog, DialogSurface, DialogTitle, Tooltip } from "@fluentui/react-components";
import { ArrowLeft16Regular, ChevronLeft16Regular, ChevronRight16Regular, Dismiss20Regular, Edit16Regular, Folder16Regular, GanttChart16Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import { teamOf } from "../domain/access.ts";
import { isAwaiting, nextReference, projectView, spentOf } from "../domain/project.ts";
import { gateName, indexPortfolio, planProject, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { Expense } from "../domain/types.ts";
import { UndoLink } from "./bits.tsx";
import { shortName } from "./DecisionsStrip.tsx";
import { saveText, type ChartSpotType, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { Details, detailsTitle, findPlan } from "./Details.tsx";
import { ExpenseForm, ExpenseLineForm } from "./forms.tsx";
import { DiscardDialog, hasAnyDrafts, InspectorDrawer } from "./Modal.tsx";
import { ProjectBody, ProjectTabRail } from "./ProjectScreen.tsx";
import { type InspectorOpen, type Open, type ProjectTab } from "./route.ts";
import { DecisionDialogs, RequestDetails, type LineEdit } from "./SpendingTab.tsx";

export type RailRecord = Open;

const TAB_LABEL: Record<ProjectTab, string> = {
  overview: "Overview",
  plan: "Schedule",
  raid: "Log",
  spending: "Spending",
  team: "Overview"
};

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
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today)), [data, ix, today]);

  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const [reqDeciding, setReqDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return" }>();
  const [expEdit, setExpEdit] = useState<Expense>();
  const [lineEdit, setLineEdit] = useState<LineEdit>();
  const [editingProject, setEditingProject] = useState(false);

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
    setDeciding(undefined);
    setReqDeciding(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
    setEditingProject(false);
  }, [open.type, open.id, projTabKey, inspectKey]);

  const canEdit = ctx.can("admin");
  const deciderSuggestions = useMemo(
    () => [...new Set([...ctx.users.map((u) => u.name), ...data.gates.flatMap((g) => (g.forum?.trim() ? [g.forum.trim()] : []))])],
    [ctx.users, data.gates]
  );

  const activeSub: InspectorOpen | undefined = open.type === "project" ? open.inspect : open;
  const recordExists = (rec: Open | InspectorOpen): boolean =>
    rec.type === "project" ? data.projects.some((x) => x.id === rec.id)
      : rec.type === "gate" ? data.gates.some((x) => x.id === rec.id)
      : rec.type === "phase" ? data.phases.some((x) => x.id === rec.id)
      : rec.type === "gallery" ? data.galleries.some((x) => x.id === rec.id)
      : rec.type === "request" ? data.expenses.some((x) => x.id === rec.id)
      : data.raidItems.some((x) => x.id === rec.id);

  const roadmapVisible = ctx.route.view === "roadmap";

  const rawTab: ProjectTab = open.type === "project" ? (open.tab ?? "overview") : "overview";
  const activeTab: "overview" | "plan" | "spending" | "raid" = rawTab === "team" ? "overview" : rawTab;

  // Shared renderer for sub-project records (Gate, Phase, Gallery, Spending request, RAID item)
  const renderInspectorBody = (sub: InspectorOpen) => {
    const place = recordPlace(ctx, sub, programmes);
    const parentProject = place.project;
    const expense = sub.type === "request" ? data.expenses.find((e) => e.id === sub.id) : undefined;
    const reqProjectView = parentProject && (sub.type === "request" || reqDeciding || expEdit)
      ? projectView(data, parentProject, today)
      : undefined;

    return (
      <>
        {sub.type === "request" && expense && reqProjectView ? (
          expEdit ? (
            <ExpenseForm
              expense={expEdit}
              projectId={parentProject!.id}
              today={today}
              users={ctx.users}
              me={ctx.user}
              meId={ctx.me.id}
              inline
              remaining={reqProjectView.budget.remaining - reqProjectView.budget.inApproval}
              refFor={(fy) => nextReference(parentProject!, fy, data.expenses)}
              onCancel={() => setExpEdit(undefined)}
              onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })}
            />
          ) : lineEdit ? (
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
          ) : (
            <RequestDetails ctx={ctx} view={reqProjectView} e={expense}
              onDecide={(kind) => setReqDeciding({ expense, kind })}
              onEdit={() => setExpEdit(expense)}
              onLog={(line) => setLineEdit({ expense, line })} />
          )
        ) : (
          <Details ctx={ctx} data={data} ix={ix} programmes={programmes} selection={sub} today={today} canEdit={canEdit}
            onSelect={(s) => guardNav(() => ctx.open(s))} apply={(l, c) => ctx.apply(l, c, "admin")} refuse={(r) => ctx.toast(r, "warning")}
            onDecide={(plan, programme) => setDeciding({ plan, programme })}
            onOpenProject={(id) => guardNav(() => ctx.open({ type: "project", id }))} />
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
      </>
    );
  };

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

  const foot = saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined;

  // 1) Unified Project Sidebar (with optional in-place sub-record drill-in)
  if (open.type === "project") {
    const project = data.projects.find((p) => p.id === open.id);
    const programme = programmes.find((p) => p.project.id === open.id);
    if (!project || !programme) {
      return <InspectorDrawer size="project" title="Not found" ariaLabel="Inspector" onClose={onClose} recordKey={`project:${open.id}`}>{null}</InspectorDrawer>;
    }
    const view = projectView(data, project, today, programme.end);
    const gallery = data.galleries.find((g) => g.id === project.galleryId);
    const site = data.locations.find((l) => l.id === gallery?.locationId);

    const counts = {
      openRaid: view.counts.open,
      raidAlerts: view.counts.alerts,
      spending: view.expenses.length,
      waitingSpend: view.expenses.filter(isAwaiting).length,
      team: teamOf(data, project.id).length
    };
    const selectTab = (next: ProjectTab) => {
      if (next === activeTab && !open.inspect) return;
      guardNav(() => ctx.open({ type: "project", id: project.id, tab: next }));
    };
    const projectTabs = (
      <ProjectTabRail tab={activeTab} counts={counts} onSelect={selectTab} />
    );

    // 1b) Drilled-in sub-record inside the Project Sidebar (or centered modal for Spending requests)
    if (open.inspect) {
      const sub = open.inspect;
      const subExists = recordExists(sub);
      const info = detailsTitle(sub, data, programmes);
      const { stageFound, stageList, stageIdx, prevStage, nextStage, openStage } = stageMeta(sub);
      const spotTarget: { type: ChartSpotType; id: string } =
        sub.type === "gate" || sub.type === "phase" || sub.type === "gallery"
          ? { type: sub.type, id: sub.id }
          : { type: "project", id: project.id };

      if (sub.type === "request" || sub.type === "raid") {
        const closeModal = () => guardNav(() => onBackToProject ? onBackToProject() : onClose());
        return (
          <>
            <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) closeModal(); }}>
              <DialogSurface className="gp-modal is-medium" aria-label="Inspector">
                <header className="gp-modal-head">
                  <div className="gp-modal-titles">
                    <div className="gp-modal-sub">{project.name} · {sub.type === "request" ? "Spending" : "Log"}</div>
                    <DialogTitle as="h2" className="gp-modal-title">{subExists ? info.title : "Not found"}</DialogTitle>
                  </div>
                  <div className="gp-modal-tools">
                    <Tooltip content="Close (Esc)" relationship="label">
                      <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close" onClick={closeModal} />
                    </Tooltip>
                  </div>
                </header>
                <div className="gp-modal-body">
                  {subExists ? renderInspectorBody(sub) : <p className="gp-muted">This record isn't in the portfolio any more.</p>}
                </div>
                {foot && <footer className="gp-modal-foot">{foot}</footer>}
              </DialogSurface>
            </Dialog>
            {discardDialog}
          </>
        );
      }

      const crumb = (
        <>
          <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(() => onBackToProject?.())}>
            <ArrowLeft16Regular aria-hidden="true" /> {TAB_LABEL[activeTab]}
          </button>
          <span className="gp-crumb-sep" aria-hidden="true">·</span>
          <span>{project.name}</span>
          <span className="gp-crumb-sep" aria-hidden="true">›</span>
          <span>{stageFound ? `Phase ${stageIdx + 1}/${stageList.length}` : info.kindLabel ?? "Item"}</span>
        </>
      );

      const actions = (
        <>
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
          {!roadmapVisible && (
            <Tooltip content="Locate on roadmap" relationship="label">
              <Button appearance="subtle" size="small" icon={<GanttChart16Regular />} aria-label="Locate on roadmap"
                onClick={() => ctx.showOnRoadmap(spotTarget)} />
            </Tooltip>
          )}
        </>
      );

      return (
        <InspectorDrawer
          size="project"
          ariaLabel="Inspector"
          title={subExists ? info.title : "Not found"}
          subtitle={subExists ? info.subtitle : undefined}
          crumb={crumb}
          className="is-project is-drilled"
          accent={site?.color}
          onClose={() => guardNav(onClose)}
          onEscape={onBackToProject ? () => guardNav(onBackToProject) : undefined}
          recordKey={`project:${project.id}:inspect:${sub.type}:${sub.id}`}
          actions={actions}
          foot={foot}
        >
          {subExists ? (
            <div className="gp-drilled-wrap">
              {renderInspectorBody(sub)}
            </div>
          ) : (
            <p className="gp-muted">This record isn't in the portfolio any more.</p>
          )}
          {discardDialog}
        </InspectorDrawer>
      );
    }

    // 1a) Project top-level tabs inside the Project Sidebar
    const galLabel = gallery ? shortName(gallery.name) : undefined;
    const crumb = (
      <>
        {fromMyWork && onReturnMyWork ? (
          <>
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(onReturnMyWork)}>
              <ArrowLeft16Regular aria-hidden="true" /> My Work
            </button>
            {galLabel && <span className="gp-crumb-sep" aria-hidden="true">·</span>}
          </>
        ) : (
          <>
            {site?.color && <span className="gp-dot" style={{ background: site.color }} aria-hidden="true" />}
            {site && <span>{site.name}</span>}
            {site && galLabel && <span className="gp-crumb-sep" aria-hidden="true">›</span>}
          </>
        )}
        {gallery && galLabel && (
          <button type="button" className="gp-crumb-btn" onClick={() => guardNav(() => ctx.open({ type: "gallery", id: gallery.id }))}>
            {galLabel}
          </button>
        )}
      </>
    );

    const actions = (
      <>
        {!roadmapVisible && (
          <Tooltip content="Locate on roadmap" relationship="label">
            <Button appearance="subtle" size="small" icon={<GanttChart16Regular />} aria-label="Locate on roadmap"
              onClick={() => ctx.showOnRoadmap({ type: "project", id: project.id })} />
          </Tooltip>
        )}
        {project.libraryUrl && (
          <Tooltip content="Open SharePoint files" relationship="label">
            <Button as="a" appearance="subtle" size="small" href={project.libraryUrl} target="_blank" rel="noopener noreferrer"
              icon={<Folder16Regular />} aria-label="Open SharePoint files" />
          </Tooltip>
        )}
        {canEdit && (
          <Tooltip content="Edit project details" relationship="label">
            <Button appearance="subtle" size="small" icon={<Edit16Regular />} aria-label="Edit project"
              onClick={() => setEditingProject(true)} />
          </Tooltip>
        )}
      </>
    );

    return (
      <InspectorDrawer
        size="project"
        ariaLabel="Inspector"
        title={project.name}
        crumb={crumb}
        tabs={projectTabs}
        className="is-project"
        accent={site?.color}
        onClose={() => guardNav(onClose)}
        recordKey={`project:${project.id}:${activeTab}`}
        actions={actions}
        foot={foot}
      >
        <ProjectBody
          ctx={ctx}
          project={project}
          programme={programme}
          tab={activeTab}
          item={open.item}
          editingProject={editingProject}
          onCloseEdit={() => setEditingProject(false)}
          onDeleted={() => { setEditingProject(false); onClose(); }}
          onTabChange={selectTab}
          onDecide={(plan, prog) => setDeciding({ plan, programme: prog })}
        />
        {deciding && (
          <DecisionDialog
            plan={deciding.plan}
            programme={deciding.programme}
            today={today}
            defaultBy={deciding.plan.gate?.forum ?? ctx.user ?? "Exhibitions committee"}
            suggestions={deciderSuggestions}
            onCancel={() => setDeciding(undefined)}
            onSubmit={(out) => {
              const g = deciding.plan.gate!;
              out.creates.forEach((c) => { c.record.id = tempId("gd"); });
              ctx.apply(`${gateName(g)} decision recorded`, out, "admin", { undoHint: "removes the recorded decision" });
              setDeciding(undefined);
            }}
          />
        )}
        {discardDialog}
      </InspectorDrawer>
    );
  }

  // 2) Compact standalone Inspector rail (Gate, Phase, Gallery, Spending request, RAID item)
  if (!activeSub || !recordExists(activeSub)) {
    return <InspectorDrawer size="compact" title="Not found" ariaLabel="Inspector" onClose={onClose} recordKey={`${open.type}:${open.id}`}>{null}</InspectorDrawer>;
  }

  const place = recordPlace(ctx, activeSub, programmes);
  const project = place.project;
  const info = detailsTitle(activeSub, data, programmes);
  const { stageFound, stageList, stageIdx, prevStage, nextStage, openStage } = stageMeta(activeSub);

  const crumb = (
    <>
      {fromMyWork && onReturnMyWork && (
        <>
          <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(onReturnMyWork)}>
            <ArrowLeft16Regular aria-hidden="true" /> My Work
          </button>
          <span className="gp-crumb-sep" aria-hidden="true">·</span>
        </>
      )}
      {project ? (
        <>
          <button type="button" className="gp-crumb-btn" onClick={() => guardNav(() => ctx.open({ type: "project", id: project.id }))}>
            {project.name}
          </button>
          <span className="gp-crumb-sep" aria-hidden="true">›</span>
          {activeSub.type === "raid" ? (
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(() => ctx.open({ type: "project", id: project.id, tab: "raid" }))}>
              Log
            </button>
          ) : activeSub.type === "request" ? (
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(() => ctx.open({ type: "project", id: project.id, tab: "spending" }))}>
              Spending
            </button>
          ) : (
            <span>
              {stageFound
                ? `Phase ${stageIdx + 1}/${stageList.length}`
                : info.kindLabel ?? "Item"}
            </span>
          )}
        </>
      ) : (
        <span>{place.where || "Gallery"}</span>
      )}
    </>
  );

  const spotTarget: { type: ChartSpotType; id: string } | undefined =
    activeSub.type === "gate" || activeSub.type === "phase" || activeSub.type === "gallery"
      ? { type: activeSub.type, id: activeSub.id }
      : project ? { type: "project", id: project.id } : undefined;

  const actions = (
    <>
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
      {!roadmapVisible && spotTarget && (
        <Tooltip content="Locate on roadmap" relationship="label">
          <Button appearance="subtle" size="small" icon={<GanttChart16Regular />} aria-label="Locate on roadmap"
            onClick={() => ctx.showOnRoadmap(spotTarget)} />
        </Tooltip>
      )}
    </>
  );

  if (activeSub.type === "request" || activeSub.type === "raid") {
    return (
      <>
        <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) guardNav(onClose); }}>
          <DialogSurface className="gp-modal is-medium" aria-label="Inspector">
            <header className="gp-modal-head">
              <div className="gp-modal-titles">
                <div className="gp-modal-sub">{crumb}</div>
                <DialogTitle as="h2" className="gp-modal-title">{info.title}</DialogTitle>
              </div>
              <div className="gp-modal-tools">
                {actions}
                <Tooltip content="Close (Esc)" relationship="label">
                  <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close" onClick={() => guardNav(onClose)} />
                </Tooltip>
              </div>
            </header>
            <div className="gp-modal-body">
              {renderInspectorBody(activeSub)}
            </div>
            {foot && <footer className="gp-modal-foot">{foot}</footer>}
          </DialogSurface>
        </Dialog>
        {discardDialog}
      </>
    );
  }

  return (
    <InspectorDrawer
      size="compact"
      ariaLabel="Inspector"
      title={info.title}
      subtitle={info.subtitle ?? (activeSub.type === "gallery" ? place.where : undefined)}
      crumb={crumb}
      onClose={() => guardNav(onClose)}
      recordKey={`${activeSub.type}:${activeSub.id}`}
      actions={actions}
      foot={foot}
    >
      {renderInspectorBody(activeSub)}
      {discardDialog}
    </InspectorDrawer>
  );
}

/** Where a sub-project record lives: its site, gallery, and parent project. */
function recordPlace(ctx: Ctx, open: InspectorOpen, programmes: Programme[]): { project?: Programme["project"]; where: string } {
  const { data } = ctx;
  const projectId = open.type === "gate" ? data.gates.find((g) => g.id === open.id)?.projectId
    : open.type === "phase" ? data.phases.find((p) => p.id === open.id)?.projectId
    : open.type === "request" ? data.expenses.find((e) => e.id === open.id)?.projectId
    : open.type === "raid" ? data.raidItems.find((r) => r.id === open.id)?.projectId
    : undefined;
  const project = projectId ? (programmes.find((p) => p.project.id === projectId)?.project ?? data.projects.find((p) => p.id === projectId)) : undefined;
  const galleryId = open.type === "gallery" ? open.id : project?.galleryId;
  const gallery = data.galleries.find((g) => g.id === galleryId);
  const site = data.locations.find((l) => l.id === gallery?.locationId);
  const where = [site?.name, open.type === "gallery" ? undefined : gallery?.name].filter(Boolean).join(" · ");
  return { project, where };
}
