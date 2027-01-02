import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGINE_OWNERS,
  MODULE_AXES,
  MODULE_LAYERS,
  contractOperationDrift,
  prismaSqlDrift,
  stronglyConnectedComponents,
  validateModuleAxes,
  validateModuleBoundaries,
  validateOfflineOnPremGuard,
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

test('item 39: PMO, O&M, AI and Reporting axes are named and disjoint at the core', () => {
  assert.deepEqual(Object.keys(MODULE_AXES).sort(), ['ai', 'om', 'pmo', 'reporting']);
  assert.deepEqual(MODULE_AXES.pmo, MODULE_LAYERS.pmo);
  const { failures } = validateModuleAxes(allModules, emptyEdges());
  assert.deepEqual(failures, []);
});

test('item 39: a new cross-axis import beyond the baseline fails', () => {
  const aiToPmo = emptyEdges();
  aiToPmo.get('ai').add('pmo');
  assert.ok(validateModuleAxes(allModules, aiToPmo).failures
    .some((f) => f.includes('cross-axis import ai (ai) -> pmo (pmo)')));
  const omToReporting = emptyEdges();
  omToReporting.get('sites').add('reports');
  assert.ok(validateModuleAxes(allModules, omToReporting).failures
    .some((f) => f.includes('cross-axis import sites (om) -> reports (reporting)')));
  const reportingToOm = emptyEdges();
  reportingToOm.get('reports').add('warehouse');
  assert.ok(validateModuleAxes(allModules, reportingToOm).failures
    .some((f) => f.includes('cross-axis import reports (reporting) -> warehouse (om)')));
  // A recorded legacy edge is baseline, not a failure; its removal warns.
  const legacy = emptyEdges();
  legacy.get('sites').add('ai');
  const legacyResult = validateModuleAxes(allModules, legacy);
  assert.deepEqual(legacyResult.failures, []);
  assert.ok(validateModuleAxes(allModules, emptyEdges()).warnings
    .some((w) => w.includes('axis baseline entry no longer violates')));
});

test('item 39: offline/on-prem guard refuses a mandatory external provider', () => {
  // Shipped external default outside an activation template fails.
  assert.ok(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/ai/ai.service.ts', text: "const d = { endpoint: 'https://api.example.com' };" },
  ]).some((f) => f.includes('shipped external-provider default')));
  // The same default inside an activation template is the Settings door.
  assert.deepEqual(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/integrations/framework/connector-templates.ts', text: "config_defaults: { base_url: 'https://api.example.com' }" },
  ]), []);
  // Boot must not throw for a missing external-provider env var.
  assert.ok(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/config/config.ts', text: "throw new Error('process.env.AI_API_KEY is required');" },
  ]).some((f) => f.includes('boot/config throws')));
  // OTel ships OFF with an empty endpoint; flipping either fails.
  assert.deepEqual(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/observability/otel.ts', text: "enabled: false, exporter: { endpoint: '' }" },
  ]), []);
  assert.ok(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/observability/otel.ts', text: "enabled: true, exporter: { endpoint: 'https://collector:4318' }" },
  ]).some((f) => f.includes('OTel defaults must ship OFF')));
});

test('item 39: remaining guarded axis directions fail, same-axis passes', () => {
  const aiToOm = emptyEdges();
  aiToOm.get('ask').add('warehouse');
  assert.ok(validateModuleAxes(allModules, aiToOm).failures
    .some((f) => f.includes('cross-axis import ask (ai) -> warehouse (om)')));
  const reportingToPmo = emptyEdges();
  reportingToPmo.get('reports').add('portfolios');
  assert.ok(validateModuleAxes(allModules, reportingToPmo).failures
    .some((f) => f.includes('cross-axis import reports (reporting) -> portfolios (pmo)')));
  const pmoToOm = emptyEdges();
  pmoToOm.get('portfolios').add('warehouse');
  assert.ok(validateModuleAxes(allModules, pmoToOm).failures
    .some((f) => f.includes('cross-axis import portfolios (pmo) -> warehouse (om)')));
  // Same-axis and axis-to-platform imports are not cross-axis violations.
  const sameAxis = emptyEdges();
  sameAxis.get('ask').add('ai');
  sameAxis.get('sites').add('warehouse');
  sameAxis.get('reports').add('bi');
  assert.deepEqual(validateModuleAxes(allModules, sameAxis).failures, []);
});

test('item 39: offline guard catches camelCase external defaults, keeps on-prem', () => {
  assert.ok(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/ai/ai.service.ts', text: "const d = { baseUrl: 'https://api.example.com' };" },
  ]).some((f) => f.includes('shipped external-provider default')));
  assert.ok(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/maps/maps.service.ts', text: 'const d = { providerUrl: `https://tiles.example.com` };' },
  ]).some((f) => f.includes('shipped external-provider default')));
  // Empty defaults and loopback/on-prem activation values stay clean.
  assert.deepEqual(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/ai/ai.service.ts', text: "const d = { baseUrl: '' };" },
    { path: 'pmis/apps/api/src/config/config.ts', text: "const key = process.env.AI_API_KEY ?? '';" },
  ]), []);
  // OTel endpoint set while the flag ships OFF still fails the OFF+empty rule.
  assert.ok(validateOfflineOnPremGuard([
    { path: 'pmis/apps/api/src/observability/otel.ts', text: "enabled: false, exporter: { endpoint: 'https://collector:4318' }" },
  ]).some((f) => f.includes('OTel defaults must ship OFF')));
});
