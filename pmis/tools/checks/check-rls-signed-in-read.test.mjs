import assert from 'node:assert/strict';
import test from 'node:test';
import { staticProblems } from './check-rls-signed-in-read.mjs';
test('static mode proves classification and reset coverage (ARC-08/03)', () => {
  assert.deepEqual(staticProblems(), []);
});
