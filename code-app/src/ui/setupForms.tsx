/** Setup dialogs: new project (optionally from a plan template), project details, phases, gates, sites and galleries.
 *  The rules (domain/setup.ts, domain/stageGate.ts) decide; these dialogs show their refusals and warnings live. */
import { suggestCode, cleanCode } from "../domain/project.ts";
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar,
  MessageBarBody, Option, OptionGroup, Textarea
} from "@fluentui/react-components";
import { useMemo, useRef, useState } from "react";
import { DEFAULT_SITE_COLOUR } from "../domain/brand.ts";
import { tempId } from "../data/store.ts";
import {
  PHASE_ORDER, PHASE_TYPE_LABEL, PhaseType, PROJECT_TYPE_LABEL, PROJECT_TYPE_ORDER, ProjectType, RecordStatus
} from "../domain/choices.ts";
import {
  addPhase, archiveProject, createProject, durationEnd, nextPhaseStart, renamePhase, restoreProject, saveGallery, saveGateDetails, saveLocation, saveProjectDetails, parseLibraryUrl, subPhaseOf
} from "../domain/setup.ts";
import { isFinished } from "../domain/list.ts";
import { buildNonWorkingSet, fmtRange, isISODay } from "../domain/dates.ts";
import { readTemplate, renameTemplate, saveTemplate, templateFromProject, templateRows } from "../domain/templates.ts";
import { gateName, indexPortfolio, isGateOpen, reschedulePhase, setGateDate, setPhaseStatus, type Changes, type Outcome, type PhasePlan } from "../domain/stageGate.ts";
import type { Gallery, Gate, Location, PlanTemplate, Portfolio, Project } from "../domain/types.ts";
import { gateTitle, useReturnFocus } from "./bits.tsx";
import { DiscardDialog, FormModal, SaveRefusedNote, useFormSave } from "./Modal.tsx";
import type { Ctx } from "./ctx.ts";
import { Choice } from "./forms.tsx";

/** Combine several outcomes into one change (one save, one undo step); the first refusal wins. */
export function combine(...outs: Outcome[]): Outcome {
  const bad = outs.find((o) => !o.ok);
  if (bad) return bad;
  const ok = outs as Changes[];
  return {
    ok: true,
    patches: ok.flatMap((o) => o.patches),
    creates: ok.flatMap((o) => o.creates),
    removes: ok.flatMap((o) => o.removes ?? []),
    summary: ok.flatMap((o) => o.summary)
  };
}

const num = (s: string): number | undefined => {
  const t = s.replace(/[$,\s]/g, "");
  return t === "" ? undefined : Number(t);
};

/** A form's refusal and warnings. Quiet while its save is in flight: the store applies the change at once, so the
 *  form's rules, worked out again, would otherwise object to the record just added ("already has a phase called…"). */
function Problems({ reason, warnings, show = true, busy = false }: { reason?: string; warnings?: string[]; show?: boolean; busy?: boolean }) {
  if (busy) return null;
  return (
    <>
      {reason && show && <MessageBar intent="warning"><MessageBarBody>{reason}</MessageBarBody></MessageBar>}
      {!!warnings?.length && (
        <MessageBar intent="info" layout="multiline"><MessageBarBody>{warnings.map((w) => <div key={w}>{w}</div>)}</MessageBarBody></MessageBar>
      )}
    </>
  );
}

/** Gallery picker grouped by site. */
export function GalleryField({ data, value, onChange }: { data: Portfolio; value: string; onChange(id: string): void }) {
  const g = data.galleries.find((x) => x.id === value);
  return (
    <Field label="Gallery" required hint={data.galleries.length ? undefined : "Add a gallery in Settings"}>
      <Dropdown value={g?.name ?? ""} selectedOptions={value ? [value] : []} 
        onOptionSelect={(_, d) => onChange(d.optionValue ?? "")}>
        {data.locations.map((l) => {
          const list = data.galleries.filter((x) => x.locationId === l.id);
          return list.length ? (
            <OptionGroup key={l.id} label={l.name}>
              {list.map((x) => <Option key={x.id} value={x.id} text={x.name}>{x.name}</Option>)}
            </OptionGroup>
          ) : null;
        })}
      </Dropdown>
    </Field>
  );
}

/* ------------------------------------------------------------ new project */

