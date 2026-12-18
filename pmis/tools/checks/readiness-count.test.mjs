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

test('all required checks by name is real green', () => {
  const r = classify([{ number: 2, title: 'feat', base: 'main', changedFiles: 3, checks: [...green, { name: 'Graphify', conclusion: 'neutral' }] }]);
  assert.equal(r.greenReal, 1);
});

test('cancelled required checks are a measurement gap, not a failure', () => {
  const r = classify([{ number: 3, title: 'feat', base: 'main', changedFiles: 3, checks: [{ name: REQUIRED_CHECKS[2], conclusion: 'cancelled' }] }]);
  assert.equal(r.cancelledOnly, 1);
  assert.equal(r.failedReal, 0);
});

test('empty and preservation carriers count apart from topical ones', () => {
  const r = classify([
    { number: 4, title: 'keep: preservation', base: 'main', changedFiles: 0, checks: green },
    { number: 5, title: 'feat', base: 'main', changedFiles: 2, checks: green },
  ]);
  assert.equal(r.preservation, 1);
  assert.equal(r.topical, 1);
  assert.equal(r.total, 2);
});
