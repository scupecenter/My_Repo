import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312301_feat01_milestone_ledger.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312301_feat01_milestone_ledger/migration.sql'),
  'utf8');
const service = readFileSync(
  join(root, 'apps/api/src/pmo-tail/pmo-tail.service.ts'), 'utf8');

describe('FEAT-01 paid milestone reaches the ledger', () => {
  it('migration and mirror are byte-identical', () => {
    expect(mirror).toBe(sql);
  });

  it('widens the source CHECK before posting payment_milestone', () => {
    expect(sql).toContain("'invoice','advance','manual','payment_milestone'");
    expect(sql.indexOf('pmo_ledger_entries_source_check'))
      .toBeLessThan(sql.indexOf("VALUES ('payment_milestone'"));
  });

  it('inserts the real ledger columns, never reference/entry_kind', () => {
    expect(sql).toContain('(source, entry_ref, entry_date, amount, currency, description, created_by)');
    expect(sql).not.toContain('(reference, amount, currency, entry_kind');
  });

  it('has no silent exception handler: failure raises and rolls back', () => {
    expect(sql).not.toContain('EXCEPTION WHEN OTHERS');
    expect(sql).toContain('ledger entry for payment milestone');
    expect(sql).toContain('pmo_milestone_transition_and_post');
  });

  it('is idempotent: one row per source+reference, repeat creates none', () => {
    expect(sql).toContain('ON CONFLICT (source, entry_ref) DO NOTHING');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS pmo_ledger_entries_source_ref');
  });

  it('backfills orphaned links and reconciles both ways daily (seeded OFF)', () => {
    expect(sql).toContain('backfill FEAT-01');
    expect(sql).toContain('pmo_milestone_ledger_reconcile');
    expect(sql).toContain("'milestone_ledger_reconcile'");
    expect(sql).toContain("'daily', false");
  });

  it('definer doors are revoked from PUBLIC, RLS forced on links', () => {
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('SECURITY DEFINER');
  });

  it('API pay path uses the one transition+post door', () => {
    expect(service).toContain('pmo_milestone_transition_and_post');
    expect(service).toContain('ledger_posted');
  });
});
