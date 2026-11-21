/** Setup dialogs: new project (optionally from a plan template), project details, phases, gates, sites and galleries.
 *  The rules (domain/setup.ts, domain/stageGate.ts) decide; these dialogs show their refusals and warnings live. */
import { nextReference, suggestCode, cleanCode } from "../domain/project.ts";
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar,
  MessageBarBody, Option, OptionGroup, Textarea
} from "@fluentui/react-components";
import { useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import {
  KEY_DATE_TYPE_LABEL, KeyDateType, keyDateKind, PHASE_ORDER, PHASE_TYPE_LABEL, PROJECT_TYPE_LABEL, PROJECT_TYPE_ORDER, ProjectType, RECORD_STATUS_LABEL
} from "../domain/choices.ts";
import { fiscalYearOf, fmtDay, fmtRange } from "../domain/dates.ts";
import {
  addPhase, createProject, removeProject, renamePhase, saveGallery, saveGateDetails, saveKeyDate, saveLocation, saveProjectDetails, parseLibraryUrl, EXHIBITIONS_SITE
} from "../domain/setup.ts";
import { describeTemplate, readTemplate, renameTemplate, saveTemplate, templateFromProject, templateRows } from "../domain/templates.ts";
import { indexPortfolio, isGateOpen, reschedulePhase, setGateDate, setPhaseStatus, type Changes, type Outcome, type PhasePlan } from "../domain/stageGate.ts";
import type { Gallery, Gate, KeyDate, Location, PlanTemplate, Portfolio, Project } from "../domain/types.ts";
import { useReturnFocus } from "./bits.tsx";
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

function Problems({ reason, warnings, show = true }: { reason?: string; warnings?: string[]; show?: boolean }) {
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
    <Field label="Gallery" required hint={data.galleries.length ? undefined : "Add one in Settings first"}>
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

export function NewProjectDialog({ ctx, galleryId, onCancel, onCreated }: {
  ctx: Ctx; galleryId?: string; onCancel(): void; onCreated(id: string): void;
}) {
  const { data, today } = ctx;
  const [name, setName] = useState("");
  const [gallery, setGallery] = useState(galleryId ?? "");
  const [type, setType] = useState<number>(ProjectType.Traveller);
  const [budget, setBudget] = useState("");
  const [opening, setOpening] = useState("");
  const [closing, setClosing] = useState("");
  /** A saved template to start the phase plan from; none means the phases are drawn on the roadmap. */
  const [templateId, setTemplateId] = useState("");
  const [start, setStart] = useState("");
  const [tried, setTried] = useState(false);
  useReturnFocus();

  const templates = useMemo(() => [...data.templates].sort((a, b) => a.name.localeCompare(b.name)), [data.templates]);
  const template = templates.find((t) => t.id === templateId);
  const plan = useMemo(() => (template ? readTemplate(template) : undefined), [template]);
  const permanent = type === ProjectType.Permanent;
  const runClosing = permanent ? undefined : closing || undefined;
  const rows = useMemo(() => (plan ? templateRows(plan, { start: start || undefined, opening: opening || undefined, closing: runClosing, today }) : []),
    [plan, start, opening, runClosing, today]);
  const input = { name, galleryId: gallery, type, budget: num(budget), opening: opening || undefined, closing: runClosing };
  const out = useMemo(() => createProject(input, rows, data, tempId), // eslint-disable-line react-hooks/exhaustive-deps
    [JSON.stringify(input), rows, data]);
  const first = rows.find((r) => r.start)?.start, last = [...rows].reverse().find((r) => r.end)?.end;

  const submit = () => {
    setTried(true);
    if (!out.ok) return;
    const id = String(out.creates[0].record.id);
    ctx.apply(`Created ${name.trim()}`, out, "admin");
    onCreated(id);
  };

  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <DialogBody>
            <DialogTitle>New project</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <div className="gp-two is-wide-first">
                <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
                <Field label="Budget"><Input value={budget} onChange={(_, d) => setBudget(d.value)} inputMode="numeric" contentBefore="$" /></Field>
              </div>
              <div className="gp-two">
                <GalleryField data={data} value={gallery} onChange={setGallery} />
                <Choice label="Type" value={type} options={PROJECT_TYPE_LABEL} order={PROJECT_TYPE_ORDER} required
                  onChange={(v) => { const t = v ?? ProjectType.Traveller; setType(t); if (t === ProjectType.Permanent) setClosing(""); }} />
              </div>
              <div className="gp-two">
                <Field label="Opens"><Input type="date" value={opening} onChange={(_, d) => setOpening(d.value)} /></Field>
                {!permanent && <Field label="Closes"><Input type="date" value={closing} onChange={(_, d) => setClosing(d.value)} /></Field>}
              </div>
              <div className="gp-two">
                <Field label="Phases" hint={plan ? describeTemplate(plan) + (first && last ? ` · ${fmtRange(first, last)}` : "") : "Add them on the roadmap"}>
                  <Dropdown value={template?.name ?? "None"} selectedOptions={[templateId]} onOptionSelect={(_, d) => setTemplateId(d.optionValue ?? "")}>
                    <Option value="" text="None">None</Option>
                    {templates.map((t) => <Option key={t.id} value={t.id} text={t.name}>{t.name}</Option>)}
                  </Dropdown>
                </Field>
                {plan && <Field label="Work starts"><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>}
              </div>
              <Problems reason={out.ok ? undefined : out.reason} show={tried} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Create project</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/* ---------------------------------------------------------------- templates */

/** Save a project's plan (phases, lengths, approvers, requirements — not dates) as a new template or over one. */
export function SaveTemplateDialog({ ctx, project, onCancel }: { ctx: Ctx; project: Project; onCancel(): void }) {
  const { data } = ctx;
  const templates = useMemo(() => [...data.templates].sort((a, b) => a.name.localeCompare(b.name)), [data.templates]);
  const [target, setTarget] = useState("");
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const existing = templates.find((t) => t.id === target);
  const plan = useMemo(() => templateFromProject(project, data), [project, data]);
  const out = saveTemplate(existing, name, plan, data, tempId);
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; if (out.patches.length || out.creates.length) ctx.apply(`Template ${name.trim()} saved`, out, "admin"); onCancel(); }}>
          <DialogBody>
            <DialogTitle>Save as template</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-muted gp-small">{describeTemplate(plan)} from {project.name}. Dates aren't kept.</p>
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
              <Problems reason={out.ok ? undefined : out.reason} show={tried || !plan.phases.length} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Save template</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

export function RenameTemplateDialog({ ctx, template, onCancel }: { ctx: Ctx; template: PlanTemplate; onCancel(): void }) {
  const [name, setName] = useState(template.name);
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = renameTemplate(template, name, ctx.data);
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; if (out.patches.length) ctx.apply(`Renamed to ${name.trim()}`, out, "admin"); onCancel(); }}>
          <DialogBody>
            <DialogTitle>Rename template</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <Problems reason={out.ok ? undefined : out.reason} show={tried} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Save</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/* --------------------------------------------------------- project details */

export function ProjectDetailsDialog({ ctx, project, onCancel, onDeleted }: { ctx: Ctx; project: Project; onCancel(): void; onDeleted(): void }) {
  const { data } = ctx;
  const [name, setName] = useState(project.name);
  const [gallery, setGallery] = useState(project.galleryId);
  const [type, setType] = useState<number>(project.type ?? ProjectType.Traveller);
  const [status, setStatus] = useState<number | undefined>(project.status);
  const [budget, setBudget] = useState(project.budget !== undefined ? String(project.budget) : "");
  const [progress, setProgress] = useState(project.progress !== undefined ? String(project.progress) : "");
  const [opening, setOpening] = useState(project.opening ?? "");
  const [closing, setClosing] = useState(project.closing ?? "");
  const [library, setLibrary] = useState(project.libraryUrl ?? "");
  const [code, setCode] = useState(project.code ?? "");
  const [tried, setTried] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useReturnFocus();
  const out = saveProjectDetails(project, {
    name, galleryId: gallery, type, status, budget: num(budget), progress: num(progress),
    opening: opening || undefined, closing: type === ProjectType.Permanent ? undefined : closing || undefined,
    libraryUrl: library, code
  }, data);
  const lib = parseLibraryUrl(library);
  const del = useMemo(() => removeProject(project, data), [project, data]);

  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => {
          e.preventDefault(); setTried(true);
          if (!out.ok) return;
          if (out.patches.length) ctx.apply(`${name.trim()} details saved`, out, "admin");
          onCancel();
        }}>
          <DialogBody>
            <DialogTitle>Project details</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-two">
                <GalleryField data={data} value={gallery} onChange={setGallery} />
                <Choice label="Type" value={type} options={PROJECT_TYPE_LABEL} order={PROJECT_TYPE_ORDER} onChange={(v) => setType(v ?? ProjectType.Traveller)} required />
              </div>
              <div className="gp-three">
                <Choice label="Status" value={status} options={RECORD_STATUS_LABEL} onChange={setStatus} />
                <Field label="Budget"><Input value={budget} onChange={(_, d) => setBudget(d.value)} inputMode="numeric" contentBefore="$" /></Field>
                <Field label="Progress"><Input value={progress} onChange={(_, d) => setProgress(d.value)} inputMode="numeric" contentAfter="%" /></Field>
              </div>
              <div className="gp-two">
                <Field label="Opens">
                  <Input type="date" value={opening} onChange={(_, d) => setOpening(d.value)} />
                </Field>
                {type !== ProjectType.Permanent
                  ? <Field label="Closes"><Input type="date" value={closing} onChange={(_, d) => setClosing(d.value)} /></Field>
                  : null}
              </div>
              <Field label="Code" hint={`Starts each spending request's reference, like ${nextReference({ name, code }, fiscalYearOf(ctx.today), [])}. Blank uses ${suggestCode(name)}.`}>
                <Input value={code} onChange={(_, d) => setCode(cleanCode(d.value))} placeholder={suggestCode(name)} maxLength={12} />
              </Field>
              <Field label="Files" hint={lib.ok ? (lib.name ? `SharePoint library: ${lib.name}` : "Paste the address of the project's SharePoint library") : undefined}
                validationState={lib.ok ? undefined : "error"} validationMessage={lib.ok ? undefined : lib.reason}>
                <Input value={library} onChange={(_, d) => setLibrary(d.value)} placeholder={`${EXHIBITIONS_SITE}/…`} />
              </Field>
              <Problems reason={out.ok ? undefined : out.reason} show={tried} />
              <details className="gp-danger gp-form-group">
                <summary>Delete project</summary>
                {del.ok ? (
                  deleting ? (
                    <div className="gp-danger-body">
                      <p>Delete {project.name} and everything in it? This can't be undone.</p>
                      <div className="gp-actions">
                        <Button onClick={() => setDeleting(false)}>Cancel</Button>
                        <Button className="gp-btn-danger" onClick={() => { ctx.apply(`Deleted ${project.name}`, del, "admin"); onDeleted(); }}>Delete</Button>
                      </div>
                    </div>
                  ) : <div className="gp-danger-body"><Button onClick={() => setDeleting(true)}>Delete project…</Button></div>
                ) : <p className="gp-muted gp-danger-body">{del.reason}</p>}
              </details>
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Save</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ phases */

export function AddPhaseDialog({ ctx, project, onCancel }: { ctx: Ctx; project: Project; onCancel(): void }) {
  const { data } = ctx;
  const have = new Set(data.phases.filter((p) => p.projectId === project.id).map((p) => p.type));
  const missing = PHASE_ORDER.filter((t) => !have.has(t));
  const [type, setType] = useState<number | undefined>(missing[0]);
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = type === undefined ? { ok: false as const, reason: "Choose a phase type." }
    : addPhase(project, data, { type, name, start: start || undefined, end: end || undefined }, tempId);
  const options = Object.fromEntries(missing.map((t) => [t, PHASE_TYPE_LABEL[t]]));
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (out.ok) { ctx.apply(`Added ${name.trim() || PHASE_TYPE_LABEL[type!]}`, out, "admin"); onCancel(); } }}>
          <DialogBody>
            <DialogTitle>Add phase</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <div className="gp-two">
                <Choice label="Phase" value={type} options={options} onChange={setType} required />
                <Field label="Name"><Input value={name} placeholder={type !== undefined ? PHASE_TYPE_LABEL[type] : ""} onChange={(_, d) => setName(d.value)} /></Field>
              </div>
              <div className="gp-two">
                <Field label="Start"><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>
                <Field label="End"><Input type="date" value={end} onChange={(_, d) => setEnd(d.value)} /></Field>
              </div>
              <Problems reason={out.ok ? undefined : out.reason} show={tried || (!!start && !!end)} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit" disabled={!missing.length}>Add phase</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** Rename, reschedule (with the push-forward preview) and set status, as one change. */
