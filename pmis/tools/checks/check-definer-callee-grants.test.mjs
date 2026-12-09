// Self-test of check-definer-callee-grants.mjs (static rule 3: fixed audit event names). The live rules
// (callee-grant walk, migrator DO-block list, audit_log watch) need a database and are exercised in CI.
// Run: node --test tools/checks/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-definer-callee-grants.mjs');

function run(migrations) {
  const root = mkdtempSync(join(tmpdir(), 'calleegrants-'));
  const mig = join(root, 'apps/api/prisma/migrations');
  for (const [name, sql] of Object.entries(migrations)) {
    mkdirSync(join(mig, name), { recursive: true });
    writeFileSync(join(mig, name, 'migration.sql'), sql);
  }
  mkdirSync(join(root, 'tools/checks'), { recursive: true });
  writeFileSync(join(root, 'tools/checks/audit-log-writers-baseline.txt'), '');
  const r = spawnSync(process.execPath, [script], { env: { ...process.env, EXEC_CHECK_ROOT: root, DATABASE_URL: '', PGHOST: '', PGDATABASE: '' }, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const door = (body) => `CREATE OR REPLACE FUNCTION public.share_door() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$\nBEGIN\n  ${body}\nEND $f$;\nALTER FUNCTION public.share_door() OWNER TO sham_definer;\n`;

test('a sham_definer door auditing with a literal event name passes', () => {
  const r = run({ '0001_a': door("PERFORM public.idm_audit('dashboard_share_created', 'dashboard_share', '1', NULL, NULL, 'why');") });
  assert.equal(r.code, 0, r.out);
});

test('a sham_definer door auditing with a computed event name fails with file:line', () => {
  const r = run({ '0001_a': door("PERFORM public.idm_audit(CASE WHEN true THEN 'a' ELSE 'b' END, 'x', '1', NULL, NULL, 'why');") });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /0001_a\/migration.sql:3: sham_definer-owned share_door calls idm_audit with a computed event name/);
});

test('a computed event name in a function owned by another role is out of scope', () => {
  const sql = door("PERFORM public.idm_audit(CASE WHEN true THEN 'a' ELSE 'b' END, 'x', '1', NULL, NULL, 'why');").replace('sham_definer', 'sham_identity_owner');
  const r = run({ '0001_a': sql });
  assert.equal(r.code, 0, r.out);
});

test('ownership set by a FOREACH-array owner block is followed', () => {
  const sql = `CREATE OR REPLACE FUNCTION public.share_door() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$\nBEGIN\n  PERFORM public.idm_audit(CASE WHEN true THEN 'a' ELSE 'b' END, 'x', '1', NULL, NULL, 'why');\nEND $f$;\nDO $$\nDECLARE f text;\nBEGIN\n  FOREACH f IN ARRAY ARRAY['share_door()'] LOOP\n    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);\n  END LOOP;\nEND $$;\n`;
  const r = run({ '0001_a': sql });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /computed event name/);
});

test('a later re-owning away from sham_definer takes the function out of scope', () => {
  const create = door("PERFORM public.idm_audit(CASE WHEN true THEN 'a' ELSE 'b' END, 'x', '1', NULL, NULL, 'why');");
  const r = run({ '0001_a': create, '0002_b': 'ALTER FUNCTION public.share_door() OWNER TO sham_identity_owner;\n' });
  assert.equal(r.code, 0, r.out);
});
