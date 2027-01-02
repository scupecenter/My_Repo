// TEST2-20261218-38/42/46 (A02/A06/A10): the counting words, pinned by table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, REQUIRED_CHECKS } from './readiness-count.mjs';

const green = REQUIRED_CHECKS.map((name) => ({ name, conclusion: 'success' }));

test('Graphify neutral alone is apparent green, never real green', () => {
  const r = classify([{ number: 1, title: 'feat', base: 'feat/x', changedFiles: 3, checks: [{ name: 'Graphify', conclusion: 'neutral' }] }]);
  assert.equal(r.greenReal, 0);
  assert.equal(r.greenApparentOnly, 1);
  assert.equal(r.noRealCi, 1);
  assert.equal(r.stacked, 1);
});

test('all required checks by name is real green, RLS coverage included', () => {
  assert.ok(REQUIRED_CHECKS.includes('RLS coverage'));
  const r = classify([{ number: 2, title: 'feat', base: 'main', changedFiles: 3, checks: [...green, { name: 'Graphify', conclusion: 'neutral' }] }]);
  assert.equal(r.greenReal, 1);
  const noRls = green.filter((x) => x.name !== 'RLS coverage');
  const r2 = classify([{ number: 2, title: 'feat', base: 'main', changedFiles: 3, checks: noRls }]);
  assert.equal(r2.greenReal, 0);
  assert.equal(r2.pendingReal, 1);
});

test('a skipped required check counts as passed, as GitHub counts it', () => {
  const checks = green.map((x) => (x.name.startsWith('Web ') ? { name: x.name, conclusion: 'skipped' } : x));
  const r = classify([{ number: 3, title: 'feat', base: 'main', changedFiles: 3, checks }]);
  assert.equal(r.greenReal, 1);
});

test('cancelled required checks are a measurement gap, not a failure', () => {
  const r = classify([{ number: 4, title: 'feat', base: 'main', changedFiles: 3, checks: [{ name: REQUIRED_CHECKS[2], conclusion: 'cancelled' }] }]);
  assert.equal(r.cancelledOnly, 1);
  assert.equal(r.failedReal, 0);
  const mixed = green.map((x) => (x.name === 'RLS coverage' ? { name: x.name, conclusion: 'cancelled' } : x));
  const r2 = classify([{ number: 4, title: 'feat', base: 'main', changedFiles: 3, checks: mixed }]);
  assert.equal(r2.cancelledOnly, 1);
  assert.equal(r2.greenReal, 0);
  assert.equal(r2.failedReal, 0);
});

test('empty and preservation carriers count apart and never inflate green', () => {
  const r = classify([
    { number: 5, title: 'keep: preservation', base: 'main', changedFiles: 0, checks: green },
    { number: 6, title: 'feat', base: 'main', changedFiles: 2, checks: green },
  ]);
  assert.equal(r.preservation, 1);
  assert.equal(r.topical, 1);
  assert.equal(r.total, 2);
  assert.equal(r.greenReal, 1);
});
