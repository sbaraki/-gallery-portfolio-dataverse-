/** The record modal's host: whichever record the route opens (a project, gate, phase or gallery), centred over the
 *  roadmap or the portfolio. One modal for all four, so moving from a gate to its project (or back) changes what it
 *  shows instead of closing one window and opening another. Rules for each record live in its own view:
 *  ProjectScreen.tsx (the project and its tabs), GatePanel.tsx, Details.tsx (phase, gallery). */
import { Button, Tooltip } from "@fluentui/react-components";
import { GanttChart20Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { tempId } from "../data/store.ts";
import { PROJECT_TYPE_LABEL, ProjectType } from "../domain/choices.ts";
import { gateName, indexPortfolio, planProject, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { UndoLink } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { Details, detailsTitle } from "./Details.tsx";
import { RecordModal, type ModalSize } from "./Modal.tsx";
import { ProjectBody } from "./ProjectScreen.tsx";
import type { Open } from "./route.ts";
import { SaveTemplateDialog } from "./setupForms.tsx";

const SIZE: Record<Open["type"], ModalSize> = { project: "full", gate: "large", phase: "medium", gallery: "medium" };

export const sameRecord = (a?: Open, b?: Open) => !!a && !!b && a.type === b.type && a.id === b.id;

/** Records opened one from another (a gate from its project, the project from its gallery) remember the way back.
 *  Going back, by the Back button or the browser's, pops the trail; closing the modal clears it. */
export function useRecordTrail(open: Open | undefined): Open[] {
  const [trail, setTrail] = useState<Open[]>([]);
  const prev = useRef<Open | undefined>(undefined);
  useEffect(() => {
    const was = prev.current;
    prev.current = open;
    if (!open) { setTrail([]); return; }
    if (!was || sameRecord(was, open)) return;
    setTrail((t) => (sameRecord(t[t.length - 1], open) ? t.slice(0, -1) : [...t, was]));
  }, [open]);
  return trail;
}

export function OpenRecord({ ctx, open, trail }: { ctx: Ctx; open: Open; trail: Open[] }) {
  const { data, today } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today)), [data, ix, today]);
  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const [savingTemplate, setSavingTemplate] = useState<string>();
  const canEdit = ctx.can("admin");
  const back = trail[trail.length - 1];
  const close = () => ctx.open(undefined);

  // A link to something that has since been deleted (or never existed) says so plainly.
  const exists = open.type === "project" ? data.projects.some((x) => x.id === open.id) : open.type === "gate" ? data.gates.some((x) => x.id === open.id)
    : open.type === "phase" ? data.phases.some((x) => x.id === open.id) : data.galleries.some((x) => x.id === open.id);
  if (!exists) {
    return <RecordModal size="medium" title="Not found" onClose={close} recordKey={`${open.type}:${open.id}`}><p className="gp-muted">It may have been deleted.</p></RecordModal>;
  }
  const place = recordPlace(ctx, open, programmes);
  const project = place.project;
  const kicker = (
    <>
      {place.label && <span>{place.label}</span>}
      {open.type !== "project" && project && (
        <span className="gp-nowrap">
          <span aria-hidden="true" className="gp-crumb-sep">›</span>
          <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "project", id: project.id })}>{project.name}</button>
        </span>
      )}
    </>
  );
  const title = open.type === "project" ? (project?.name ?? "Project") : detailsTitle(open, data, programmes).title;

  return (
    <RecordModal size={SIZE[open.type]} kicker={kicker} title={title} onClose={close} recordKey={`${open.type}:${open.id}`}
      onBack={back ? () => ctx.open(back) : undefined} backLabel={back ? recordName(ctx, back, programmes) : undefined}
      actions={(
        <Tooltip content="Show on roadmap" relationship="label">
          <Button appearance="subtle" icon={<GanttChart20Regular />} onClick={() => ctx.showOnRoadmap({ type: open.type, id: open.id })}>
            <span className="gp-hide-narrow">Show on roadmap</span>
          </Button>
        </Tooltip>
      )}
      foot={saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined}>
      {open.type === "project" ? (
        <ProjectBody key={open.id} ctx={ctx} id={open.id} tab={open.tab ?? "overview"} item={open.item} />
      ) : (
        <Details ctx={ctx} data={data} ix={ix} programmes={programmes} selection={{ type: open.type, id: open.id }} today={today} canEdit={canEdit}
          onSelect={(s) => ctx.open(s)} apply={(l, c) => ctx.apply(l, c, "admin")} refuse={(r) => ctx.toast(r, "warning")}
          onDecide={(plan, programme) => setDeciding({ plan, programme })}
          onOpenProject={(id) => ctx.open({ type: "project", id })}
          onSaveTemplate={(id) => setSavingTemplate(id)} />
      )}
      {savingTemplate && data.projects.some((p) => p.id === savingTemplate) && (
        <SaveTemplateDialog ctx={ctx} project={data.projects.find((p) => p.id === savingTemplate)!} onCancel={() => setSavingTemplate(undefined)} />
      )}
      {deciding && (
        <DecisionDialog plan={deciding.plan} programme={deciding.programme} today={today} defaultBy={deciding.plan.gate?.forum ?? ctx.user ?? "Exhibitions committee"}
          onCancel={() => setDeciding(undefined)}
          onSubmit={(out) => {
            const g = deciding.plan.gate!;
            out.creates.forEach((c) => { c.record.id = tempId("gd"); });
            ctx.apply(`${gateName(g)} decision recorded`, out, "admin");
            setDeciding(undefined);
          }} />
      )}
    </RecordModal>
  );
}

/** Where a record lives, for the line above its name: "Exhibition · East Wing · Gallery E3-08" for a project; the
 *  site and gallery (and then a link to the project) for a gate or phase; the site for a gallery. */
function recordPlace(ctx: Ctx, open: Open, programmes: Programme[]) {
  const { data } = ctx;
  const projectId = open.type === "project" ? open.id
    : open.type === "gate" ? data.gates.find((g) => g.id === open.id)?.projectId
      : open.type === "phase" ? data.phases.find((p) => p.id === open.id)?.projectId : undefined;
  const project = projectId ? (programmes.find((p) => p.project.id === projectId)?.project ?? data.projects.find((p) => p.id === projectId)) : undefined;
  const galleryId = open.type === "gallery" ? open.id : project?.galleryId;
  const gallery = data.galleries.find((g) => g.id === galleryId);
  const site = data.locations.find((l) => l.id === gallery?.locationId);
  const where = [site?.name, open.type === "gallery" ? undefined : gallery?.name].filter(Boolean).join(" · ");
  const label = open.type === "project" ? [PROJECT_TYPE_LABEL[project?.type ?? ProjectType.Traveller] ?? "Project", where].filter(Boolean).join(" · ")
    : open.type === "gallery" ? ["Gallery", where].filter(Boolean).join(" · ")
      : open.type === "phase" ? ["Phase", where].filter(Boolean).join(" · ")
        : ["Gate", where].filter(Boolean).join(" · ");
  return { project, label };
}

function recordName(ctx: Ctx, o: Open, programmes: Programme[]): string {
  if (o.type === "project") return ctx.data.projects.find((p) => p.id === o.id)?.name ?? "the project";
  return detailsTitle({ type: o.type, id: o.id }, ctx.data, programmes).title;
}
