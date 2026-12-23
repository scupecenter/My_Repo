#!/usr/bin/env node
/**
 * Architecture boundary gate (Structurizr/C4 review 2026-12-15, items 02/03/04/07/08/09).
 * Check/documentation only; never part of system operation. No dependencies.
 *
 * Fails when:
 *  - web source imports from the API source tree (shared code lives in
 *    pmis/packages/contracts; the shared twins there must stay byte-identical
 *    to their API sources until the API build can import the package directly);
 *  - ARCHITECTURE.md snapshot numbers drift from a recount, or it claims
 *    Redis/BullMQ while no such dependency exists;
 *  - app.module.ts grows past its import ceiling (baseline, shrink-only);
 *  - a new file outside db/ and engines/ uses raw SQL ($queryRaw/$executeRaw)
 *    beyond the recorded baseline (shrink-only ratchet);
 *  - a pmo* folder newly imports DbService directly beyond the baseline, or
 *    engines/ imports a pmo* folder (layer direction PMO -> engines -> DB);
 *  - a relative import in api/src or web/src does not resolve (generated
 *    Prisma client and the generated OpenAPI schema are exempt);
 *  - OpenAPI paths/operations and the generated web schema.d.ts differ
 *    (item 15: the contract is the source, schema.d.ts its mirror);
 *  - a Prisma model maps to a table no SQL migration creates, or maps
 *    twice / not at all (item 15: Prisma views the SQL source).
 * Baseline entries that no longer violate are reported as warnings so the
 * baseline is shrunk in the same change that removes a violation.
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contractOperationDrift, prismaSqlDrift, validateModuleBoundaries, validateBoundaries, validateEngineOwnership, parseEngineRegistry, findCycles } from './module-boundaries.mjs';
import { CONFORMANCE_ITEMS, validateConformance } from './architecture-conformance.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const baseline = JSON.parse(readFileSync(join(here, 'baseline.json'), 'utf8'));
const failures = [];
const warnings = [];

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name !== 'node_modules' && name !== 'dist') walk(p, exts, out);
    } else if (exts.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}
const rel = (p) => relative(root, p).split('\\').join('/');
const read = (p) => readFileSync(p, 'utf8');

const apiSrc = join(root, 'pmis/apps/api/src');
const webSrc = join(root, 'pmis/apps/web/src');
const apiFiles = walk(apiSrc, ['.ts']);
const webFiles = walk(webSrc, ['.ts', '.tsx']);

// 07: web must not import from the API tree; shared twins stay identical.
for (const f of webFiles) {
  for (const line of read(f).split('\n')) {
    if (/^\s*(import|export)\b/.test(line) && line.includes('api/src/')) {
      failures.push(`web->api import: ${rel(f)}: ${line.trim()}`);
    }
  }
}
for (const [source, twin] of Object.entries(baseline.sharedTwins)) {
  const a = join(root, source);
  const b = join(root, twin);
  if (!existsSync(b)) failures.push(`shared twin missing: ${twin} (source ${source})`);
  else if (!readFileSync(a).equals(readFileSync(b))) {
    failures.push(`shared twin drift: ${twin} differs from ${source}; regenerate the twin byte-identical`);
  }
}

// 02: ARCHITECTURE.md snapshot recount + no phantom Redis/BullMQ.
const arch = read(join(root, 'ARCHITECTURE.md'));
const pkgText = ['pmis/apps/api/package.json', 'pmis/apps/web/package.json']
  .map((p) => (existsSync(join(root, p)) ? read(join(root, p)) : ''))
  .join('\n');
if (/redis|bullmq/i.test(arch) && !/redis|bullmq/i.test(pkgText)) {
  failures.push('ARCHITECTURE.md claims Redis/BullMQ but no such dependency exists');
}
function countDirs(dir, digitOnly = false) {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir).filter(
    (n) => statSync(join(dir, n)).isDirectory() && (!digitOnly || /^[0-9]/.test(n)),
  ).length;
}
const openapi = read(join(root, 'pmis/contracts/openapi.yaml'));
const schemaPrisma = read(join(root, 'pmis/apps/api/prisma/schema.prisma'));
const recount = {
  migrations: countDirs(join(root, 'pmis/apps/api/prisma/migrations'), true),
  mirrors: readdirSync(join(root, 'pmis/db/sql')).filter((n) => /^[0-9].*\.sql$/.test(n)).length,
  models: (schemaPrisma.match(/^model /gm) || []).length,
  enums: (schemaPrisma.match(/^enum /gm) || []).length,
  paths: (openapi.match(/^ {2}\//gm) || []).length,
  operations: (openapi.match(/^ {4}(get|post|put|patch|delete):/gm) || []).length,
  apiDirs: countDirs(apiSrc),
  webPages: readdirSync(join(webSrc, 'pages')).length,
  apiTests: walk(join(root, 'pmis/apps/api/test'), ['test.ts']).length,
  webTests: webFiles.filter((f) => f.includes('.test.ts')).length,
};
const snapshot = arch.match(/<!-- architecture-snapshot: (\{[^}]+\}) -->/);
if (!snapshot) {
  failures.push('ARCHITECTURE.md has no architecture-snapshot marker to recount against');
} else {
  const declared = JSON.parse(snapshot[1]);
  for (const [k, v] of Object.entries(recount)) {
    if (declared[k] !== v) failures.push(`ARCHITECTURE.md snapshot drift: ${k} declared ${declared[k]} recount ${v}`);
  }
}

// 03: app.module import ceiling + layer direction.
const appModule = read(join(apiSrc, 'app.module.ts'));
const importCount = (appModule.match(/^import /gm) || []).length;
if (importCount > baseline.appModuleImportCeiling) {
  failures.push(`app.module.ts imports ${importCount} > ceiling ${baseline.appModuleImportCeiling}; wire through an area provider list instead`);
}
const pmoDb = [];
for (const f of apiFiles) {
  const r = rel(f);
  const dir = r.split('/')[4] || '';
  const text = read(f);
  if (dir.startsWith('pmo') && /from\s+['"][^'"]*db\/db\.service['"]/.test(text)) pmoDb.push(r);
  if ((dir === 'engines' || dir === 'engines-hub') && /from\s+['"][^'"]*pmo/.test(text)) {
    failures.push(`engines must not import PMO: ${r}`);
  }
}
for (const r of pmoDb) {
  if (!baseline.pmoDirectDb.includes(r)) failures.push(`new direct PMO->DbService import beyond baseline: ${r}`);
}
for (const r of baseline.pmoDirectDb) {
  if (!pmoDb.includes(r)) warnings.push(`baseline pmoDirectDb entry no longer violates; shrink baseline: ${r}`);
}

// 04: raw SQL ratchet outside db/ and engines/.
const raw = [];
for (const f of apiFiles) {
  const r = rel(f);
  const dir = r.split('/')[4] || '';
  if (dir === 'db' || dir === 'engines') continue;
  const text = read(f);
  if (text.includes('$queryRaw') || text.includes('$executeRaw')) raw.push(r);
}
for (const r of raw) {
  if (!baseline.rawSqlOutsideDbEngines.includes(r)) {
    failures.push(`new raw SQL outside db/engines beyond baseline: ${r}; route through DbCallService or an engine`);
  }
}
for (const r of baseline.rawSqlOutsideDbEngines) {
  if (!raw.includes(r)) warnings.push(`baseline rawSql entry no longer violates; shrink baseline: ${r}`);
}

// 08: relative imports resolve (generated code exempt).
function resolves(fromFile, spec) {
  const base = resolve(dirname(fromFile), spec);
  const cands = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, join(base, 'index.ts'), join(base, 'index.tsx')];
  if (base.endsWith('.js')) cands.push(`${base.slice(0, -3)}.ts`);
  return cands.some((c) => existsSync(c) && statSync(c).isFile());
}
for (const f of [...apiFiles, ...webFiles]) {
  const text = read(f);
  for (const m of text.matchAll(/from\s+['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]/g)) {
    const spec = m[1] || m[2];
    if (spec.includes('generated/prisma') || spec.endsWith('/schema') || spec === './schema') continue;
    if (!resolves(f, spec)) failures.push(`unresolved import: ${rel(f)} -> ${spec}`);
  }
}

// 12/13: declared module boundaries, one engine owner per concern, cycle
// ratchet (module-boundaries.mjs). 15: Prisma model <-> table mapping is
// exact (one @@map per model, no duplicated table). 16: no direct write
// to the settings table from api/src (one registry/read/write door).
{
  const modules = readdirSync(apiSrc).filter((n) => statSync(join(apiSrc, n)).isDirectory() && n !== 'generated');
  const edges = new Map(modules.map((m) => [m, new Set()]));
  for (const f of apiFiles) {
    const r = rel(f);
    const dir = r.split('/')[4] || '';
    if (!edges.has(dir)) continue;
    for (const m of read(f).matchAll(/from\s+['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]/g)) {
      const spec = m[1] || m[2];
      const target = resolve(dirname(f), spec);
      const tRel = relative(apiSrc, target).split('\\').join('/');
      const tDir = tRel.split('/')[0];
      if (tDir && tDir !== dir && edges.has(tDir)) edges.get(dir).add(tDir);
    }
    if (/\b(INSERT INTO|UPDATE|DELETE FROM)\s+(public\.)?settings\b/.test(read(f))) {
      failures.push(`direct settings table write: ${r}; use admin_save_setting (one write door, item 16)`);
    }
  }
  const bounds = validateModuleBoundaries(modules, edges, baseline.moduleCycleCeilings);
  failures.push(...bounds.failures);
  warnings.push(...bounds.warnings);
  const modelBlocks = [...schemaPrisma.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)];
  const mappedTables = [];
  for (const [, name, body] of modelBlocks) {
    const maps = [...body.matchAll(/@@map\("([^"]+)"\)/g)];
    if (maps.length !== 1) failures.push(`prisma model ${name} has ${maps.length} @@map (exactly one table, item 15)`);
    else mappedTables.push(maps[0][1]);
  }
  for (const table of mappedTables) {
    if (mappedTables.indexOf(table) !== mappedTables.lastIndexOf(table)) {
      failures.push(`prisma @@map table duplicated: ${table} (one source per table, item 15)`);
      break;
    }
  }
}

// 09/15: OpenAPI paths AND operations == generated schema.d.ts (a method
// missing from the generated client is contract drift, not parity).
const oaPaths = new Set([...openapi.matchAll(/^ {2}(\/\S+):/gm)].map((m) => m[1]));
const schemaDts = read(join(webSrc, 'api/schema.d.ts'));
const sdPaths = new Set([...schemaDts.matchAll(/^ {4}"(\/[^"]+)":/gm)].map((m) => m[1]));
for (const p of oaPaths) if (!sdPaths.has(p)) failures.push(`schema.d.ts missing OpenAPI path ${p}; run gen:api`);
for (const p of sdPaths) if (!oaPaths.has(p)) failures.push(`schema.d.ts has path not in OpenAPI ${p}; run gen:api`);
failures.push(...contractOperationDrift(openapi, schemaDts));
// 15: every Prisma @@map table is created by the SQL migration source.
{
  const migrationsDir = join(root, 'pmis/apps/api/prisma/migrations');
  const sqlTexts = readdirSync(migrationsDir)
    .filter((n) => /^[0-9]/.test(n) && existsSync(join(migrationsDir, n, 'migration.sql')))
    .map((n) => read(join(migrationsDir, n, 'migration.sql')));
  failures.push(...prismaSqlDrift(schemaPrisma, sqlTexts));
}

// 12/13: declared module boundaries, import cycles, one engine per concern.
const boundaries = JSON.parse(read(join(here, 'module-boundaries.json')));
const apiFileSet = new Set(apiFiles);
const unitOf = (f) => rel(f).split('/')[4] || '';
const edgeSet = new Set();
for (const f of apiFiles) {
  for (const m of read(f).matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](\.[^'"]+)['"]/g)) {
    const base = resolve(dirname(f), m[1]);
    const target = [base, `${base}.ts`, join(base, 'index.ts')].find((c) => apiFileSet.has(c));
    if (!target) continue;
    const from = unitOf(f);
    const to = unitOf(target);
    if (from !== to) edgeSet.add(`${from}->${to}`);
  }
}
const unitEdges = [...edgeSet].map((e) => e.split('->'));
for (const f of validateBoundaries(boundaries, unitEdges)) failures.push(`module boundaries (12): ${f}`);
const liveCycles = new Set(findCycles(unitEdges).map((c) => c.join(',')));
for (const c of boundaries.cycleBaseline) {
  if (!liveCycles.has([...c].sort().join(','))) warnings.push(`cycle baseline entry no longer cycles; shrink module-boundaries.json: ${c.join(', ')}`);
}
for (const e of boundaries.layerViolationBaseline) {
  if (!edgeSet.has(e)) warnings.push(`layer violation baseline entry no longer violates; shrink module-boundaries.json: ${e}`);
}
const engineHostUnits = new Set(['engines', 'engines-hub', 'template-engine', 'approvals-engine']);
const engineFiles = apiFiles
  .map((f) => rel(f))
  .filter((r) => /engine/i.test(r.split('/').pop()) || engineHostUnits.has(r.split('/')[4]))
  .map((path) => ({ path, concern: boundaries.engineFiles[path] || null }));
for (const path of Object.keys(boundaries.engineFiles)) {
  if (!engineFiles.some((f) => f.path === path)) warnings.push(`engine file mapping no longer exists; shrink module-boundaries.json: ${path}`);
}
const engineRegistry = parseEngineRegistry(read(join(apiSrc, 'engines/orchestration.ts')));
for (const f of engineRegistry.failures) failures.push(`engine registry (13): ${f}`);
for (const f of validateEngineOwnership(boundaries, engineFiles, engineRegistry.keys)) {
  failures.push(`engine ownership (13): ${f}`);
}

// 12-21: architecture conformance registry (one owner per item, PMO registers).
for (const f of validateConformance(CONFORMANCE_ITEMS)) failures.push(`conformance 12-21: ${f}`);

for (const w of warnings) console.log(`warn: ${w}`);
if (failures.length) {
  console.error(`architecture gate: ${failures.length} failure(s)`);
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
console.log(
  `architecture gate: OK (web->api 0, twins ${Object.keys(baseline.sharedTwins).length} identical, ` +
    `app.module imports ${importCount}/${baseline.appModuleImportCeiling}, raw SQL baseline ${raw.length}, ` +
    `PMO->Db baseline ${pmoDb.length}, OpenAPI/schema paths ${oaPaths.size}/${sdPaths.size}, snapshot recount match, ` +
    `units ${boundaries.units.length} declared, unit edges ${unitEdges.length}, cycles ${liveCycles.size} baselined, ` +
    `engines ${engineRegistry.keys.length} one owner each, engine files ${engineFiles.length} mapped)`,
);
