import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Contract 0.15.648 (migration 0772, automation item 9): the trigger itself. When a current record gets its final approval, each active rule copies the
 * source field into the target field of the record it links to, only when that field is empty, only on an entry-state current record, never on another
 * state change. Everything runs in a transaction that is rolled back.
 * GAP-6 (migration 4246, contract 0.15.4246): the fill also notifies the owner of the filled record (kind `register_link_fill`, linked to it).
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
let pairs: { register_key: string; link_field: string; target_register: string; source_field: string; target_field: string; field_type: string }[] = [];

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  const pick = await db.query(`SELECT l.register_key, l.field_code AS link_field, l.target_register, s.code AS source_field, t.code AS target_field, s.field_type
      FROM register_links l JOIN register_fields s ON s.register_key = l.register_key AND NOT s.derived AND s.field_type = 'text' AND s.code <> l.field_code
      JOIN register_fields t ON t.register_key = l.target_register AND NOT t.derived AND t.field_type = s.field_type
     WHERE l.is_active AND l.register_key <> l.target_register ORDER BY l.sort_order, s.code, t.code LIMIT 25`);
  pairs = pick.rows;
});
afterAll(async () => { await db.end(); });

describe('link fill trigger', () => {
  it('copies the approved record field into the empty field of the linked record, once, and never overwrites', async () => {
    expect(pairs.length, 'a declared link with two text fields').toBeGreaterThan(0);
    await db.query('BEGIN');
    const site = await makeSite(db, REGION, { prefix: 'LFA' });
    const ins = (key: string, data: Record<string, unknown>, state = 'entry') => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, $4, 1, 3, 0, $5, $6::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, state, adminId, JSON.stringify(data)]);
    // plain test records: the other triggers of the registers (holder, stock and receipt checks) are not under test, so they are switched off for the
    // transaction; only the link fill trigger is kept on, and both settings are rolled back with the transaction
    await db.query('ALTER TABLE register_records ENABLE ALWAYS TRIGGER zz_reg_link_fills');
    await db.query(`SET LOCAL session_replication_role = 'replica'`);
    const p = pairs[0]!;
    await db.query(`INSERT INTO register_link_fills (register_key, link_field, target_field, source_field) VALUES ($1, $2, $3, $4)`, [p.register_key, p.link_field, p.target_field, p.source_field]);
    const empty = (await ins(p.target_register, {})).rows[0] as { id: string; entity_id: string };
    const full = (await ins(p.target_register, { [p.target_field]: 'kept' })).rows[0] as { id: string; entity_id: string };
    const src = (await ins(p.register_key, { [p.link_field]: empty.entity_id, [p.source_field]: 'copied' })).rows[0] as { id: string };
    const src2 = (await ins(p.register_key, { [p.link_field]: full.entity_id, [p.source_field]: 'ignored' })).rows[0] as { id: string };
    const val = async (id: string) => (await db.query(`SELECT data ->> $2 AS v FROM register_records WHERE id = $1`, [id, p.target_field])).rows[0].v as string | null;
    const notes = async () => (await db.query(`SELECT kind, link FROM notifications WHERE user_id = $1 AND kind = 'register_link_fill'`, [adminId])).rows as { kind: string; link: string }[];

    expect(await val(empty.id)).toBeNull();
    await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [src.id]);
    expect(await val(empty.id)).toBe('copied');
    await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [src2.id]);
    expect(await val(full.id)).toBe('kept');
    // GAP-6 (4246): the owner of the filled record is notified, linked to the filled record; the record that was not filled (its field
    // was already set) notifies nobody — exactly one notice, from the first approval only.
    expect(await notes()).toEqual([{ kind: 'register_link_fill', link: `/registers/${p.target_register}/records/${empty.id}` }]);
    await db.query('ROLLBACK');
  });
});
