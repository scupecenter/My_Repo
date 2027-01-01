import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { extractApiSqlRefs, silentCatchProblems } from './check-api-sql-contract.mjs';

function srcDir(files) {
  const dir = mkdtempSync(join(tmpdir(), 'core17-'));
  const src = join(dir, 'apps/api/src');
  mkdirSync(src, { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(src, name), body);
  return src;
}

test('silent catch without a log call fails; with a log call passes (CORE-17)', () => {
  const bad = srcDir({ 'a.ts': 'const x = await db.query().catch(() => []);\n' });
  assert.equal(silentCatchProblems(bad).length, 1);
  const good = srcDir({
    'a.ts': 'const x = await db.query().catch(() => { logger.error("q failed"); return []; });\n',
  });
  assert.deepEqual(silentCatchProblems(good), []);
});

test('baseline count is a ceiling, never a floor (CORE-17)', () => {
  const src = srcDir({
    'a.ts': 'const x = q().catch(() => []);\nconst y = q().catch(() => null);\n',
  });
  const rel = 'apps/api/src/a.ts';
  assert.deepEqual(silentCatchProblems(src, new Set([`silent:${rel}:2`])), []);
  assert.equal(silentCatchProblems(src, new Set([`silent:${rel}:1`])).length, 2);
});

test('API SQL refs extract functions and tables (CORE-17)', () => {
  const src = srcDir({
    'a.ts': 'const r = await tx.$queryRaw`SELECT pmo_gate_executions_json(NULL) AS j`;\n'
      + 'const s = await tx.$queryRaw`SELECT * FROM settings WHERE key = $1`;\n',
  });
  const refs = extractApiSqlRefs(src);
  assert.ok(refs.functions.includes('pmo_gate_executions_json'));
  assert.ok(refs.tables.includes('settings'));
});

test('prose, comments and strings are not SQL; CTEs and extract() are not tables (CORE-17)', () => {
  const src = srcDir({
    'a.ts': [
      '// read from the register and join us there',
      'const note = "SELECT INBOX";',
      'const msg = `hello from the team, join us at noon`;',
      'const q = Prisma.sql`WITH vis AS (SELECT id FROM sites) SELECT * FROM vis WHERE extract(year FROM created_at) = 2027`;',
      'const r = Prisma.sql`SELECT * FROM vis JOIN regions ON regions.id = vis.id`;',
      'const u = Prisma.sql`INSERT INTO settings (key) VALUES (${k}) ON CONFLICT (key) DO UPDATE SET value = ${v}`;',
      '',
    ].join('\n'),
  });
  const refs = extractApiSqlRefs(src);
  assert.deepEqual(refs.tables, ['regions', 'settings', 'sites']);
  assert.deepEqual(refs.functions, []);
});
