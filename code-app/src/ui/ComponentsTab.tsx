/** Lean Components section inside the Plan tab: who, what, when, how, and working estimate.
 *  Actionable design expectations live in the Phase checklists above; status is derived live from them. */
import {
  Button, Checkbox, Dropdown, Field, Input, MessageBar, MessageBarBody, Option, Textarea, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, CheckmarkCircle16Filled, Delete16Regular, Edit16Regular, Folder16Regular,
  Open12Regular, Warning16Filled
} from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import { teamUsers } from "../domain/access.ts";
import {
  BUILD_ROUTE_LABEL, BUILD_ROUTE_ORDER, BuildRoute,
  CONFIDENCE_LABEL, CONFIDENCE_ORDER, Confidence
} from "../domain/choices.ts";
import {
  componentReadiness, nextComponentCode, projectComponents, removeComponent, saveComponent
} from "../domain/components.ts";
import { fiscalLabel, fiscalYearOf } from "../domain/dates.ts";
import { fiscalYearChoices } from "../domain/project.ts";
import type { Component, Project } from "../domain/types.ts";
import { money, Person } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { AssigneeField, Choice } from "./forms.tsx";
import { ConfirmDialog } from "./setupForms.tsx";

function safeHref(url?: string): string | undefined {
  if (!url?.trim()) return undefined;
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch { return undefined; }
}

