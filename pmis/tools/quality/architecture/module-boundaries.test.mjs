import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateBoundaries,
  findCycles,
  validateEngineOwnership,
  parseEngineRegistry,
} from './module-boundaries.mjs';

const registry = {
  units: [
    { unit: 'app.module.ts', layer: 'entry', engine: null },
    { unit: 'common', layer: 'platform', engine: null },
    { unit: 'engines', layer: 'engine', engine: 'search' },
    { unit: 'search', layer: 'engine', engine: 'search' },
    { unit: 'pmo-risk', layer: 'pmo', engine: null },
    { unit: 'steering-committee', layer: 'steering', engine: 'steering_committee' },
    { unit: 'sites', layer: 'feature', engine: null },
  ],
  engineOwners: { search: 'engines', steering_committee: 'steering-committee' },
  layerViolationBaseline: [],
  cycleBaseline: [],
  parallelEngineBaseline: [],
};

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