export function NewProjectForm({ ctx, galleryId, onCancel, onCreated }: {
  ctx: Ctx; galleryId?: string; onCancel(): void; onCreated(id: string): void;
}) {
  const { data, today } = ctx;
  const [name, setName] = useState("");
  const [gallery, setGallery] = useState(galleryId ?? "");
  const [type, setType] = useState<number>(ProjectType.Traveller);
  const [budget, setBudget] = useState("");
  const [opening, setOpening] = useState("");
  const [closing, setClosing] = useState("");
  /** A saved template to start the phase plan from; none means the phases are added on the Plan tab. */
  const [templateId, setTemplateId] = useState("");
  const [start, setStart] = useState("");
  const [tried, setTried] = useState(false);
  useReturnFocus();

  const templates = useMemo(() => [...data.templates].sort((a, b) => a.name.localeCompare(b.name)), [data.templates]);
  const template = templates.find((t) => t.id === templateId);
  const plan = useMemo(() => (template ? readTemplate(template) : undefined), [template]);
  const permanent = type === ProjectType.Permanent;
  const runClosing = permanent ? undefined : closing || undefined;
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const rows = useMemo(() => (plan ? templateRows(plan, { start: start || undefined, opening: opening || undefined, closing: runClosing, today, nonWorking }) : []),
    [plan, start, opening, runClosing, today, nonWorking]);
  const input = { name, galleryId: gallery, type, budget: num(budget), opening: opening || undefined, closing: runClosing };
  const out = useMemo(() => createProject(input, rows, data, tempId), // eslint-disable-line react-hooks/exhaustive-deps
    [JSON.stringify(input), rows, data]);
  // The form stays until the create's outcome: a refusal keeps the typed project here, and the record only opens
  // once the row really exists (not on a temp id that never landed).
  // The id is taken when the create is sent: once it lands, the form's own outcome (worked out again from the new data)
  // refuses the name as taken and has no id to give.
  const createdId = useRef("");
  const save = useFormSave(() => onCreated(createdId.current));
  const dirty = name !== "" || gallery !== (galleryId ?? "") || type !== ProjectType.Traveller
    || budget !== "" || opening !== "" || closing !== "" || templateId !== "" || start !== "";

  const submit = () => {
    setTried(true);
    if (!out.ok) return;
    createdId.current = String(out.creates[0].record.id);
    save.run((onDone) => ctx.apply(`Created ${name.trim()}`, out, "admin", { onDone }));
  };

  return (
    <FormModal title="New project" onCancel={onCancel} dirty={dirty} busy={save.saving}
      actions={<Button appearance="primary" type="submit" disabled={save.saving}>Create project</Button>}
      onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <div className="gp-two">
        <GalleryField data={data} value={gallery} onChange={setGallery} />
        <Choice label="Type" value={type} options={PROJECT_TYPE_LABEL} order={PROJECT_TYPE_ORDER} required
          onChange={(v) => { const t = v ?? ProjectType.Traveller; setType(t); if (t === ProjectType.Permanent) setClosing(""); }} />
      </div>
      <div className="gp-two">
        <Field label="Opening date"><Input type="date" value={opening} onChange={(_, d) => setOpening(d.value)} /></Field>
        {!permanent && <Field label="Closing date"><Input type="date" value={closing} onChange={(_, d) => setClosing(d.value)} /></Field>}
      </div>
      <div className="gp-two">
        <Field label="Budget"><Input value={budget} onChange={(_, d) => setBudget(d.value)} inputMode="numeric" contentBefore="$" /></Field>
        <Field label="Plan template">
          <Dropdown value={template?.name ?? "None"} selectedOptions={[templateId]} onOptionSelect={(_, d) => setTemplateId(d.optionValue ?? "")}>
            <Option value="" text="None">None</Option>
            {templates.map((t) => <Option key={t.id} value={t.id} text={t.name}>{t.name}</Option>)}
          </Dropdown>
        </Field>
      </div>
      {plan && <div className="gp-two"><Field label="Work starts"><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field></div>}
      <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried} />
      {save.failed && <SaveRefusedNote />}
    </FormModal>
  );
}

/* ---------------------------------------------------------------- templates */

