import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/** S-13 + 9979: tools/check-rls.mjs, run on a scratch tree (it reads migrations and the allowlist relative to its own location). */
const script = join(__dirname, '../../../tools/check-rls.mjs');
const dirs: string[] = [];

function run(migrations: Record<string, string>, allow = ''): { code: number; out: string } {
  const root = mkdtempSync(join(tmpdir(), 'rls-guard-'));
  dirs.push(root);
  mkdirSync(join(root, 'tools'), { recursive: true });
  copyFileSync(script, join(root, 'tools/check-rls.mjs'));
  writeFileSync(join(root, 'tools/rls-allowlist.txt'), allow);
  for (const [name, sql] of Object.entries(migrations)) {
    mkdirSync(join(root, 'apps/api/prisma/migrations', name), { recursive: true });
    writeFileSync(join(root, 'apps/api/prisma/migrations', name, 'migration.sql'), sql);
  }
  const r = spawnSync(process.execPath, [join(root, 'tools/check-rls.mjs')], { encoding: 'utf8' });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('RLS coverage guard (tools/check-rls.mjs)', () => {
  it('passes when every table has row-level security enabled and forced', () => {
    const r = run({ '0001_a': 'CREATE TABLE public.alpha (id int);\nALTER TABLE public.alpha ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.alpha FORCE ROW LEVEL SECURITY;\n' });
    expect(r.code).toBe(0);
  });

  it('fails and names a table that has no row-level security and no allowlist row', () => {
    const r = run({ '0001_a': 'CREATE TABLE rls_guard_demo (id int);\n' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('rls_guard_demo');
  });

  it('fails and names a table that is enabled but never forced (the owner would bypass its policies)', () => {
    const r = run({ '0001_a': 'CREATE TABLE public.kappa (id int);\nALTER TABLE public.kappa ENABLE ROW LEVEL SECURITY;\n' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('kappa');
    expect(r.out).toContain('not forced');
  });

  it('passes when the table is allow-listed with a reason', () => {
    const r = run({ '0001_a': 'CREATE TABLE beta (id int);\n' }, 'beta # definer only [class:definer-only]\n');
    expect(r.code).toBe(0);
  });

  it('a later migration that enables and forces security (or drops the table) closes the gap', () => {
    expect(run({ '0001_a': 'CREATE TABLE gamma (id int);\n', '0002_b': 'ALTER TABLE gamma ENABLE ROW LEVEL SECURITY;\nALTER TABLE gamma FORCE ROW LEVEL SECURITY;\n' }).code).toBe(0);
    expect(run({ '0001_a': 'CREATE TABLE delta (id int);\n', '0002_b': 'DROP TABLE delta;\n' }).code).toBe(0);
  });

  it('a later 9979-style blanket loop forces every earlier enabled table', () => {
    const r = run({
      '0001_a': 'CREATE TABLE public.mu (id int);\nALTER TABLE public.mu ENABLE ROW LEVEL SECURITY;\n',
      '0002_b': "DO $$\nDECLARE r record;\nBEGIN\n  FOR r IN SELECT c.relname FROM pg_class c WHERE c.relrowsecurity LOOP\n    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.relname);\n  END LOOP;\nEND $$;\n",
    });
    expect(r.code).toBe(0);
  });

  it('a later DISABLE reopens the gap, and a comment does not count as a statement', () => {
    expect(run({ '0001_a': 'CREATE TABLE eps (id int);\nALTER TABLE eps ENABLE ROW LEVEL SECURITY;\nALTER TABLE eps FORCE ROW LEVEL SECURITY;\n', '0002_b': 'ALTER TABLE eps DISABLE ROW LEVEL SECURITY;\n' }).code).toBe(1);
    expect(run({ '0001_a': 'CREATE TABLE zeta (id int);\n-- ALTER TABLE zeta ENABLE ROW LEVEL SECURITY;\n' }).code).toBe(1);
  });

  it('fails a new CREATE POLICY without TO (PUBLIC) and passes one that names its roles', () => {
    const base = 'CREATE TABLE public.theta (id int);\nALTER TABLE public.theta ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.theta FORCE ROW LEVEL SECURITY;\n';
    const bad = run({ '12312_a': `${base}CREATE POLICY rls_select ON public.theta FOR SELECT USING (true);\n` });
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('no TO clause');
    const good = run({ '12312_a': `${base}CREATE POLICY rls_select ON public.theta FOR SELECT TO sham_app, pmis_app USING (true);\n` });
    expect(good.code).toBe(0);
    // Historical policies are the 9997 sweep's job, not this guard's.
    const historical = run({ '0001_a': `${base}CREATE POLICY rls_select ON public.theta FOR SELECT USING (true);\n` });
    expect(historical.code).toBe(0);
  });

  it('marks only helper arguments and loop sources, never a merely quoted table (TEST2-20261218-55)', () => {
    // The old rule marked every quoted identifier in a helper migration, painting the identity
    // tables green while pg_class showed them without RLS (600 + 74 > 668).
    const mentioned = run({
      '0001_a': 'CREATE TABLE public.covered (id int);\nCREATE TABLE public.mentioned_only (id int);\n',
      '0002_b': "SELECT _rls_apply('covered', 'app_region_check(region_id)', 'app_region_check(region_id)');\nSELECT 'mentioned_only';\n",
    });
    expect(mentioned.code).toBe(1);
    expect(mentioned.out).toContain('mentioned_only');
    expect(mentioned.out).not.toContain('covered (added');
    // A FOREACH loop source feeding the helper does mark its tables.
    const looped = run({
      '0001_a': 'CREATE TABLE public.looped (id int);\n',
      '0002_b': "DO $$\nDECLARE t text;\nBEGIN\n  FOREACH t IN ARRAY ARRAY['looped'] LOOP\n    PERFORM _rls_apply(t, 'app_region_check(region_id)', 'app_region_check(region_id)');\n  END LOOP;\nEND $$;\n",
    });
    expect(looped.code).toBe(0);
    // CREATE TABLE IF NOT EXISTS on an existing forced table is a no-op and keeps its state.
    const redeclared = run({
      '0001_a': 'CREATE TABLE public.kept (id int);\nALTER TABLE public.kept ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.kept FORCE ROW LEVEL SECURITY;\n',
      '0002_b': 'CREATE TABLE IF NOT EXISTS public.kept (id int);\n',
    });
    expect(redeclared.code).toBe(0);
  });

  it('fails an allowlist row without a classification, and a stale row whose table gained ENABLE+FORCE (999994)', () => {
    const unclassified = run({ '0001_a': 'CREATE TABLE beta (id int);\n' }, 'beta # definer only\n');
    expect(unclassified.code).toBe(1);
    expect(unclassified.out).toContain('classification');
    const stale = run(
      { '0001_a': 'CREATE TABLE beta (id int);\nALTER TABLE beta ENABLE ROW LEVEL SECURITY;\nALTER TABLE beta FORCE ROW LEVEL SECURITY;\n' },
      'beta # definer only [class:definer-only]\n',
    );
    expect(stale.code).toBe(1);
    expect(stale.out).toContain('stale');
  });

  it('a 999994-style FOREACH closure loop marks its tables enabled and forced, so the allowlist can empty', () => {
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
      '0001_a': 'CREATE TABLE auth_passkey (id int);\nCREATE TABLE nav_item_catalogue (id int);\n',
      '999994_closure': closure,
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('0 allow-listed');
  });

  it('fails on an allowlist row for a table that does not exist', () => {
    const r = run({ '0001_a': 'CREATE TABLE eta (id int);\nALTER TABLE eta ENABLE ROW LEVEL SECURITY;\nALTER TABLE eta FORCE ROW LEVEL SECURITY;\n' }, 'ghost_table # gone [class:definer-only]\n');
    expect(r.code).toBe(1);
    expect(r.out).toContain('ghost_table');
  });
});
