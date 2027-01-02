import assert from 'node:assert/strict';
import test from 'node:test';
import { staticProblems } from './check-arc-tail.mjs';

test('arc tail migrations, mirrors and guard range ship (ARC-03/08/19)', () => {
  assert.deepEqual(staticProblems(), []);
});