/** Save a project's plan (phases, durations, approvers, requirements — not dates) as a new template or over one. */
export function SaveTemplateDialog({ ctx, project, onCancel }: { ctx: Ctx; project: Project; onCancel(): void }) {
  const { data } = ctx;
  const templates = useMemo(() => [...data.templates].sort((a, b) => a.name.localeCompare(b.name)), [data.templates]);
  const [target, setTarget] = useState("");
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState(false);
  useReturnFocus();
  const existing = templates.find((t) => t.id === target);
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const plan = useMemo(() => templateFromProject(project, data, nonWorking), [project, data, nonWorking]);
  const out = saveTemplate(existing, name, plan, data, tempId);
  const save = useFormSave(onCancel);
  const dirty = target !== "" || name !== "";
  const close = () => { if (save.saving) return; dirty ? setLeaving(true) : onCancel(); };
  return (
    <>
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return;
          if (!out.patches.length && !out.creates.length) { onCancel(); return; }
          save.run((onDone) => ctx.apply(`Template ${name.trim()} saved`, out, "admin", { onDone })); }}>
          <DialogBody>
            <DialogTitle>Save as template</DialogTitle>
            <DialogContent className="gp-dialog-body">
              {templates.length > 0 && (
                <Field label="Save as">
                  <Dropdown value={existing ? `Replace ${existing.name}` : "New template"} selectedOptions={[target]}
                    onOptionSelect={(_, d) => { const id = d.optionValue ?? ""; setTarget(id); setName(templates.find((t) => t.id === id)?.name ?? ""); }}>
                    <Option value="" text="New template">New template</Option>
                    {templates.map((t) => <Option key={t.id} value={t.id} text={`Replace ${t.name}`}>Replace {t.name}</Option>)}
                  </Dropdown>
                </Field>
              )}
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried || !plan.phases.length} />
              {save.failed && <SaveRefusedNote />}
            </DialogContent>
            <DialogActions>
              <Button onClick={close} disabled={save.saving}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={save.saving}>Save template</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
    {leaving && <DiscardDialog onDiscard={onCancel} onKeep={() => setLeaving(false)} />}
    </>
  );
}

export function RenameTemplateDialog({ ctx, template, onCancel }: { ctx: Ctx; template: PlanTemplate; onCancel(): void }) {
  const [name, setName] = useState(template.name);
  const [tried, setTried] = useState(false);
  const [leaving, setLeaving] = useState(false);
  useReturnFocus();
  const out = renameTemplate(template, name, ctx.data);
  const save = useFormSave(onCancel);
  const dirty = name !== template.name;
  const close = () => { if (save.saving) return; dirty ? setLeaving(true) : onCancel(); };
  return (
    <>
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return;
          if (!out.patches.length) { onCancel(); return; }
          save.run((onDone) => ctx.apply(`Renamed to ${name.trim()}`, out, "admin", { onDone })); }}>
          <DialogBody>
            <DialogTitle>Rename template</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried} />
              {save.failed && <SaveRefusedNote />}
            </DialogContent>
            <DialogActions>
              <Button onClick={close} disabled={save.saving}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={save.saving}>Save</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
    {leaving && <DiscardDialog onDiscard={onCancel} onKeep={() => setLeaving(false)} />}
    </>
  );
}

/* --------------------------------------------------------- project details */

export function ProjectDetailsForm({ ctx, project, inline, onCancel, onDeleted }: { ctx: Ctx; project: Project; inline?: boolean; onCancel(): void; onDeleted(): void }) {
  const { data } = ctx;
  const [name, setName] = useState(project.name);
  const [gallery, setGallery] = useState(project.galleryId);
  const [type, setType] = useState<number>(project.type ?? ProjectType.Traveller);
  const [status, setStatus] = useState<number | undefined>(project.status);
  const [budget, setBudget] = useState(project.budget !== undefined ? String(project.budget) : "");
  const [opening, setOpening] = useState(project.opening ?? "");
  const [closing, setClosing] = useState(project.closing ?? "");
  const [library, setLibrary] = useState(project.libraryUrl ?? "");
  const [code, setCode] = useState(project.code ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = saveProjectDetails(project, {
    name, galleryId: gallery, type, status, budget: num(budget), progress: project.progress,
    opening: opening || undefined, closing: type === ProjectType.Permanent ? undefined : closing || undefined,
    libraryUrl: library, code
  }, data);
  const lib = parseLibraryUrl(library);
  const archived = isFinished(project);
  const save = useFormSave(onCancel);
  const dirty = name !== project.name || gallery !== project.galleryId || type !== (project.type ?? ProjectType.Traveller)
    || status !== project.status || budget !== (project.budget !== undefined ? String(project.budget) : "")
    || opening !== (project.opening ?? "")
    || closing !== (project.closing ?? "") || library !== (project.libraryUrl ?? "") || code !== (project.code ?? "");

  const toggleArchive = () => {
    const res = archived ? restoreProject(project) : archiveProject(project);
    if (!res.ok || !res.patches.length) { onCancel(); return; }
    save.run(
      (onDone) => ctx.apply(archived ? `Restored ${project.name}` : `Archived ${project.name}`, res, "admin", { onDone }),
      archived ? onCancel : onDeleted
    );
  };

  return (
    <FormModal title="Edit project" inline={inline} onCancel={onCancel} dirty={dirty} busy={save.saving}
      actions={
        <>
          <Button appearance="subtle" disabled={save.saving} onClick={toggleArchive} style={{ marginRight: "auto" }}>
            {archived ? "Restore" : "Archive"}
          </Button>
          <Button appearance="primary" type="submit" disabled={save.saving}>Save</Button>
        </>
      }
      onSubmit={(e) => {
      e.preventDefault(); setTried(true);
      if (!out.ok) return;
      if (!out.patches.length) { onCancel(); return; }
      save.run((onDone) => ctx.apply(`${name.trim()} details saved`, out, "admin", { onDone }));
    }}>
      <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <div className="gp-two">
        <GalleryField data={data} value={gallery} onChange={setGallery} />
        <Choice label="Type" value={type} options={PROJECT_TYPE_LABEL} order={PROJECT_TYPE_ORDER} onChange={(v) => setType(v ?? ProjectType.Traveller)} required />
      </div>
      <div className="gp-two">
        <Field label="Opening date">
          <Input type="date" value={opening} onChange={(_, d) => setOpening(d.value)} />
        </Field>
        {type !== ProjectType.Permanent
          ? <Field label="Closing date"><Input type="date" value={closing} onChange={(_, d) => setClosing(d.value)} /></Field>
          : null}
      </div>
      <Checkbox
        checked={status === RecordStatus.Unconfirmed}
        onChange={(_, d) => setStatus(d.checked ? RecordStatus.Unconfirmed : RecordStatus.InProgress)}
        label="Tentative / Unconfirmed"
      />
      <div className="gp-two">
        <Field label="Budget"><Input value={budget} onChange={(_, d) => setBudget(d.value)} inputMode="numeric" contentBefore="$" /></Field>
        <Field label="Project code">
          <Input value={code} onChange={(_, d) => setCode(cleanCode(d.value))} placeholder={suggestCode(name)} maxLength={12} />
        </Field>
      </div>
      <Field label="SharePoint library link"
        validationState={lib.ok ? undefined : "error"} validationMessage={lib.ok ? undefined : lib.reason}>
        <Input value={library} onChange={(_, d) => setLibrary(d.value)} />
      </Field>
      <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried} />
      {save.failed && <SaveRefusedNote />}
    </FormModal>
  );
}

