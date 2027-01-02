import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4278 (F4): when a Procurement order is approved again, the stored copies in the linked records still in entry
 * are re-fired from the order now in force (warehouse pr_no / po_wo_no here; the same trigger covers the optical-fiber pr_no
 * and the issue / quality / dismantle contractor through their own copy triggers). An approved record is history and is never
 * rewritten; a record linked to another order is untouched. Everything runs in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); });

describe('source approval refire', () => {
  it('re-fires the stored copies of linked entry records when the order is approved again (F4, 4278)', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: 'RFR' });
    const order = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, approved_at)
       VALUES (gen_random_uuid(), 1, 'procurement', $1, $2, false, true, 'approved', 3, 3, 0, $3, '{"pr_no":"RFR-PR-OLD","po_wo_no":"RFR-PO-OLD"}'::jsonb, now()) RETURNING id, entity_id`,
      [site.id, REGION, adminId])).rows[0];
    // a warehouse receipt in entry names the order: its copy trigger fills the stored values from it
    const receipt = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 1, 'warehouse', 'pl', $1, $2, false, true, 'entry', 1, 3, 0, $3, $4::jsonb) RETURNING id`,
      [site.id, REGION, adminId, JSON.stringify({ procurement_order_id: order.entity_id, doc_no: 'RFR-R1' })])).rows[0];
    const stored = async (id: string) => (await db.query(`SELECT data ->> 'pr_no' AS pr, data ->> 'po_wo_no' AS po FROM register_records WHERE id = $1`, [id])).rows[0];
    expect(await stored(receipt.id)).toMatchObject({ pr: 'RFR-PR-OLD', po: 'RFR-PO-OLD' });
    // a second receipt, already approved, links the same order: history is never rewritten
    const old = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, approved_at)
       VALUES (gen_random_uuid(), 1, 'warehouse', 'pl', $1, $2, false, true, 'approved', 3, 3, 0, $3, $4::jsonb, now()) RETURNING id`,
      [site.id, REGION, adminId, JSON.stringify({ procurement_order_id: order.entity_id, doc_no: 'RFR-R2', pr_no: 'RFR-PR-OLD', po_wo_no: 'RFR-PO-OLD' })])).rows[0];
    // the order is approved again with new values (a new version in force)
    await db.query(`UPDATE register_records SET is_current = false WHERE id = $1`, [order.id]);
    const v2 = (await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, supersedes_id)
       VALUES ($1, 2, 'procurement', $2, $3, false, true, 'in_review', 3, 3, 0, $4, '{"pr_no":"RFR-PR-NEW","po_wo_no":"RFR-PO-NEW"}'::jsonb, $5) RETURNING id`,
      [order.entity_id, site.id, REGION, adminId, order.id])).rows[0];
    await db.query(`UPDATE register_records SET state = 'approved', approved_at = now() WHERE id = $1`, [v2.id]);
    expect(await stored(receipt.id)).toMatchObject({ pr: 'RFR-PR-NEW', po: 'RFR-PO-NEW' });   // the entry receipt was re-fired
    expect((await stored(old.id)).pr).toBe('RFR-PR-OLD');   // the approved receipt is untouched
    await db.query('ROLLBACK');
  });
});
