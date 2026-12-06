/* Validates the Power BI PBIP / TMDL / PBIR project against schema/model.json and DESIGN.md tokens.
 *
 * Checks:
 *  1. PBIP, PBISM, PBIR, report/page/visual JSON files parse cleanly and relative pointers resolve.
 *  2. Theme JSON is valid, matches DESIGN.md core colors, and stays in sync with RegisteredResources.
 *  3. Every muse_* table and column referenced in TMDL (sourceColumn, M SelectColumns, relationships, DAX)
 *     exists in schema/model.json (including Dataverse PKs, lookups, and TDS <choice>name label columns)
 *     or is declared as a calculated column in TMDL.
 *  4. Excluded file/memo bloat columns are never imported.
 *  5. Every 100000000+ choice integer in DAX or PBIR filters is a valid option on that column's optionSet.
 *  6. Every PBIR visual Entity/Property reference resolves to a column or measure in the TMDL model. */

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pbiRoot = join(root, "powerbi");
const modelRoot = join(pbiRoot, "ExhibitionsRoadmap.SemanticModel");
const reportRoot = join(pbiRoot, "ExhibitionsRoadmap.Report");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function readJson(p) {
  assert(existsSync(p), `Missing file: ${p}`);
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    throw new Error(`Invalid JSON in ${p}: ${e.message}`);
  }
}

function unquote(name) {
  const s = name.trim();
  return s.startsWith("'") && s.endsWith("'") ? s.slice(1, -1).replace(/''/g, "'") : s;
}

// 1. Load schema/model.json and build lookup maps of valid Dataverse tables, columns, and choice option sets.
const schema = readJson(join(root, "schema", "model.json"));
const optionSets = new Map(
  schema.choices.map((c) => [c.name, new Set(c.options.map(([val]) => val))])
);

const schemaTables = new Map(); // table -> { columns: Set<string>, choiceColToSet: Map<string, string> }
for (const t of schema.tables) {
  const cols = new Set([`${t.schemaName}id`, t.primaryName.schemaName]);
  const choiceColToSet = new Map();
  for (const attr of t.attributes) {
    cols.add(attr.schemaName);
    if (attr.type === "choice") {
      cols.add(`${attr.schemaName}name`); // Dataverse TDS virtual label column
      choiceColToSet.set(attr.schemaName, attr.optionSet);
    }
  }
  schemaTables.set(t.schemaName, { columns: cols, choiceColToSet });
}
for (const rel of schema.relationships) {
  const entry = schemaTables.get(rel.referencing);
  if (entry) {
    entry.columns.add(rel.lookupLogical);
    entry.columns.add(`${rel.lookupLogical}name`);
  }
}

// 2. Validate PBIP / PBISM / PBIR pointers & theme sync.
const pbip = readJson(join(pbiRoot, "ExhibitionsRoadmap.pbip"));
assert(Array.isArray(pbip.artifacts) && pbip.artifacts.length > 0, "ExhibitionsRoadmap.pbip has no artifacts");
for (const art of pbip.artifacts) {
  if (art.report?.path) {
    assert(existsSync(resolve(pbiRoot, art.report.path)), `PBIP report path missing: ${art.report.path}`);
  }
}

readJson(join(modelRoot, "definition.pbism"));
const pbir = readJson(join(reportRoot, "definition.pbir"));
const byPath = pbir.datasetReference?.byPath?.path;
assert(byPath, "definition.pbir missing datasetReference.byPath.path");
assert(existsSync(resolve(reportRoot, byPath)), `definition.pbir dataset path missing: ${byPath}`);

readJson(join(reportRoot, "definition", "version.json"));
const reportJson = readJson(join(reportRoot, "definition", "report.json"));
const pagesJson = readJson(join(reportRoot, "definition", "pages", "pages.json"));
assert(Array.isArray(pagesJson.pageOrder) && pagesJson.pageOrder.length > 0, "pages.json has no pages");

const themeCanonicalPath = join(pbiRoot, "theme", "exhibitions-roadmap.json");
const themeRegisteredPath = join(reportRoot, "StaticResources", "RegisteredResources", "exhibitions-roadmap.json");
const themeJson = readJson(themeCanonicalPath);
const themeRegisteredJson = readJson(themeRegisteredPath);
assert(
  JSON.stringify(themeJson) === JSON.stringify(themeRegisteredJson),
  "powerbi/theme/exhibitions-roadmap.json is out of sync with StaticResources/RegisteredResources/exhibitions-roadmap.json"
);

const themeText = JSON.stringify(themeJson).toLowerCase();
for (const hex of ["#0f6cbd", "#6d4fc2", "#0e6b2d", "#d39300", "#b42318", "#1b6f8a", "#f3f5f8"]) {
  assert(themeText.includes(hex), `Theme missing DESIGN.md color token ${hex}`);
}

