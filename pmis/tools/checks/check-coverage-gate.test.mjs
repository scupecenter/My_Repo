import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCoverage } from './check-coverage-gate.mjs';

const summary = { total: { lines: { pct: 80 }, branches: { pct: 70 }, functions: { pct: 75 }, statements: { pct: 79 } } };
test('passes when every metric meets its threshold', () => {
  assert.deepEqual(evaluateCoverage(summary, { lines: 80, branches: 70, functions: 75, statements: 79 }), []);
});
test('fails each metric below threshold, naming metric and values', () => {
  const problems = evaluateCoverage(summary, { lines: 90, branches: 71 });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /lines/);
});
test('malformed or missing summary is a failure, never a silent pass', () => {
  assert.equal(evaluateCoverage(null, { lines: 1 }).length, 1);
  assert.equal(evaluateCoverage({}, { lines: 1 }).length, 1);
  assert.equal(evaluateCoverage({ total: { lines: {} } }, { lines: 1 }).length, 1);
});
