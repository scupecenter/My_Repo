import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** B2 (migrations 3300 and 4533): computed material reconciliation, the computed variance and the retro path. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('material reconciliation switches', () => {
  it('has the defaults: computed on, per-site breakdown off', async () => {
    const r = await db.query(`SELECT mat_recon_cfg() ->> 'computed' AS c, mat_recon_cfg() ->> 'per_site_boq' AS p`);
    expect(r.rows[0]).toEqual({ c: 'true', p: 'false' });
  });
  it('has the computed, override and admin functions', async () => {
    for (const f of ['mat_recon_computed(uuid)', 'mat_recon_override_log(uuid,uuid,text)', 'admin_set_mat_recon(jsonb,text,integer)', 'mat_recon_state()', 'wh_contract_qty_internal(uuid)']) {
      expect((await db.query(`SELECT to_regprocedure($1) IS NOT NULL AS ok`, [f])).rows[0].ok).toBe(true);
    }
  });
});

describe('computed figures from real movements (3300/4533)', () => {
  it('supplied, issued, returned, installed and remaining come from movements and as-built; the variance rule needs a reason only for the variance; retro rows are not blocked', async () => {
    const admin = await makeAdmin(db);
    const site = await makeSite(db);
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.user_id', $1, true), set_config('app.region_ids', '*', true)`, [admin.id]);
      const item = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name, unit, serialised, is_active) VALUES ('B2TST', 'test', 'B2 test item', 'pcs', false, true) RETURNING id`)).rows[0].id as string;
      const doc = async (type: string, kind: string, siteId: string | null, region: number | null, global: boolean) => {
        const ent = (await db.query(
          `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, custom) VALUES (gen_random_uuid(), 'warehouse', $1, $2, $3, $4, 1, '{"doc_date": "2026-01-10"}'::jsonb, '{}'::jsonb) RETURNING id, entity_id`,
          [type, siteId, region, global])).rows[0];
        return (await db.query(
          `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, is_global, posted_at) VALUES ($1, $2, $3, $4, 'posted', $5, $6, $7, now()) RETURNING id`,
          [ent.entity_id, ent.id, type, kind, siteId, region, global])).rows[0].id as string;
      };
      const line = (mv: string, qty: number) =>
        db.query(`INSERT INTO wh_movement_lines (movement_id, item_id, qty, condition, sort_order) VALUES ($1, $2, $3, 'Good', 0)`, [mv, item, qty]);
      await line(await doc('pl', 'receipt', null, null, true), 500);
      await line(await doc('cw_dn', 'issue', site.id, 5, false), 300);
      await line(await doc('cw_rn', 'return', site.id, 5, false), 20);
      await db.query(`INSERT INTO as_built_items (code, section, name_en, unit, warehouse_item_id) VALUES ('B2TST', 'cw', 'B2 test item', 'pcs', $1)`, [item]);
      await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, levels_required, data, custom) VALUES (gen_random_uuid(), 'as_built', $1, 5, false, true, 'approved', 1, '{"q_b2tst": "250"}'::jsonb, '{}'::jsonb)`,
        [site.id]);
      const comp = (await db.query(`SELECT supplied::text, issued::text, returned::text, installed::text, remaining::text FROM mat_recon_computed($1::uuid) WHERE code = 'B2TST'`, [site.id])).rows;
      expect(comp).toEqual([{ supplied: '500.000', issued: '300.000', returned: '20.000', installed: '250', remaining: '30.000' }]);

      const recon = async (data: Record<string, unknown>) =>
        (await db.query(
          `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, levels_required, data, custom) VALUES (gen_random_uuid(), 'material_reconciliation', $1, 5, false, true, 'entry', 1, $2::jsonb, '{}'::jsonb) RETURNING id`,
          [site.id, JSON.stringify(data)])).rows[0].id as string;
      const errCodes = async (id: string) =>
        ((await db.query(`SELECT reg_validate($1::uuid) AS e`, [id])).rows[0].e as { code: string }[]).map((x) => x.code);

      // a known non-zero variance (computed remaining 30 against the typed count) needs the reason
      const r1 = await recon({ row_kind: 'Reconciliation', item_desc: 'B2TST', installed_qty: '250' });
      expect(await errCodes(r1)).toContain('variance_reason_required');
      const r2 = await recon({ row_kind: 'Reconciliation', item_desc: 'B2TST', installed_qty: '250', variance_reason: 'Count' });
      expect(await errCodes(r2)).not.toContain('variance_reason_required');
      // a typed count equal to the computed remaining needs no reason
      const r3 = await recon({ row_kind: 'Reconciliation', item_desc: 'B2TST', installed_qty: '30' });
      expect(await errCodes(r3)).not.toContain('variance_reason_required');
      // a retro row is never blocked by missing fields; only its typed non-zero variance needs a reason
      const r4 = await recon({ retro_entry: 'Yes' });
      expect(await errCodes(r4)).not.toContain('required');
      expect(await errCodes(r4)).not.toContain('variance_reason_required');
      const r5 = await recon({ retro_entry: 'Yes', variance_qty: '4' });
      expect(await errCodes(r5)).toContain('variance_reason_required');
    } finally { await db.query('ROLLBACK'); }
  });
});
