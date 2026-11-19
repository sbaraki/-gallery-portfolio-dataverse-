/** Setup dialogs: new project (with its phase plan), project details, phases, gates, sites and galleries.
 *  The rules (domain/setup.ts, domain/stageGate.ts) decide; these dialogs show their refusals and warnings live. */
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar,
  MessageBarBody, Option, OptionGroup, Textarea
} from "@fluentui/react-components";
import { useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import {
  KEY_DATE_TYPE_LABEL, KeyDateType, PHASE_ORDER, PHASE_TYPE_LABEL, PROJECT_TYPE_LABEL, ProjectType, RECORD_STATUS_LABEL
} from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  DEFAULT_FORUM, addPhase, checkPlan, createProject, defaultTypes, draftPlan, gateLabel, isGated, removeProject, renamePhase,
  saveGallery, saveGateDetails, saveKeyDate, saveLocation, saveProjectDetails, type PlanRow
} from "../domain/setup.ts";
import { indexPortfolio, reschedulePhase, setPhaseStatus, type Changes, type Outcome, type PhasePlan } from "../domain/stageGate.ts";
import type { Gallery, Gate, KeyDate, Location, Portfolio, Project } from "../domain/types.ts";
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
    <Field label="Gallery" required hint={data.galleries.length ? undefined : "Add a site and a gallery under Settings (the gear, top right) first."}>
      <Dropdown value={g?.name ?? ""} selectedOptions={value ? [value] : []} placeholder="Choose a gallery"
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
  const [type, setType] = useState<number>(ProjectType.Exhibition);
  const [budget, setBudget] = useState("");
  const [start, setStart] = useState("");
  const [opening, setOpening] = useState("");
  const [closing, setClosing] = useState("");
  const [forum, setForum] = useState(DEFAULT_FORUM);
  const [criteria, setCriteria] = useState(true);
  const [types, setTypes] = useState<number[]>(() => defaultTypes(ProjectType.Exhibition));
  /** Rows the planner has edited by hand; untouched rows follow the draft. */
  const [edits, setEdits] = useState<Record<number, Partial<PlanRow>>>({});
  const [tried, setTried] = useState(false);
  useReturnFocus();

  const draft = useMemo(() => draftPlan({ types, start: start || undefined, opening: opening || undefined, closing: type === ProjectType.Permanent ? undefined : closing || undefined, today }),
    [types, start, opening, closing, type, today]);
  const rows: PlanRow[] = draft.map((r) => ({ ...r, ...edits[r.type] }));
  const input = { name, galleryId: gallery, type, budget: num(budget), opening: opening || undefined,
    closing: type === ProjectType.Permanent ? undefined : closing || undefined, forum, criteria };
  const check = checkPlan(rows, input);
  const out = useMemo(() => createProject(input, rows, data, tempId), // eslint-disable-line react-hooks/exhaustive-deps
    [JSON.stringify(input), JSON.stringify(rows), data]);
  const edit = (t: number, patch: Partial<PlanRow>) => setEdits((e) => ({ ...e, [t]: { ...e[t], ...patch } }));
  const toggle = (t: number, on: boolean) => setTypes((ts) => PHASE_ORDER.filter((x) => (x === t ? on : ts.includes(x))));
  const setKind = (t: number) => { setType(t); setTypes(defaultTypes(t)); setEdits({}); if (t === ProjectType.Permanent) setClosing(""); };
  const datesEdited = Object.values(edits).some((e) => e.start !== undefined || e.end !== undefined);

  const submit = () => {
    setTried(true);
    if (!out.ok) return;
    const id = String(out.creates[0].record.id);
    ctx.apply(`Created ${name.trim()}`, out, "admin");
    onCreated(id);
  };

  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog gp-dialog-wide">
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <DialogBody>
            <DialogTitle>New project</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">Creates the project with a gate closing each phase. Opening and closing are public days.</p>
              {/* Name and budget share a row so the phase plan fits without scrolling on a laptop screen. */}
              <div className="gp-two is-wide-first">
                <Field label="Project name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus placeholder="e.g. Northern Lights: Arctic Photography" /></Field>
                <Field label="Approved budget (CAD)"><Input value={budget} onChange={(_, d) => setBudget(d.value)} inputMode="numeric" contentBefore="$" /></Field>
              </div>
              <div className="gp-two">
                <GalleryField data={data} value={gallery} onChange={setGallery} />
                <Choice label="Kind" value={type} options={PROJECT_TYPE_LABEL} onChange={(v) => setKind(v ?? ProjectType.Exhibition)} required />
              </div>
              <div className="gp-three">
                <Field label="Work starts">
                  <Input type="date" value={start} onChange={(_, d) => setStart(d.value)} />
                </Field>
                <Field label={type === ProjectType.Permanent ? "Opening milestone" : "Opening"}>
                  <Input type="date" value={opening} onChange={(_, d) => setOpening(d.value)} />
                </Field>
                {type !== ProjectType.Permanent && (
                  <Field label="Closing">
                    <Input type="date" value={closing} onChange={(_, d) => setClosing(d.value)} />
                  </Field>
                )}
              </div>
              <fieldset className="gp-planedit gp-form-group">
                <legend>Phase plan and gates</legend>
                <div className="gp-planedit-head" aria-hidden="true"><span /><span>Phase</span><span>Starts</span><span>Ends (gate)</span></div>
                {PHASE_ORDER.map((t) => {
                  const on = types.includes(t);
                  const r = rows.find((x) => x.type === t);
                  return (
                    <div key={t} className={"gp-planedit-row" + (on ? "" : " is-off")}>
                      <Checkbox checked={on} onChange={(_, d) => toggle(t, !!d.checked)} aria-label={`Include ${PHASE_TYPE_LABEL[t]}`} />
                      <Input size="small" value={r?.name ?? PHASE_TYPE_LABEL[t]} disabled={!on} aria-label={`${PHASE_TYPE_LABEL[t]} name`}
                        onChange={(_, d) => edit(t, { name: d.value })}
                        contentAfter={isGated(t) ? <span className="gp-muted gp-small">{gateLabel(t)}</span> : <span className="gp-muted gp-small">no gate</span>} />
                      <Input size="small" type="date" value={r?.start ?? ""} disabled={!on} aria-label={`${PHASE_TYPE_LABEL[t]} start`}
                        onChange={(_, d) => edit(t, { start: d.value || undefined })} />
                      <Input size="small" type="date" value={r?.end ?? ""} disabled={!on} aria-label={`${PHASE_TYPE_LABEL[t]} end`}
                        onChange={(_, d) => edit(t, { end: d.value || undefined })} />
                    </div>
                  );
                })}
                <div className="gp-planedit-gates">
                  <Field label="Gates decided by" orientation="horizontal"><Input size="small" value={forum} onChange={(_, d) => setForum(d.value)} /></Field>
                </div>
                <div className="gp-planedit-foot">
                  <Checkbox checked={criteria} onChange={(_, d) => setCriteria(!!d.checked)} label="Start each gate with the standard exit criteria" />
                  {datesEdited && <Button size="small" appearance="subtle" onClick={() => setEdits((e) => Object.fromEntries(Object.entries(e).flatMap(([k, v]) => (v.name !== undefined ? [[k, { name: v.name }]] : []))))}>Redraft dates</Button>}
                </div>
              </fieldset>
              <Problems reason={out.ok ? undefined : out.reason} warnings={check.reason ? [] : check.warnings} show={tried || !!check.reason} />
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

