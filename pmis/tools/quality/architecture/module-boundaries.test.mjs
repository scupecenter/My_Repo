import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGINE_OWNERS,
  MODULE_LAYERS,
  contractOperationDrift,
  prismaSqlDrift,
  stronglyConnectedComponents,
  validateModuleBoundaries,
  validateBoundaries,
  validateEngineOwnership,
  parseEngineRegistry,
  findCycles,
} from './module-boundaries.mjs';

const allModules = Object.values(MODULE_LAYERS).flat();
const ceilings = { maxSccCount: 2, maxSccSize: 40 };
const emptyEdges = () => new Map(allModules.map((m) => [m, new Set()]));

test('every declared module is declared exactly once (item 12)', () => {
  assert.equal(new Set(allModules).size, allModules.length);
  const { failures } = validateModuleBoundaries(allModules, emptyEdges(), ceilings);
  assert.deepEqual(failures, []);
});

test('an undeclared new module fails until its layer is declared', () => {
  const { failures } = validateModuleBoundaries([...allModules, 'new-thing'], emptyEdges(), ceilings);
  assert.ok(failures.some((f) => f.includes('undeclared module: new-thing')));
});

test('one engine owner per concern; a parallel *-engine fails (item 13)', () => {
  assert.equal(new Set(Object.values(ENGINE_OWNERS)).size, Object.keys(ENGINE_OWNERS).length);
  const { failures } = validateModuleBoundaries([...allModules, 'shadow-engine'], emptyEdges(), ceilings);
  assert.ok(failures.some((f) => f.includes('parallel engine module')));
});

test('a new engine -> upper-layer import fails beyond the baseline', () => {
  const edges = emptyEdges();
  edges.get('engines').add('pmo');
  const { failures } = validateModuleBoundaries(allModules, edges, ceilings);
  assert.ok(failures.some((f) => f.includes('engines imports pmo module pmo')));
});

test('cycle ratchet: a new SCC beyond the ceiling fails, shrink warns', () => {
  const edges = emptyEdges();
  edges.get('ai').add('dashboard');
  edges.get('dashboard').add('ai');
  edges.get('pmo').add('pmo-governance');
  edges.get('pmo-governance').add('pmo');
  edges.get('registers').add('views');
  edges.get('views').add('registers');
  const grown = validateModuleBoundaries(allModules, edges, ceilings);
  assert.ok(grown.failures.some((f) => f.includes('module import cycles grew')));
  const shrunk = validateModuleBoundaries(allModules, emptyEdges(), ceilings);
  assert.ok(shrunk.warnings.some((w) => w.includes('module cycles shrank')));
});

test('SCC computation is exact on a known graph', () => {
  const edges = new Map([
    ['a', new Set(['b'])],
    ['b', new Set(['a', 'c'])],
    ['c', new Set()],
    ['d', new Set(['e'])],
    ['e', new Set(['d'])],
  ]);
  assert.deepEqual(stronglyConnectedComponents(edges), [['a', 'b'], ['d', 'e']]);
});

test('contract drift: an OpenAPI operation missing from schema.d.ts fails (item 15)', () => {
  const openapi = [
    'paths:',
    '  /settings/alert-rules/{id}:',
    '    delete:',
    '      operationId: deleteAlertRule',
    '    put:',
    '      operationId: updateAlertRule',
    'components:',
  ].join('\n');
  const schemaDts = [
    'export interface paths {',
    '    "/settings/alert-rules/{id}": {',
    '        put: operations["updateAlertRule"];',
    '        delete?: never;',
    '    };',
    '}',
  ].join('\n');
  assert.deepEqual(contractOperationDrift(openapi, schemaDts), [
    'schema.d.ts missing OpenAPI operation DELETE /settings/alert-rules/{id}; run gen:api',
  ]);
  const regenerated = schemaDts.replace('delete?: never;', 'delete: operations["deleteAlertRule"];');
  assert.deepEqual(contractOperationDrift(openapi, regenerated), []);
  // the reverse direction is drift too, never a silent extra operation
  assert.deepEqual(contractOperationDrift(openapi.replace('    delete:\n      operationId: deleteAlertRule\n', ''), regenerated), [
    'schema.d.ts has operation not in OpenAPI DELETE /settings/alert-rules/{id}; run gen:api',
  ]);
});