export function EditPhaseDialog({ ctx, plan, onCancel }: { ctx: Ctx; plan: PhasePlan; onCancel(): void }) {
  const { data } = ctx;
  const ph = plan.phase;
  const [name, setName] = useState(ph.name);
  const [start, setStart] = useState(ph.start ?? "");
  const [end, setEnd] = useState(ph.end ?? "");
  const [status, setStatus] = useState<number | undefined>(ph.status);
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const datesChanged = start !== (ph.start ?? "") || end !== (ph.end ?? "");
  const out = combine(
    renamePhase(ph, name),
    datesChanged
      ? (start && end ? reschedulePhase(ix.phasesByProject.get(ph.projectId) ?? [], ix.gateByPhase, ph.id, start, end, ix.milestones) : { ok: false, reason: "Add a start and end." })
      : { ok: true, patches: [], creates: [], summary: [] },
    status !== ph.status && status !== undefined ? setPhaseStatus(plan, status) : { ok: true, patches: [], creates: [], summary: [] }
  );
  const pushes = out.ok ? out.summary.filter((s) => / moves /.test(s)) : [];
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => {
          e.preventDefault(); setTried(true);
          if (!out.ok) return;
          if (out.patches.length) ctx.apply(`${name.trim()} saved`, out, "admin");
          onCancel();
        }}>
          <DialogBody>
            <DialogTitle>Edit {ph.name}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-three">
                <Field label="Start" hint={ph.baselineStart ? `Baseline ${fmtDay(ph.baselineStart, true)}` : undefined}><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>
                <Field label="End" hint={ph.baselineEnd ? `Baseline ${fmtDay(ph.baselineEnd, true)}` : undefined}><Input type="date" value={end} onChange={(_, d) => setEnd(d.value)} /></Field>
                <Choice label="Status" value={status} options={RECORD_STATUS_LABEL} onChange={setStatus} />
              </div>
              {pushes.length > 0 && <MessageBar intent="info" layout="multiline"><MessageBarBody><b>Also moves:</b>{pushes.map((s) => <div key={s}>{s}</div>)}</MessageBarBody></MessageBar>}
              <Problems reason={out.ok ? undefined : out.reason} show={tried || datesChanged || status !== ph.status} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Save</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

