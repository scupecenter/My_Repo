import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maySync } from './device-revocation.js';

test('device revocation (trust item 20): a revoked device may not sync, others may', () => {
  assert.equal(maySync(['dev-1'], 'dev-1'), false);
  assert.equal(maySync(['dev-1'], 'dev-2'), true);
  assert.equal(maySync([], 'dev-1'), true);
});
