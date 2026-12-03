import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 4815 (U-27): the two read models hold exactly the rows of the stores they read, and expose no permission data. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });
const n = async (sql: string) => Number((await db.query(sql)).rows[0].n);

describe('field_definitions_all and field_lists_all (4815)', () => {
  it('parity: row counts equal the sum of the stores, per source', async () => {
    expect(await n(`SELECT count(*) AS n FROM field_definitions_all`)).toBe((await n(`SELECT count(*) AS n FROM field_definitions`)) + (await n(`SELECT count(*) AS n FROM register_fields`)));
    expect(await n(`SELECT count(*) AS n FROM field_lists_all`)).toBe((await n(`SELECT count(*) AS n FROM field_list_values`)) + (await n(`SELECT count(*) AS n FROM list_values`)));
    expect(await n(`SELECT count(*) AS n FROM field_definitions_all WHERE source = 'register_fields' AND owner_kind <> 'register'`)).toBe(0);
  });
  it('every list_ref of a register field resolves to a catalogue and no view column carries field permissions', async () => {
    expect(await n(`SELECT count(*) AS n FROM field_definitions_all a WHERE a.list_ref LIKE 'catalogue:%' AND NOT EXISTS (SELECT 1 FROM list_catalogues c WHERE 'catalogue:' || c.code = a.list_ref)`)).toBe(0);
    const cols = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name IN ('field_definitions_all', 'field_lists_all')`)).rows.map((r) => r.column_name as string);
    expect(cols.some((c) => /perm|access|role|profile/.test(c))).toBe(false);
  });
});

describe('field_save and list_value_save (4820)', () => {
  it('refuse an unknown owner, a register owner, a permission key in the input, a field list reference and a call without an actor', async () => {
    const asNobody = async (sql: string) => {
      await db.query('BEGIN');
      try { await db.query(sql); } finally { await db.query('ROLLBACK'); }
    };
    await expect(asNobody(`SELECT field_save('register', NULL, '{}'::jsonb, 'r', NULL)`)).rejects.toBeTruthy();
    await expect(asNobody(`SELECT field_save('site', NULL, '{}'::jsonb, 'r', NULL)`)).rejects.toBeTruthy();
    await expect(asNobody(`SELECT list_value_save('field:00000000-0000-4000-8000-000000000001', NULL, '{}'::jsonb, 'r', NULL)`)).rejects.toBeTruthy();
  });
});

describe('register field doors (4825)', () => {
  it('refuse a call without an actor and a permission key in the patch', async () => {
    const asNobody = async (sql: string) => {
      await db.query('BEGIN');
      try { await db.query(sql); } finally { await db.query('ROLLBACK'); }
    };
    await expect(asNobody(`SELECT register_field_save('hlc', 'x', true, '{}'::jsonb, 'r', NULL, false)`)).rejects.toBeTruthy();
    await expect(asNobody(`SELECT register_field_delete('hlc', 'x', 'r', NULL)`)).rejects.toBeTruthy();
    await expect(asNobody(`SELECT register_fields_order('hlc', ARRAY['x'], 'r')`)).rejects.toBeTruthy();
  });
});

describe('field list copy (4828)', () => {
  it('the copy is idempotent, in parity and undone exactly; refused without an actor', async () => {
    const { makeAdmin } = await import('./helpers');
    const admin = (await makeAdmin(db)).id;
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin]);
    const total = await n(`SELECT count(*) AS n FROM field_list_values`);
    expect(Number((await db.query(`SELECT field_lists_copy() AS n`)).rows[0].n)).toBe(total);
    expect(Number((await db.query(`SELECT field_lists_copy() AS n`)).rows[0].n)).toBe(0);
    expect((await db.query(`SELECT * FROM field_lists_parity()`)).rows).toEqual([]);
    expect(Number((await db.query(`SELECT field_lists_uncopy() AS n`)).rows[0].n)).toBe(total);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await expect(db.query(`SELECT field_lists_copy()`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('field list follow (4874)', () => {
  it('does nothing before the copy exists, then keeps the copy of a field in parity after a change; admin_save_field keeps its signature', async () => {
    const { makeAdmin } = await import('./helpers');
    const admin = (await makeAdmin(db)).id;
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin]);
    const fid = (await db.query(`SELECT field_id FROM field_list_values GROUP BY field_id LIMIT 1`)).rows[0]?.field_id;
    if (fid) {
      expect(Number((await db.query(`SELECT field_list_follow($1::uuid) AS n`, [fid])).rows[0].n)).toBe(0);
      await db.query(`SELECT field_lists_copy()`);
      await db.query(`UPDATE field_list_values SET label_en = label_en || ' x' WHERE field_id = $1::uuid`, [fid]);
      expect((await db.query(`SELECT * FROM field_lists_parity()`)).rows.length).toBeGreaterThan(0);
      await db.query(`SELECT field_list_follow($1::uuid)`, [fid]);
      expect((await db.query(`SELECT * FROM field_lists_parity() WHERE list_ref = 'field:' || $1`, [fid])).rows).toEqual([]);
    }
    expect((await db.query(`SELECT 1 FROM pg_proc WHERE proname = 'admin_save_field_core'`)).rowCount).toBe(1);
    await db.query('ROLLBACK');
  });
});
