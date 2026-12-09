import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureRole, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 9403 (C3-01): the record-entry consumer of the link fills (0772). register_link_fills_apply_pick applies the
 * active rules of one link field when the entry form picks the linked record: the same rules as the approval trigger
 * (linked record still in entry, target field empty, a typed value always wins, an inactive rule never fires), and the
 * same register_link_fill audit kind. The values come only from the stored source record, re-read by the door; there is
 * no caller-supplied values parameter. Everything runs in a transaction that is rolled back.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;

beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('link fills apply on pick', () => {
  it('fills the empty fields of the linked entry record from the stored source record, skips typed values, inactive rules and other states, audits each fill', async () => {
    await db.query('BEGIN');
    await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.region_ids', '*', true)`, [adminId]);
    // the other triggers of the registers (holder, stock and receipt checks) are not under test: switched off for the transaction
    await db.query(`SET LOCAL session_replication_role = 'replica'`);
    const site = await makeSite(db, REGION, { prefix: 'LFP' });
    // the seeded rules are OFF; turn one on for the transaction (rolled back with it)
    await db.query(`UPDATE register_link_fills SET is_active = true WHERE register_key = 'invoices' AND link_field = 'procurement_record_id' AND target_field = 'latest_invoice_no'`);
    const ins = (key: string, data: Record<string, unknown>, state = 'entry') => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, $4, 1, 3, 0, $5, $6::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, state, adminId, JSON.stringify(data)]);
    const empty = (await ins('procurement', {})).rows[0] as { id: string; entity_id: string };
    const typed = (await ins('procurement', { latest_invoice_no: 'typed' })).rows[0] as { id: string; entity_id: string };
    const approved = (await ins('procurement', {}, 'approved')).rows[0] as { id: string; entity_id: string };
    // each source declares its link to its target (the door only fills when the stored source really links to it)
    const src = (await ins('invoices', { invoice_no: 'INV-9', invoice_date: '2026-10-01', procurement_record_id: empty.entity_id })).rows[0] as { id: string; entity_id: string };
    const srcTyped = (await ins('invoices', { invoice_no: 'INV-9', procurement_record_id: typed.entity_id })).rows[0] as { id: string; entity_id: string };
    const srcApproved = (await ins('invoices', { invoice_no: 'INV-9', procurement_record_id: approved.entity_id })).rows[0] as { id: string; entity_id: string };

    // fills the empty entry target from the stored source record; the second seeded rule (invoice_date) is still OFF, so only one fill
    const r1 = await db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', $1, $2) AS r`, [empty.entity_id, src.entity_id]);
    expect(r1.rows[0].r).toEqual({ filled: [{ field: 'latest_invoice_no', value: 'INV-9' }] });
    expect((await db.query(`SELECT data ->> 'latest_invoice_no' AS v FROM register_records WHERE id = $1`, [empty.id])).rows[0].v).toBe('INV-9');
    const audit = await db.query(`SELECT action, before, after, reason FROM audit_log WHERE entity_type = 'register_record' AND entity_id = $1 AND action = 'register_link_fill'`, [empty.id]);
    expect(audit.rows).toEqual([{ action: 'register_link_fill', before: { latest_invoice_no: null }, after: { latest_invoice_no: 'INV-9' }, reason: 'filled on pick in the invoices form' }]);

    // a value a person typed always wins
    const r2 = await db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', $1, $2) AS r`, [typed.entity_id, srcTyped.entity_id]);
    expect(r2.rows[0].r).toEqual({ filled: [] });
    expect((await db.query(`SELECT data ->> 'latest_invoice_no' AS v FROM register_records WHERE id = $1`, [typed.id])).rows[0].v).toBe('typed');

    // only a linked record still in entry is filled
    const r3 = await db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', $1, $2) AS r`, [approved.entity_id, srcApproved.entity_id]);
    expect(r3.rows[0].r).toEqual({ filled: [] });

    // an unknown, gone or replaced target or source is not an error of the form
    const r4 = await db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', gen_random_uuid(), $1) AS r`, [src.entity_id]);
    expect(r4.rows[0].r).toEqual({ filled: [] });
    const r5 = await db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', $1, gen_random_uuid()) AS r`, [empty.entity_id]);
    expect(r5.rows[0].r).toEqual({ filled: [] });

    await db.query('ROLLBACK');
  });

  it('fills nothing when the stored source record does not really link to the target', async () => {
    await db.query('BEGIN');
    await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.region_ids', '*', true)`, [adminId]);
    await db.query(`SET LOCAL session_replication_role = 'replica'`);
    const site = await makeSite(db, REGION, { prefix: 'LFP' });
    await db.query(`UPDATE register_link_fills SET is_active = true WHERE register_key = 'invoices' AND link_field = 'procurement_record_id' AND target_field = 'latest_invoice_no'`);
    const ins = (key: string, data: Record<string, unknown>, state = 'entry') => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, $4, 1, 3, 0, $5, $6::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, state, adminId, JSON.stringify(data)]);
    const order = (await ins('procurement', {})).rows[0] as { id: string; entity_id: string };
    const other = (await ins('procurement', {})).rows[0] as { id: string; entity_id: string };
    // the stored source names another order (or none): no fill, and no echo of which check failed
    const unlinked = (await ins('invoices', { invoice_no: 'INV-9' })).rows[0] as { id: string; entity_id: string };
    const r1 = await db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', $1, $2) AS r`, [order.entity_id, unlinked.entity_id]);
    expect(r1.rows[0].r).toEqual({ filled: [] });
    const linked = (await ins('invoices', { invoice_no: 'INV-9', procurement_record_id: other.entity_id })).rows[0] as { id: string; entity_id: string };
    const r2 = await db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', $1, $2) AS r`, [order.entity_id, linked.entity_id]);
    expect(r2.rows[0].r).toEqual({ filled: [] });
    expect((await db.query(`SELECT data ->> 'latest_invoice_no' AS v FROM register_records WHERE id = $1`, [order.id])).rows[0].v).toBeNull();
    // the stored link can also be the record id, not only the entity id
    const byId = (await ins('invoices', { invoice_no: 'INV-9', procurement_record_id: order.id })).rows[0] as { id: string; entity_id: string };
    const r3 = await db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', $1, $2) AS r`, [order.entity_id, byId.entity_id]);
    expect(r3.rows[0].r).toEqual({ filled: [{ field: 'latest_invoice_no', value: 'INV-9' }] });
    await db.query('ROLLBACK');
  });

  it('refuses a source record in a region the caller may not create in', async () => {
    const user = await makeUser(db, { status: 'active' });
    const role = await ensureRole(db, 'LFP_ROLE');
    await db.query('BEGIN');
    const a = await db.query(
      `INSERT INTO user_role_assignments (user_id, role_id, permission_level, team, all_regions, all_modules, valid_from) VALUES ($1, $2, 'entry', 'cw', false, true, now() - interval '1 hour') RETURNING id`,
      [user.id, role]);
    await db.query('INSERT INTO user_role_assignment_regions (assignment_id, region_id) VALUES ($1, 7)', [a.rows[0].id]);
    await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.region_ids', '7', true)`, [user.id]);
    await db.query(`SET LOCAL session_replication_role = 'replica'`);
    await db.query(`UPDATE register_link_fills SET is_active = true WHERE register_key = 'invoices' AND link_field = 'procurement_record_id' AND target_field = 'latest_invoice_no'`);
    const site7 = await makeSite(db, REGION, { prefix: 'LFP' });
    const ins = (key: string, region: number, siteId: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'entry', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, siteId, region, adminId, JSON.stringify(data)]);
    const order = (await ins('procurement', REGION, site7.id, {})).rows[0] as { id: string; entity_id: string };
    // the source lives in region 8: the caller holds create in region 7 only
    const src = (await ins('invoices', 8, site7.id, { invoice_no: 'INV-9', procurement_record_id: order.entity_id })).rows[0] as { id: string; entity_id: string };
    // a refused door call aborts the transaction: savepoint so the no-fill check below can still run
    await db.query('SAVEPOINT before_forbidden');
    await expect(
      db.query(`SELECT register_link_fills_apply_pick('invoices', 'procurement_record_id', $1, $2)`, [order.entity_id, src.entity_id]),
    ).rejects.toMatchObject({ code: 'P0001' });
    await db.query('ROLLBACK TO SAVEPOINT before_forbidden');
    expect((await db.query(`SELECT data ->> 'latest_invoice_no' AS v FROM register_records WHERE id = $1`, [order.id])).rows[0].v).toBeNull();
    await db.query('ROLLBACK');
  });

  it('rejects a field that is not a declared link of the register', async () => {
    await db.query('BEGIN');
    await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.region_ids', '*', true)`, [adminId]);
    await expect(
      db.query(`SELECT register_link_fills_apply_pick('invoices', 'supplier_party_id', gen_random_uuid(), gen_random_uuid())`),
    ).rejects.toMatchObject({ code: 'P0001' });
    await db.query('ROLLBACK');
  });
});
