// Self-test for check-strix-gates.mjs (Strix 2026-12-18 potential findings).
// Synthetic fixtures only: a temp migration tree, a temp workflow dir, and a fake git
// for the diff rules. Run: node --test tools/checks/check-strix-gates.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { READER_BASELINE, scanMigrations, scanWorkflows, diffProblems } from './check-strix-gates.mjs';

function migTree(sqlByDir) {
  const root = mkdtempSync(join(tmpdir(), 'strix-gates-'));
  for (const [dir, sql] of Object.entries(sqlByDir)) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, 'migration.sql'), sql);
  }
  return root;
}
const reader = (name, table, extra = '') =>
  `CREATE OR REPLACE FUNCTION ${name}() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT jsonb_agg(u.id) FROM public.${table} u ${extra} $$;`;

test('reader baseline is exactly the 487 suspected readers', () => {
  assert.equal(READER_BASELINE.size, 487);
});

test('S2: a new unguarded sensitive reader fails; a checked or baselined one passes', () => {
  const bad = migTree({ '13000_x': reader('brand_new_reader', 'users') });
  assert.match(scanMigrations(bad).join('\n'), /S2 reader door: brand_new_reader/);
  const checked = migTree({ '13000_x': reader('brand_new_reader', 'users', 'WHERE public.app_actor() IS NOT NULL') });
  assert.deepEqual(scanMigrations(checked), []);
  const baselined = migTree({ '13000_x': reader('log_audit_read', 'audit_log') });
  assert.deepEqual(scanMigrations(baselined), []);
  const settingsOnly = migTree({ '13000_x': reader('cfg_reader', 'settings') });
  assert.match(scanMigrations(settingsOnly).join('\n'), /S2 reader door: cfg_reader/);
});

test('S2: a digit-named caller-check helper (plc22_initiation_actor) counts as checked', () => {
  const checked = migTree({ '13000_x': reader('brand_new_reader', 'users', "WHERE public.plc22_initiation_actor('view') IS NOT NULL") });
  assert.deepEqual(scanMigrations(checked), []);
});

test('S1: pg_temp in a new migration fails, in an old one is left to touch-time removal', () => {
  const sql = `CREATE OR REPLACE FUNCTION f1() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$ BEGIN PERFORM public.app_actor(); END $$;`;
  assert.match(scanMigrations(migTree({ '12500_x': sql })).join('\n'), /S1 pg_temp: f1/);
  assert.deepEqual(scanMigrations(migTree({ '10600_x': sql })), []);
});

test('S3: bare continue-on-error fails; documented warn-first passes', () => {
  const root = mkdtempSync(join(tmpdir(), 'strix-wf-'));
  writeFileSync(join(root, 'ci.yml'), 'jobs:\n  a:\n    continue-on-error: true\n');
  assert.match(scanWorkflows(root).join('\n'), /S3 CI weakening/);
  writeFileSync(join(root, 'ci.yml'), 'jobs:\n  # report-only until the suite is green on main\n  a:\n    continue-on-error: true\n');
  assert.deepEqual(scanWorkflows(root), []);
});

function fakeGit(map) {
  return (argv) => {
    const key = argv.join(' ');
    for (const [prefix, value] of Object.entries(map)) if (key.startsWith(prefix)) return value;
    return '';
  };
}

test('D1/D2/D3/D5: divergent migration, bare fetch, guard removal and unsafe SQL all fail', () => {
  const git = fakeGit({
    'diff --name-status': 'M\tpmis/apps/api/prisma/migrations/0900_x/migration.sql\nM\tpmis/apps/api/src/a.service.ts\n',
    'diff -U0': [
      '+++ b/pmis/apps/api/src/a.service.ts',
      '-    await this.access.requireAdmin("admin.settings", "edit");',
      '+    const r = await fetch(url);',
      '+    await this.db.tx.$queryRawUnsafe(sql);',
      '',
    ].join('\n'),
  });
  const problems = diffProblems('base', git).join('\n');
  assert.match(problems, /D1 migration divergence/);
  assert.match(problems, /D2 SSRF/);
  assert.match(problems, /D3 guard removal/);
  assert.match(problems, /D5 unsafe SQL/);
});

test('D3/D4: replaced guard and renamed tests pass; dropped cases fail', () => {
  const okGit = fakeGit({
    'diff --name-status': 'M\tpmis/apps/api/src/a.service.ts\nM\tpmis/apps/api/test/a.test.ts\n',
    'diff -U0': [
      '+++ b/pmis/apps/api/src/a.service.ts',
      '-    await this.access.requireAdmin("admin.settings", "edit");',
      '+    // guard-replaced: merge_allowed() door check, negative test in a.test.ts',
      '+    await this.door();',
      '',
    ].join('\n'),
    'show base:pmis/apps/api/test/a.test.ts': "it('a', () => { expect(1).toBe(1); });\n",
  });
  // The head test file is read from disk; point cwd-independent root at a temp tree.
  const root = mkdtempSync(join(tmpdir(), 'strix-diff-'));
  mkdirSync(join(root, 'pmis/apps/api/test'), { recursive: true });
  writeFileSync(join(root, 'pmis/apps/api/test/a.test.ts'), "it('a renamed', () => { expect(1).toBe(1); });\n");
  const cwd = process.cwd();
  process.chdir(root);
  try {
    assert.deepEqual(diffProblems('base', okGit, root), []);
    writeFileSync(join(root, 'pmis/apps/api/test/a.test.ts'), "it('a renamed', () => {});\n");
    assert.match(diffProblems('base', okGit, root).join('\n'), /D4 net coverage/);
  } finally { process.chdir(cwd); }
});
