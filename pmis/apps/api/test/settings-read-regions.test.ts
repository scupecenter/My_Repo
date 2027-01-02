/**
 * Migration 9160 / L-7: the two settings read doors of 9152 (settings_resolve, settings_scoped_list) refuse a delegate whose delegation covers only some
 * regions. No database: the migration and its mirror are identical, and both bodies carry the region-filter check next to the admin.settings check.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021712_settings_read_regions', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021712_settings_read_regions.sql'), 'utf8');

describe('settings read doors and region delegates (L-7)', () => {
  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });
  it('both doors require no region limit on admin.settings view', () => {
    const check = "public.app_actor_region_filter('admin.settings', 'view') IS NOT NULL";
    for (const fn of ['settings_resolve(', 'settings_scoped_list(']) {
      const at = mig.indexOf(`CREATE OR REPLACE FUNCTION ${fn}`);
      expect(at, fn).toBeGreaterThan(-1);
      const end = mig.indexOf('\n$$;', at);
      expect(mig.slice(at, end), fn).toContain(check);
    }
  });
  it('changes only the two functions: no table, grant, revoke or policy', () => {
    const code = mig.split('\n').filter((l) => !l.startsWith('--')).join('\n');
    expect(code).not.toMatch(/CREATE TABLE|GRANT|REVOKE|POLICY|ROW LEVEL SECURITY|ALTER FUNCTION/i);
  });
});
