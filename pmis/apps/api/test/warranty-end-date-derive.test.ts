import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** Migration 8047 (records review 1.3, REC-REGISTERS-4-8-FIELDS c): an empty warranty End date is filled from Start and Months. */
const REGION = 7;
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

const sqlPath = join(__dirname, '../../../db/sql/8047_warranty_end_date_derive.sql');

describe('8047', () => {
  it('the SQL mirror is identical', () => {
    const b = readFileSync(join(__dirname, '../prisma/migrations/8047_warranty_end_date_derive/migration.sql'), 'utf8');
    expect(b).toBe(readFileSync(sqlPath, 'utf8'));
  });

  it('fills an empty End date, keeps a typed one, ignores bad months, and runs twice', async () => {
    await db.query('BEGIN');
    const sql = readFileSync(sqlPath, 'utf8');
    await db.query(sql);
    await db.query(sql);
    const site = await makeSite(db, REGION, { prefix: 'WD' });
    const put = async (data: Record<string, unknown>) => (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'warranty_dlp', NULL, $1, $2, false, true, 'entry', 1, 3, 0, $3, $4::jsonb) RETURNING id, data->>'end_date' AS e`,
      [site.id, REGION, adminId, JSON.stringify(data)])).rows[0] as { id: string; e: string | null };
    expect((await put({ start_date: '2026-01-15', months: 12 })).e).toBe('2027-01-15');
    expect((await put({ start_date: '2026-01-31', months: 1 })).e).toBe('2026-02-28');
    expect((await put({ start_date: '2026-01-15', months: 12, end_date: '2026-12-31' })).e).toBe('2026-12-31');
    expect((await put({ start_date: '2026-01-15', months: 0 })).e).toBeNull();
    expect((await put({ start_date: '2026-01-15', months: 'abc' })).e).toBeNull();
    expect((await put({ months: 6 })).e).toBeNull();
    await db.query('ROLLBACK');
  });
});
