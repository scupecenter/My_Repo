// Self-test of check-rls.mjs: builds a tiny fixture tree and runs the gate
// on it. Run: node --test tools/check-rls.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-rls.mjs');

function run({ migrations = {}, allowlist = '' }) {
  const root = mkdtempSync(join(tmpdir(), 'rlsguard-'));
  for (const [name, sql] of Object.entries(migrations)) {
    const dir = join(root, 'apps/api/prisma/migrations', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'migration.sql'), sql);
  }
  mkdirSync(join(root, 'tools'), { recursive: true });
  writeFileSync(join(root, 'tools/rls-allowlist.txt'), allowlist);
  const r = spawnSync(process.execPath, [script], {
    env: { ...process.env, RLS_CHECK_ROOT: root }, encoding: 'utf8',
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const forced = (t) => `CREATE TABLE ${t} (id int);\nALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;\nALTER TABLE ${t} FORCE ROW LEVEL SECURITY;\n`;

test('forced table plus classified allowlist entries pass', () => {
  const r = run({
    migrations: { '0001_a': `${forced('sites')}CREATE TABLE auth_passkey (id int);\nCREATE TABLE nav_item_catalogue (id int);\n` },
    allowlist: 'auth_passkey # passkeys; identity owner only [class:definer-only]\nnav_item_catalogue # global reference, read-only [class:app-read-reference]\n',
  });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /definer-only: 1/);
  assert.match(r.out, /app-read-reference: 1/);
});

test('allowlist entry without a classification fails', () => {
  const r = run({
    migrations: { '0001_a': 'CREATE TABLE auth_passkey (id int);\n' },
    allowlist: 'auth_passkey # passkeys; identity owner only\n',
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /auth_passkey.*classification/);
});

test('allowlist entry with an unknown classification fails', () => {
  const r = run({
    migrations: { '0001_a': 'CREATE TABLE auth_passkey (id int);\n' },
    allowlist: 'auth_passkey # passkeys [class:whatever]\n',
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /auth_passkey.*classification/);
});

test('duplicate allowlist entry fails', () => {
  const r = run({
    migrations: { '0001_a': 'CREATE TABLE auth_passkey (id int);\n' },
    allowlist: 'auth_passkey # one [class:definer-only]\nauth_passkey # two [class:definer-only]\n',
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /duplicate.*auth_passkey/);
});

test('allowlisted table that gained ENABLE+FORCE is stale and fails', () => {
  const r = run({
    migrations: { '0001_a': forced('auth_passkey') },
    allowlist: 'auth_passkey # passkeys [class:definer-only]\n',
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /stale.*auth_passkey/);
});

test('table with ENABLE but no FORCE and no allowlist entry fails', () => {
  const r = run({
    migrations: { '0001_a': 'CREATE TABLE sites (id int);\nALTER TABLE sites ENABLE ROW LEVEL SECURITY;\n' },
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /sites.*not forced/);
});

test('999994-style FOREACH closure loop enables and forces its tables; empty allowlist passes', () => {
  const closure = [
    'DO $$',
    'DECLARE t text;',
    'BEGIN',
    "  FOREACH t IN ARRAY ARRAY['auth_passkey', 'nav_item_catalogue'] LOOP",
    "    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);",
    "    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);",
    "    EXECUTE format('CREATE POLICY rls_closed_select ON public.%I FOR SELECT TO sham_app, pmis_app USING (public.app_is_seeding())', t);",
    '  END LOOP;',
    'END $$;',
    '',
  ].join('\n');
  const r = run({
    migrations: {
      '0001_a': 'CREATE TABLE auth_passkey (id int);\nCREATE TABLE nav_item_catalogue (id int);\n',
      '999994_closure': closure,
    },
    allowlist: '# empty since 999994\n',
  });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 allow-listed/);
});
