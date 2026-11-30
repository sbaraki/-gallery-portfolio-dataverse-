/** Settings: tabbed administration workspace — Sites & Galleries, Key Dates, Plan Templates, Approvals, Email & Data Health. */
import { Button, Dropdown, Input, Option, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip } from "@fluentui/react-components";
import { Add20Regular, Delete16Regular, Edit16Regular, Open16Regular, ShieldCheckmark16Regular, Warning16Regular } from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KEY_DATE_TYPE_LABEL, KeyDateType, keyDateKind } from "../domain/choices.ts";
import { assessDataHealth, collectionLabel } from "../domain/dataHealth.ts";
import { fmtDay } from "../domain/dates.ts";
import { removeGallery, removeKeyDate, removeLocation, saveGallery, saveKeyDate, subPhaseOf } from "../domain/setup.ts";
import { tempId } from "../data/store.ts";
import { indexPortfolio, planProject, type Programme } from "../domain/stageGate.ts";
import type { Collection, Gallery, KeyDate, Location, PlanTemplate } from "../domain/types.ts";
import { formatSyncTime, SaveErrorBar, SyncFooter, keyDateClass } from "./bits.tsx";
import { LiveAddRow, LiveEditActions, LiveNoteRow, LiveRowActions, useLiveGrid } from "./LiveGrid.tsx";
import { isFinished } from "../domain/list.ts";
import type { Ctx } from "./ctx.ts";
import { ConfirmDialog, GalleryForm, KeyDateForm, LocationForm, RenameTemplateDialog } from "./setupForms.tsx";
import { describeTemplate, readTemplate, removeTemplate } from "../domain/templates.ts";
import { SpendingSettings } from "./SpendingSettings.tsx";
import { NotificationSettings } from "./NotificationSettings.tsx";

/** A phase's usual duration in plain words: "about 6 weeks", or days when it's shorter than a week. */
const about = (days: number) => (days >= 5 ? `about ${Math.round(days / 5)} week${Math.round(days / 5) === 1 ? "" : "s"}` : `${days} day${days === 1 ? "" : "s"}`);

type SettingsTab = "places" | "keydates" | "templates" | "system";
type Confirm = { title: string; body?: string; action: string; run(): void };

