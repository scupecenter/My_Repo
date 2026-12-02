import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Migration 4382 (carry of closed #543): one RAISE LOG in the scenario-rule probe branch of site_new_clean_core, diagnostic only. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4382_site_new_probe_log', 'migration.sql'), 'utf8');

describe('site_new_clean probe log', () => {
  it('patches site_new_clean_core (the body since 0257), idempotently, with the asserted exactly-once guard', () => {
    expect(sql).toContain("pg_temp.patch_fn('site_new_clean_core(jsonb,uuid)'::regprocedure");
    expect(sql).toContain("RAISE LOG 'site_new_clean probe failed: sqlstate % message %', SQLSTATE, SQLERRM;");
    expect(sql).toContain('not found exactly once');
    expect(sql).toContain('IF position(n IN d) > 0 THEN CONTINUE; END IF;');
  });

  it('adds no table, column or grant, and the mirror is byte-identical', () => {
    expect(sql.toUpperCase()).not.toContain('CREATE TABLE');
    expect(sql.toUpperCase()).not.toContain('GRANT ');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4382_site_new_probe_log.sql'), 'utf8');
    expect(mirror).toBe(sql);
  });
});