/* ------------------------------------------------------------------ phases */

export function AddPhaseForm({ ctx, project, initialKind, onCancel }: { ctx: Ctx; project: Project; initialKind?: "phase" | "subphase"; onCancel(): void }) {
  const { data } = ctx;
  // Any type, as often as the project needs (Design development as Concept, Refinement and Final). A permanent
  // project has no run to take down, so no Deinstall.
  const types = PHASE_ORDER.filter((t) => !(project.type === ProjectType.Permanent && t === PhaseType.Deinstall));
  const have = new Set(data.phases.filter((p) => p.projectId === project.id).map((p) => p.type));
  const unusedTypes = types.filter((t) => !have.has(t));
  const defaultKind: "phase" | "subphase" = initialKind ?? (unusedTypes.length ? "phase" : "subphase");
  const [kind, setKind] = useState<"phase" | "subphase">(defaultKind);
  const initialType = (defaultKind === "phase" ? unusedTypes[0] : undefined) ?? unusedTypes[0] ?? types[0];
  const [type, setType] = useState<number | undefined>(initialType);
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [duration, setDuration] = useState("");
  const [unit, setUnit] = useState<"weeks" | "months">("weeks");
  const [allowOverlap, setAllowOverlap] = useState(false);
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const isSub = kind === "subphase";
  const effectiveName = isSub ? name.trim() : "";
  const out = type === undefined ? { ok: false as const, reason: isSub ? "Choose a parent phase." : "Choose a phase." }
    : isSub && !effectiveName ? { ok: false as const, reason: "Enter a sub-phase name." }
    : addPhase(project, data, { type, name: effectiveName, start: start || undefined, end: end || undefined, allowOverlap }, tempId);
  const options = Object.fromEntries(types.map((t) => [t, PHASE_TYPE_LABEL[t]]));
  const save = useFormSave(onCancel);
  const dirty = kind !== defaultKind || type !== initialType || (isSub && !!name.trim()) || !!start || !!end || !!duration;
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const pickKind = (next: "phase" | "subphase") => {
    setKind(next);
    if (next === "phase" && type !== undefined && have.has(type) && unusedTypes.length) {
      setType(unusedTypes[0]);
    }
  };
  const applyDuration = (raw: string, nextUnit: "weeks" | "months", baseStart?: string) => {
    const n = Number(raw.trim());
    if (!Number.isInteger(n) || n <= 0 || n > 120) return;
    const s = baseStart !== undefined
      ? (isISODay(baseStart) ? baseStart : "")
      : (isISODay(start) ? start : nextPhaseStart(project, data, type ?? initialType, ctx.today, nonWorking));
    if (!s) return;
    if (s !== start) setStart(s);
    setEnd(durationEnd(s, nextUnit === "weeks" ? { weeks: n } : { months: n }, nonWorking));
  };
  return (
    <FormModal title={isSub ? "Add sub-phase" : "Add phase"}
      kicker={project.name}
      onCancel={onCancel} dirty={dirty} busy={save.saving}
      actions={<Button appearance="primary" type="submit" disabled={save.saving}>{isSub ? "Add sub-phase" : "Add phase"}</Button>}
      onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; save.run((onDone) => ctx.apply(`Added ${effectiveName || PHASE_TYPE_LABEL[type!]}`, out, "admin", { onDone })); }}>
      {isSub ? (
        <div className="gp-two">
          <Choice label="Parent phase" value={type} options={options} onChange={setType} required />
          <Field label="Sub-phase name" required>
            <Input value={name} placeholder="Name" onChange={(_, d) => setName(d.value)} />
          </Field>
        </div>
      ) : (
        <Choice label="Phase" value={type} options={options} onChange={setType} required />
      )}
      <div className="gp-two">
        <Field label="Start">
          <Input type="date" value={start} onChange={(_, d) => { setStart(d.value); applyDuration(duration, unit, d.value); }} />
        </Field>
        <Field label="End">
          <Input type="date" value={end} onChange={(_, d) => { setEnd(d.value); setDuration(""); }} />
        </Field>
      </div>
      <Field label="Duration">
        <div className="gp-duration-input">
          <Input
            value={duration}
            inputMode="numeric"
            placeholder="e.g. 4"
            aria-label="Duration amount"
            onChange={(_, d) => {
              const clean = d.value.replace(/[^\d]/g, "");
              setDuration(clean);
              applyDuration(clean, unit);
            }}
          />
          <Dropdown
            aria-label="Duration unit"
            value={unit === "weeks" ? "Weeks" : "Months"}
            selectedOptions={[unit]}
            onOptionSelect={(_, d) => {
              const next = d.optionValue === "months" ? "months" : "weeks";
              setUnit(next);
              applyDuration(duration, next);
            }}
          >
            <Option value="weeks">Weeks</Option>
            <Option value="months">Months</Option>
          </Dropdown>
        </div>
      </Field>
      {unusedTypes.length > 0 && !initialKind && (
        <Checkbox checked={isSub} onChange={(_, d) => pickKind(d.checked ? "subphase" : "phase")}
          label="Add as a sub-phase inside an existing phase" />
      )}
      <Checkbox checked={allowOverlap} onChange={(_, d) => setAllowOverlap(!!d.checked)} label="Allow overlap with previous phase (fast-track)" />
      <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried || (!!start && !!end)} />
      {save.failed && <SaveRefusedNote />}
    </FormModal>
  );
}