export function SetupScreen({ ctx }: { ctx: Ctx }) {
  const { data, today } = ctx;
  const admin = ctx.can("admin");
  const [tab, setTab] = useState<SettingsTab>("places");
  const [loc, setLoc] = useState<Location | "new">();
  const [gal, setGal] = useState<{ gallery?: Gallery; locationId?: string }>();
  const [confirm, setConfirm] = useState<Confirm>();
  const [kd, setKd] = useState<KeyDate | "new">();
  const [renaming, setRenaming] = useState<PlanTemplate>();
  const templates = useMemo(() => [...data.templates].sort((a, b) => a.name.localeCompare(b.name)), [data.templates]);
  const keyDates = useMemo(() => [...data.keyDates].sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.name.localeCompare(b.name)), [data.keyDates]);
  const [kdWhen, setKdWhen] = useState<"upcoming" | "past">("upcoming");
  const isPast = (k: KeyDate) => !!k.start && (k.end ?? k.start) < today;
  const pastKeyDates = keyDates.filter(isPast).reverse();
  const upcomingKeyDates = keyDates.filter((k) => !isPast(k));
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today)), [data, ix, today]);

  const askRemove = (title: string, out: ReturnType<typeof removeGallery>, label: string) => {
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    setConfirm({ title, action: "Delete", body: "Can't be undone.", run: () => ctx.apply(label, out, "admin") });
  };

  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (pageRef.current) pageRef.current.scrollTop = 0; }, [tab]);

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader gp-pageheader-tabs">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Settings</h1>
            {tab === "places" && admin && (
              <Button appearance="primary" icon={<Add20Regular />} onClick={() => setLoc("new")}>New site</Button>
            )}
          </header>
          <TabList className="gp-page-tabs" selectedValue={tab} aria-label="Settings sections"
            onTabSelect={(_, d) => setTab(d.value as SettingsTab)}>
            <Tab value="places">Sites &amp; galleries</Tab>
            <Tab value="keydates">Key dates</Tab>
            <Tab value="templates">Plan templates</Tab>
            <Tab value="system">Configuration</Tab>
          </TabList>
        </div>
      </div>

      <div className="gp-page gp-page-wide">
      <SaveErrorBar ctx={ctx} />

      {tab === "places" && (
        <div className="gp-settings-stack">
          {!data.locations.length && (
            <section className="gp-panel"><p className="gp-muted">No sites yet.</p>
              {admin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => setLoc("new")}>Add site</Button>}</section>
          )}
          {data.locations.map((l) => (
            <SiteGalleriesCard key={l.id} ctx={ctx} location={l} admin={admin}
              onEditSite={() => setLoc(l)}
              onDeleteSite={() => askRemove(`Delete ${l.name}?`, removeLocation(l, data), `Deleted ${l.name}`)}
              onEditGallery={(g) => setGal({ gallery: g })}
              onDeleteGallery={(g) => askRemove(`Delete ${g.name}?`, removeGallery(g, data), `Deleted ${g.name}`)} />
          ))}
        </div>
      )}

      {tab === "keydates" && (
        <KeyDatesGrid ctx={ctx} admin={admin} upcoming={upcomingKeyDates} past={pastKeyDates} when={kdWhen} onWhen={setKdWhen}
          onFormEdit={(k) => setKd(k)} onRemove={(k) => askRemove(`Delete ${k.name}?`, removeKeyDate(k), `Deleted ${k.name}`)} />
      )}

      {tab === "templates" && (
        <section className="gp-panel gp-panel-flush" aria-label="Plan templates">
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
                            <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setRenaming(t)}>Rename</Button>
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
          ) : <p className="gp-empty">No templates yet. Save any project's plan as a template from its Plan tab.</p>}
        </section>
      )}

      {tab === "system" && (
        <div className="gp-settings-stack">
          <SpendingSettings ctx={ctx} />
          <NotificationSettings ctx={ctx} />
          {admin && <DataHealthSection ctx={ctx} programmes={programmes} />}
        </div>
      )}

      <SyncFooter ctx={ctx} extra={!admin ? <span className="gp-readonly">Read-only</span> : undefined} />

      {loc && <LocationForm ctx={ctx} location={loc === "new" ? undefined : loc} onCancel={() => setLoc(undefined)} />}
      {gal && <GalleryForm ctx={ctx} gallery={gal.gallery} locationId={gal.locationId} onCancel={() => setGal(undefined)} />}
      {renaming && <RenameTemplateDialog ctx={ctx} template={renaming} onCancel={() => setRenaming(undefined)} />}
      {kd && <KeyDateForm ctx={ctx} keyDate={kd === "new" ? undefined : kd} onCancel={() => setKd(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
      </div>
    </div>
  );
}

/** Live-grid Site & Galleries card: inline rename/quick-add galleries plus quick navigation to the Gallery inspector. */
function SiteGalleriesCard({ ctx, location: l, admin, onEditSite, onDeleteSite, onEditGallery, onDeleteGallery }: {
  ctx: Ctx; location: Location; admin: boolean;
  onEditSite(): void; onDeleteSite(): void; onEditGallery(g: Gallery): void; onDeleteGallery(g: Gallery): void;
}) {
  const { data } = ctx;
  const galleries = useMemo(() => data.galleries.filter((g) => g.locationId === l.id), [data.galleries, l.id]);
  const makeDraft = useCallback((g?: Gallery) => ({ name: g?.name ?? "" }), []);
  const validate = useCallback((d: { name: string }, g?: Gallery) =>
    saveGallery(g, { name: d.name, locationId: l.id }, data, tempId), [l.id, data]);
  const grid = useLiveGrid<Gallery, { name: string }>({
    ctx, rows: galleries, canEdit: admin, need: "admin", makeDraft, validate,
    label: (d, g) => (g ? `${d.name.trim()} saved` : `${d.name.trim()} added`),
    onRemove: admin ? onDeleteGallery : undefined
  });

  return (
    <section className="gp-panel gp-panel-flush gp-site">
      <div className="gp-tabletools">
        <span className="gp-swatch" style={{ background: l.color ?? "var(--gp-line)" }} aria-hidden="true" />
        <h2>{l.name}</h2>
        <span className="gp-spacer" />
        {admin && (
          <>
            <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={onEditSite}>Edit</Button>
            <Tooltip content={`Delete ${l.name}`} relationship="label">
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={onDeleteSite} />
            </Tooltip>
          </>
        )}
      </div>
      <div className="gp-lg-wrap">
        <Table size="small" className="gp-table gp-setup-table gp-lg-table" aria-label={`Galleries at ${l.name}`}>
          <TableHeader><TableRow>
            <TableHeaderCell>Gallery</TableHeaderCell>
            <TableHeaderCell className="gp-col-s gp-num">Active</TableHeaderCell>
            <TableHeaderCell className="gp-col-s gp-num">Finished</TableHeaderCell>
            <TableHeaderCell className="gp-col-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {galleries.map((g, i) => {
              const all = data.projects.filter((p) => p.galleryId === g.id);
              const fin = all.filter(isFinished).length;
              const active = all.length - fin;
              const editing = grid.edit?.row?.id === g.id;
              return (
                <TableRow key={g.id} ref={(el) => { grid.rowRefs.current[i] = el; }}
                  tabIndex={i === grid.anchor && !grid.edit ? 0 : -1}
                  className={"gp-explog-row" + (admin ? " is-editable" : "") + (editing ? " is-editing" : "") + (grid.savedId === g.id ? " is-saved" : "")}
                  onClick={() => { if (admin && !grid.edit) grid.open(g); }}
                  onKeyDown={(e) => (editing ? grid.onEditKey(e, () => grid.focusRow(i)) : grid.onRowKey(e, i, g))}
                  onFocus={() => grid.setAnchor(i)}>
                  {editing ? (
                    <>
                      <TableCell>
                        <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Gallery name" placeholder="Gallery name…"
                          value={grid.edit!.draft.name} onChange={(_, x) => grid.patch({ name: x.value })} />
                      </TableCell>
                      <TableCell className="gp-num gp-muted">{active}</TableCell>
                      <TableCell className="gp-num gp-muted">{fin}</TableCell>
                      <LiveEditActions valid={!!grid.out?.ok} onSave={grid.save} onCancel={() => grid.close(() => grid.focusRow(i))} />
                    </>
                  ) : (
                    <>
                      <TableCell>
                        <span className="gp-cell-main">{g.name}</span>
                      </TableCell>
                      <TableCell className="gp-num">{active}</TableCell>
                      <TableCell className="gp-num gp-muted">{fin}</TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <div className="gp-actions-cell gp-lg-actgroup is-hover">
                          <Tooltip content={`Open ${g.name} details`} relationship="label">
                            <Button size="small" appearance="subtle" icon={<Open16Regular />} aria-label={`Open ${g.name}`}
                              onClick={() => ctx.open({ type: "gallery", id: g.id })} />
                          </Tooltip>
                          {admin && (
                            <>
                              <Button size="small" appearance="subtle" icon={<Add20Regular />} onClick={() => ctx.newProject(g.id)}>Project</Button>
                              <Tooltip content={`Edit ${g.name} in form`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => onEditGallery(g)} />
                              </Tooltip>
                              <Tooltip content={`Delete ${g.name}`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => onDeleteGallery(g)} />
                              </Tooltip>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </>
                  )}
                </TableRow>
              );
            })}
            {grid.edit?.fresh && (
              <TableRow className="gp-explog-row is-editing" onKeyDown={(e) => grid.onEditKey(e, () => grid.addBtnRef.current?.focus())}>
                <TableCell>
                  <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Gallery name" placeholder="New gallery name…"
                    value={grid.edit.draft.name} onChange={(_, x) => grid.patch({ name: x.value })} />
                </TableCell>
                <TableCell className="gp-num gp-muted">0</TableCell>
                <TableCell className="gp-num gp-muted">0</TableCell>
                <LiveEditActions valid={!!grid.out?.ok} onSave={grid.save} onCancel={() => grid.close(() => grid.addBtnRef.current?.focus())} />
              </TableRow>
            )}
            <LiveNoteRow reason={grid.reason} colSpan={4} noteRef={grid.noteRef} />
            {admin && !grid.edit && (
              <LiveAddRow label="Add gallery" colSpan={4} btnRef={grid.addBtnRef} onAdd={() => grid.open()} />
            )}
          </TableBody>
        </Table>
      </div>
      {!galleries.length && !grid.edit && <p className="gp-empty">No galleries yet.</p>}
    </section>
  );
}

