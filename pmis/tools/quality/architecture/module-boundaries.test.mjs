import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGINE_OWNERS,
  MODULE_LAYERS,
  contractOperationDrift,
  prismaSqlDrift,
  stronglyConnectedComponents,
  validateModuleBoundaries,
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
