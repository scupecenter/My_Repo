import assert from 'node:assert/strict';
import test from 'node:test';
import { checkMigrationSql } from './check-concurrent-index-migrations.mjs';

test('a marked migration of concurrent index builds passes with its names', () => {
  const r = checkMigrationSql(
    '-- sham:no-transaction (CREATE INDEX CONCURRENTLY only)\n'
    + 'CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_a ON t (a);\n'
    + 'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_b ON t (b) WHERE b IS NOT NULL;\n',
  );
  assert.deepEqual(r.failures, []);
  assert.deepEqual(r.names, ['idx_a', 'idx_b']);
});

test('anything else in a marked migration is refused', () => {
  for (const sql of [
    '-- sham:no-transaction\nCREATE TABLE t (id int);\n',
    '-- sham:no-transaction\nCREATE INDEX idx_a ON t (a);\n',
    '-- sham:no-transaction\nCREATE INDEX CONCURRENTLY idx_a ON t (a);\n',
    '-- sham:no-transaction\nCREATE INDEX CONCURRENTLY IF NOT EXISTS public.idx_a ON t (a);\n',
    '-- sham:no-transaction\nDROP INDEX CONCURRENTLY IF EXISTS idx_a;\n',
    '-- sham:no-transaction\n',
  ]) {
    assert.ok(checkMigrationSql(sql).failures.length > 0, sql);
  }
});

test('CONCURRENTLY without the marker is refused, comments are not code', () => {
  assert.ok(checkMigrationSql('CREATE INDEX CONCURRENTLY IF NOT EXISTS i ON t (a);').failures.length > 0);
  assert.deepEqual(
    checkMigrationSql('-- built CONCURRENTLY by hand once\nCREATE INDEX i ON t (a);').failures,
    [],
  );
});
