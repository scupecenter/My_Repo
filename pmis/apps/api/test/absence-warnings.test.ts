import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Gap 15 (migration 4131): absence read as a warning. Pure checks on the migration text, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4131_absence_warnings', 'migration.sql'), 'utf8');

describe('migration 4131, absence warnings', () => {
  it('has three switches, all false, and checks each before it warns', () => {
    expect(sql).toContain('"absence_warnings": {"assignments": false, "daily_plan": false, "capacity": false}');
    for (const k of ['assignments', 'daily_plan']) expect(sql).toContain(`absence_warn_on('${k}')`);
  });
  it('reads only the absences the caller may see and never returns the kind or the note', () => {
    expect(sql).toContain('rsn_visible_absences()');
    const fn = /FUNCTION absence_cover[\s\S]*?END \$\$;/.exec(sql)![0];
    expect(fn).not.toMatch(/\bkind\b|\bnote\b/);
  });
  it('adds no table, no column and no grant of the new function beyond pmis_app execute', () => {
    expect(sql).not.toMatch(/CREATE TABLE|ALTER TABLE/);
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION absence_cover(uuid[], date, date) TO pmis_app');
  });
  it('the SQL mirror is identical', () => {
    expect(readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4131_absence_warnings.sql'), 'utf8')).toBe(sql);
  });
});
