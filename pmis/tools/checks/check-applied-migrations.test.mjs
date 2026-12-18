import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from './check-applied-migrations.mjs';

const base = new Set([
  'pmis/apps/api/prisma/migrations/0045_logs_core/migration.sql',
  'pmis/apps/api/prisma/migrations/3010_dash_delay_perf/migration.sql',
  'pmis/db/sql/3010_dash_delay_perf.sql',
  'pmis/apps/api/src/messages/messages.controller.ts',
]);
const none = new Set();

test('modifying or deleting an applied migration fails', () => {
  const f = classify([
    'M\tpmis/apps/api/prisma/migrations/0045_logs_core/migration.sql',
    'D\tpmis/apps/api/prisma/migrations/3010_dash_delay_perf/migration.sql',
    'D\tpmis/db/sql/3010_dash_delay_perf.sql',
  ], base, none);
  assert.equal(f.length, 3);
});

test('a new migration and ordinary code pass', () => {
  const f = classify([
    'A\tpmis/apps/api/prisma/migrations/9996_new/migration.sql',
    'M\tpmis/apps/api/src/messages/messages.controller.ts',
  ], base, none);
  assert.equal(f.length, 0);
});

test('add/add divergent copy of an applied migration fails', () => {
  const f = classify(['A\tpmis/apps/api/prisma/migrations/0045_logs_core/migration.sql'], base, none);
  assert.equal(f.length, 1);
});

test('pure pmis to sham rename passes, renumbering fails unless allow-listed', () => {
  assert.equal(classify(['R100\tpmis/apps/api/prisma/migrations/0045_logs_core/migration.sql\tsham/apps/api/prisma/migrations/0045_logs_core/migration.sql'], base, none).length, 0);
  const line = 'R090\tpmis/apps/api/prisma/migrations/0045_logs_core/migration.sql\tpmis/apps/api/prisma/migrations/1510_logs_core/migration.sql';
  assert.equal(classify([line], base, none).length, 1);
  assert.equal(classify([line], base, new Set(['pmis/apps/api/prisma/migrations/0045_logs_core/migration.sql'])).length, 0);
});
