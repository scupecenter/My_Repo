import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normaliseNumber } from '../src/registers/duplicate-numbers';

describe('B2 duplicate PR / PO number warning', () => {
  it('compares the trimmed number without case, and never an empty or non-text value', () => {
    expect(normaliseNumber('  PR-2026-014 ')).toBe('pr-2026-014');
    expect(normaliseNumber('')).toBe('');
    expect(normaliseNumber('   ')).toBe('');
    expect(normaliseNumber(15)).toBe('');
    expect(normaliseNumber(null)).toBe('');
  });
  it('which columns warn is the warn_duplicates flag of the column (5120), seeded on for the three of B2 and the numbers that identify one thing', () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/5120_register_warn_duplicates.sql'), 'utf8');
    expect(sql).toContain('ADD COLUMN warn_duplicates boolean NOT NULL DEFAULT false');
    expect(sql).toContain('admin_reg_field_warn_duplicates_set');
    for (const pair of ["'procurement', 'pr_no'", "'procurement', 'po_wo_no'", "'gecol', 'pr_no'", "'gecol', 'meter_no'", "'car_dispatcher', 'plate_no'", "'tools_equipment', 'equipment_no'", "'tools_equipment', 'serial_no'", "'invoices', 'invoice_no'"]) expect(sql).toContain(`(${pair})`);
    expect(readFileSync(join(__dirname, '../prisma/migrations/5120_register_warn_duplicates/migration.sql'), 'utf8')).toBe(sql);
  });
});
