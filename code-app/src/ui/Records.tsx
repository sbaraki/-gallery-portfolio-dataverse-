/** The record inspector's host: whichever record the route opens (a gate, phase, gallery or spending record), in
 *  the right-side drawer over the roadmap or the portfolio — a project opens as its own full-page workspace.
 *  One host for every record, so moving from a gate to its phase (or a gallery to its project) changes what it
 *  shows instead of closing one window and opening another. Rules for each record live in its own view:
 *  ProjectScreen.tsx (the project and its tabs), GatePanel.tsx, Details.tsx (phase, gallery). */
import { Button, Tooltip } from "@fluentui/react-components";
import { ChevronLeft16Regular, ChevronRight16Regular, GanttChart20Regular } from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { tempId } from "../data/store.ts";
import { PROJECT_TYPE_LABEL, ProjectType } from "../domain/choices.ts";
import { decisionsDue, gateName, indexPortfolio, planProject, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { UndoLink } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { DecisionDialog } from "./DecisionDialog.tsx";
import { Details, detailsTitle } from "./Details.tsx";
import { InspectorDrawer } from "./Modal.tsx";
import { ProjectInspector } from "./ProjectInspector.tsx";
import type { Open } from "./route.ts";
import { SaveTemplateDialog } from "./setupForms.tsx";

const SIZE: Record<Exclude<Open["type"], "project" | "project-peek">, "medium" | "large"> = { gate: "large", phase: "medium", gallery: "medium" };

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
    // Stepping from one gate or project-peek to another replaces the current item rather than polluting the back stack.
    if ((was.type === "gate" && open.type === "gate") || (was.type === "project-peek" && open.type === "project-peek")) return;
    setTrail((t) => (sameRecord(t[t.length - 1], open) ? t.slice(0, -1) : [...t, was]));
  }, [open]);
  return trail;
}

export function OpenRecord({ ctx, open, trail }: { ctx: Ctx; open: Open; trail: Open[] }) {
  const { data, today } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today)), [data, ix, today]);
  const agenda = useMemo(() => decisionsDue(programmes), [programmes]);
  const agendaIdx = open.type === "gate" ? agenda.findIndex((x) => x.plan.gate?.id === open.id) : -1;
  const prevGate = agendaIdx > 0 ? agenda[agendaIdx - 1] : undefined;
  const nextGate = agendaIdx >= 0 && agendaIdx < agenda.length - 1 ? agenda[agendaIdx + 1] : undefined;
  const [deciding, setDeciding] = useState<{ plan: PhasePlan; programme: Programme }>();
  const [savingTemplate, setSavingTemplate] = useState<string>();
  // A dialog belongs to the record it was opened on: Back (or a link) to another record closes it.
  useEffect(() => { setDeciding(undefined); setSavingTemplate(undefined); }, [open.type, open.id]);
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
  const close = () => ctx.open(undefined);
  // The datalist's suggestions: the directory's people and the forums gates already name, so a typo can't
  // land in the permanent trail while committees (free text) stay possible.
  const deciderSuggestions = useMemo(
    () => [...new Set([...ctx.users.map((u) => u.name), ...data.gates.flatMap((g) => (g.forum?.trim() ? [g.forum.trim()] : []))])],
    [ctx.users, data.gates]
  );

  if (open.type === "project") return null;
  if (open.type === "project-peek") return <ProjectInspector ctx={ctx} id={open.id} focus={open.focus} back={back} onClose={close} />;

  // A link to something that has since been deleted (or never existed) says so plainly.
  const exists = open.type === "gate" ? data.gates.some((x) => x.id === open.id)
    : open.type === "phase" ? data.phases.some((x) => x.id === open.id) : data.galleries.some((x) => x.id === open.id);
  if (!exists) {
    return <InspectorDrawer size="medium" title="Not found" onClose={close} recordKey={`${open.type}:${open.id}`}>{null}</InspectorDrawer>;
  }
  const place = recordPlace(ctx, open, programmes);
  const project = place.project;
  const kicker = (
    <>
      {place.label && <span>{place.label}</span>}
      {project && (
        <span className="gp-nowrap">
          <span aria-hidden="true" className="gp-crumb-sep">›</span>
          <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "project", id: project.id })}>{project.name}</button>
        </span>
      )}
    </>
  );
  const title = detailsTitle(open, data, programmes).title;

  return (
    <InspectorDrawer size={SIZE[open.type]} kicker={kicker} title={title} onClose={close} recordKey={`${open.type}:${open.id}`}
      onBack={back ? () => ctx.open(back) : undefined}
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
          <Tooltip content="Show on roadmap" relationship="label">
            <Button appearance="subtle" icon={<GanttChart20Regular />} onClick={() => ctx.showOnRoadmap({ type: open.type, id: open.id })} />
          </Tooltip>
        </>
      )}
      foot={saveText(ctx.save) || ctx.canUndo ? <><span>{saveText(ctx.save)}</span><UndoLink ctx={ctx} /></> : undefined}>
      <Details ctx={ctx} data={data} ix={ix} programmes={programmes} selection={{ type: open.type, id: open.id }} today={today} canEdit={canEdit}
        onSelect={(s) => ctx.open(s)} apply={(l, c) => ctx.apply(l, c, "admin")} refuse={(r) => ctx.toast(r, "warning")}
        onDecide={(plan, programme) => setDeciding({ plan, programme })}
        onOpenProject={(id) => ctx.open({ type: "project", id })}
        onSaveTemplate={(id) => setSavingTemplate(id)}
        nextDueGate={open.type === "gate" ? (() => {
          const next = nextGate ?? agenda.find((x) => x.plan.gate && x.plan.gate.id !== open.id);
          return next?.plan.gate ? { id: next.plan.gate.id, label: next.project.name } : undefined;
        })() : undefined} />
      {savingTemplate && data.projects.some((p) => p.id === savingTemplate) && (
        <SaveTemplateDialog ctx={ctx} project={data.projects.find((p) => p.id === savingTemplate)!} onCancel={() => setSavingTemplate(undefined)} />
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
    </InspectorDrawer>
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
