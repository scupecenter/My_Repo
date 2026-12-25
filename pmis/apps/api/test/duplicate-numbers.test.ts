import { describe, expect, it } from 'vitest';
import { superDb } from './helpers';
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
  it('which columns warn is the warn_duplicates flag of the column (8005), seeded on for the three of B2 and the numbers that identify one thing', () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/8005_register_warn_duplicates.sql'), 'utf8');
    expect(sql).toContain('ADD COLUMN warn_duplicates boolean NOT NULL DEFAULT false');
    expect(sql).toContain('admin_reg_field_warn_duplicates_set');
    for (const pair of ["'procurement', 'pr_no'", "'procurement', 'po_wo_no'", "'grid_power', 'pr_no'", "'grid_power', 'meter_no'", "'car_dispatcher', 'plate_no'", "'tools_equipment', 'equipment_no'", "'tools_equipment', 'serial_no'", "'invoices', 'invoice_no'"]) expect(sql).toContain(`(${pair})`);
    expect(readFileSync(join(__dirname, '../prisma/migrations/8005_register_warn_duplicates/migration.sql'), 'utf8')).toBe(sql);
  });
  it('8869 flags the Grid power numbers the 8005 seed missed after the rename 7500 (idempotent, mirror identical)', async () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/8869_grid_power_warn_duplicates.sql'), 'utf8');
    expect(sql).toContain("('grid_power', 'pr_no'), ('grid_power', 'meter_no')");
    expect(sql).toContain('NOT warn_duplicates');
    expect(readFileSync(join(__dirname, '../prisma/migrations/8869_grid_power_warn_duplicates/migration.sql'), 'utf8')).toBe(sql);
    const db = await superDb();
    try {
      const rows = (await db.query(`SELECT code FROM register_fields WHERE register_key = 'grid_power' AND code IN ('pr_no', 'meter_no') AND warn_duplicates ORDER BY code`)).rows.map((r: { code: string }) => r.code);
      expect(rows).toEqual(['meter_no', 'pr_no']);
    } finally {
      await db.end();
    }
  });
  it('8005 patches rcol_json in place: the keys of 0776, 0955 and 0956 stay next to warn_duplicates', async () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/8005_register_warn_duplicates.sql'), 'utf8');
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION rcol_json');
    const db = await superDb();
    try {
      const def = (await db.query(`SELECT pg_get_functiondef('public.rcol_json(public.register_fields)'::regprocedure) AS d`)).rows[0].d as string;
      for (const key of ['prefill_from_last', 'auto_number', 'currency', 'warn_duplicates']) expect(def).toContain(`'${key}'`);
      expect(def.match(/'warn_duplicates'/g)).toHaveLength(1);
    } finally {
      await db.end();
    }
  });
});
