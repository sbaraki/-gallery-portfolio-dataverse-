#!/usr/bin/env node
// wire-dataverse.mjs — fills power.config.json databaseReferences["default.cds"] so the code app
// reads the muse_ tables through NATIVE Dataverse (the app's own environment, signed-in user's
// identity, security roles apply). Same structure `pa app add data-source --connector dataverse
// --table <t>` writes.
//
// Native Dataverse needs no connection, connection reference or dataset (Microsoft Learn, code
// apps CLI reference). connectionReferences stays EMPTY on purpose: an earlier version pointed
// Dataverse at a shared_commondataservice connection (ram2_dataverse) and the player's consent
// dialog could not resolve it (Allow stayed disabled). Native Dataverse is ALM-portable as-is —
// in PROD it reads PROD's tables. The ram2_dataverse connection reference can stay in the
// solution for flows; the app does not use it.
//
// Usage: node scripts/wire-dataverse.mjs   (from code-app/)  — then: npm run push
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const model = JSON.parse(readFileSync(join(root, '..', 'schema', 'model.json'), 'utf8'));
// Dataverse system tables the app reads besides the muse_ ones (src/dataverse.js DATA_SOURCES_INFO):
// systemusers feeds the people pickers and project assignment. Rewiring without it silently empties both.
const SYSTEM_TABLES = [{ entitySetName: 'systemusers', logicalName: 'systemuser' }];
const tables = [...model.tables.map((t) => ({ entitySetName: t.entitySet, logicalName: t.schemaName })), ...SYSTEM_TABLES];

const configPath = join(root, 'power.config.json');
const config = JSON.parse(readFileSync(configPath, 'utf8'));

config.connectionReferences = {};
config.databaseReferences = {
  'default.cds': {
    dataSources: Object.fromEntries(
      tables.map((t) => [t.entitySetName, { entitySetName: t.entitySetName, logicalName: t.logicalName, isHidden: false }])
    ),
    environmentVariableName: '',
  },
};

writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
console.log(`wired ${tables.length} tables as native Dataverse data sources (default.cds):`);
for (const t of tables) console.log(`  ${t.entitySetName}  (${t.logicalName})`);
