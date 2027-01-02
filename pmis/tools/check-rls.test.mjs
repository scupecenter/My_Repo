import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// ARCH46-29 negative fixtures: each tree is one false-green shape the gate must now refuse.
const gate = join(dirname(fileURLToPath(import.meta.url)), 'check-rls.mjs');

function fixture(migrations, allowlist = '') {
  const root = mkdtempSync(join(tmpdir(), 'rls-check-'));
  mkdirSync(join(root, 'tools'), { recursive: true });
  writeFileSync(join(root, 'tools/rls-allowlist.txt'), allowlist);
  for (const [dir, sql] of Object.entries(migrations)) {
    mkdirSync(join(root, 'apps/api/prisma/migrations', dir), { recursive: true });
    writeFileSync(join(root, 'apps/api/prisma/migrations', dir, 'migration.sql'), sql);
  }
  return spawnSync(process.execPath, [gate], {
    env: { ...process.env, RLS_CHECK_ROOT: root }, encoding: 'utf8',
  });
}

const forced = (t) => `CREATE TABLE ${t} (id int);\nALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;\nALTER TABLE ${t} FORCE ROW LEVEL SECURITY;\n`;

test('forced table with a named-role policy passes and is counted as policy', () => {
  const r = fixture({ '0001_a': `${forced('things')}CREATE POLICY p ON things TO sham_app USING (true);\n` });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 with a policy, 0 deny-all/);
});

test('table without RLS fails', () => {
  const r = fixture({ '0001_a': 'CREATE TABLE things (id int);\n' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /things.*RLS not enabled/);
});

test('renamed table keeps its state: rename to an unprotected name still fails when RLS was off', () => {
  const r = fixture({
    '0001_a': 'CREATE TABLE old_things (id int);\n',
    '0002_b': 'ALTER TABLE old_things RENAME TO new_things;\n',
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /new_things.*RLS not enabled/);
});

test('allow-list entry without a reason fails without --strict', () => {
  const r = fixture({ '0001_a': 'CREATE TABLE things (id int);\n' }, 'things\n');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /without a reason/);
});

test('stale exemption fails once the table has forced RLS', () => {
  const r = fixture({ '0001_a': forced('things') }, 'things # was grants-closed\n');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /remove the exemption/);
});

test('new policy without a TO clause fails (applies to PUBLIC)', () => {
  const r = fixture({ '9998_a': `${forced('things')}CREATE POLICY p ON things USING (true);\n` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no TO clause/);
});

test('ARCH46-22: nominal USING (true) identity read policy from 202701020103 fails', () => {
  const r = fixture({ '202701020103_x': `${forced('users')}CREATE POLICY rls_identity_select ON users FOR SELECT TO sham_app USING (true);\n` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nominal USING \(true\)/);
});

test('ARCH46-22: scoped identity read policy passes', () => {
  const r = fixture({ '202701020103_x': `${forced('users')}CREATE POLICY rls_identity_select ON users FOR SELECT TO sham_app USING (public.identity_rls_read_allowed());\n` });
  assert.equal(r.status, 0, r.stderr);
});