/** Live-grid Key Dates editor: batch add/edit museum holidays and events in place. */
type KeyDateDraft = { name: string; type: number; start: string; end: string };

function KeyDatesGrid({ ctx, admin, upcoming, past, when, onWhen, onFormEdit, onRemove }: {
  ctx: Ctx; admin: boolean; upcoming: KeyDate[]; past: KeyDate[]; when: "upcoming" | "past";
  onWhen(w: "upcoming" | "past"): void; onFormEdit(k: KeyDate): void; onRemove(k: KeyDate): void;
}) {
  const shown = when === "past" ? past : upcoming;
  const makeDraft = useCallback((k?: KeyDate): KeyDateDraft => ({
    name: k?.name ?? "",
    type: keyDateKind(k?.type) ?? KeyDateType.Holiday,
    start: k?.start ?? "",
    end: k?.end ?? ""
  }), []);
  const validate = useCallback((d: KeyDateDraft, k?: KeyDate) =>
    saveKeyDate(k, { name: d.name, type: d.type, start: d.start, end: d.end }, tempId), []);
  const grid = useLiveGrid<KeyDate, KeyDateDraft>({
    ctx, rows: shown, canEdit: admin, need: "admin", makeDraft, validate,
    label: (d, k) => (k ? `${d.name.trim()} saved` : `Added ${d.name.trim()}`),
    onRemove: admin ? onRemove : undefined
  });

  const renderEditCells = (d: KeyDateDraft, cancelFocus?: () => void) => (
    <>
      <TableCell>
        <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Name" placeholder="Holiday or event name…"
          value={d.name} onChange={(_, x) => grid.patch({ name: x.value })} />
      </TableCell>
      <TableCell className="gp-col-m">
        <Dropdown size="small" className="gp-lg-select" aria-label="Type" value={KEY_DATE_TYPE_LABEL[d.type] ?? "Other"}
          selectedOptions={[String(d.type)]} onOptionSelect={(_, x) => x.optionValue && grid.patch({ type: Number(x.optionValue) })}>
          {Object.entries(KEY_DATE_TYPE_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
        </Dropdown>
      </TableCell>
      <TableCell className="gp-col-date">
        <Input size="small" type="date" className="gp-lg-input" aria-label="Start date" value={d.start}
          onChange={(_, x) => grid.patch({ start: x.value })} />
      </TableCell>
      <TableCell className="gp-col-date">
        <Input size="small" type="date" className="gp-lg-input" aria-label="End date" value={d.end} min={d.start || undefined}
          onChange={(_, x) => grid.patch({ end: x.value })} />
      </TableCell>
      <LiveEditActions valid={!!grid.out?.ok} onSave={grid.save} onCancel={() => grid.close(cancelFocus)} />
    </>
  );

  return (
    <section className="gp-panel gp-panel-flush" aria-label="Key dates">
      <div className="gp-tabletools">
        <TabList size="small" selectedValue={when} onTabSelect={(_, d) => onWhen(d.value as "upcoming" | "past")} aria-label="Show">
          <Tab value="upcoming">Upcoming ({upcoming.length})</Tab>
          <Tab value="past">Past ({past.length})</Tab>
        </TabList>
      </div>
      <div className="gp-lg-wrap">
        <Table size="small" className="gp-table gp-lg-table" aria-label="Key dates">
          <TableHeader><TableRow>
            <TableHeaderCell>Name</TableHeaderCell>
            <TableHeaderCell className="gp-col-m">Type</TableHeaderCell>
            <TableHeaderCell className="gp-col-date">Start</TableHeaderCell>
            <TableHeaderCell className="gp-col-date">End</TableHeaderCell>
            <TableHeaderCell className="gp-lg-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((k, i) => {
              const editing = grid.edit?.row?.id === k.id;
              return (
                <TableRow key={k.id} ref={(el) => { grid.rowRefs.current[i] = el; }}
                  tabIndex={i === grid.anchor && !grid.edit ? 0 : -1}
                  className={"gp-explog-row" + (admin ? " is-editable" : "") + (editing ? " is-editing" : "") + (grid.savedId === k.id ? " is-saved" : "")}
                  onClick={() => { if (admin && !grid.edit) grid.open(k); }}
                  onKeyDown={(e) => (editing ? grid.onEditKey(e, () => grid.focusRow(i)) : grid.onRowKey(e, i, k))}
                  onFocus={() => grid.setAnchor(i)}>
                  {editing ? renderEditCells(grid.edit!.draft, () => grid.focusRow(i)) : (
                    <>
                      <TableCell><span className="gp-cell-main">{k.name}</span></TableCell>
                      <TableCell><span className={"gp-kd-chip " + keyDateClass(k.type)}>{KEY_DATE_TYPE_LABEL[keyDateKind(k.type) ?? 0] ?? "Other"}</span></TableCell>
                      <TableCell>{k.start ? fmtDay(k.start, true) : <span className="gp-muted">—</span>}</TableCell>
                      <TableCell>{k.end ? fmtDay(k.end, true) : <span className="gp-muted">—</span>}</TableCell>
                      <LiveRowActions onFormEdit={admin ? () => onFormEdit(k) : undefined} formLabel={`Edit ${k.name} in form`}
                        onRemove={admin ? () => onRemove(k) : undefined} removeLabel={`Delete ${k.name}`} />
                    </>
                  )}
                </TableRow>
              );
            })}
            {grid.edit?.fresh && (
              <TableRow className="gp-explog-row is-editing" onKeyDown={(e) => grid.onEditKey(e, () => grid.addBtnRef.current?.focus())}>
                {renderEditCells(grid.edit.draft, () => grid.addBtnRef.current?.focus())}
              </TableRow>
            )}
            <LiveNoteRow reason={grid.reason} colSpan={5} noteRef={grid.noteRef} />
            {admin && !grid.edit && (
              <LiveAddRow label="Add key date" colSpan={5} btnRef={grid.addBtnRef} onAdd={() => grid.open()} />
            )}
          </TableBody>
        </Table>
      </div>
      {!shown.length && !grid.edit && <p className="gp-empty">{when === "past" ? "No past key dates." : "Nothing coming up."}</p>}
    </section>
  );
}