/* --------------------------------------------------------- project details */

export function ProjectDetailsDialog({ ctx, project, onCancel, onDeleted }: { ctx: Ctx; project: Project; onCancel(): void; onDeleted(): void }) {
  const { data } = ctx;
  const [name, setName] = useState(project.name);
  const [gallery, setGallery] = useState(project.galleryId);
  const [type, setType] = useState<number>(project.type ?? ProjectType.Exhibition);
  const [status, setStatus] = useState<number | undefined>(project.status);
  const [budget, setBudget] = useState(project.budget !== undefined ? String(project.budget) : "");
  const [progress, setProgress] = useState(project.progress !== undefined ? String(project.progress) : "");
  const [opening, setOpening] = useState(project.opening ?? "");
  const [closing, setClosing] = useState(project.closing ?? "");
  const [tried, setTried] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useReturnFocus();
  const out = saveProjectDetails(project, {
    name, galleryId: gallery, type, status, budget: num(budget), progress: num(progress),
    opening: opening || undefined, closing: type === ProjectType.Permanent ? undefined : closing || undefined
  }, data);
  const del = useMemo(() => removeProject(project, data), [project, data]);
  const moved = opening !== (project.opening ?? "");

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
              <p className="gp-dialog-sub">Phase dates are planned on the Plan tab; the project's own start and end follow them.</p>
              <Field label="Project name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-two">
                <GalleryField data={data} value={gallery} onChange={setGallery} />
                <Choice label="Kind" value={type} options={PROJECT_TYPE_LABEL} onChange={(v) => setType(v ?? ProjectType.Exhibition)} required />
              </div>
              <div className="gp-three">
                <Choice label="Status" value={status} options={RECORD_STATUS_LABEL} onChange={setStatus} />
                <Field label="Budget (CAD)"><Input value={budget} onChange={(_, d) => setBudget(d.value)} inputMode="numeric" contentBefore="$" /></Field>
                <Field label="Progress"><Input value={progress} onChange={(_, d) => setProgress(d.value)} inputMode="numeric" contentAfter="%" /></Field>
              </div>
              <div className="gp-two">
                <Field label={type === ProjectType.Permanent ? "Opening milestone" : "Opening"}
                  hint={moved ? "The opening only moves when you move it: check the last gate still fits." : undefined}>
                  <Input type="date" value={opening} onChange={(_, d) => setOpening(d.value)} />
                </Field>
                {type !== ProjectType.Permanent
                  ? <Field label="Closing"><Input type="date" value={closing} onChange={(_, d) => setClosing(d.value)} /></Field>
                  : <p className="gp-muted gp-small gp-self-end">A permanent project has no closing.</p>}
              </div>
              <Problems reason={out.ok ? undefined : out.reason} show={tried} />
              <details className="gp-danger gp-form-group">
                <summary>Delete this project</summary>
                {del.ok ? (
                  deleting ? (
                    <div className="gp-danger-body">
                      <p>This permanently deletes {project.name} with its {data.phases.filter((p) => p.projectId === project.id).length} phases, gates, criteria and RAID items. It can't be undone.</p>
                      <div className="gp-actions">
                        <Button onClick={() => setDeleting(false)}>Keep it</Button>
                        <Button className="gp-btn-danger" onClick={() => { ctx.apply(`Deleted ${project.name}`, del, "admin"); onDeleted(); }}>Delete permanently</Button>
                      </div>
                    </div>
                  ) : <div className="gp-danger-body"><p className="gp-muted">Use this for a duplicate or a mistake. Nothing has been decided or spent on it yet.</p>
                    <Button onClick={() => setDeleting(true)}>Delete project…</Button></div>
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
  const [criteria, setCriteria] = useState(true);
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = type === undefined ? { ok: false as const, reason: "Choose a phase type." }
    : addPhase(project, data, { type, name, start: start || undefined, end: end || undefined, criteria }, tempId);
  const options = Object.fromEntries(missing.map((t) => [t, PHASE_TYPE_LABEL[t]]));
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (out.ok) { ctx.apply(`Added ${name.trim() || PHASE_TYPE_LABEL[type!]}`, out, "admin"); onCancel(); } }}>
          <DialogBody>
            <DialogTitle>Add a phase</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">It takes its place in the canonical order{type !== undefined && isGated(type) ? `, closed by ${gateLabel(type)}` : ""}.</p>
              <div className="gp-two">
                <Choice label="Phase" value={type} options={options} onChange={setType} required />
                <Field label="Name"><Input value={name} placeholder={type !== undefined ? PHASE_TYPE_LABEL[type] : ""} onChange={(_, d) => setName(d.value)} /></Field>
              </div>
              <div className="gp-two">
                <Field label="Starts"><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>
                <Field label="Ends (gate date)"><Input type="date" value={end} onChange={(_, d) => setEnd(d.value)} /></Field>
              </div>
              {type !== undefined && isGated(type) && <Checkbox checked={criteria} onChange={(_, d) => setCriteria(!!d.checked)} label="Start the gate with the standard exit criteria" />}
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
      ? (start && end ? reschedulePhase(ix.phasesByProject.get(ph.projectId) ?? [], ix.gateByPhase, ph.id, start, end) : { ok: false, reason: "Give both a start and an end date." })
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
              <p className="gp-dialog-sub">{PHASE_TYPE_LABEL[ph.type ?? 0] ?? "Phase"}{plan.gate ? ` · closed by ${plan.gate.label ?? plan.gate.name}, which moves with its last day` : ""}{plan.locked ? ` · locked until ${plan.waitsOn?.label ?? "the previous gate"} passes` : ""}</p>
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-three">
                <Field label="Starts" hint={ph.baselineStart ? `Baseline ${fmtDay(ph.baselineStart, true)}` : undefined}><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>
                <Field label="Ends (gate date)" hint={ph.baselineEnd ? `Baseline ${fmtDay(ph.baselineEnd, true)}` : undefined}><Input type="date" value={end} onChange={(_, d) => setEnd(d.value)} /></Field>
                <Choice label="Status" value={status} options={RECORD_STATUS_LABEL} onChange={setStatus} />
              </div>
              {pushes.length > 0 && <MessageBar intent="info" layout="multiline"><MessageBarBody><b>This pushes later phases:</b>{pushes.map((s) => <div key={s}>{s}</div>)}</MessageBarBody></MessageBar>}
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
  const [name, setName] = useState(gate.name);
  const [forum, setForum] = useState(gate.forum ?? "");
  const [note, setNote] = useState(gate.criteriaNote ?? "");
  const [tried, setTried] = useState(false);
  useReturnFocus();
  const out = saveGateDetails(gate, { name, forum, criteriaNote: note });
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onCancel(); }}>
      <DialogSurface className="gp-dialog">
        <form onSubmit={(e) => { e.preventDefault(); setTried(true); if (!out.ok) return; if (out.patches.length) ctx.apply(`${gate.label ?? name} saved`, out, "admin"); onCancel(); }}>
          <DialogBody>
            <DialogTitle>Edit {gate.label ?? "gate"}</DialogTitle>
            <DialogContent className="gp-dialog-body">
              <p className="gp-dialog-sub">Its date is its phase's last day{gate.due ? ` (${fmtDay(gate.due)})` : ""}: edit the phase to move it.</p>
              <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <Field label="Forum" hint="The committee or person who decides this gate."><Input value={forum} onChange={(_, d) => setForum(d.value)} /></Field>
              <Field label="Note for the decision"><Textarea value={note} onChange={(_, d) => setNote(d.value)} rows={3} resize="vertical" /></Field>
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
              <Field label="Site name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus /></Field>
              <div className="gp-two is-code-first">
                <Field label="Code" hint="Short, e.g. MB."><Input value={code} onChange={(_, d) => setCode(d.value)} maxLength={6} /></Field>
                <Field label="Colour on the roadmap">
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
              <Field label="Gallery name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus placeholder="e.g. Gallery 210 · Photography" /></Field>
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

/** A key date: a closure, holiday or special event. Leave the end empty for a single day. */
export function KeyDateDialog({ ctx, keyDate, onCancel }: { ctx: Ctx; keyDate?: KeyDate; onCancel(): void }) {
  const [name, setName] = useState(keyDate?.name ?? "");
  const [type, setType] = useState<number | undefined>(keyDate?.type ?? KeyDateType.Closure);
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
                <Field label="Name" required><Input value={name} onChange={(_, d) => setName(d.value)} autoFocus placeholder="e.g. Winter closure" /></Field>
                <Choice label="Type" required value={type} options={KEY_DATE_TYPE_LABEL} onChange={setType} />
              </div>
              <div className="gp-two">
                <Field label="Date" required><Input type="date" value={start} onChange={(_, d) => setStart(d.value)} /></Field>
                <Field label="Until" hint="Leave empty for a single day."><Input type="date" value={end} min={start || undefined} onChange={(_, d) => setEnd(d.value)} /></Field>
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