export function ComponentsSection({ ctx, project, activeComponentId, onSelectComponent }: {
  ctx: Ctx;
  project: Project;
  activeComponentId?: string;
  /** Clicking a component filters the phase checklists above. */
  onSelectComponent(componentId: string | undefined): void;
}) {
  const { data } = ctx;
  const canEdit = ctx.can("admin");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Component>();
  const [removing, setRemoving] = useState<Component>();

  const components = useMemo(() => projectComponents(data, project.id), [data, project.id]);
  const projectGateIds = useMemo(
    () => new Set(data.gates.filter((g) => g.projectId === project.id).map((g) => g.id)),
    [data.gates, project.id]
  );
  const projectCriteria = useMemo(
    () => data.gateCriteria.filter((c) => projectGateIds.has(c.gateId)),
    [data.gateCriteria, projectGateIds]
  );
  const totalEstimate = useMemo(
    () => components.reduce((s, c) => s + (c.estimate ?? 0), 0),
    [components]
  );

  return (
    <section className="gp-sb-section gp-comp-section" aria-label="Components">
      <div className="gp-tab-head">
        <h3 className="gp-tab-head-title">
          Components{components.length > 0 && <span className="gp-tab-head-count">{components.length}</span>}
        </h3>
        <div className="gp-tab-head-acts">
          {activeComponentId && (
            <Button size="small" appearance="subtle" onClick={() => onSelectComponent(undefined)}>
              Clear filter
            </Button>
          )}
          {canEdit && !adding && !editing && (
            <Button size="small" appearance="subtle" icon={<Add16Regular />} onClick={() => setAdding(true)}>
              Add component
            </Button>
          )}
        </div>
      </div>

      {adding && (
        <ComponentQuickAddForm
          ctx={ctx}
          project={project}
          onCancel={() => setAdding(false)}
          onSaved={() => setAdding(false)}
        />
      )}

      {editing && (
        <ComponentEditForm
          ctx={ctx}
          project={project}
          component={editing}
          onCancel={() => setEditing(undefined)}
          onSaved={() => setEditing(undefined)}
        />
      )}

      {components.length > 0 ? (
        <div className="gp-comp-table-wrap">
          <table className="gp-ledger-table gp-comp-table" aria-label="Project components">
            <thead>
              <tr>
                <th className="gp-col-sm">ID</th>
                <th>Component</th>
                <th className="gp-col-md">Owner</th>
                <th className="gp-col-sm">Route</th>
                <th className="gp-col-sm">FY</th>
                <th className="gp-col-num">Estimate</th>
                <th className="gp-col-md">Status</th>
                {canEdit && <th className="gp-col-act" aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {components.map((c) => {
                const r = componentReadiness(c, projectCriteria);
                const href = safeHref(c.folderUrl);
                const routeLabel = BUILD_ROUTE_LABEL[c.buildRoute ?? BuildRoute.TBD] ?? "TBD";
                const selected = activeComponentId === c.id;
                const toggleFilter = () => onSelectComponent(selected ? undefined : c.id);
                return (
                  <tr
                    key={c.id}
                    className={"gp-ledger-row gp-comp-row" + (r.status === "open-risk" ? " is-risk" : "") + (selected ? " is-selected" : "")}
                  >
                    <td className="gp-col-sm">
                      <button type="button" className={"gp-comp-pill is-btn" + (selected ? " is-active" : "")} onClick={toggleFilter}>
                        {c.code ?? "—"}
                      </button>
                    </td>
                    <td className="gp-td-main">
                      <div className="gp-comp-name-row">
                        <span className="gp-sb-title">{c.name}</span>
                        {href && (
                          <Tooltip content="Open SharePoint folder" relationship="label">
                            <a className="gp-comp-folder" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open SharePoint folder for ${c.name}`}>
                              <Folder16Regular aria-hidden="true" />
                              <Open12Regular aria-hidden="true" />
                            </a>
                          </Tooltip>
                        )}
                      </div>
                      {c.proceedingWithOpenRisk && c.decisionNote && (
                        <span className="gp-comp-note">{c.decisionNote}</span>
                      )}
                    </td>
                    <td className="gp-col-md">
                      {c.owner ? <Person name={c.owner} users={ctx.users} size={16} className="gp-muted" /> : <span className="gp-muted">—</span>}
                    </td>
                    <td className="gp-col-sm">
                      <span className={"gp-route-tag" + (c.buildRoute === BuildRoute.TBD || c.buildRoute === undefined ? " is-tbd" : "")}>
                        {routeLabel}
                      </span>
                    </td>
                    <td className="gp-col-sm gp-num gp-muted">{c.targetFy ? fiscalLabel(c.targetFy, true) : "—"}</td>
                    <td className="gp-col-num gp-num">{c.estimate !== undefined ? money(c.estimate) : "—"}</td>
                    <td className="gp-col-md">
                      <HandoffBadge readiness={r} onJump={toggleFilter} />
                    </td>
                    {canEdit && (
                      <td className="gp-col-act">
                        <span className="gp-comp-row-acts">
                          <Tooltip content={`Edit ${c.code ?? c.name}`} relationship="label">
                            <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)} />
                          </Tooltip>
                          <Tooltip content={`Remove ${c.code ?? c.name}`} relationship="label">
                            <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c)} />
                          </Tooltip>
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5} className="gp-muted">Estimates total</td>
                <td className="gp-col-num gp-num"><strong>{money(totalEstimate)}</strong></td>
                <td colSpan={canEdit ? 2 : 1} />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p className="gp-empty">No components yet.</p>
      )}

      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.code ?? removing.name}?`}
          action="Remove"
          body="Unlinks any checklist items, spending requests, or log items referencing this component. Can't be undone."
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            const out = removeComponent(removing, data);
            if (out.ok) ctx.apply(`Removed ${removing.code ?? removing.name}`, out, "admin");
            if (activeComponentId === removing.id) onSelectComponent(undefined);
            setRemoving(undefined);
          }}
        />
      )}
    </section>
  );
}

function HandoffBadge({ readiness, onJump }: {
  readiness: ReturnType<typeof componentReadiness>;
  onJump(): void;
}) {
  if (readiness.status === "ready") {
    return (
      <span className="gp-handoff is-ready">
        <CheckmarkCircle16Filled aria-hidden="true" />
        <span>Ready</span>
      </span>
    );
  }
  if (readiness.status === "open-risk") {
    return (
      <button type="button" className="gp-handoff is-risk is-btn" onClick={onJump}>
        <Warning16Filled aria-hidden="true" />
        <span>Open risk</span>
      </button>
    );
  }
  if (readiness.status === "open") {
    return (
      <button type="button" className="gp-handoff is-open is-btn" onClick={onJump}>
        <span>{readiness.openItems.length} open</span>
      </button>
    );
  }
  return (
    <button type="button" className="gp-handoff is-muted is-btn" onClick={onJump}>
      <span>{readiness.label}</span>
    </button>
  );
}

/* ----------------------------------------------------- Quick-add & Edit */

function ComponentQuickAddForm({ ctx, project, onCancel, onSaved }: {
  ctx: Ctx; project: Project; onCancel(): void; onSaved(): void;
}) {
  const { data, today } = ctx;
  const groups = data.componentGroups;
  const fyChoices = fiscalYearChoices(today, 2026);
  const defaultFy = fyChoices.includes(2026) ? 2026 : fiscalYearOf(today);

  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [targetFy, setTargetFy] = useState<number>(defaultFy);
  const [estimate, setEstimate] = useState("");
  const [buildRoute, setBuildRoute] = useState<number>(BuildRoute.TBD);
  const [owner, setOwner] = useState(ctx.user ?? "");
  const [folderUrl, setFolderUrl] = useState("");
  const [createDd, setCreateDd] = useState(true);
  const [tried, setTried] = useState(false);

  const projComps = useMemo(() => projectComponents(data, project.id), [data, project.id]);
  const selectedGroup = groups.find((g) => g.id === groupId);
  const suggestedCode = useMemo(() => nextComponentCode(projComps, selectedGroup), [projComps, selectedGroup]);
  const ownerOptions = useMemo(() => teamUsers(data, ctx.users, project.id), [data, ctx.users, project.id]);

  const parsedEst = estimate.trim() ? Number(estimate.replace(/[$,\s]/g, "")) : undefined;
  const out = useMemo(() => saveComponent(
    undefined,
    project.id,
    {
      name,
      groupId: groupId || undefined,
      targetFy,
      estimate: parsedEst,
      buildRoute,
      owner: owner || undefined,
      folderUrl: folderUrl || undefined,
      createDdChecklistItem: createDd
    },
    data,
    tempId
  ), [project.id, name, groupId, targetFy, parsedEst, buildRoute, owner, folderUrl, createDd, data]);

  const submit = () => {
    setTried(true);
    if (!out.ok) return;
    ctx.apply(`Component ${suggestedCode} added`, out, "admin");
    onSaved();
  };

  return (
    <form className="gp-comp-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="gp-comp-form-head">
        <strong>New component</strong>
        <span className="gp-comp-pill">{suggestedCode}</span>
      </div>
      <div className="gp-comp-form-grid">
        <Field label="Name" required className="gp-span-2">
          <Input size="small" autoFocus placeholder="Component name" value={name} onChange={(_, d) => setName(d.value)} />
        </Field>
        <Field label="Group" required>
          <Dropdown
            size="small"
            value={selectedGroup?.name ?? ""}
            selectedOptions={groupId ? [groupId] : []}
            onOptionSelect={(_, d) => d.optionValue && setGroupId(d.optionValue)}
          >
            {groups.map((g) => <Option key={g.id} value={g.id} text={g.name}>{g.name}</Option>)}
          </Dropdown>
        </Field>
        <Field label="Target FY" required>
          <Dropdown
            size="small"
            value={fiscalLabel(targetFy)}
            selectedOptions={[String(targetFy)]}
            onOptionSelect={(_, d) => d.optionValue && setTargetFy(Number(d.optionValue))}
          >
            {fyChoices.map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
          </Dropdown>
        </Field>
        <Field label="Estimate">
          <Input size="small" inputMode="decimal" contentBefore="$" placeholder="0" value={estimate} onChange={(_, d) => setEstimate(d.value)} />
        </Field>
        <Choice label="Build route" value={buildRoute} options={BUILD_ROUTE_LABEL} order={BUILD_ROUTE_ORDER} onChange={(v) => setBuildRoute(v ?? BuildRoute.TBD)} />
        <AssigneeField users={ownerOptions} me={ctx.user} value={owner} onChange={setOwner} label="Owner" required={false} />
        <Field label="SharePoint folder link">
          <Input size="small" placeholder="https://…" value={folderUrl} onChange={(_, d) => setFolderUrl(d.value)} />
        </Field>
      </div>
      <Checkbox
        checked={createDd}
        onChange={(_, d) => setCreateDd(!!d.checked)}
        label="Add DD handoff checklist item"
      />
      {tried && !out.ok && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      <div className="gp-comp-form-acts">
        <Button size="small" appearance="primary" type="submit">Add</Button>
        <Button size="small" appearance="subtle" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function ComponentEditForm({ ctx, project, component, onCancel, onSaved }: {
  ctx: Ctx; project: Project; component: Component; onCancel(): void; onSaved(): void;
}) {
  const { data, today } = ctx;
  const groups = data.componentGroups;
  const budgetCats = data.budgetCategories;
  const fyChoices = fiscalYearChoices(today, component.targetFy ?? 2026);
  const ownerOptions = useMemo(() => teamUsers(data, ctx.users, project.id), [data, ctx.users, project.id]);

  const [code, setCode] = useState(component.code ?? "");
  const [name, setName] = useState(component.name);
  const [groupId, setGroupId] = useState(component.groupId ?? "");
  const [budgetCategoryId, setBudgetCategoryId] = useState(component.budgetCategoryId ?? "");
  const [owner, setOwner] = useState(component.owner ?? "");
  const [buildRoute, setBuildRoute] = useState<number>(component.buildRoute ?? BuildRoute.TBD);
  const [estimate, setEstimate] = useState(component.estimate !== undefined ? String(component.estimate) : "");
  const [confidence, setConfidence] = useState<number>(component.confidence ?? Confidence.Medium);
  const [targetFy, setTargetFy] = useState<number>(component.targetFy ?? 2026);
  const [folderUrl, setFolderUrl] = useState(component.folderUrl ?? "");
  const [openRisk, setOpenRisk] = useState(!!component.proceedingWithOpenRisk);
  const [decisionNote, setDecisionNote] = useState(component.decisionNote ?? "");
  const [tried, setTried] = useState(false);

  const parsedEst = estimate.trim() ? Number(estimate.replace(/[$,\s]/g, "")) : undefined;
  const out = useMemo(() => saveComponent(
    component,
    project.id,
    {
      code,
      name,
      groupId: groupId || undefined,
      budgetCategoryId: budgetCategoryId || undefined,
      owner: owner || undefined,
      buildRoute,
      estimate: parsedEst,
      confidence,
      targetFy,
      folderUrl: folderUrl || undefined,
      proceedingWithOpenRisk: openRisk,
      decisionNote: openRisk ? decisionNote : undefined
    },
    data,
    tempId
  ), [component, project.id, code, name, groupId, budgetCategoryId, owner, buildRoute, parsedEst, confidence, targetFy, folderUrl, openRisk, decisionNote, data]);

  const submit = () => {
    setTried(true);
    if (!out.ok) return;
    if (out.patches.length) ctx.apply(`Saved ${code || component.name}`, out, "admin");
    onSaved();
  };

  return (
    <form className="gp-comp-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="gp-comp-form-head">
        <strong>Edit component</strong>
        <span className="gp-comp-pill">{code || component.code}</span>
      </div>
      <div className="gp-comp-form-grid">
        <Field label="ID">
          <Input size="small" value={code} onChange={(_, d) => setCode(d.value)} />
        </Field>
        <Field label="Name" required className="gp-span-2">
          <Input size="small" value={name} onChange={(_, d) => setName(d.value)} />
        </Field>
        <Field label="Group" required>
          <Dropdown
            size="small"
            value={groups.find((g) => g.id === groupId)?.name ?? ""}
            selectedOptions={groupId ? [groupId] : []}
            onOptionSelect={(_, d) => d.optionValue && setGroupId(d.optionValue)}
          >
            {groups.map((g) => <Option key={g.id} value={g.id} text={g.name}>{g.name}</Option>)}
          </Dropdown>
        </Field>
        <Field label="Budget category">
          <Dropdown
            size="small"
            placeholder="None"
            value={budgetCats.find((b) => b.id === budgetCategoryId)?.name ?? ""}
            selectedOptions={[budgetCategoryId]}
            onOptionSelect={(_, d) => setBudgetCategoryId(d.optionValue ?? "")}
          >
            <Option value="">None</Option>
            {budgetCats.map((b) => <Option key={b.id} value={b.id} text={b.name}>{b.name}</Option>)}
          </Dropdown>
        </Field>
        <AssigneeField users={ownerOptions} me={ctx.user} value={owner} onChange={setOwner} label="Owner" required={false} />
        <Choice label="Build route" value={buildRoute} options={BUILD_ROUTE_LABEL} order={BUILD_ROUTE_ORDER} onChange={(v) => setBuildRoute(v ?? BuildRoute.TBD)} />
        <Field label="Target FY" required>
          <Dropdown
            size="small"
            value={fiscalLabel(targetFy)}
            selectedOptions={[String(targetFy)]}
            onOptionSelect={(_, d) => d.optionValue && setTargetFy(Number(d.optionValue))}
          >
            {fyChoices.map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
          </Dropdown>
        </Field>
        <Field label="Estimate">
          <Input size="small" inputMode="decimal" contentBefore="$" value={estimate} onChange={(_, d) => setEstimate(d.value)} />
        </Field>
        <Choice label="Confidence" value={confidence} options={CONFIDENCE_LABEL} order={CONFIDENCE_ORDER} onChange={(v) => setConfidence(v ?? Confidence.Medium)} />
        <Field label="SharePoint folder link" className="gp-span-2">
          <Input size="small" placeholder="https://…" value={folderUrl} onChange={(_, d) => setFolderUrl(d.value)} />
        </Field>
      </div>
      <div className="gp-comp-risk-box">
        <Checkbox
          checked={openRisk}
          onChange={(_, d) => setOpenRisk(!!d.checked)}
          label="Proceeding with open risk"
        />
        {openRisk && (
          <Field label="Decision note" required>
            <Textarea size="small" rows={2} value={decisionNote} onChange={(_, d) => setDecisionNote(d.value)} />
          </Field>
        )}
      </div>
      {tried && !out.ok && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      <div className="gp-comp-form-acts">
        <Button size="small" appearance="primary" type="submit">Save</Button>
        <Button size="small" appearance="subtle" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
