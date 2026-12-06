import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * I1 (0.15.3280): GET /finance-hub/invoice-match/:entity_id, the derived receipt match of one invoice. An invoice that names no
 * order answers no_order with its own amount; a caller without the invoices view gets not_visible; an order the order reader
 * does not know answers no_baseline. The matched / over_billed / under_received states ride on the order reader and the
 * tolerance, covered by the invoice-match rule and order tests.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('invoice receipt match (I1, 0.15.3280)', () => {
  it('answers no_order for an invoice without an order, and not_visible without the view', async () => {
    const mk = await makeSite(db, 4);
    const inv = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
       VALUES (gen_random_uuid(), 'invoices', NULL, $1, $2, false, true, 'approved', 2, 2, 1, $3::jsonb, $4, now()) RETURNING entity_id`,
      [mk.id, 4, JSON.stringify({ invoice_state: 'Received', amount: 125 }), admin.user.id])).rows[0] as { entity_id: string };
    const res = await admin.api.call('get', `/finance-hub/invoice-match/${inv.entity_id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'no_order', order_id: null, this_invoice: 125 });
    const denied = await plain.api.call('get', `/finance-hub/invoice-match/${inv.entity_id}`);
    expect(denied.status).toBe(200);
    expect(denied.body.state).toBe('not_visible');
  });

  it('answers no_baseline when the order is unknown to the order reader', async () => {
    const mk = await makeSite(db, 4);
    const inv = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, data, created_by, updated_at)
       VALUES (gen_random_uuid(), 'invoices', NULL, $1, $2, false, true, 'approved', 2, 2, 1, $3::jsonb, $4, now()) RETURNING entity_id`,
      [mk.id, 4, JSON.stringify({ invoice_state: 'Received', amount: 40, procurement_record_id: 'PO-NOT-THERE-1' }), admin.user.id])).rows[0] as { entity_id: string };
    const res = await admin.api.call('get', `/finance-hub/invoice-match/${inv.entity_id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: 'no_baseline', order_id: 'PO-NOT-THERE-1', this_invoice: 40 });
  });
});
