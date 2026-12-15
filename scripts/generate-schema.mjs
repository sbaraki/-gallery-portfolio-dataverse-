#!/usr/bin/env node
/**
 * generate-schema.mjs — Exhibitions Roadmap schema generator.
 *
 * Reads ../schema/model.json (single source of truth) and emits
 * ../schema/generated/operations.json: an ordered array of Web API
 * operations (choices -> tables -> relationships -> publish) that
 * deploy-schema.ps1 executes against a Dataverse environment via the
 * Dataverse CLI (`dataverse api request`).
 *
 * Run:  node scripts/generate-schema.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const model = JSON.parse(readFileSync(join(root, 'schema', 'model.json'), 'utf8'));

const API = '/api/data/v9.2';
const LANG = 1033;

/* ---------- helpers ---------- */
const label = (text) => ({ LocalizedLabels: [{ Label: text, LanguageCode: LANG }] });
const requiredLevel = (value) => ({
  Value: value,
  CanBeChanged: true,
  ManagedPropertyLogicalName: 'canmodifyrequirementlevelsettings'
});

const ATTRIBUTE_TYPES = {
  string: 'Microsoft.Dynamics.CRM.StringAttributeMetadata',
  memo: 'Microsoft.Dynamics.CRM.MemoAttributeMetadata',
  choice: 'Microsoft.Dynamics.CRM.PicklistAttributeMetadata',
  date: 'Microsoft.Dynamics.CRM.DateTimeAttributeMetadata',
  datetime: 'Microsoft.Dynamics.CRM.DateTimeAttributeMetadata',
  int: 'Microsoft.Dynamics.CRM.IntegerAttributeMetadata',
  boolean: 'Microsoft.Dynamics.CRM.BooleanAttributeMetadata',
  money: 'Microsoft.Dynamics.CRM.MoneyAttributeMetadata',
  file: 'Microsoft.Dynamics.CRM.FileAttributeMetadata'
};

function attributePayload(a) {
  const o = { '@odata.type': ATTRIBUTE_TYPES[a.type], SchemaName: a.schemaName, DisplayName: label(a.displayName) };
  if (a.description) o.Description = label(a.description);
  if (a.audit !== undefined) o.IsAuditEnabled = { Value: !!a.audit, CanBeChanged: true };
  switch (a.type) {
    case 'string':
      o.MaxLength = a.maxLength ?? 100;
      o.FormatName = { Value: 'Text' };
      break;
    case 'memo':
      o.MaxLength = a.maxLength ?? 2000;
      o.FormatName = { Value: 'Text' };
      break;
    case 'choice':
      // IsGlobal: true binds the attribute to the global option set of the same name
      o.OptionSet = { Name: a.optionSet, IsGlobal: true };
      break;
    case 'date':
      o.Format = 'DateOnly';
      break;
    case 'datetime':
      // A moment (approval stamps): stored in UTC, shown in each user's time zone.
      o.Format = 'DateAndTime';
      o.DateTimeBehavior = { Value: 'UserLocal' };
      break;
    case 'int':
      o.MinValue = a.min ?? -2147483648;
      o.MaxValue = a.max ?? 2147483647;
      o.Format = 'None';
      break;
    case 'boolean':
      o.DefaultValue = a.defaultValue ?? false;
      o.OptionSet = {
        TrueOption: { Value: 1, Label: label('Yes') },
        FalseOption: { Value: 0, Label: label('No') }
      };
      break;
    case 'file':
      // A file column (the approval record PDF). Size in KB; Dataverse allows up to 10 GB, records need far less.
      o.MaxSizeInKB = a.maxSizeKB ?? 32768;
      break;
    case 'money':
      o.MinValue = 0;
      o.MaxValue = 922337203685477;
      o.PrecisionSource = 2; // organization base currency precision
      break;
  }
  return o;
}

function primaryIdSchemaName(tableSchemaName) {
  // muse_expenseline -> muse_expenselineid
  return tableSchemaName + 'id';
}

/* ---------- operations ---------- */
const ops = [];

// 1. Global choices
for (const c of model.choices) {
  ops.push({
    type: 'choice',
    label: `Choice ${c.name}`,
    checkPath: `${API}/GlobalOptionSetDefinitions(Name='${c.name}')`,
    checkNeedle: c.name,
    path: `${API}/GlobalOptionSetDefinitions`,
    body: {
      '@odata.type': 'Microsoft.Dynamics.CRM.OptionSetMetadata',
      Name: c.name,
      IsGlobal: true,
      OptionSetType: 'Picklist',
      DisplayName: label(c.display),
      Options: c.options.map(([value, text]) => ({
        Value: value,
        Label: label(text)
      }))
    }
  });
}