export function GateDialog({ ctx, gate, onCancel }: { ctx: Ctx; gate: Gate; onCancel(): void }) {
  const { data } = ctx;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const phase = data.phases.find((p) => p.id === gate.phaseId);
  const [name, setName] = useState(gate.name);
  const [due, setDue] = useState(gate.due ?? "");
  const [forum, setForum] = useState(gate.forum ?? "");
  const [note, setNote] = useState(gate.criteriaNote ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const dateChanged = !!phase && due !== (gate.due ?? "");
  const out = combine(
    saveGateDetails(gate, { name, forum, criteriaNote: note }),
    dateChanged
      ? (due ? setGateDate(ix.phasesByProject.get(gate.projectId) ?? [], ix.gateByPhase, gate.id, due === phase!.end ? undefined : due, ix.milestones) : { ok: false, reason: "Pick a date." })
      : { ok: true, patches: [], creates: [], summary: [] }
  );
  const pushes = out.ok ? out.summary.filter((x) => / moves /.test(x)) : [];
  const decided = isGateOpen(gate);
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; if (out.patches.length) ctx.apply(`${gate.label ?? name} saved`, out, "admin"); onCancel(); }}>
          <DialogBody>
            <DialogTitle>Edit {gate.label ?? "gate"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              {phase && (
                <Field label="Date" hint={phase.end && due !== phase.end ? `Phase ends ${fmtDay(phase.end, true)}` : "Phase end"}>
                  <div className="gp-inline">
                    <Input type="date" value={due} disabled={decided} onChange={(_, d) => setDue(d.value)} />
                    {phase.end && due !== phase.end && !decided && <Button appearance="subtle" onClick={() => setDue(phase.end!)}>Use phase end</Button>}
                  </div>
                </Field>
              )}
              <Field label="Approver"><Input value={forum} onChange={(_, d) => setForum(d.value)} /></Field>
              <Field label="Note"><Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={3} resize="vertical" /></Field>
              {pushes.length > 0 && <MessageBar intent="info" layout="multiline"><MessageBarBody><b>Also moves:</b>{pushes.map((x) => <div key={x}>{x}</div>)}</MessageBarBody></MessageBar>}
              <Problems reason={out.ok ? undefined : out.reason} show={tried || dateChanged} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">Save</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/* ------------------------------------------------------- sites & galleries */

export function LocationDialog({ ctx, location, onCancel }: { ctx: Ctx; location?: Location; onCancel(): void }) {
  const [name, setName] = useState(location?.name ?? "");
  const [code, setCode] = useState(location?.code ?? "");
  const [color, setColor] = useState(location?.color ?? "#3E85D6");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = saveLocation(location, { name, code, color }, ctx.data, tempId);
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; if (out.patches.length || out.creates.length) ctx.apply(location ? `${name.trim()} saved` : `Added ${name.trim()}`, out, "admin"); onCancel(); }}>
          <DialogBody>
            <DialogTitle>{location ? "Edit site" : "New site"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-two is-code-first">
                <Field label="Code"><Input value={code} onChange={(_, d) => setCode(d.value)} maxLength={6} /></Field>
                <Field label="Colour">
                  <div className="gp-colorfield">
                    <input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : "#3E85D6"} onChange={(e) => setColor(e.target.value)} aria-label="Pick a colour" />
                    <Input value={color} onChange={(_, d) => setColor(d.value)} aria-label="Colour hex" />
                  </div>
                </Field>
              </div>
              <Problems reason={out.ok ? undefined : out.reason} show={tried} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">{location ? "Save" : "Add site"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

