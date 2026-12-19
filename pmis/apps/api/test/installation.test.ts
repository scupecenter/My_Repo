import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** SET-PROP-6 (migration 2794): the read only installation_info() door. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const f = readFileSync(join(root, 'db', 'sql', '2794_installation_info.sql'), 'utf8');

describe('installation info (migration 2794)', () => {
  it('mirror is identical, one STABLE SECURITY DEFINER function with the definer door, and no table is created', () => {
    expect(readFileSync(join(__dirname, '..', 'prisma', 'migrations', '2794_installation_info', 'migration.sql'), 'utf8')).toBe(f);
    expect(f).toContain('CREATE OR REPLACE FUNCTION installation_info() RETURNS jsonb');
    expect(f).toContain('STABLE SECURITY DEFINER');
    expect(f).toContain('SET search_path = pg_catalog, public');
    expect(f).toContain('ALTER FUNCTION installation_info() OWNER TO pmis_definer');
    expect(f).toContain('REVOKE ALL ON FUNCTION installation_info() FROM PUBLIC');
    expect(f).toContain('GRANT EXECUTE ON FUNCTION installation_info() TO pmis_app');
    expect(f).not.toMatch(/CREATE TABLE/i);
  });

  it('the migration history read is guarded so a missing table yields nulls, and no secret or path is selected', () => {
    expect(f).toContain('EXCEPTION WHEN OTHERS');
    expect(f).toContain('FROM public._prisma_migrations');
    expect(f).not.toMatch(/current_setting\('(app\.|secret|password)/i);
  });
});
