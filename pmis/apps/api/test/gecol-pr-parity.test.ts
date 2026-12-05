import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** G-B11/12/13 (migration 4224): the shape of the migration, read from the file (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4224_gecol_pr_parity.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4224_gecol_pr_parity/migration.sql'), 'utf8');

describe('4224 gecol pr parity', () => {
  it('is mirrored and seeded off', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('{"enabled": false, "guard_approval": false, "version": 0}');
  });
  it('guards the settings key and keeps the door table closed', () => {
    expect(sql).toContain("WHEN (NEW.key = 'registers.gecol_parity') EXECUTE FUNCTION settings_guarded_keys()");
    expect(sql).toContain('ALTER TABLE gecol_pr_links OWNER TO pmis_definer');
    expect(sql).toContain('REVOKE ALL ON gecol_pr_links FROM pmis_app');
    expect(readFileSync(join(__dirname, '../../../db/sql/app_grants.sql'), 'utf8')).toContain('REVOKE ALL ON gecol_pr_links FROM pmis_app');
    expect(sql).toContain("'gecol_pr_links'");
  });
  it('adds no row trigger on register_records and checks every patch anchor', () => {
    expect(sql).not.toMatch(/CREATE TRIGGER (?!b_settings_gecol|a_reg_backstop|b_reg_hlc_link_pr|hlc_pr_links_new_version)\w+ (BEFORE|AFTER) [A-Z ]+ ON register_records/);
    expect((sql.match(/expected one (anchor|hlc_pr_links row)/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
  it('points the derive rules at the link with a site fallback, only when untouched', () => {
    expect(sql).toContain("'link_field', 'procurement_record_id', 'site_fallback', true");
    expect(sql).toContain("(r ->> 'site_fallback') = 'false'");
  });
  it('widens no grant beyond the functions of the PR', () => {
    expect(sql).not.toMatch(/INSERT\s+INTO\s+(permissions|roles)/i);
  });
});
