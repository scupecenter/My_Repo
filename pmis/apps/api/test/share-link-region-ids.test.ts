import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Migration 4183 (gap 32, part 2): the region of a dashboard share link is a row of the regions table, not the literal 1 to 7.
 * The cases run inside a transaction that is rolled back, so no region row stays in the shared database.
 */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const ok = async (params: unknown) => (await db.query(`SELECT dashboard_share_params_ok($1::jsonb) AS ok`, [JSON.stringify(params)])).rows[0].ok as boolean;

describe('dashboard share link region (4183)', () => {
  it('a region added in Lists can be shared, an unknown region cannot, and 1 to 7 behave as before', async () => {
    await db.query('BEGIN');
    await db.query(`INSERT INTO regions (id, code, name_en) VALUES (88, 'TEST88', 'Test 88')`);
    expect(await ok({ region_id: '88' })).toBe(true);
    expect(await ok({ region_id: '77' })).toBe(false);
    expect(await ok({ region_id: '3' })).toBe(true);
    expect(await ok({ region_id: '0' })).toBe(false);
    expect(await ok({ region_id: '100' })).toBe(false);
    expect(await ok({ region_id: 'x' })).toBe(false);
    expect(await ok({ ref_date: '2026-12-01' })).toBe(true);
    expect(await ok({ unknown_key: '1' })).toBe(false);
    await db.query('ROLLBACK');
  });
});
