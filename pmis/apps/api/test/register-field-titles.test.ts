import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** N-029 (migration 0848): the permit type field of the Permits & HSE register is titled "Permit type", so it no longer repeats the title "Type" of the record type column. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('N-029: distinct field titles in the Permits & HSE register', () => {
  it('titles the permit type field "Permit type" so no field is left with the bare title "Type"', async () => {
    const rows = await q<{ code: string; label_en: string; label_ar: string }>(db, `SELECT code, label_en, label_ar FROM register_fields WHERE register_key = 'permits_hse' AND is_active`);
    const type = rows.find((r) => r.code === 'permit_type');
    expect(type?.label_en).toBe('Permit type');
    expect(type?.label_ar).toBe('نوع التصريح');
    expect(rows.filter((r) => r.label_en === 'Type')).toEqual([]);
  });
});
