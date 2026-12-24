import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { regCell } from './reg-helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 8012 (F3, deep review area 4): a link-trigger proposal's notification was deduplicated per user (one unread
 * 'Proposed update from a linked record' swallowed every later proposal's notification to that user). It is now deduplicated
 * per proposal: the body carries the target record, the field and the before -> after values, and the guard skips only an
 * unread notification with the same title AND the same body. Two different proposals to the same holder notify twice; a
 * repeat run notifies nobody twice. Everything runs in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
let pair: { register_key: string; field_code: string; target_register: string; source_field: string; target_field: string } | undefined;
type J = Record<string, any>;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  const pick = await db.query(`SELECT k.register_key, k.field_code, k.target_register, s.code AS source_field, t.code AS target_field
      FROM register_links k JOIN register_fields s ON s.register_key = k.register_key AND NOT s.derived AND s.field_type IN ('date', 'list', 'list_code') AND s.code <> k.field_code
      JOIN register_fields t ON t.register_key = k.target_register AND NOT t.derived AND t.field_type = s.field_type
     WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code, s.code, t.code LIMIT 1`);
  pair = pick.rows[0];
});
afterAll(async () => { await db.end(); });

describe('link trigger proposal notifications', () => {
  it('notifies once per proposal to the same holder, and never twice for the same proposal', async () => {
    expect(pair, 'a declared link with two date or list fields').toBeTruthy();
    const p = pair!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    // the admin is the entry holder of the target register in this region (cell replaced inside the transaction, rolled back below)
    await regCell(db, p.target_register, REGION, 'entry', { user: [adminId] });
    const site = await makeSite(db, REGION, { prefix: 'LTN' });
    const ins = (key: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'approved', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, adminId, JSON.stringify(data)]);
    const target = (await ins(p.target_register, { code: 'LTN-T1', [p.target_field]: 'old' })).rows[0];
    const source1 = (await ins(p.register_key, { code: 'LTN-S1', [p.field_code]: target.entity_id, [p.source_field]: 'new1' })).rows[0];
    const source2 = (await ins(p.register_key, { code: 'LTN-S2', [p.field_code]: target.entity_id, [p.source_field]: 'new2' })).rows[0];
    expect(source1.id).toBeTruthy();
    expect(source2.id).toBeTruthy();

    await db.query('SELECT link_trigger_save(NULL::uuid, $1, $2, $3, $4, true, $5) AS j', [p.register_key, p.field_code, p.source_field, p.target_field, 'Add the test trigger']);
    const notes = async () => ((await db.query(
      `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND link = '/link-proposals' AND title = 'Proposed update from a linked record' AND read_at IS NULL`,
      [adminId])).rows[0].n as number);
    const proposals = async () => ((await db.query(`SELECT link_trigger_proposals_json('all') AS j`)).rows[0].j as J[]).filter((x) => x.target_record === target.id);

    await db.query('SELECT link_triggers_run() AS n');
    expect(await proposals()).toHaveLength(2); // two sources, two proposals on the same target
    expect(await notes()).toBe(2); // ... and two notifications, one per proposal (before this fix: one)
    await db.query('SELECT link_triggers_run() AS n');
    expect(await proposals()).toHaveLength(2);
    expect(await notes()).toBe(2); // a repeat run notifies nobody twice
    await db.query('ROLLBACK');
  });
});