test('prisma/sql drift: every mapped table is created by the SQL source (item 15)', () => {
  const schema = [
    'model Benefit {',
    '  id String @id',
    '  @@map("benefits_realization")',
    '}',
    'model Ghost {',
    '  id String @id',
    '  @@map("ghost_table")',
    '}',
  ].join('\n');
  const sql = ['CREATE TABLE IF NOT EXISTS public.benefits_realization (id uuid);', '-- CREATE TABLE ghost_table (id uuid);'];
  assert.deepEqual(prismaSqlDrift(schema, sql), [
    'prisma model Ghost maps to ghost_table, which no migration creates (item 15)',
  ]);
  assert.deepEqual(prismaSqlDrift(schema, [...sql, 'CREATE TABLE "ghost_table" (id uuid);']), []);
});

test('12: declared boundaries pass when directions are legal', () => {
  const edges = [['pmo-risk', 'engines'], ['sites', 'common'], ['engines', 'common'], ['app.module.ts', 'sites']];
  assert.deepEqual(validateBoundaries(registry, edges), []);
});

test('12: undeclared unit, duplicate unit and unresolved engine link fail', () => {
  const bad = structuredClone(registry);
  bad.units.push({ unit: 'sites', layer: 'feature', engine: 'nope' });
  const failures = validateBoundaries(bad, [['sites', 'ghost-unit']]);
  assert.ok(failures.some((f) => f.includes('duplicate unit sites')), failures.join('\n'));
  assert.ok(failures.some((f) => f.includes('undeclared unit ghost-unit')), failures.join('\n'));
  assert.ok(failures.some((f) => f.includes('unresolved engine link nope')), failures.join('\n'));
});

test('12: engine importing PMO and PMO importing steering fail unless baselined', () => {
  const edges = [['engines', 'pmo-risk'], ['pmo-risk', 'steering-committee']];
  const failures = validateBoundaries(registry, edges);
  assert.equal(failures.length, 2, failures.join('\n'));
  const baselined = structuredClone(registry);
  baselined.layerViolationBaseline = ['engines->pmo-risk', 'pmo-risk->steering-committee'];
  assert.deepEqual(validateBoundaries(baselined, edges), []);
});

test('12: cycles are found as strongly connected units and new cycles fail', () => {
  const edges = [['sites', 'engines'], ['engines', 'sites'], ['pmo-risk', 'sites']];
  assert.deepEqual(findCycles(edges), [['engines', 'sites']]);
  const failures = validateBoundaries(registry, edges);
  assert.ok(failures.some((f) => f.includes('new import cycle')), failures.join('\n'));
  const baselined = structuredClone(registry);
  baselined.cycleBaseline = [['engines', 'sites']];
  assert.deepEqual(validateBoundaries(baselined, edges), []);
  // A baselined cycle that grows by one unit is a new cycle, not the old one.
  const grown = [...edges, ['sites', 'pmo-risk']];
  assert.ok(validateBoundaries(baselined, grown).some((f) => f.includes('new import cycle')));
});

test('13: one engine per concern; parallel engine file in another unit fails', () => {
  const files = [
    { path: 'pmis/apps/api/src/engines/unified-search-completion.ts', concern: 'search' },
    { path: 'pmis/apps/api/src/search/search.service.ts', concern: 'search' },
  ];
  const failures = validateEngineOwnership(registry, files, ['search', 'steering_committee']);
  assert.ok(failures.some((f) => f.includes('parallel engine')), failures.join('\n'));
  const baselined = structuredClone(registry);
  baselined.parallelEngineBaseline = ['search:search'];
  assert.deepEqual(validateEngineOwnership(baselined, files, ['search', 'steering_committee']), []);
});

test('13: unmapped engine file, duplicate registry key and missing owner fail', () => {
  const files = [{ path: 'pmis/apps/api/src/sites/site-engine.ts', concern: null }];
  const failures = validateEngineOwnership(registry, files, ['search', 'search', 'ghost_engine']);
  assert.ok(failures.some((f) => f.includes('unmapped engine file')), failures.join('\n'));
  assert.ok(failures.some((f) => f.includes('duplicate engine key search')), failures.join('\n'));
  assert.ok(failures.some((f) => f.includes('engine ghost_engine has no owner unit')), failures.join('\n'));
});

test('13: orchestration registry rows parse to unique keys with resolving links', () => {
  const text = `const ROWS = [\n  ['search', 'both', ['request'], ['registers'], 'Settings', [], 'main'],\n  ['registers', 'both', ['request'], ['search'], 'Settings', [], 'main'],\n];`;
  const parsed = parseEngineRegistry(text);
  assert.deepEqual(parsed.keys, ['search', 'registers']);
  assert.deepEqual(parsed.failures, []);
  const broken = parseEngineRegistry(text.replace("'registers'], 'Settings'", "'ghost'], 'Settings'"));
  assert.ok(broken.failures.some((f) => f.includes('ghost')), broken.failures.join('\n'));
});
