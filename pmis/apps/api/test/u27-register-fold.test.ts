import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';

/** Migration 4833 (U-27 step 4): the fold writes one field_definitions row per register_fields row, is idempotent, matches in parity, and the
 * switch goes on only through the door with the 'fields' admin right, a reason and an empty parity. register_fields is never moved or dropped here. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });
const n = async (sql: string) => Number((await db.query(sql)).rows[0].n);

describe('register field fold (4833)', () => {
  it('the fold is idempotent, in parity and undone exactly; refused without an actor', async () => {
    const admin = (await makeAdmin(db)).id;
    const asNobody = async (sql: string) => {
      await db.query('BEGIN');
      try { await db.query(sql); } finally { await db.query('ROLLBACK'); }
    };
    await expect(asNobody(`SELECT register_fields_fold()`)).rejects.toBeTruthy();
    await expect(asNobody(`SELECT register_fields_unfold()`)).rejects.toBeTruthy();
    await expect(asNobody(`SELECT register_fold_state()`)).rejects.toBeTruthy();

    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin]);
    const total = await n(`SELECT count(*) AS n FROM register_fields`);
    expect(Number((await db.query(`SELECT register_fields_fold() AS n`)).rows[0].n)).toBe(total);
    expect(Number((await db.query(`SELECT register_fields_fold() AS n`)).rows[0].n)).toBe(0);
    expect((await db.query(`SELECT * FROM register_fields_fold_parity()`)).rows).toEqual([]);
    expect(await n(`SELECT count(*) AS n FROM field_definitions WHERE entity_type = 'register'`)).toBe(total);
    expect(Number((await db.query(`SELECT register_fields_unfold() AS n`)).rows[0].n)).toBe(total);
    await db.query('ROLLBACK');
  });

  it('a folded row carries the register owner and attributes; an entity row may not carry a register key', async () => {
    const admin = (await makeAdmin(db)).id;
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin]);
    await db.query(`SELECT register_fields_fold()`);
    expect(await n(`SELECT count(*) AS n FROM field_definitions d JOIN register_fields f ON f.register_key = d.register_key AND f.code = d.code
      WHERE d.entity_type = 'register' AND (d.data_type::text <> f.field_type OR d.is_actual <> f.is_actual OR d.derived <> f.derived
        OR d.options IS DISTINCT FROM f.options OR d.in_list <> f.in_list OR d.list_catalogue IS DISTINCT FROM f.list_catalogue)`)).toBe(0);
    await expect(db.query(`INSERT INTO field_definitions (entity_type, register_key, code, label_en, data_type) VALUES ('site', 'hlc', 'zz_test', 'zz', 'text')`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('the door: off by default, on runs the fold, a repeated save is refused, the key is guarded against direct writes', async () => {
    const admin = (await makeAdmin(db)).id;
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin]);
    const before = (await db.query(`SELECT register_fold_state() AS j`)).rows[0].j;
    expect(before.enabled).toBe(false);
    const on = (await db.query(`SELECT admin_set_register_fold(true, 'switch the fold on for the test', NULL) AS j`)).rows[0].j;
    expect(on.enabled).toBe(true);
    expect(on.parity_open).toBe(0);
    expect(on.folded_rows).toBe(await n(`SELECT count(*) AS n FROM register_fields`));
    expect(on.register_rows).toBe(on.folded_rows); // the fold copies; register_fields is never moved or dropped here
    await expect(db.query(`SELECT admin_set_register_fold(true, 'again', NULL)`)).rejects.toBeTruthy();
    await expect(db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb WHERE key = 'fields.register_fold'`)).rejects.toBeTruthy();
    const off = (await db.query(`SELECT admin_set_register_fold(false, 'switch the fold off again', NULL) AS j`)).rows[0].j;
    expect(off.enabled).toBe(false);
    await db.query('ROLLBACK');
  });
});
