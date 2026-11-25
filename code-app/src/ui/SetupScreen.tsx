/** Settings: Sites & galleries — where the museum's places are kept — the sites, the galleries in each, and the projects they host.
 *  Admins add and rename them and start projects in a gallery. Rules: domain/setup.ts. */
import { Button, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip } from "@fluentui/react-components";
import { Add20Regular, Delete16Regular, Edit16Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { KEY_DATE_TYPE_LABEL, keyDateKind, PROJECT_TYPE_LABEL } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { removeGallery, removeKeyDate, removeLocation, subPhaseOf } from "../domain/setup.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import { projectView } from "../domain/project.ts";
import type { Gallery, KeyDate, Location, PlanTemplate } from "../domain/types.ts";
import { FinishedSwitch, ProjectHealthPill, UndoLink, keyDateClass } from "./bits.tsx";
import { isFinished } from "../domain/list.ts";
import { saveText, type Ctx } from "./ctx.ts";
import { ConfirmDialog, GalleryForm, KeyDateForm, LocationForm, RenameTemplateDialog } from "./setupForms.tsx";
import { describeTemplate, readTemplate, removeTemplate } from "../domain/templates.ts";
import { SpendingSettings } from "./SpendingSettings.tsx";

/** A phase's usual length in plain words: "about 6 weeks", or days when it's shorter than a week. */
const about = (days: number) => (days >= 5 ? `about ${Math.round(days / 5)} week${Math.round(days / 5) === 1 ? "" : "s"}` : `${days} day${days === 1 ? "" : "s"}`);

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

type Confirm = { title: string; body?: string; action: string; run(): void };

export function SetupScreen({ ctx }: { ctx: Ctx }) {
  const { data, today } = ctx;
  const admin = ctx.can("admin");
  const [loc, setLoc] = useState<Location | "new">();
  const [gal, setGal] = useState<{ gallery?: Gallery; locationId?: string }>();
  const [confirm, setConfirm] = useState<Confirm>();
  const [kd, setKd] = useState<KeyDate | "new">();
  const [renaming, setRenaming] = useState<PlanTemplate>();
  const templates = useMemo(() => [...data.templates].sort((a, b) => a.name.localeCompare(b.name)), [data.templates]);
  const keyDates = useMemo(() => [...data.keyDates].sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.name.localeCompare(b.name)), [data.keyDates]);
  // Key dates pile up year on year: upcoming (and current) by default, past ones a tab away, latest first.
  const [kdWhen, setKdWhen] = useState<"upcoming" | "past">("upcoming");
  const isPast = (k: KeyDate) => !!k.start && (k.end ?? k.start) < today;
  const pastKeyDates = keyDates.filter(isPast).reverse();
  const upcomingKeyDates = keyDates.filter((k) => !isPast(k));
  const shownKeyDates = kdWhen === "past" ? pastKeyDates : upcomingKeyDates;
  // Finished projects stay out of the site tables until asked for.
  const [showFinished, setShowFinished] = useState(false);
  const finishedCount = data.projects.filter(isFinished).length;
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programmes = useMemo(() => new Map(data.projects.map((p) => [p.id, planProject(p, ix, today)])), [data, ix, today]);
  const views = useMemo(() => new Map(data.projects.map((p) => [p.id, projectView(data, p, today)])), [data, today]);

  const askRemove = (title: string, out: ReturnType<typeof removeGallery>, label: string) => {
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    setConfirm({ title, action: "Delete", body: "This can't be undone.", run: () => ctx.apply(label, out, "admin") });
  };

  return (
    <div className="gp-page gp-page-wide">
      <header className="gp-page-head">
        <div>
          <h1 className="gp-page-title">Settings</h1>
          <h2 className="gp-page-sub">Sites &amp; galleries</h2>
          <p className="gp-page-meta">{plural(data.locations.length, "site")} · {plural(data.galleries.length, "gallery", "galleries")} · {plural(data.projects.length, "project")}</p>
        </div>
        <div className="gp-page-pills">
          <FinishedSwitch count={finishedCount} on={showFinished} onChange={setShowFinished} />
        {admin && (<>
            <Button icon={<Add20Regular />} onClick={() => setLoc("new")}>New site</Button>
            <Button icon={<Add20Regular />} disabled={!data.locations.length} onClick={() => setGal({})}>New gallery</Button>
            <Button appearance="primary" icon={<Add20Regular />} disabled={!data.galleries.length} onClick={() => ctx.newProject()}>New project</Button>
        </>)}
        </div>
      </header>

      {!data.locations.length && (
        <section className="gp-panel"><p>No sites yet.</p>
          {admin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => setLoc("new")}>Add site</Button>}</section>
      )}

      {data.locations.map((l) => {
        const galleries = data.galleries.filter((g) => g.locationId === l.id);
        return (
          <section key={l.id} className="gp-panel gp-panel-flush gp-site">
            <div className="gp-tabletools">
              <span className="gp-swatch" style={{ background: l.color ?? "var(--gp-line)" }} aria-hidden="true" />
              <h2>{l.name}</h2>
              {l.code && <span className="gp-pill is-neutral">{l.code}</span>}
              <span className="gp-muted gp-small">{plural(galleries.length, "gallery", "galleries")}</span>
              <span className="gp-spacer" />
              {admin && <>
                <Button size="small" icon={<Add20Regular />} onClick={() => setGal({ locationId: l.id })}>Gallery</Button>
                <Button size="small" icon={<Edit16Regular />} onClick={() => setLoc(l)}>Edit</Button>
                <Tooltip content={`Delete ${l.name}`} relationship="label">
                  <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => askRemove(`Delete ${l.name}?`, removeLocation(l, data), `Deleted ${l.name}`)} />
                </Tooltip>
              </>}
            </div>
            {galleries.length ? (
              <Table size="small" className="gp-table gp-setup-table" aria-label={`Projects at ${l.name}`}>
                <TableHeader><TableRow>
                  <TableHeaderCell>Project</TableHeaderCell>
                  <TableHeaderCell>Type</TableHeaderCell>
                  <TableHeaderCell>Runs</TableHeaderCell>
                  <TableHeaderCell>Current phase</TableHeaderCell>
                  <TableHeaderCell>Health</TableHeaderCell>
                </TableRow></TableHeader>
                <TableBody>
                  {galleries.flatMap((g) => {
                    const all = data.projects.filter((p) => p.galleryId === g.id);
                    const hidden = showFinished ? 0 : all.filter(isFinished).length;
                    const projects = all.filter((p) => showFinished || !isFinished(p)).sort((a, b) => (a.opening ?? "9999").localeCompare(b.opening ?? "9999") || a.name.localeCompare(b.name));
                    return [
                      <TableRow key={g.id} className="gp-setup-gallery">
                        <TableCell colSpan={5}>
                          <div className="gp-setup-galhead">
                            <span className="gp-setup-galname">{g.name}</span>
                            <span className="gp-muted gp-small">
                              {projects.length ? plural(projects.length, "project") : hidden ? "No current projects" : "No projects"}
                              {hidden > 0 && ` · ${hidden} finished`}
                            </span>
                            <span className="gp-spacer" />
                            {admin && <>
                              <Button size="small" appearance="subtle" icon={<Add20Regular />} onClick={() => ctx.newProject(g.id)}>Project</Button>
                              <Tooltip content={`Edit ${g.name}`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setGal({ gallery: g })} />
                              </Tooltip>
                              <Tooltip content={`Delete ${g.name}`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => askRemove(`Delete ${g.name}?`, removeGallery(g, data), `Deleted ${g.name}`)} />
                              </Tooltip>
                            </>}
                          </div>
                        </TableCell>
                      </TableRow>,
                      ...projects.map((p) => {
                        const prog = programmes.get(p.id)!;
                        return (
                          <TableRow key={p.id} className="gp-setup-project">
                            <TableCell>
                              <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "project", id: p.id, tab: "plan" })}>{p.name}</button>
                            </TableCell>
                            <TableCell>{PROJECT_TYPE_LABEL[p.type ?? 0] ?? "Project"}</TableCell>
                            <TableCell>
                              {p.opening ? (p.closing ? fmtRange(p.opening, p.closing) : `Opens ${fmtDay(p.opening)}`) : <span className="gp-muted">Opening not set</span>}
                            </TableCell>
                            <TableCell>{prog.currentGate?.phase.name ?? <span className="gp-muted">{prog.phases.length ? "All gates passed" : "No phases yet"}</span>}</TableCell>
                            <TableCell><ProjectHealthPill view={views.get(p.id)!} /></TableCell>
                          </TableRow>
                        );
                      }),
                    ];
                  })}
                </TableBody>
              </Table>
            ) : <p className="gp-empty">No galleries yet.</p>}
          </section>
        );
      })}

      <h2 className="gp-page-sub gp-settings-section" id="key-dates">Key dates</h2>
      <section className="gp-panel gp-panel-flush" aria-labelledby="key-dates">
        <div className="gp-tabletools">
          <TabList size="small" selectedValue={kdWhen} onTabSelect={(_, d) => setKdWhen(d.value as "upcoming" | "past")} aria-label="Show">
            <Tab value="upcoming">Upcoming ({upcomingKeyDates.length})</Tab>
            <Tab value="past">Past ({pastKeyDates.length})</Tab>
          </TabList>
          <span className="gp-spacer" />
          {admin && <Button size="small" icon={<Add20Regular />} onClick={() => setKd("new")}>Key date</Button>}
        </div>
        {shownKeyDates.length ? (
          <Table size="small" className="gp-table" aria-label="Key dates">
            <TableHeader><TableRow>
              <TableHeaderCell>Name</TableHeaderCell>
              <TableHeaderCell>Type</TableHeaderCell>
              <TableHeaderCell>When</TableHeaderCell>
              <TableHeaderCell className="gp-col-actions"><span className="gp-sr">Actions</span></TableHeaderCell>
            </TableRow></TableHeader>
            <TableBody>
              {shownKeyDates.map((k) => (
                <TableRow key={k.id}>
                  <TableCell><span className="gp-cell-main">{k.name}</span></TableCell>
                  <TableCell><span className={"gp-kd-chip " + keyDateClass(k.type)}>{KEY_DATE_TYPE_LABEL[keyDateKind(k.type) ?? 0] ?? "Other"}</span></TableCell>
                  <TableCell>{k.start ? (k.end ? fmtRange(k.start, k.end) : fmtDay(k.start)) : <span className="gp-muted">No date</span>}</TableCell>
                  <TableCell>
                    {admin && (
                      <div className="gp-actions-cell">
                        <Button size="small" icon={<Edit16Regular />} onClick={() => setKd(k)}>Edit</Button>
                        <Tooltip content={`Delete ${k.name}`} relationship="label">
                          <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => askRemove(`Delete ${k.name}?`, removeKeyDate(k), `Deleted ${k.name}`)} />
                        </Tooltip>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : <p className="gp-empty">{keyDates.length ? (kdWhen === "past" ? "No past key dates." : "Nothing coming up.") : "No key dates yet."}</p>}
      </section>

      <SpendingSettings ctx={ctx} />

      <h2 className="gp-page-sub gp-settings-section" id="templates">Plan templates</h2>
      <section className="gp-panel gp-panel-flush" aria-labelledby="templates">
        {templates.length ? (
          <Table size="small" className="gp-table" aria-label="Plan templates">
            <TableHeader><TableRow>
              <TableHeaderCell>Name</TableHeaderCell>
              <TableHeaderCell>Phases</TableHeaderCell>
              <TableHeaderCell className="gp-col-actions"><span className="gp-sr">Actions</span></TableHeaderCell>
            </TableRow></TableHeader>
            <TableBody>
              {templates.map((t) => {
                const plan = readTemplate(t);
                return (
                  <TableRow key={t.id}>
                    <TableCell><span className="gp-cell-main">{t.name}</span></TableCell>
                    <TableCell>
                      <details className="gp-tpl">
                        <summary>{describeTemplate(plan)}</summary>
                        <ul>
                          {plan.phases.map((ph) => (
                            <li key={ph.name}>
                              <b>{ph.name}</b> <span className="gp-muted">{subPhaseOf(ph, plan.phases) ? `sub-phase of ${subPhaseOf(ph, plan.phases)} · ` : ""}{about(ph.days)}{ph.approver ? ` · ${ph.approver}` : ""}</span>
                              {ph.requirements.length > 0 && <ul>{ph.requirements.map((r) => <li key={r.name}>{r.name}{r.criteria.length ? <span className="gp-muted"> · {r.criteria.length} checklist item{r.criteria.length === 1 ? "" : "s"}</span> : null}</li>)}</ul>}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </TableCell>
                    <TableCell>
                      {admin && (
                        <div className="gp-actions-cell">
                          <Button size="small" icon={<Edit16Regular />} onClick={() => setRenaming(t)}>Rename</Button>
                          <Tooltip content={`Delete ${t.name}`} relationship="label">
                            <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => askRemove(`Delete ${t.name}?`, removeTemplate(t), `Deleted ${t.name}`)} />
                          </Tooltip>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : <p className="gp-empty">No templates yet.</p>}
      </section>

      <footer className="gp-page-foot">
        <span>{saveText(ctx.save)}</span>
        <UndoLink ctx={ctx} />
        {!admin && <span className="gp-readonly">View only</span>}
      </footer>

      {loc && <LocationForm ctx={ctx} location={loc === "new" ? undefined : loc} onCancel={() => setLoc(undefined)} />}
      {gal && <GalleryForm ctx={ctx} gallery={gal.gallery} locationId={gal.locationId} onCancel={() => setGal(undefined)} />}
      {renaming && <RenameTemplateDialog ctx={ctx} template={renaming} onCancel={() => setRenaming(undefined)} />}
      {kd && <KeyDateForm ctx={ctx} keyDate={kd === "new" ? undefined : kd} onCancel={() => setKd(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}
