import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/** Migration 4816 (U-17): the SnagSeverity catalogue mirrors snag_severities (parity), and the blueprint names only existing catalogues. Rolled-back transactions. */
let db: PgClient;
let userId: string;
let adminId: string;
beforeAll(async () => { db = await superDb(); userId = (await makeUser(db, { status: 'active' })).id; adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('snags as a register, first slice (4816)', () => {
  it('the catalogue is in step with snag_severities', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    expect((await db.query(`SELECT * FROM snag_register_parity()`)).rows).toEqual([]);
    await db.query('ROLLBACK');
    expect((await db.query(`SELECT count(*)::int AS n FROM list_values WHERE catalogue_code = 'SnagSeverity'`)).rows[0].n).toBe((await db.query(`SELECT count(*)::int AS n FROM snag_severities`)).rows[0].n);
  });
  it('the blueprint list field points at a real catalogue, and the register row is switched off and uses the quality module', async () => {
    expect((await db.query(`SELECT count(*)::int AS n FROM snag_register_blueprint b WHERE b.list_catalogue IS NOT NULL AND NOT EXISTS (SELECT 1 FROM list_catalogues c WHERE c.code = b.list_catalogue)`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT enabled, is_active, module_key FROM register_definitions WHERE register_key = 'snags'`)).rows).toEqual([{ enabled: false, is_active: false, module_key: 'quality' }]);
  });
});

describe('snags Matrix cells copied from quality (4826)', () => {
  it('every global quality cell has a snags twin with the same rule and the same assignees, and no snags cell exists without a quality cell', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    expect((await db.query(`SELECT * FROM snag_cells_parity()`)).rows).toEqual([]);
    await db.query('ROLLBACK');
    const extra = await db.query(`SELECT count(*)::int AS n FROM matrix_cells s WHERE s.register_key = 'snags' AND NOT EXISTS (SELECT 1 FROM matrix_cells q WHERE q.register_key = 'quality' AND q.level = s.level AND q.region_id IS NOT DISTINCT FROM s.region_id)`);
    expect(extra.rows[0].n).toBe(0);
  });
});

describe('snags data copy (4827)', () => {
  it('the copy is idempotent, in parity, and undone exactly; a user without the fields admin right is refused', async () => {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
    const snags = (await db.query(`SELECT count(*)::int AS n FROM snags`)).rows[0].n as number;
    const first = (await db.query(`SELECT snag_register_copy() AS n`)).rows[0].n as number;
    expect(first).toBe(snags);
    expect((await db.query(`SELECT snag_register_copy() AS n`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT * FROM snag_copy_parity()`)).rows).toEqual([]);
    expect((await db.query(`SELECT snag_register_uncopy() AS n`)).rows[0].n).toBe(snags);
    expect((await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'snags'`)).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    await expect(db.query(`SELECT snag_register_copy()`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});
