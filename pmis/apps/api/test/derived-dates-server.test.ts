import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** G7 (migration 4215): the shape of the server-side derived dates, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4215_derived_dates_server.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4215_derived_dates_server/migration.sql'), 'utf8');

describe('4215 derived dates on the server', () => {
  it('is additive and mirrored', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|ALTER\s+TABLE\s+\w+\s+DROP|CREATE\s+TABLE|CREATE\s+TRIGGER/i);
  });
  it('reads the same flags as the form and changes nothing while they are off', () => {
    expect(sql).toContain("'ui.features'");
    expect(sql).toContain("'warranty_end', false, 'equipment_next_due', false, 'equipment_interval_months', 12");
    expect(sql).toMatch(/coalesce\(\(c ->> 'warranty_end'\)::boolean, false\)/);
    expect(sql).toMatch(/coalesce\(\(c ->> 'equipment_next_due'\)::boolean, false\)/);
  });
  it('covers exactly the two rules', () => {
    expect(sql).toContain("target := 'end_date'");
    expect(sql).toContain("target := 'next_due_date'");
    expect(sql).toContain("'start_date'");
    expect(sql).toContain("'last_checked_date'");
  });
  it('never overwrites a typed value and patches the computed trigger function in place once', () => {
    expect(sql).toMatch(/cur = o\.value/);
    expect(sql).toContain("position('derived_dates_apply' IN def) = 0");
    expect(sql).toContain("pg_get_functiondef('public.reg_computed_apply()'::regprocedure)");
  });
  it('keeps the helper functions off public and owned by the definer', () => {
    expect(sql).toMatch(/OWNER TO pmis_definer/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION %s FROM PUBLIC/);
  });
});
