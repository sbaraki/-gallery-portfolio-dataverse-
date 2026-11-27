/** Settings: Sites & galleries — where the museum's places are kept — the sites, the galleries in each, and the projects they host.
 *  Admins add and rename them and start projects in a gallery. Rules: domain/setup.ts. */
import { scheduleHealth } from "../domain/portfolio.ts";
import { Button, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip } from "@fluentui/react-components";
import { Add20Regular, Delete16Regular, Edit16Regular, ShieldCheckmark16Regular, Warning16Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { KEY_DATE_TYPE_LABEL, keyDateKind, PROJECT_TYPE_LABEL } from "../domain/choices.ts";
import { assessDataHealth, collectionLabel } from "../domain/dataHealth.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { removeGallery, removeKeyDate, removeLocation, subPhaseOf } from "../domain/setup.ts";
import { indexPortfolio, planProject, type Programme } from "../domain/stageGate.ts";
import { projectView } from "../domain/project.ts";
import type { Collection, Gallery, KeyDate, Location, PlanTemplate } from "../domain/types.ts";
import { FinishedSwitch, ProjectHealthPill, SaveErrorBar, UndoLink, formatSyncTime, keyDateClass } from "./bits.tsx";
import { isFinished } from "../domain/list.ts";
import { saveText, type Ctx } from "./ctx.ts";
import { ConfirmDialog, GalleryForm, KeyDateForm, LocationForm, RenameTemplateDialog } from "./setupForms.tsx";
import { describeTemplate, readTemplate, removeTemplate } from "../domain/templates.ts";
import { SpendingSettings } from "./SpendingSettings.tsx";
import { NotificationSettings } from "./NotificationSettings.tsx";

/** A phase's usual duration in plain words: "about 6 weeks", or days when it's shorter than a week. */
const about = (days: number) => (days >= 5 ? `about ${Math.round(days / 5)} week${Math.round(days / 5) === 1 ? "" : "s"}` : `${days} day${days === 1 ? "" : "s"}`);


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
  const views = useMemo(() => new Map(data.projects.map((p) => {
    const v = projectView(data, p, today);
    return [p.id, { ...v, schedule: scheduleHealth(v.schedule, programmes.get(p.id)!) }];
  })), [data, today, programmes]);

  const askRemove = (title: string, out: ReturnType<typeof removeGallery>, label: string) => {
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    setConfirm({ title, action: "Delete", body: "Can't be undone.", run: () => ctx.apply(label, out, "admin") });
  };

  return (
    <div className="gp-page gp-page-wide">
      <header className="gp-page-head">
        <div>
          <h1 className="gp-page-title">Settings</h1>
          <h2 className="gp-page-sub">Sites &amp; galleries</h2>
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

      <SaveErrorBar ctx={ctx} />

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
                            {hidden > 0 && <span className="gp-muted gp-small">{hidden} finished</span>}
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
              <TableHeaderCell className="gp-col-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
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

      <NotificationSettings ctx={ctx} />

      <h2 className="gp-page-sub gp-settings-section" id="templates">Plan templates</h2>
      <section className="gp-panel gp-panel-flush" aria-labelledby="templates">
        {templates.length ? (
          <Table size="small" className="gp-table" aria-label="Plan templates">
            <TableHeader><TableRow>
              <TableHeaderCell>Name</TableHeaderCell>
              <TableHeaderCell>Phases</TableHeaderCell>
              <TableHeaderCell className="gp-col-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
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

      {admin && <DataHealthSection ctx={ctx} programmes={[...programmes.values()]} />}

      <footer className="gp-page-foot">
        <span>{saveText(ctx.save) || (formatSyncTime(ctx.lastLoadedAt) ? `Updated ${formatSyncTime(ctx.lastLoadedAt)}` : "")}</span>
        <UndoLink ctx={ctx} />
        {!admin && <span className="gp-readonly">Read-only</span>}
      </footer>

      {loc && <LocationForm ctx={ctx} location={loc === "new" ? undefined : loc} onCancel={() => setLoc(undefined)} />}
      {gal && <GalleryForm ctx={ctx} gallery={gal.gallery} locationId={gal.locationId} onCancel={() => setGal(undefined)} />}
      {renaming && <RenameTemplateDialog ctx={ctx} template={renaming} onCancel={() => setRenaming(undefined)} />}
      {kd && <KeyDateForm ctx={ctx} keyDate={kd === "new" ? undefined : kd} onCancel={() => setKd(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}

/** Portfolio-wide integrity summary for admins: plan warnings per project plus Dataverse orphan/schema diagnostics. */
function DataHealthSection({ ctx, programmes }: { ctx: Ctx; programmes: Programme[] }) {
  const report = useMemo(() => assessDataHealth(programmes, ctx.diagnostics), [programmes, ctx.diagnostics]);
  const missingEntries = Object.entries(report.missingFields) as [Collection, string[]][];
  return (
    <>
      <h2 className="gp-page-sub gp-settings-section" id="data-health">Data health</h2>
      <section className="gp-panel" aria-labelledby="data-health">
        {!report.hasIssues ? (
          <p className="gp-health-ok">
            <ShieldCheckmark16Regular aria-hidden="true" />
            All checks passed across {programmes.length} {programmes.length === 1 ? "project" : "projects"}.
          </p>
        ) : (
          <>
            <p className="gp-health-head">
              <Warning16Regular aria-hidden="true" />
              {[
                report.warningCount ? `${report.warningCount} schedule ${report.warningCount === 1 ? "warning" : "warnings"}` : "",
                report.dropped ? `${report.dropped} orphaned ${report.dropped === 1 ? "row" : "rows"} skipped` : "",
                missingEntries.length || report.skippedTables.length ? "schema not up to date" : ""
              ].filter(Boolean).join(" · ")}
            </p>
            <ul className="gp-health-list">
              {report.projectIssues.map(({ project, warnings }) => (
                <li key={project.id}>
                  <div>
                    <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "project", id: project.id, tab: "plan" })}>
                      {project.name}
                    </button>
                  </div>
                  <ul className="gp-health-warns">
                    {warnings.map((w) => <li key={w}>{w}</li>)}
                  </ul>
                </li>
              ))}
              {report.dropped > 0 && (
                <li>
                  <span>{report.dropped} active {report.dropped === 1 ? "record was" : "records were"} skipped on load because a parent record is inactive or unreadable.</span>
                </li>
              )}
              {missingEntries.map(([c, fields]) => (
                <li key={c}>
                  <span>{collectionLabel(c)}: missing optional column{fields.length === 1 ? "" : "s"} ({fields.join(", ")}).</span>
                </li>
              ))}
              {report.skippedTables.map((t) => (
                <li key={t}>
                  <span>{collectionLabel(t)}: table not present in this environment yet.</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}