const customThemeName = reportJson.themeCollection?.customTheme?.name;
assert(customThemeName === "exhibitions-roadmap.json", `report.json customTheme mismatch: ${customThemeName}`);

// 3. Parse TMDL tables (columns, measures, M SelectColumns, DAX references).
const tablesDir = join(modelRoot, "definition", "tables");
const tableFiles = readdirSync(tablesDir).filter((f) => f.endsWith(".tmdl")).sort();
assert(tableFiles.length === 8, `Expected 8 TMDL table files, found ${tableFiles.length}`);

const EXCLUDED_BLOAT = new Set([
  "muse_eoapproval",
  "muse_approvalrecord",
  "muse_approvalemail",
  "muse_eoreplytext",
]);

const tmdlTables = new Map(); // tableName -> { columns: Set<string>, measures: Set<string>, text: string }
const allDaxBlocks = []; // { file, text }

for (const file of tableFiles) {
  const fullPath = join(tablesDir, file);
  const text = readFileSync(fullPath, "utf8");
  const tableMatch = text.match(/^table\s+(.+)$/m);
  assert(tableMatch, `${file}: missing table declaration`);
  const tableName = unquote(tableMatch[1]);

  const isMuseTable = tableName.startsWith("muse_");
  if (isMuseTable) {
    assert(schemaTables.has(tableName), `${file}: table ${tableName} does not exist in schema/model.json`);
  }

  const columns = new Set();
  const measures = new Set();
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const colMatch = line.match(/^\tcolumn\s+('(?:[^']|'')+'|[^\s=]+)(?:\s*=.*)?$/);
    if (colMatch) {
      columns.add(unquote(colMatch[1]));
    }
    const measMatch = line.match(/^\tmeasure\s+('(?:[^']|'')+'|[^\s=]+)\s*=/);
    if (measMatch) {
      measures.add(unquote(measMatch[1]));
    }
    const srcColMatch = line.match(/^\t\tsourceColumn:\s*(.+)$/);
    if (srcColMatch && isMuseTable) {
      const col = unquote(srcColMatch[1]);
      assert(!EXCLUDED_BLOAT.has(col), `${file}: excluded bloat column ${col} must not be imported`);
      assert(
        schemaTables.get(tableName).columns.has(col),
        `${file}: sourceColumn ${tableName}.${col} not found in schema/model.json`
      );
    }
  }

  // Check M Table.SelectColumns(...) list on muse_* tables.
  if (isMuseTable) {
    const selectMatch = text.match(/Table\.SelectColumns\s*\([^,]+,\s*\{([\s\S]*?)\}\s*\)/);
    assert(selectMatch, `${file}: expected explicit Table.SelectColumns(...) projection`);
    const selectedCols = [...selectMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert(selectedCols.length > 0, `${file}: empty Table.SelectColumns list`);
    for (const col of selectedCols) {
      assert(!EXCLUDED_BLOAT.has(col), `${file}: excluded bloat column ${col} in SelectColumns`);
      assert(
        schemaTables.get(tableName).columns.has(col),
        `${file}: SelectColumns column ${tableName}.${col} not found in schema/model.json`
      );
    }
  }

  tmdlTables.set(tableName, { columns, measures, text });
  allDaxBlocks.push({ file, text });
}

// 4. Validate DAX table[column] references and choice integers across all TMDL files.
let choiceChecks = 0;
for (const { file, text } of allDaxBlocks) {
  // Check every muse_table[col] reference exists in TMDL and (if muse_*) in schema/model.json.
  for (const m of text.matchAll(/\b(muse_[a-z0-9_]+)\[([^\]]+)\]/g)) {
    const [, tbl, col] = m;
    assert(schemaTables.has(tbl), `${file}: DAX references unknown table ${tbl}`);
    const tmdl = tmdlTables.get(tbl);
    assert(tmdl, `${file}: DAX references table ${tbl} not in semantic model`);
    assert(
      tmdl.columns.has(col) || tmdl.measures.has(col),
      `${file}: DAX references unknown column/measure ${tbl}[${col}]`
    );
    if (col.startsWith("muse_")) {
      assert(
        schemaTables.get(tbl).columns.has(col),
        `${file}: DAX references ${tbl}[${col}] not in schema/model.json`
      );
    }
  }

  // Validate choice integers in DAX: `muse_tbl[muse_col] = 100000002`, `<> 100000002`, `IN { 100000000, 100000001 }`.
  for (const m of text.matchAll(/\b(muse_[a-z0-9_]+)\[(muse_[a-z0-9_]+)\]\s*(?:=|<>)\s*(1\d{8})\b/g)) {
    const [, tbl, col, rawVal] = m;
    const val = Number(rawVal);
    const optSetName = schemaTables.get(tbl)?.choiceColToSet.get(col);
    assert(optSetName, `${file}: ${tbl}[${col}] is not a choice column in schema/model.json`);
    assert(
      optionSets.get(optSetName)?.has(val),
      `${file}: choice value ${val} is not valid for ${tbl}[${col}] (${optSetName})`
    );
    choiceChecks++;
  }
  for (const m of text.matchAll(/\b(muse_[a-z0-9_]+)\[(muse_[a-z0-9_]+)\]\s+IN\s*\{([^}]+)\}/gi)) {
    const [, tbl, col, listStr] = m;
    const optSetName = schemaTables.get(tbl)?.choiceColToSet.get(col);
    assert(optSetName, `${file}: ${tbl}[${col}] is not a choice column in schema/model.json`);
    for (const numMatch of listStr.matchAll(/\b(1\d{8})\b/g)) {
      const val = Number(numMatch[1]);
      assert(
        optionSets.get(optSetName)?.has(val),
        `${file}: choice value ${val} is not valid for ${tbl}[${col}] (${optSetName})`
      );
      choiceChecks++;
    }
  }
}

