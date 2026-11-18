#!/usr/bin/env node
// wire-dataverse.mjs — fills the connectionReferences / databaseReferences sections of
// power.config.json so the code app reads the live Dataverse tables through the
// "dataverse" connection reference in the dataversepmo solution (DEV).
//
// The .NET `pac code add-data-source` wants a connectivity "dataset" for
// shared_commondataservice that the current-environment connection does not expose
// non-interactively, so this writes the same structure the CLI produces (see
// microsoft/PowerAppsCodeApps samples): a connectionReferences entry keyed by the
// connection reference id with xrmConnectionReferenceLogicalName, plus a
// databaseReferences["default.cds"] entry mapping each table's entity set.
//
// Usage: node scripts/wire-dataverse.mjs   (from code-app/)
// Then:  npm run build && pac code push -env https://ts-htg-project-dev.crm3.dynamics.com
'use strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// DEV solution dataversepmo (25cd0c4c-65e3-f111-84ea-70a8a5ab7c92), connection reference
// added via maker portal (Solutions > dataverse-pmo > New > Connection reference > Microsoft
// Dataverse). Resolved live via the browser bridge:
//   solutioncomponents?$filter=componenttype eq 10169 and _solutionid_value eq '<sol>'
//   connectionreferences(<objectid>)  ->  connectionreferencelogicalname, connectorid, connectionid
const CONNECTION_REFERENCE_ID = '041a024c-97e3-f111-84ea-7ced8d35b205'; // ram2_dataverse
const CONNECTION_REFERENCE_LOGICAL = 'ram2_dataverse';
const CONNECTION_REFERENCE_DISPLAY = 'dataverse';
const CONNECTOR_ID = '/providers/Microsoft.PowerApps/apis/shared_commondataservice';
const SHARED_CONNECTION_ID = '212561592d6441ee86e013ed9a92a450'; // pac connection list, shared_commondataservice, Connected

const model = JSON.parse(readFileSync(join(root, '..', 'schema', 'model.json'), 'utf8'));
const tables = model.tables.map((t) => ({
  dataSourceName: t.entitySet,
  entitySetName: t.entitySet,
  logicalName: t.schemaName,
}));

const configPath = join(root, 'power.config.json');
const config = JSON.parse(readFileSync(configPath, 'utf8'));

config.connectionReferences = {
  [CONNECTION_REFERENCE_ID]: {
    id: CONNECTOR_ID,
    displayName: CONNECTION_REFERENCE_DISPLAY,
    dataSources: tables.map((t) => t.dataSourceName),
    sharedConnectionId: SHARED_CONNECTION_ID,
    xrmConnectionReferenceLogicalName: CONNECTION_REFERENCE_LOGICAL,
  },
};
config.databaseReferences = {
  'default.cds': {
    dataSources: Object.fromEntries(
      tables.map((t) => [
        t.dataSourceName,
        { entitySetName: t.entitySetName, logicalName: t.logicalName, isHidden: false },
      ])
    ),
    environmentVariableName: '',
  },
};

writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
console.log(`wired ${tables.length} tables to connection reference ${CONNECTION_REFERENCE_LOGICAL}:`);
for (const t of tables) console.log(`  ${t.dataSourceName}  (${t.logicalName})`);