/** Rename, reschedule (with the push-forward preview) and set status, as one change. */
export function EditPhaseForm({ ctx, plan, onCancel, inline }: { ctx: Ctx; plan: PhasePlan; onCancel(): void; inline?: boolean }) {
  const { data } = ctx;
  const ph = plan.phase;
  const [name, setName] = useState(ph.name);
  const [start, setStart] = useState(ph.start ?? "");
  const [end, setEnd] = useState(ph.end ?? "");
  const [status, setStatus] = useState<number | undefined>(ph.status);
  const [allowOverlap, setAllowOverlap] = useState(plan.fastTracked);
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const projectPhases = ix.phasesByProject.get(ph.projectId) ?? [];
  const parentPhase = subPhaseOf(ph, projectPhases);
  const datesChanged = start !== (ph.start ?? "") || end !== (ph.end ?? "");
  const out = combine(
    renamePhase(ph, name),
    datesChanged
      ? (start && end ? reschedulePhase(projectPhases, ix.gateByPhase, ph.id, start, end, ix.milestones, undefined, { allowOverlap, nonWorking }) : { ok: false, reason: "Add a start and end." })
      : { ok: true, patches: [], creates: [], summary: [] },
    status !== ph.status && status !== undefined ? setPhaseStatus(plan, status) : { ok: true, patches: [], creates: [], summary: [] }
  );
  const pushes = out.ok ? out.summary.filter((s) => / moves /.test(s)) : [];
  const save = useFormSave(onCancel);
  const dirty = name !== ph.name || start !== (ph.start ?? "") || end !== (ph.end ?? "") || status !== ph.status;
  return (
    <FormModal title={<>Edit {ph.name}</>} inline={inline}
      kicker={parentPhase ? `Sub-phase of ${parentPhase}` : "Full phase"}
      onCancel={onCancel} dirty={dirty} busy={save.saving}
      actions={<Button appearance="primary" type="submit" disabled={save.saving}>Save</Button>}
      onSubmit={(e) => {
      e.preventDefault(); setTried(true);
      if (!out.ok) return;
      if (!out.patches.length) { onCancel(); return; }
      save.run((onDone) => ctx.apply(`${name.trim()} saved`, out, "admin", { onDone }));
    }}>
      <Field label={parentPhase ? "Sub-phase name" : "Phase name"} required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <div className="gp-two">
        <Field label="Start"><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>
        <Field label="End"><Input type="date" value={end} onChange={(_, d) => setEnd(d.value)} /></Field>
      </div>
      {ph.type === PhaseType.Deinstall && !ix.gateByPhase.get(ph.id) && (
        <Checkbox
          checked={status === RecordStatus.Complete}
          onChange={(_, d) => setStatus(d.checked ? RecordStatus.Complete : RecordStatus.NotStarted)}
          label="Mark complete"
        />
      )}
      {plan.index > 0 && (
        <Checkbox checked={allowOverlap} onChange={(_, d) => setAllowOverlap(!!d.checked)} label="Allow overlap with previous phase (fast-track)" />
      )}
      {((plan.forecastStart && plan.forecastStart !== ph.start) || (plan.forecastEnd && plan.forecastEnd !== ph.end)) && !datesChanged && (
        <p className="gp-small gp-muted">Currently forecast {fmtRange(plan.forecastStart, plan.forecastEnd)} (planned dates are shown above).</p>
      )}
      {pushes.length > 0 && <MessageBar intent="info" layout="multiline"><MessageBarBody><b>Also moves:</b>{pushes.map((s) => <div key={s}>{s}</div>)}</MessageBarBody></MessageBar>}
      <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried || datesChanged || status !== ph.status} />
      {save.failed && <SaveRefusedNote />}
    </FormModal>
  );
}