// 1b. Options of an existing choice: a choice is created whole once, so an option added to model.json later (or a
//     relabelled one) needs its own step. Insert when the value is missing; relabel when the wording differs.
//     Values never change (they are the contract); only labels do.
for (const c of model.choices) {
  for (const [value, text] of c.options) {
    ops.push({
      type: 'option',
      label: `Option ${c.name} ${value} (${text})`,
      checkPath: `${API}/GlobalOptionSetDefinitions(Name='${c.name}')`,
      checkNeedle: `"Value":${value}`,
      path: `${API}/InsertOptionValue`,
      body: { OptionSetName: c.name, Value: value, Label: label(text) }
    });
    ops.push({
      type: 'optionlabel',
      label: `Label ${c.name} ${value} = ${text}`,
      checkPath: `${API}/GlobalOptionSetDefinitions(Name='${c.name}')`,
      checkNeedle: `"Label":${JSON.stringify(text)}`,
      path: `${API}/UpdateOptionValue`,
      body: { OptionSetName: c.name, Value: value, Label: label(text), MergeLabels: true }
    });
  }
}

// 2. Tables
for (const t of model.tables) {
  const attributes = [
    {
      '@odata.type': 'Microsoft.Dynamics.CRM.StringAttributeMetadata',
      SchemaName: t.primaryName.schemaName,
      DisplayName: label(t.primaryName.displayName),
      IsPrimaryName: true,
      MaxLength: 200,
      FormatName: { Value: 'Text' },
      RequiredLevel: requiredLevel('ApplicationRequired')
    }
  ];
  // Manual columns (rollup/calculated: only the maker portal can create them) never ride the
  // table-creation payload - a new environment creates the table first, then someone adds them.
  for (const a of t.attributes) {
    if (a.manual) continue;
    attributes.push(attributePayload(a));
  }
  ops.push({
    type: 'table',
    label: `Table ${t.schemaName}`,
    checkPath: `${API}/EntityDefinitions(LogicalName='${t.schemaName}')`,
    checkNeedle: t.schemaName,
    path: `${API}/EntityDefinitions`,
    body: {
      '@odata.type': 'Microsoft.Dynamics.CRM.EntityMetadata',
      SchemaName: t.schemaName,
      LogicalName: t.schemaName.toLowerCase(),
      EntitySetName: t.entitySet,
      DisplayName: label(t.displayName),
      DisplayCollectionName: label(t.displayCollection),
      Description: label(t.description ?? ''),
      OwnershipType: 'UserOwned',
      HasActivities: false,
      HasNotes: false,
      // Every change is recorded (who, when, old -> new) once auditing is on for the environment,
      // unless a table explicitly opts out (e.g. muse_presence heartbeats).
      // Tables that already exist get this from scripts/ensure-security.ps1.
      IsAuditEnabled: { Value: t.audit === false ? false : model.auditAllTables === true, CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyauditsettings' },
      IsActivity: false,
      CanCreateForms: { Value: true, CanBeChanged: true, ManagedPropertyLogicalName: 'cancreateforms' },
      CanCreateViews: { Value: true, CanBeChanged: true, ManagedPropertyLogicalName: 'cancreateviews' },
      CanCreateCharts: { Value: true, CanBeChanged: true, ManagedPropertyLogicalName: 'cancreatecharts' },
      Attributes: attributes
    }
  });
}

// 2b. Columns, one op each. A table that already exists is skipped whole by its op above, so a column
// added to model.json later only reaches Dataverse through these (each skips when already present).
for (const t of model.tables) {
  for (const a of t.attributes) {
    // A manual column (rollup or calculated) becomes a check-only op: the deploy script reports
    // it as MANUAL when the environment doesn't have it yet, with the docs as the how-to.
    if (a.manual) {
      ops.push({
        type: 'manual',
        label: `Manual column ${a.schemaName} on ${t.schemaName} (create in the maker portal - docs/schema.md)`,
        checkPath: `${API}/EntityDefinitions(LogicalName='${t.schemaName}')/Attributes(LogicalName='${a.schemaName.toLowerCase()}')?$select=LogicalName`,
        checkNeedle: a.schemaName.toLowerCase()
      });
      continue;
    }
    const body = attributePayload(a);
    if (a.type === 'choice') {
      // A standalone attribute binds its global choice by reference, not by the inline OptionSet.
      delete body.OptionSet;
      body['GlobalOptionSet@odata.bind'] = `/GlobalOptionSetDefinitions(Name='${a.optionSet}')`;
    }
    ops.push({
      type: 'column',
      label: `Column ${a.schemaName} on ${t.schemaName}`,
      checkPath: `${API}/EntityDefinitions(LogicalName='${t.schemaName}')/Attributes(LogicalName='${a.schemaName.toLowerCase()}')?$select=LogicalName`,
      checkNeedle: a.schemaName.toLowerCase(),
      path: `${API}/EntityDefinitions(LogicalName='${t.schemaName}')/Attributes`,
      body
    });
  }
}

// 3. Relationships (lookups created via deep-insert)
for (const r of model.relationships) {
  const cascade = r.cascade
    ? { CascadeConfiguration: { Delete: 'Cascade', Assign: 'NoCascade', Share: 'NoCascade', Unshare: 'NoCascade', RollupView: 'NoCascade', Merge: 'NoCascade', Reparent: 'NoCascade' } }
    // non-cascade: Delete must be RemoveLink (NoCascade is invalid when the referenced entity is systemuser)
    : { CascadeConfiguration: { Delete: 'RemoveLink', Assign: 'NoCascade', Share: 'NoCascade', Unshare: 'NoCascade', RollupView: 'NoCascade', Merge: 'NoCascade', Reparent: 'NoCascade' } };

  ops.push({
    type: 'relationship',
    label: `Relationship ${r.schemaName} (${r.lookupLogical} on ${r.referencing})`,
    checkPath: `${API}/EntityDefinitions(LogicalName='${r.referencing}')/Attributes(LogicalName='${r.lookupLogical}')`,
    checkNeedle: r.lookupLogical,
    path: `${API}/RelationshipDefinitions`,
    body: {
      '@odata.type': 'Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata',
      SchemaName: r.schemaName,
      ReferencedEntity: r.referenced,
      ReferencedAttribute: r.referenced === 'systemuser' ? 'systemuserid' : primaryIdSchemaName(r.referenced),
      ReferencingEntity: r.referencing,
      AssociatedMenuConfiguration: { Behavior: 'UseCollectionName', Group: 'Details', Order: 10000 },
      ...cascade,
      Lookup: {
        '@odata.type': 'Microsoft.Dynamics.CRM.LookupAttributeMetadata',
        SchemaName: r.lookupSchemaName,
        LogicalName: r.lookupLogical,
        DisplayName: label(r.lookupDisplay),
        Description: label(''),
        AttributeTypeName: { Value: 'LookupType' },
        RequiredLevel: requiredLevel(r.required ? 'ApplicationRequired' : 'None')
      }
    }
  });
}

// 3b. Retired relationships: removed from the model after being deployed. Deleting the relationship deletes its
//     lookup column (and that column's data). Runs only when it still exists; the next managed release then
//     removes it from PROD too.
for (const r of model.retired?.relationships ?? []) {
  if (model.relationships.some((x) => x.schemaName === r.schemaName)) throw new Error(`${r.schemaName} is both live and retired`);
  ops.push({
    type: 'retire',
    label: `Retire relationship ${r.schemaName} (${r.lookupLogical} on ${r.referencing})`,
    checkPath: `${API}/RelationshipDefinitions(SchemaName='${r.schemaName}')?$select=SchemaName`,
    checkNeedle: r.schemaName,
    path: `${API}/RelationshipDefinitions(SchemaName='${r.schemaName}')`
  });
}

// 4. Publish
ops.push({
  type: 'publish',
  label: 'Publish all customizations',
  path: `${API}/PublishXml`,
  body: { ParameterXml: '<importexportxml><entities/></importexportxml>' }
});

/* ---------- write ---------- */
const outDir = join(root, 'schema', 'generated');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, 'operations.json');
writeFileSync(outPath, JSON.stringify({ generatedAt: new Date().toISOString(), api: API, operations: ops }, null, 2));

console.log(`Generated ${ops.length} operations -> ${outPath}`);
console.log(`  choices:       ${ops.filter((o) => o.type === 'choice').length}`);
console.log(`  options:       ${ops.filter((o) => o.type === 'option' || o.type === 'optionlabel').length}`);
console.log(`  tables:        ${ops.filter((o) => o.type === 'table').length}`);
console.log(`  columns:       ${ops.filter((o) => o.type === 'column').length}`);
console.log(`  relationships: ${ops.filter((o) => o.type === 'relationship').length}`);
console.log(`  retired:       ${ops.filter((o) => o.type === 'retire').length}`);
console.log(`  publish:       ${ops.filter((o) => o.type === 'publish').length}`);