// 5. Validate relationships.tmdl.
const relText = readFileSync(join(modelRoot, "definition", "relationships.tmdl"), "utf8");
const relBlocks = relText.split(/^relationship\s+/m).slice(1);
assert(relBlocks.length === 6, `Expected 6 relationships in relationships.tmdl, found ${relBlocks.length}`);
for (const block of relBlocks) {
  const fromMatch = block.match(/fromColumn:\s*([^\s.]+)\.([^\s]+)/);
  const toMatch = block.match(/toColumn:\s*([^\s.]+)\.([^\s]+)/);
  assert(fromMatch && toMatch, `Malformed relationship block in relationships.tmdl`);
  for (const [tbl, col] of [[fromMatch[1], fromMatch[2]], [toMatch[1], toMatch[2]]]) {
    assert(tmdlTables.has(tbl), `Relationship references unknown table ${tbl}`);
    assert(tmdlTables.get(tbl).columns.has(col), `Relationship references unknown column ${tbl}.${col}`);
    assert(schemaTables.get(tbl)?.columns.has(col), `Relationship references ${tbl}.${col} not in schema/model.json`);
  }
}

// 6. Validate PBIR pages, visuals, field bindings, and visual choice filters.
let visualCount = 0;
let bindingCount = 0;

function walkVisualBindings(node, visualPath) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkVisualBindings(item, visualPath);
    return;
  }
  for (const kind of ["Column", "Measure"]) {
    if (node[kind]?.Expression?.SourceRef?.Entity && node[kind]?.Property) {
      const entity = node[kind].Expression.SourceRef.Entity;
      const prop = node[kind].Property;
      const tbl = tmdlTables.get(entity);
      assert(tbl, `${visualPath}: references unknown entity ${entity}`);
      if (kind === "Column") {
        assert(tbl.columns.has(prop), `${visualPath}: references unknown column ${entity}[${prop}]`);
      } else {
        assert(tbl.measures.has(prop), `${visualPath}: references unknown measure ${entity}[${prop}]`);
      }
      bindingCount++;
    }
  }
  // Check PBIR Categorical IN filter literals against choice optionSets.
  if (node.filter?.From && node.filter?.Where && node.field?.Column) {
    const tbl = node.field.Column.Expression?.SourceRef?.Entity;
    const col = node.field.Column.Property;
    const optSetName = schemaTables.get(tbl)?.choiceColToSet.get(col);
    const jsonStr = JSON.stringify(node.filter.Where);
    for (const numMatch of jsonStr.matchAll(/"(1\d{8})L?"/g)) {
      const val = Number(numMatch[1]);
      assert(optSetName, `${visualPath}: filter on ${tbl}[${col}] uses choice int ${val} on non-choice column`);
      assert(
        optionSets.get(optSetName)?.has(val),
        `${visualPath}: filter value ${val} is not valid for ${tbl}[${col}] (${optSetName})`
      );
      choiceChecks++;
    }
  }
  for (const val of Object.values(node)) {
    walkVisualBindings(val, visualPath);
  }
}

for (const pageName of pagesJson.pageOrder) {
  const pageDir = join(reportRoot, "definition", "pages", pageName);
  readJson(join(pageDir, "page.json"));
  const visualsDir = join(pageDir, "visuals");
  assert(existsSync(visualsDir), `Missing visuals folder for page ${pageName}`);
  const visFolders = readdirSync(visualsDir).sort();
  for (const vf of visFolders) {
    const vp = join(visualsDir, vf, "visual.json");
    const vJson = readJson(vp);
    walkVisualBindings(vJson, `${pageName}/${vf}/visual.json`);
    visualCount++;
  }
}

console.log(
  `Power BI PBIP check OK: ${tmdlTables.size} tables, ${relBlocks.length} relationships, ${visualCount} visuals, ${bindingCount} field bindings, ${choiceChecks} choice checks`
);
