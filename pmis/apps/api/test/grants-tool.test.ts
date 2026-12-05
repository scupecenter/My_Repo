import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/** GRANT-TEMPLATE: tools/check-grants.mjs, run on a scratch tree (it reads the migrations relative to its own location). */
const script = join(__dirname, '../../../tools/check-grants.mjs');
const dirs: string[] = [];
function run(migrations: Record<string, string>, args: string[] = []): { code: number; out: string } {
  const root = mkdtempSync(join(tmpdir(), 'grants-tool-'));
  dirs.push(root);
  mkdirSync(join(root, 'tools'), { recursive: true });
  copyFileSync(script, join(root, 'tools/check-grants.mjs'));
  for (const [name, sql] of Object.entries(migrations)) {
    mkdirSync(join(root, 'apps/api/prisma/migrations', name), { recursive: true });
    writeFileSync(join(root, 'apps/api/prisma/migrations', name, 'migration.sql'), sql);
  }
  const r = spawnSync(process.execPath, [join(root, 'tools/check-grants.mjs'), ...args], { encoding: 'utf8' });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const definer = (n: string) => `CREATE OR REPLACE FUNCTION ${n}() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT 1 $$;\n`;
const loop = (n: string) => `DO $$ DECLARE f text; BEGIN FOREACH f IN ARRAY ARRAY['${n}()'] LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f); END LOOP; END $$;\n`;

describe('GRANT-TEMPLATE report tool (tools/check-grants.mjs)', () => {
  it('lists a definer function with no revoke, and exits 0 in report mode but 1 with --strict', () => {
    const m = { '0001_a': definer('open_door') };
    const r = run(m);
    expect(r.code).toBe(0);
    expect(r.out).toContain('open_door');
    expect(run(m, ['--strict']).code).toBe(1);
  });

  it('accepts a single REVOKE statement and the standard loop of the template, also when the revoke comes in a later migration', () => {
    const r = run({
      '0001_a': definer('door_one') + definer('door_two') + definer('door_three'),
      '0002_b': 'REVOKE ALL ON FUNCTION door_one() FROM PUBLIC;\n' + loop('door_two'),
      '0003_c': 'REVOKE EXECUTE ON FUNCTION door_three() FROM PUBLIC;\n',
    }, ['--strict']);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('open  ');
  });

  it('ignores a plain (non definer) function and lists a GRANT EXECUTE TO PUBLIC', () => {
    const r = run({ '0001_a': 'CREATE FUNCTION plain_fn() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\n' + definer('shared_fn') + 'REVOKE ALL ON FUNCTION shared_fn() FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION shared_fn() TO PUBLIC;\n' });
    expect(r.out).not.toContain('plain_fn');
    expect(r.out).toMatch(/public\s+shared_fn/);
  });

  it('a function created again after its revoke is listed until it is revoked again', () => {
    const r = run({ '0001_a': definer('again_fn') + 'REVOKE ALL ON FUNCTION again_fn() FROM PUBLIC;\n', '0002_b': definer('again_fn') });
    expect(r.out).toContain('again_fn');
  });
});
