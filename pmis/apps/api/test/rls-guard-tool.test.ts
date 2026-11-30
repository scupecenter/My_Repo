import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

/** S-13: tools/check-rls.mjs, run on a scratch tree (it reads migrations and the allowlist relative to its own location). */
const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, '../../../tools/check-rls.mjs');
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
  it('passes when every table has row-level security', () => {
    const r = run({ '0001_a': 'CREATE TABLE public.alpha (id int);\nALTER TABLE public.alpha ENABLE ROW LEVEL SECURITY;\n' });
    expect(r.code).toBe(0);
  });

  it('fails and names a table that has no row-level security and no allowlist row', () => {
    const r = run({ '0001_a': 'CREATE TABLE rls_guard_demo (id int);\n' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('rls_guard_demo');
  });

  it('passes when the table is allow-listed with a reason', () => {
    const r = run({ '0001_a': 'CREATE TABLE beta (id int);\n' }, 'beta # definer only\n');
    expect(r.code).toBe(0);
  });

  it('a later migration that enables security (or drops the table) closes the gap', () => {
    expect(run({ '0001_a': 'CREATE TABLE gamma (id int);\n', '0002_b': 'ALTER TABLE gamma ENABLE ROW LEVEL SECURITY;\n' }).code).toBe(0);
    expect(run({ '0001_a': 'CREATE TABLE delta (id int);\n', '0002_b': 'DROP TABLE delta;\n' }).code).toBe(0);
  });

  it('a later DISABLE reopens the gap, and a comment does not count as a statement', () => {
    expect(run({ '0001_a': 'CREATE TABLE eps (id int);\nALTER TABLE eps ENABLE ROW LEVEL SECURITY;\n', '0002_b': 'ALTER TABLE eps DISABLE ROW LEVEL SECURITY;\n' }).code).toBe(1);
    expect(run({ '0001_a': 'CREATE TABLE zeta (id int);\n-- ALTER TABLE zeta ENABLE ROW LEVEL SECURITY;\n' }).code).toBe(1);
  });

  it('fails on an allowlist row for a table that does not exist', () => {
    const r = run({ '0001_a': 'CREATE TABLE eta (id int);\nALTER TABLE eta ENABLE ROW LEVEL SECURITY;\n' }, 'ghost_table # gone\n');
    expect(r.code).toBe(1);
    expect(r.out).toContain('ghost_table');
  });
});
