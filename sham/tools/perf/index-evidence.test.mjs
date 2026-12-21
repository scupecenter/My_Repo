import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateIndexCandidate } from './index-evidence.mjs';

// PERF-20261213-11: proven slow query + measured read gain + bounded write
// cost accepts; anything speculative or unmeasured rejects with reasons.
const good = {
  name: 'idx_sites_project_status',
  table: 'sites',
  query: 'SELECT id FROM sites WHERE project_id = $1 AND status = $2',
  evidence: { calls: 1200, mean_ms: 180, total_share_pct: 12.5, source: 'pg_stat_statements', window_days: 7 },
  before: { read_ms: 180, write_ms: 4.0 },
  after: { read_ms: 12, write_ms: 4.6, index_size_mb: 42 },
};

test('accepts a proven candidate with read gain inside the write budget', () => {
  const v = evaluateIndexCandidate(good);
  assert.equal(v.accepted, true);
  assert.deepEqual(v.reasons, []);
  assert.ok(v.read_gain_pct > 90);
  assert.ok(v.write_cost_pct <= 25);
});

test('rejects a speculative index with no measured evidence', () => {
  const v = evaluateIndexCandidate({ name: 'idx_guess', table: 'sites' });
  assert.equal(v.accepted, false);
  assert.ok(v.reasons.some((r) => r.includes('speculative')));
});

test('rejects when write cost exceeds the budget even with read gain', () => {
  const v = evaluateIndexCandidate({ ...good, after: { ...good.after, write_ms: 6.0 } });
  assert.equal(v.accepted, false);
  assert.ok(v.reasons.some((r) => r.includes('write cost')));
});

test('rejects a fast query below the slow-query threshold', () => {
  const v = evaluateIndexCandidate({ ...good, evidence: { ...good.evidence, mean_ms: 5 } });
  assert.equal(v.accepted, false);
  assert.ok(v.reasons.some((r) => r.includes('slow-query threshold')));
});

test('rejects missing before/after measurements', () => {
  const v = evaluateIndexCandidate({ ...good, before: undefined, after: undefined });
  assert.equal(v.accepted, false);
  assert.ok(v.reasons.some((r) => r.includes('read measurement')));
  assert.ok(v.reasons.some((r) => r.includes('write-cost measurement')));
});
