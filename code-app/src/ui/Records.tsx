/** Single docked right-rail Inspector host for Roadmap & Portfolio records:
 *  - Unified Stage (Phase + closing Gate) with header ‹ › stage stepper
 *  - Project Inspector (Overview | RAID | Spending — keeps all Roadmap links inside the Roadmap)
 *  - Gallery, Spending request, and RAID item
 *  Zero cascading stacks; optional `← My Work` return link when opened from the shared My Work rail. */
import { Button, Tab, TabList, Tooltip } from "@fluentui/react-components";
import { ArrowLeft16Regular, ArrowMaximize16Regular, ChevronLeft16Regular, ChevronRight16Regular, Folder16Regular, GanttChart16Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import { isOpenRaid, nextReference, projectView, spentOf } from "../domain/project.ts";
import { gateName, indexPortfolio, planProject, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { Expense } from "../domain/types.ts";
import { UndoLink } from "./bits.tsx";
import { saveText, type ChartSpotType, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { Details, detailsTitle, findPlan, ProjectInspector, type ProjectRailTab } from "./Details.tsx";
import { ExpenseForm, ExpenseLineForm } from "./forms.tsx";
import { DiscardDialog, hasAnyDrafts, InspectorDrawer } from "./Modal.tsx";
import { type InspectorOpen, type ProjectTab } from "./route.ts";
import { DecisionDialogs, RequestDetails, type LineEdit } from "./SpendingTab.tsx";

export type RailRecord = InspectorOpen | { type: "project"; id: string; tab?: ProjectTab };

export function OpenRecord({ ctx, open, onClose, fromMyWork, onReturnMyWork }: {
  ctx: Ctx;
  open: RailRecord;
  onClose(): void;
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

  const initialProjTab: ProjectRailTab = open.type === "project" && (open.tab === "raid" || open.tab === "spending") ? open.tab : "overview";
  const [projTab, setProjTab] = useState<ProjectRailTab>(initialProjTab);
  const [leaving, setLeaving] = useState<() => void>();
  const guardNav = (go: () => void) => {
    if (hasAnyDrafts()) setLeaving(() => go);
    else go();
  };
  const discardDialog = leaving ? (
    <DiscardDialog onDiscard={() => { const go = leaving; setLeaving(undefined); go(); }} onKeep={() => setLeaving(undefined)} />
  ) : null;
  useEffect(() => {
    setDeciding(undefined);
    setReqDeciding(undefined);
    setExpEdit(undefined);
    setLineEdit(undefined);
    if (open.type === "project") {
      setProjTab(open.tab === "raid" || open.tab === "spending" ? open.tab : "overview");
    }
  }, [open.type, open.id, open.type === "project" ? open.tab : undefined]);

  const canEdit = ctx.can("admin");
  const deciderSuggestions = useMemo(
    () => [...new Set([...ctx.users.map((u) => u.name), ...data.gates.flatMap((g) => (g.forum?.trim() ? [g.forum.trim()] : []))])],
    [ctx.users, data.gates]
  );

  const exists = open.type === "project" ? data.projects.some((x) => x.id === open.id)
    : open.type === "gate" ? data.gates.some((x) => x.id === open.id)
    : open.type === "phase" ? data.phases.some((x) => x.id === open.id)
    : open.type === "gallery" ? data.galleries.some((x) => x.id === open.id)
    : open.type === "request" ? data.expenses.some((x) => x.id === open.id)
    : data.raidItems.some((x) => x.id === open.id);

  if (!exists) {
    return <InspectorDrawer title="Not found" onClose={onClose} recordKey={`${open.type}:${open.id}`}>{null}</InspectorDrawer>;
  }

  const roadmapVisible = ctx.route.view === "roadmap";

  // 1) Project Inspector (stays on Roadmap; admins still have full-page ProjectWorkspace on Portfolio)
  if (open.type === "project") {
    const project = data.projects.find((p) => p.id === open.id)!;
    const gallery = data.galleries.find((g) => g.id === project.galleryId);
    const site = data.locations.find((l) => l.id === gallery?.locationId);
    const openRaidCount = data.raidItems.filter((r) => r.projectId === project.id && isOpenRaid(r)).length;
    const spendCount = data.expenses.filter((e) => e.projectId === project.id).length;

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
        <span className="gp-rail-kind">
          {site?.color && <span className="gp-dot" style={{ background: site.color }} aria-hidden="true" />}
          Project
        </span>
        {(site || gallery) && <span className="gp-crumb-sep" aria-hidden="true">·</span>}
        {site && <span>{site.name}</span>}
        {site && gallery && <span className="gp-crumb-sep" aria-hidden="true">›</span>}
        {gallery && (
          <button type="button" className="gp-crumb-btn" onClick={() => ctx.open({ type: "gallery", id: gallery.id })}>
            {gallery.name}
          </button>
        )}
      </>
    );

    const tabs = (
      <TabList size="small" selectedValue={projTab} onTabSelect={(_, d) => {
        const next = d.value as ProjectRailTab;
        if (next === projTab) return;
        guardNav(() => setProjTab(next));
      }}>
        <Tab value="overview">Overview</Tab>
        <Tab value="raid">Project log{openRaidCount > 0 ? ` (${openRaidCount})` : ""}</Tab>
        <Tab value="spending">Spending{spendCount > 0 ? ` (${spendCount})` : ""}</Tab>
      </TabList>
    );

    return (
      <InspectorDrawer
        title={project.name}
        crumb={crumb}
        tabs={tabs}
        className="is-project"
        accent={site?.color}
        onClose={onClose}
        recordKey={`project:${project.id}`}
        actions={
          <>
            <Tooltip content="Open full workspace" relationship="label">
              <Button appearance="subtle" size="small" icon={<ArrowMaximize16Regular />} aria-label="Open full workspace"
                onClick={() => guardNav(() => ctx.open({ type: "project", id: project.id, tab: projTab, full: true }))} />
            </Tooltip>
            {project.libraryUrl && (
              <Tooltip content="Open SharePoint files" relationship="label">
                <Button as="a" appearance="subtle" size="small" href={project.libraryUrl} target="_blank" rel="noopener noreferrer"
                  icon={<Folder16Regular />} aria-label="Open SharePoint files" />
              </Tooltip>
            )}
            {!roadmapVisible && (
              <Tooltip content="Locate on roadmap" relationship="label">
                <Button appearance="subtle" size="small" icon={<GanttChart16Regular />} aria-label="Locate on roadmap"
                  onClick={() => ctx.showOnRoadmap({ type: "project", id: project.id })} />
              </Tooltip>
            )}
          </>
        }
        foot={saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined}
      >
        <ProjectInspector
          ctx={ctx}
          programmes={programmes}
          projectId={project.id}
          tab={projTab}
          onSelect={(s) => ctx.open(s)}
          onClose={onClose}
        />
        {discardDialog}
      </InspectorDrawer>
    );
  }

  // 2) Sub-project records (Unified Stage, standalone Phase, Gallery, Spending request, RAID item)
  const place = recordPlace(ctx, open, programmes);
  const project = place.project;
  const info = detailsTitle(open, data, programmes);

  // Stage stepper for phases/gates within the same project
  const stageFound = open.type === "gate"
    ? findPlan(programmes, (pl) => pl.gate?.id === open.id)
    : open.type === "phase"
      ? findPlan(programmes, (pl) => pl.phase.id === open.id)
      : undefined;
  const stageList = stageFound?.programme.phases ?? [];
  const stageIdx = stageFound ? stageFound.plan.index : -1;
  const prevStage = stageIdx > 0 ? stageList[stageIdx - 1] : undefined;
  const nextStage = stageIdx >= 0 && stageIdx < stageList.length - 1 ? stageList[stageIdx + 1] : undefined;
  const openStage = (pl: PhasePlan) => guardNav(() => ctx.open(pl.gate ? { type: "gate", id: pl.gate.id } : { type: "phase", id: pl.phase.id }));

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
          {open.type === "raid" ? (
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(() => ctx.open({ type: "project", id: project.id, tab: "raid" }))}>
              Project log
            </button>
          ) : open.type === "request" ? (
            <button type="button" className="gp-crumb-btn gp-crumb-back" onClick={() => guardNav(() => ctx.open({ type: "project", id: project.id, tab: "spending" }))}>
              Spending
            </button>
          ) : (
            <span>
              {stageFound
                ? `Stage ${stageIdx + 1}/${stageList.length}`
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
    open.type === "gate" || open.type === "phase" || open.type === "gallery"
      ? { type: open.type, id: open.id }
      : project ? { type: "project", id: project.id } : undefined;

  const expense = open.type === "request" ? data.expenses.find((e) => e.id === open.id) : undefined;
  const reqProjectView = project && (open.type === "request" || reqDeciding || expEdit)
    ? projectView(data, project, today)
    : undefined;

  const actions = (
    <>
      {stageFound && stageList.length > 1 && (
        <div className="gp-stage-stepper" role="group" aria-label="Switch stage">
          <Tooltip content={prevStage ? `Previous: ${prevStage.phase.name}` : "First stage"} relationship="label">
            <Button appearance="subtle" size="small" icon={<ChevronLeft16Regular />} disabled={!prevStage}
              aria-label="Previous stage" onClick={() => prevStage && openStage(prevStage)} />
          </Tooltip>
          <Tooltip content={nextStage ? `Next: ${nextStage.phase.name}` : "Last stage"} relationship="label">
            <Button appearance="subtle" size="small" icon={<ChevronRight16Regular />} disabled={!nextStage}
              aria-label="Next stage" onClick={() => nextStage && openStage(nextStage)} />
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

  return (
    <InspectorDrawer
      title={info.title}
      subtitle={info.subtitle ?? (open.type === "gallery" ? place.where : undefined)}
      crumb={crumb}
      onClose={onClose}
      recordKey={`${open.type}:${open.id}`}
      actions={actions}
      foot={saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined}
    >
      {open.type === "request" && expense && reqProjectView ? (
        expEdit ? (
          <ExpenseForm
            expense={expEdit}
            projectId={project!.id}
            today={today}
            users={ctx.users}
            me={ctx.user}
            meId={ctx.me.id}
            inline
            remaining={reqProjectView.budget.remaining - reqProjectView.budget.inApproval}
            refFor={(fy) => nextReference(project!, fy, data.expenses)}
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
