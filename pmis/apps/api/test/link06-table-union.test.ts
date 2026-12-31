import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * LINK-06: main owns om_pm_plans/handover_batches/custody_transfers and
 * widens them once to the union with the O&M carrier schemas
 * (999724/999721), so carrier CREATE TABLE IF NOT EXISTS can no longer
 * silently keep a narrower table. Pure checks, no database.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '202612311301_link06_table_union', 'migration.sql'),
  'utf8',
);
const mirror = readFileSync(join(root, 'db', 'sql', '202612311301_link06_table_union.sql'), 'utf8');

describe('LINK-06 table union (202612311301)', () => {
  it('mirror is byte-identical', () => {
    expect(mirror).toBe(migration);
  });

  it('adds every carrier column: 11 om_pm_plans + 29 handover + 40 custody', () => {
    expect(migration.match(/ADD COLUMN IF NOT EXISTS/g)).toHaveLength(80);
    for (const col of ['name_en', 'job_title', 'first_due_at', 'required_skills', 'trigger_type',
      'pac_date', 'fac_date', 'hoto_date', 'custody_kind', 'supersedes_id', 'idempotency_key']) {
      expect(migration).toContain(`ADD COLUMN IF NOT EXISTS ${col} `);
    }
  });

  it('drops only the main-only NOT NULLs carrier inserts cannot satisfy', () => {
    // title_en is dropped directly (column-existence guarded); the handover /
    // custody columns are dropped by the guarded loop over exactly these names.
    expect(migration).toContain('ALTER COLUMN title_en DROP NOT NULL');
    for (const col of ['batch_code', 'acceptance_stage', 'owner_id', 'due_at',
      'handover_batch_id', 'from_user_id', 'to_user_id', 'asset_ref']) {
      expect(migration).toContain(`'${col}'`);
    }
    expect(migration).toContain("format('ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL', t, col)");
    expect(migration).not.toMatch(/DROP COLUMN/);
  });

  it('status CHECK replacement is keyed on the constrained column, never def text', () => {
    // Postgres normalises status IN (...) to status = ANY (ARRAY[...]): a
    // LIKE '%status%IN%' match would drop nothing and leave the narrow check
    // rejecting carrier statuses beside the union check.
    expect(migration).not.toContain("LIKE '%status%IN%'");
    expect(migration).toContain("a.attname = 'status'");
    expect(migration).toContain("to_regclass('public.handover_batches')");
    expect(migration).toContain("to_regclass('public.custody_transfers')");
  });

  it('status CHECK is the union of both vocabularies', () => {
    expect(migration).toContain("'SUBMITTED_TO_OM','CONFIRMED','CANCELLED'");
    expect(migration).toContain("'planned','ready','accepted','handed_over','rejected'");
  });
});