/** Unified Stage edit form: edits both the phase (name, dates, status) and its closing gate (name, due, approver, note) in one save. */
export function StageEditForm({ ctx, plan, onCancel, inline }: { ctx: Ctx; plan: PhasePlan; onCancel(): void; inline?: boolean }) {
  const { data } = ctx;
  const ph = plan.phase;
  const g = plan.gate;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const projectPhases = ix.phasesByProject.get(ph.projectId) ?? [];
  const [phaseName, setPhaseName] = useState(ph.name);
  const [start, setStart] = useState(ph.start ?? "");
  const [end, setEnd] = useState(ph.end ?? "");
  const [status, setStatus] = useState<number | undefined>(ph.status);
  const [gateTitleVal, setGateTitleVal] = useState(g?.name ?? "");
  const [due, setDue] = useState(g?.due ?? "");
  const [forum, setForum] = useState(g?.forum ?? "");
  const [note, setNote] = useState(g?.criteriaNote ?? "");
  const [allowOverlap, setAllowOverlap] = useState(plan.fastTracked);
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const datesChanged = start !== (ph.start ?? "") || end !== (ph.end ?? "");
  const gateDateChanged = !!g && due !== (g.due ?? "");
  const decided = g ? isGateOpen(g) : false;
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const scheduleOut: Outcome = (() => {
    if (datesChanged) {
      if (!start || !end) return { ok: false, reason: "Add a start and end date." };
      if (gateDateChanged && !due) return { ok: false, reason: "Pick a gate date." };
      return reschedulePhase(projectPhases, ix.gateByPhase, ph.id, start, end, ix.milestones, gateDateChanged ? due : undefined, { allowOverlap, nonWorking });
    }
    if (g && gateDateChanged) {
      return due ? setGateDate(projectPhases, ix.gateByPhase, g.id, due === end ? undefined : due, ix.milestones, nonWorking) : { ok: false, reason: "Pick a gate date." };
    }
    return { ok: true, patches: [], creates: [], summary: [] };
  })();
  const out = combine(
    renamePhase(ph, phaseName),
    scheduleOut,
    status !== ph.status && status !== undefined ? setPhaseStatus(plan, status) : { ok: true, patches: [], creates: [], summary: [] },
    g ? saveGateDetails(g, { name: gateTitleVal, forum, criteriaNote: note }) : { ok: true, patches: [], creates: [], summary: [] }
  );
  const pushes = out.ok ? out.summary.filter((x) => / moves /.test(x)) : [];
  const save = useFormSave(onCancel);
  const dirty = phaseName !== ph.name || start !== (ph.start ?? "") || end !== (ph.end ?? "") || status !== ph.status
    || (!!g && (gateTitleVal !== g.name || due !== (g.due ?? "") || forum !== (g.forum ?? "") || note !== (g.criteriaNote ?? "")));
  return (
    <FormModal title={`Edit ${ph.name}`} inline={inline} onCancel={onCancel} dirty={dirty} busy={save.saving}
      actions={<Button appearance="primary" type="submit" disabled={save.saving}>Save</Button>}
      onSubmit={(e) => {
        e.preventDefault(); setTried(true);
        if (!out.ok) return;
        if (!out.patches.length) { onCancel(); return; }
        save.run((onDone) => ctx.apply(`${phaseName.trim()} saved`, out, "admin", { onDone }));
      }}>
      <Field label="Phase name" required><Input value={phaseName} onChange={(_, d) => setPhaseName(d.value)} autoFocus /></Field>
      <div className="gp-two">
        <Field label="Start"><Input type="date" value={start} disabled={decided} onChange={(_, d) => setStart(d.value)} /></Field>
        <Field label="End"><Input type="date" value={end} disabled={decided} onChange={(_, d) => setEnd(d.value)} /></Field>
      </div>
      {plan.index > 0 && !decided && (
        <Checkbox checked={allowOverlap} onChange={(_, d) => setAllowOverlap(!!d.checked)} label="Allow overlap with previous phase (fast-track)" />
      )}
      {ph.type === PhaseType.Deinstall && !g && (
        <Checkbox
          checked={status === RecordStatus.Complete}
          onChange={(_, d) => setStatus(d.checked ? RecordStatus.Complete : RecordStatus.NotStarted)}
          label="Mark complete"
        />
      )}
      {g && (
        <>
          <Field label="Gate name" required><Input value={gateTitleVal} onChange={(_, d) => setGateTitleVal(d.value)} /></Field>
          <div className="gp-two">
            <Field label="Gate date" hint={end && due !== end && !decided
              ? <Button appearance="transparent" size="small" className="gp-inline-btn" onClick={() => setDue(end)}>Use phase end</Button>
              : undefined}>
              <Input type="date" value={due} disabled={decided} onChange={(_, d) => setDue(d.value)} />
            </Field>
            <Field label="Approver"><Input value={forum} onChange={(_, d) => setForum(d.value)} /></Field>
          </div>
          <Field label="Note"><Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={2} resize="vertical" /></Field>
        </>
      )}
      {pushes.length > 0 && <MessageBar intent="info" layout="multiline"><MessageBarBody><b>Also moves:</b>{pushes.map((x) => <div key={x}>{x}</div>)}</MessageBarBody></MessageBar>}
      <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried || datesChanged || gateDateChanged || status !== ph.status} />
      {save.failed && <SaveRefusedNote />}
    </FormModal>
  );
}

