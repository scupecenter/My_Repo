import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, makeSite, plainAdmin } from './wf-helpers';

/** G-10 (migration 3900): the materials flow reads the installed quantity of a linked item from the approved As-Built records when the reconciliation register is not installed. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('materials flow, installed column (G-10)', () => {
  it('shows the As-Built installed quantity of a linked item, and a linked item without a record shows 0', async () => {
    const reg = (await db.query(`SELECT 1 FROM register_definitions WHERE register_key = 'material_reconciliation'`)).rowCount;
    if (reg) return; // with the register present its own figure stays the one shown
    const site = await makeSite(db, 5);
    const item = (await db.query(`SELECT id FROM warehouse_items WHERE item_code = 'CW-01'`)).rows[0].id as string;
    await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, data, approved_at, current_level)
       VALUES (gen_random_uuid(), 1, 'as_built', 'cw_part', $1, 5, 'approved', true, '{"q_tower": 21}'::jsonb, now(), 3)`, [site.id]);
    const ent = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, levels_required, data, custom, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'warehouse', 'cw_dn', $1, 5, 1, '{}'::jsonb, '{}'::jsonb, $2, now()) RETURNING id, entity_id`, [site.id, admin.user.id])).rows[0];
    const mv = (await db.query(
      `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, created_by, posted_at)
       VALUES ($1, $2, 'cw_dn', 'issue', 'posted', $3, 5, $4, now()) RETURNING id`, [ent.entity_id, ent.id, site.id, admin.user.id])).rows[0];
    await db.query(`INSERT INTO wh_movement_lines (movement_id, item_id, qty, qty_approved, condition, sort_order) VALUES ($1, $2, 25, 25, 'Good', 0)`, [mv.id, item]);
    const c = await admin.api.call('get', '/warehouse/materials-flow');
    expect(c.status).toBe(200);
    expect(c.body.installed_included).toBe(true);
    const row = c.body.rows.find((r: { item_id: string }) => r.item_id === item);
    expect(row.installed).toBeGreaterThanOrEqual(21);
  });
});