export function GalleryDialog({ ctx, gallery, locationId, onCancel }: { ctx: Ctx; gallery?: Gallery; locationId?: string; onCancel(): void }) {
  const { data } = ctx;
  const [name, setName] = useState(gallery?.name ?? "");
  const [loc, setLoc] = useState(gallery?.locationId ?? locationId ?? data.locations[0]?.id ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = saveGallery(gallery, { name, locationId: loc }, data, tempId);
  const options = Object.fromEntries(data.locations.map((l) => [l.id, l.name]));
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; if (out.patches.length || out.creates.length) ctx.apply(gallery ? `${name.trim()} saved` : `Added ${name.trim()}`, out, "admin"); onCancel(); }}>
          <DialogBody>
            <DialogTitle>{gallery ? "Edit gallery" : "New gallery"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <Field label="Site" required>
                <Dropdown value={options[loc] ?? ""} selectedOptions={loc ? [loc] : []} onOptionSelect={(_, d) => setLoc(d.optionValue ?? "")}>
                  {data.locations.map((l) => <Option key={l.id} value={l.id}>{l.name}</Option>)}
                </Dropdown>
              </Field>
              <Problems reason={out.ok ? undefined : out.reason} show={tried} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">{gallery ? "Save" : "Add gallery"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** A key date: a holiday, special event or other day. Leave the end empty for a single day. */
export function KeyDateDialog({ ctx, keyDate, onCancel }: { ctx: Ctx; keyDate?: KeyDate; onCancel(): void }) {
  const [name, setName] = useState(keyDate?.name ?? "");
  const [type, setType] = useState<number | undefined>(keyDateKind(keyDate?.type) ?? KeyDateType.Holiday);
  const [start, setStart] = useState(keyDate?.start ?? "");
  const [end, setEnd] = useState(keyDate?.end ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = saveKeyDate(keyDate, { name, type, start, end }, tempId);
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; if (out.patches.length || out.creates.length) ctx.apply(keyDate ? `${name.trim()} saved` : `Added ${name.trim()}`, out, "admin"); onCancel(); }}>
          <DialogBody>
            <DialogTitle>{keyDate ? "Edit key date" : "New key date"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <div className="gp-two is-wide-first">
                <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus  /></Field>
                <Choice label="Type" required value={type} options={KEY_DATE_TYPE_LABEL} onChange={setType} />
              </div>
              <div className="gp-two">
                <Field label="Date" required><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>
                <Field label="Until"><Input type="date" value={end} min={start || undefined} onChange={(_, d) => setEnd(d.value)} /></Field>
              </div>
              <Problems reason={out.ok ? undefined : out.reason} show={tried} />
            </DialogContent>
            <DialogActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button appearance="primary" type="submit">{keyDate ? "Save" : "Add key date"}</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** A plain confirmation for deletes (they can't be undone). */
export function ConfirmDialog({ title, body, action, onCancel, onConfirm }: { title: string; body: string; action: string; onCancel(): void; onConfirm(): void }) {
  useReturnFocus();
  return (
    <Dialog open modalType="alert" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>{body}</DialogContent>
          <DialogActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button className="gp-btn-danger" onClick={onConfirm}>{action}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