export function GateForm({ ctx, gate, onCancel }: { ctx: Ctx; gate: Gate; onCancel(): void }) {
  const { data } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const phase = data.phases.find((p) => p.id === gate.phaseId);
  const [name, setName] = useState(gate.name);
  const [due, setDue] = useState(gate.due ?? "");
  const [forum, setForum] = useState(gate.forum ?? "");
  const [note, setNote] = useState(gate.criteriaNote ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const nonWorking = useMemo(() => buildNonWorkingSet(data.keyDates), [data.keyDates]);
  const dateChanged = !!phase && due !== (gate.due ?? "");
  const out = combine(
    saveGateDetails(gate, { name, forum, criteriaNote: note }),
    dateChanged
      ? (due ? setGateDate(ix.phasesByProject.get(gate.projectId) ?? [], ix.gateByPhase, gate.id, due === phase!.end ? undefined : due, ix.milestones, nonWorking) : { ok: false, reason: "Pick a date." })
      : { ok: true, patches: [], creates: [], summary: [] }
  );
  const pushes = out.ok ? out.summary.filter((x) => / moves /.test(x)) : [];
  const decided = isGateOpen(gate);
  const save = useFormSave(onCancel);
  const dirty = name !== gate.name || due !== (gate.due ?? "") || forum !== (gate.forum ?? "") || note !== (gate.criteriaNote ?? "");
  return (
    <FormModal title={`Edit ${gateTitle(gate)}`} onCancel={onCancel} dirty={dirty} busy={save.saving}
      actions={<Button appearance="primary" type="submit" disabled={save.saving}>Save</Button>}
      onSubmit={(e) => {
      e.preventDefault(); setTried(true);
      if (!out.ok) return;
      if (!out.patches.length) { onCancel(); return; }
      save.run((onDone) => ctx.apply(`${gateName({ ...gate, name })} saved`, out, "admin", { onDone }));
    }}>
      <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <div className="gp-two">
        {phase ? (
          <Field label="Gate date" hint={phase.end && due !== phase.end && !decided
            ? <Button appearance="transparent" size="small" className="gp-inline-btn" onClick={() => setDue(phase.end!)}>Use phase end</Button>
            : undefined}>
            <Input type="date" value={due} disabled={decided} onChange={(_, d) => setDue(d.value)} />
          </Field>
        ) : <span />}
        <Field label="Approver"><Input value={forum} onChange={(_, d) => setForum(d.value)} /></Field>
      </div>
      <Field label="Note"><Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={3} resize="vertical" /></Field>
      {pushes.length > 0 && <MessageBar intent="info" layout="multiline"><MessageBarBody><b>Also moves:</b>{pushes.map((x) => <div key={x}>{x}</div>)}</MessageBarBody></MessageBar>}
      <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried || dateChanged} />
      {save.failed && <SaveRefusedNote />}
    </FormModal>
  );
}