/** Portfolio-wide integrity summary for admins: Dataverse connection details, record counts, and schema/plan diagnostics. */
function DataHealthSection({ ctx, programmes }: { ctx: Ctx; programmes: Programme[] }) {
  const report = useMemo(() => assessDataHealth(programmes, ctx.diagnostics), [programmes, ctx.diagnostics]);
  const missingEntries = Object.entries(report.missingFields) as [Collection, string[]][];
  const { data, source, save, refreshing, lastLoadedAt, user, me, role, users } = ctx;
  const connMode = source.kind === "dataverse"
    ? (source.mail?.dev ? "Live Dataverse (DEV)" : "Live Dataverse")
    : "Sample data (browser)";
  const syncLabel = refreshing ? "Refreshing…" : formatSyncTime(lastLoadedAt) ? `Synced ${formatSyncTime(lastLoadedAt)}` : "Not synced yet";
  const saveLabel = save.kind === "saving" ? "Saving changes…" : save.kind === "error" ? `Save error: ${save.message}` : "All changes saved";
  const identity = user ?? me.name ?? "Unknown";

  return (
    <section className="gp-panel" aria-label="Dataverse connection and data health">
      <div className="gp-health-top">
        <div className="gp-health-title">
          <h3>Dataverse connection &amp; data health</h3>
          <span className={"gp-pill " + (source.kind === "dataverse" ? "is-ok" : "is-neutral")}>{connMode}</span>
        </div>
        <Button size="small" appearance="subtle" disabled={refreshing} onClick={() => void ctx.refresh()}>
          {refreshing ? "Refreshing…" : "Refresh now"}
        </Button>
      </div>
      <dl className="gp-health-meta">
        <div>
          <dt>Source</dt>
          <dd title={source.badge.title}>{source.kind === "dataverse" ? "Power Apps SDK (muse_ tables)" : source.badge.title}</dd>
        </div>
        <div>
          <dt>Signed in</dt>
          <dd>{identity} ({role === "admin" ? "Admin" : "Member"})</dd>
        </div>
        <div>
          <dt>Sync status</dt>
          <dd>{syncLabel} · {saveLabel}</dd>
        </div>
        <div>
          <dt>Loaded records</dt>
          <dd>{data.projects.length} projects · {data.phases.length} phases · {data.gates.length} gates · {data.galleries.length} galleries · {users.length} users</dd>
        </div>
      </dl>
      <div className="gp-health-checks">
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
      </div>
    </section>
  );
}
