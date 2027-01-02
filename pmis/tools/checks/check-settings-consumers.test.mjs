import assert from 'node:assert/strict';
import test from 'node:test';
import { ENFORCED_KEYS, staticProblems } from './check-settings-consumers.mjs';

test('PMO keys have an enforcement consumer in code (SET-12)', () => {
  assert.equal(ENFORCED_KEYS.length, 3);
  assert.deepEqual(staticProblems(), []);
});