/* ------------------------------------------------------- sites & galleries */

export function LocationForm({ ctx, location, onCancel }: { ctx: Ctx; location?: Location; onCancel(): void }) {
  const [name, setName] = useState(location?.name ?? "");
  const [code, setCode] = useState(location?.code ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = saveLocation(location, { name, code, color: location?.color ?? DEFAULT_SITE_COLOUR }, ctx.data, tempId);
  const save = useFormSave(onCancel);
  const dirty = name !== (location?.name ?? "") || code !== (location?.code ?? "");
  return (
    <FormModal title={location ? "Edit site" : "New site"} onCancel={onCancel} dirty={dirty} busy={save.saving}
      actions={<Button appearance="primary" type="submit" disabled={save.saving}>{location ? "Save" : "Add site"}</Button>}
      onSubmit={(e) => {
      e.preventDefault(); setTried(true);
      if (!out.ok) return;
      if (!out.patches.length && !out.creates.length) { onCancel(); return; }
      save.run((onDone) => ctx.apply(location ? `${name.trim()} saved` : `Added ${name.trim()}`, out, "admin", { onDone }));
    }}>
      <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <Field label="Site code"><Input value={code} onChange={(_, d) => setCode(d.value)} maxLength={6} /></Field>
      <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried} />
      {save.failed && <SaveRefusedNote />}
    </FormModal>
  );
}

export function GalleryForm({ ctx, gallery, locationId, onCancel, inline }: { ctx: Ctx; gallery?: Gallery; locationId?: string; onCancel(): void; inline?: boolean }) {
  const { data } = ctx;
  const [name, setName] = useState(gallery?.name ?? "");
  const [loc, setLoc] = useState(gallery?.locationId ?? locationId ?? data.locations[0]?.id ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = saveGallery(gallery, { name, locationId: loc }, data, tempId);
  const options = Object.fromEntries(data.locations.map((l) => [l.id, l.name]));
  const save = useFormSave(onCancel);
  const dirty = name !== (gallery?.name ?? "") || loc !== (gallery?.locationId ?? locationId ?? data.locations[0]?.id ?? "");
  return (
    <FormModal title={gallery ? "Edit gallery" : "New gallery"} inline={inline} onCancel={onCancel} dirty={dirty} busy={save.saving}
      actions={<Button appearance="primary" type="submit" disabled={save.saving}>{gallery ? "Save" : "Add gallery"}</Button>}
      onSubmit={(e) => {
      e.preventDefault(); setTried(true);
      if (!out.ok) return;
      if (!out.patches.length && !out.creates.length) { onCancel(); return; }
      save.run((onDone) => ctx.apply(gallery ? `${name.trim()} saved` : `Added ${name.trim()}`, out, "admin", { onDone }));
    }}>
      <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
      <Field label="Site" required>
        <Dropdown value={options[loc] ?? ""} selectedOptions={loc ? [loc] : []} onOptionSelect={(_, d) => setLoc(d.optionValue ?? "")}>
          {data.locations.map((l) => <Option key={l.id} value={l.id}>{l.name}</Option>)}
        </Dropdown>
      </Field>
      <Problems busy={save.saving} reason={out.ok ? undefined : out.reason} show={tried} />
      {save.failed && <SaveRefusedNote />}
    </FormModal>
  );
}

/** A yes/no before a removal: the title asks, the action names it; a body only when the title can't say it all. */
export function ConfirmDialog({ title, body, action, onCancel, onConfirm }: { title: string; body?: string; action: string; onCancel(): void; onConfirm(): void }) {
  useReturnFocus();
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          {body && <DialogContent>{body}</DialogContent>}
          <DialogActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button className="gp-btn-danger" onClick={onConfirm}>{action}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

