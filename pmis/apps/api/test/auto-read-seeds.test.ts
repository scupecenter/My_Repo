import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { team } from './reg-helpers';
import { plainAdmin } from './wf-helpers';

/** FINAL-R2 / migration 8021 (contract 0.15.8021): the default auto-read rules are loaded into the engine of 8020. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('auto-read rule seeds (FINAL-R2)', () => {
  it('loads the six default rules and the door reads the picked order', async () => {
    const admin = await plainAdmin(app, db);
    const r = await admin.api.call('get', '/settings/register-link-derive');
    expect(r.status).toBe(200);
    const rules = r.body.rules as { register_key: string; field: string; from_field: string; to_field: string; enabled: boolean }[];
    expect(rules).toEqual(expect.arrayContaining([
      { register_key: 'invoices', field: 'procurement_record_id', from_field: 'po_wo_no', to_field: 'order_po_wo_no', enabled: true },
      { register_key: 'invoices', field: 'procurement_record_id', from_field: 'pr_no', to_field: 'order_pr_no', enabled: true },
      { register_key: 'warehouse', field: 'procurement_order_id', from_field: 'po_wo_no', to_field: 'po_wo_no', enabled: true },
      { register_key: 'warehouse', field: 'procurement_order_id', from_field: 'pr_no', to_field: 'pr_no', enabled: true },
      { register_key: 'quality', field: 'procurement_order_id', from_field: 'team_id', to_field: 'team_id', enabled: true },
      { register_key: 'dismantle', field: 'closing_rn_id', from_field: 'doc_no', to_field: 'closing_rn_ref', enabled: true },
    ]));

    // the door: picking an approved order fills the still-empty fields of a new invoice
    const t = await team(app, db, 'invoices', 'invoices', 7);
    const ins = await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at, current_level)
       VALUES (gen_random_uuid(), 1, 'procurement', $1, 7, 'approved', true, '{"po_wo_no":"PO-R2-SEED","pr_no":"PR-R2-SEED"}'::jsonb, now(), 3)
       RETURNING id, entity_id`, [t.site.id]);
    const fills = await admin.api.call('get', `/registers/invoices/link-derive/procurement_record_id?entity_id=${ins.rows[0].entity_id}`);
    expect(fills.status).toBe(200);
    expect(JSON.stringify(fills.body.fills)).toContain('PO-R2-SEED');
    expect(JSON.stringify(fills.body.fills)).toContain('PR-R2-SEED');
    expect((fills.body.fills as { to_field: string }[]).map((f) => f.to_field).sort()).toEqual(['order_po_wo_no', 'order_pr_no']);
    await db.query(`DELETE FROM register_records WHERE id = $1`, [ins.rows[0].id]);
  });
});
