/** Settings: Sites & galleries — where the museum's places are kept — the sites, the galleries in each, and the projects they host.
 *  Admins add and rename them and start projects in a gallery. Rules: domain/setup.ts. */
import { Button, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip } from "@fluentui/react-components";
import { Add20Regular, Delete16Regular, Edit16Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { KEY_DATE_TYPE_LABEL, PROJECT_TYPE_LABEL } from "../domain/choices.ts";
import { fmtDay, fmtRange } from "../domain/dates.ts";
import { removeGallery, removeKeyDate, removeLocation } from "../domain/setup.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Gallery, KeyDate, Location } from "../domain/types.ts";
import { HealthBadge, UndoLink, keyDateClass } from "./bits.tsx";
import { saveText, type Ctx } from "./ctx.ts";
import { ConfirmDialog, GalleryDialog, KeyDateDialog, LocationDialog } from "./setupForms.tsx";

type Confirm = { title: string; body: string; action: string; run(): void };

export function SetupScreen({ ctx }: { ctx: Ctx }) {
  const { data, today } = ctx;
  const admin = ctx.can("admin");
  const [loc, setLoc] = useState<Location | "new">();
  const [gal, setGal] = useState<{ gallery?: Gallery; locationId?: string }>();
  const [confirm, setConfirm] = useState<Confirm>();
  const [kd, setKd] = useState<KeyDate | "new">();
  const keyDates = useMemo(() => [...data.keyDates].sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.name.localeCompare(b.name)), [data.keyDates]);
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programmes = useMemo(() => new Map(data.projects.map((p) => [p.id, planProject(p, ix, today)])), [data, ix, today]);

  const askRemove = (title: string, out: ReturnType<typeof removeGallery>, label: string) => {
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    setConfirm({ title, action: "Delete", body: "This deletes the record from Dataverse. It can't be undone.", run: () => ctx.apply(label, out, "admin") });
  };

  return (
    <div className="gp-page gp-page-wide">
      <header className="gp-page-head">
        <div>
          <h1 className="gp-page-title">Settings</h1>
          <h2 className="gp-page-sub">Sites &amp; galleries</h2>
          <p className="gp-page-meta">{data.locations.length} sites · {data.galleries.length} galleries · {data.projects.length} projects</p>
        </div>
        {admin && (
          <div className="gp-page-pills">
            <Button icon={<Add20Regular />} onClick={() => setLoc("new")}>New site</Button>
            <Button icon={<Add20Regular />} disabled={!data.locations.length} onClick={() => setGal({})}>New gallery</Button>
            <Button appearance="primary" icon={<Add20Regular />} disabled={!data.galleries.length} onClick={() => ctx.newProject()}>New project</Button>
          </div>
        )}
      </header>

      {!data.locations.length && (
        <section className="gp-panel"><p>No sites yet. Start with the museum's sites, then add the galleries in each; projects happen in a gallery.</p>
          {admin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => setLoc("new")}>Add the first site</Button>}</section>
      )}

      {data.locations.map((l) => {
        const galleries = data.galleries.filter((g) => g.locationId === l.id);
        return (
          <section key={l.id} className="gp-panel gp-panel-flush gp-site">
            <div className="gp-tabletools">
              <span className="gp-swatch" style={{ background: l.color ?? "var(--gp-line)" }} aria-hidden="true" />
              <h2>{l.name}</h2>
              {l.code && <span className="gp-pill is-neutral">{l.code}</span>}
              <span className="gp-muted gp-small">{galleries.length} galler{galleries.length === 1 ? "y" : "ies"}</span>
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
              <Table size="small" className="gp-table" aria-label={`Galleries at ${l.name}`}>
                <TableHeader><TableRow>
                  <TableHeaderCell>Gallery</TableHeaderCell>
                  <TableHeaderCell>Projects</TableHeaderCell>
                  <TableHeaderCell className="gp-col-actions"><span className="gp-sr">Actions</span></TableHeaderCell>
                </TableRow></TableHeader>
                <TableBody>
                  {galleries.map((g) => {
                    const projects = data.projects.filter((p) => p.galleryId === g.id);
                    return (
                      <TableRow key={g.id}>
                        <TableCell><span className="gp-cell-main">{g.name}</span></TableCell>
                        <TableCell>
                          {projects.length ? (
                            <ul className="gp-setup-projects">
                              {projects.map((p) => {
                                const prog = programmes.get(p.id)!;
                                return (
                                  <li key={p.id}>
                                    <button type="button" className="gp-link-btn" onClick={() => ctx.go({ view: "project", id: p.id, tab: "plan" })}>{p.name}</button>
                                    <span className="gp-muted gp-small">
                                      {PROJECT_TYPE_LABEL[p.type ?? 0] ?? "Project"}
                                      {p.opening ? ` · ${p.closing ? fmtRange(p.opening, p.closing) : `opens ${fmtDay(p.opening)}`}` : " · opening not set"}
                                    </span>
                                    <HealthBadge programme={prog} />
                                  </li>
                                );
                              })}
                            </ul>
                          ) : <span className="gp-muted">No projects</span>}
                        </TableCell>
                        <TableCell>
                          {admin && (
                            <div className="gp-actions-cell">
                              <Button size="small" icon={<Add20Regular />} onClick={() => ctx.newProject(g.id)}>Project</Button>
                              <Button size="small" icon={<Edit16Regular />} onClick={() => setGal({ gallery: g })}>Edit</Button>
                              <Tooltip content={`Delete ${g.name}`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => askRemove(`Delete ${g.name}?`, removeGallery(g, data), `Deleted ${g.name}`)} />
                              </Tooltip>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            ) : <p className="gp-empty">No galleries at this site yet.</p>}
          </section>
        );
      })}

      <h2 className="gp-page-sub gp-settings-section" id="key-dates">Key dates</h2>
      <section className="gp-panel gp-panel-flush" aria-labelledby="key-dates">
        <div className="gp-tabletools">
          <span className="gp-muted gp-small">Closures, holidays and special days. They show as shaded bands on the roadmap timeline.</span>
          <span className="gp-spacer" />
          {admin && <Button size="small" icon={<Add20Regular />} onClick={() => setKd("new")}>Key date</Button>}
        </div>
        {keyDates.length ? (
          <Table size="small" className="gp-table" aria-label="Key dates">
            <TableHeader><TableRow>
              <TableHeaderCell>Name</TableHeaderCell>
              <TableHeaderCell>Type</TableHeaderCell>
              <TableHeaderCell>When</TableHeaderCell>
              <TableHeaderCell className="gp-col-actions"><span className="gp-sr">Actions</span></TableHeaderCell>
            </TableRow></TableHeader>
            <TableBody>
              {keyDates.map((k) => (
                <TableRow key={k.id} className={k.start && (k.end ?? k.start) < today ? "is-past" : undefined}>
                  <TableCell><span className="gp-cell-main">{k.name}</span></TableCell>
                  <TableCell><span className={"gp-kd-chip " + keyDateClass(k.type)}>{KEY_DATE_TYPE_LABEL[k.type ?? 0] ?? "Other"}</span></TableCell>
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
        ) : <p className="gp-empty">No key dates yet. Add closures, holidays and special days to see them on the roadmap.</p>}
      </section>

      <footer className="gp-page-foot">
        <span>{saveText(ctx.save)}</span>
        <UndoLink ctx={ctx} />
        {!admin && <span className="gp-readonly">Read-only: admins manage sites, galleries, key dates and projects.</span>}
      </footer>

      {loc && <LocationDialog ctx={ctx} location={loc === "new" ? undefined : loc} onCancel={() => setLoc(undefined)} />}
      {gal && <GalleryDialog ctx={ctx} gallery={gal.gallery} locationId={gal.locationId} onCancel={() => setGal(undefined)} />}
      {kd && <KeyDateDialog ctx={ctx} keyDate={kd === "new" ? undefined : kd} onCancel={() => setKd(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}
