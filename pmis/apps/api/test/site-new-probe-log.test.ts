import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** 1963 (diagnostic only): one RAISE LOG line in the probe branch of site_new_clean_core, no table, no grant. */
const ROOT = join(__dirname, '..', '..', '..');
const MIG = readFileSync(join(ROOT, 'apps', 'api', 'prisma', 'migrations', '1963_site_new_probe_log', 'migration.sql'), 'utf8');
const MIRROR = readFileSync(join(ROOT, 'db', 'sql', '1963_site_new_probe_log.sql'), 'utf8');

describe('1963 site_new probe log', () => {
  it('the db/sql mirror is byte-identical to the prisma migration', () => {
    expect(MIRROR).toBe(MIG);
  });
  it('adds the RAISE LOG diagnostic with SQLSTATE and SQLERRM to the probe branch', () => {
    expect(MIG).toContain("RAISE LOG 'site_new_clean probe failed: sqlstate % message %', SQLSTATE, SQLERRM;");
    expect(MIG).toContain('site_new_clean_core(jsonb,uuid)');
  });
  it('is idempotent: asserts the old text exactly once or the new line already present', () => {
    expect(MIG).toContain('not found exactly once');
    expect(MIG).toContain('IF position(n IN d) > 0 THEN CONTINUE; END IF;');
  });
  it('creates no table and grants nothing', () => {
    const code = MIG.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');
    expect(code).not.toMatch(/CREATE TABLE/i);
    expect(code).not.toMatch(/\bGRANT\b/i);
  });
});
