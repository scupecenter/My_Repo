import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGINE_OWNERS,
  MODULE_LAYERS,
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
