import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** G11 (migration 4217): the shape of the stored derived values, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4217_derive_store_mode.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4217_derive_store_mode/migration.sql'), 'utf8');

describe('4217 derive store mode', () => {
  it('is additive, mirrored and adds no table, trigger, grant or permission', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|CREATE\s+TABLE|CREATE\s+TRIGGER|ALTER\s+TABLE|INSERT\s+INTO\s+(permissions|roles)/i);
  });
  it('patches the existing functions in place and seeds no store rule', () => {
    for (const f of ['admin_save_derive_rules(jsonb,text,integer)', 'derive_values(uuid[])', 'reg_link_fills_apply()', 'reg_computed_apply()']) expect(sql).toContain(`pg_get_functiondef('public.${f}'::regprocedure)`);
    expect(sql).not.toMatch(/INSERT INTO settings/i);
    expect(sql).toContain('derive_store_on_approved(NEW.id)');
  });
  it('fills only empty fields of targets still in entry and audits the fill', () => {
    expect(sql).toContain("t.state = 'entry'");
    expect(sql).toContain("coalesce(t.data ->> (rule ->> 'target_field'), '') = ''");
    expect(sql).toContain("IS DISTINCT FROM 'entry'");
    expect(sql).toContain("'derive_stored'");
    expect(sql).toContain('public.system_user_id()'); // an import or job approval (no signed-in person) is audited directly as the System actor
  });
  it('validates a store rule against the target field', () => {
    expect(sql).toContain("NOT IN (''show'', ''store'')");
    expect(sql).toContain('AND NOT t.derived');
    expect(sql).toContain("''unknown_field''");
  });
});
