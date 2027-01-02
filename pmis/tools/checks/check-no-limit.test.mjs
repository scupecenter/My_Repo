import assert from 'node:assert/strict';
import test from 'node:test';
import { arrayCaps, problemsIn } from './check-no-limit.mjs';

test('array caps are found, string caps are not', () => {
  assert.equal(arrayCaps('x: z.array(z.guid()).min(1).max(500)').length, 1);
  assert.equal(arrayCaps('x: z.array(z.string().max(60)).min(1)').length, 0);
  assert.equal(arrayCaps('x: z.array(z.object({ ids: z.array(z.guid()).max(20) }))').length, 1);
  assert.equal(arrayCaps('x: z.array(z.guid())').length, 0);
});

test('contract maxItems fails', () => {
  assert.equal(problemsIn('contracts/paths/x.yaml', 'ids: {type: array, maxItems: 50}').length, 1);
  assert.equal(problemsIn('contracts/paths/x.yaml', 'ids: {type: array}').length, 0);
});

test('settings validation caps fail, plain numbers pass', () => {
  assert.equal(problemsIn('apps/api/src/x.ts', 'max_rows: z.number().int().min(0).max(5000),').length, 1);
  assert.equal(problemsIn('apps/api/src/x.ts', 'max_rows: z.number().int().min(0),').length, 0);
  assert.equal(problemsIn('apps/api/src/x.ts', 'pct: z.number().min(0).max(100),').length, 0);
});

test('volume defaults must be 0 = no limit', () => {
  const bad = "'import.max_rows': 2000,";
  assert.ok(problemsIn('apps/api/src/common/ops-limits.ts', bad).some((p) => p.includes('import.max_rows')));
});
