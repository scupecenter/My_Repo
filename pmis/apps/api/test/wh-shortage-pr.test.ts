import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** AUTO-14 (12844): shortage to PR + receipt to invoice, settings OFF. */
describe('warehouse shortage to PR (12844)', () => {
  it('migration mirror identical, doors and job present, OFF by default', () => {
    const sql = readFileSync(
      join(__dirname, '../prisma/migrations/12844_wh_shortage_pr/migration.sql'), 'utf8');
    const mirror = readFileSync(
      join(__dirname, '../../../db/sql/12844_wh_shortage_pr.sql'), 'utf8');
    expect(mirror).toBe(sql);
    expect(sql).toContain('wh_shortage_to_pr');
    expect(sql).toContain('wh_receipt_invoice_apply');
    expect(sql).toContain("'material_replenishment'");
    expect(sql).toContain('"enabled":false');
    expect(sql).toContain('invoice_mismatch');
    expect(sql).not.toContain('pg_get_functiondef');
    expect(sql).not.toContain('pmis_definer');
    const jobs = readFileSync(join(__dirname, '../src/jobs/jobs.service.ts'), 'utf8');
    expect(jobs).toContain('wh_shortage_to_pr()');
    expect(jobs).toContain('material_replenishment');
  });
});
