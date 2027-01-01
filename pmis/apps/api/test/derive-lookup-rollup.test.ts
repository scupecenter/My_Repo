import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin, type Site } from './wf-helpers';

/** Migration 4149 (records review 2026-12-05; I-2, G-B18, G-B19): derive rules gain reverse rollups
 * (count/sum/min/max over the source records that name the target in a link field) and the five registers
 * of G-B18 get the contractor/PR lookups; procurement gets invoice count/total rollups. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: Site;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  site = await makeSite(db, 3, { prefix: 'DRV' });
});
beforeEach(async () => {
  await db.query(`SELECT set_config('app.user_id', $1, true)`, [admin.user.id]);
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const mkRecord = async (key: string, type: string, data: Record<string, string>, state = 'entry', party: string | null = null) =>
  (
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, levels_required, data, custom, external_party_id, created_by, level_opened_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 3, false, true, $4, 1, $5::jsonb, '{}'::jsonb, $6, $7, now()) RETURNING id, entity_id`,
      [key, type, site.id, state, JSON.stringify(data), party, admin.user.id],
    )
  ).rows[0] as { id: string; entity_id: string };

const derive = async (ids: string[]) => (await db.query(`SELECT derive_values($1::uuid[]) AS v`, [ids])).rows[0].v as Record<string, Record<string, unknown>>;

describe('derive lookups and rollups (4149)', () => {
  it('seeds the G-B18 lookups and the procurement rollups', async () => {
    const s = await db.query(`SELECT value FROM settings WHERE key = 'derive.rules'`);
    const keys = (s.rows[0].value.rules as { key: string }[]).map((r) => r.key);
    for (const k of ['dismantle_procurement_contractor', 'change_control_procurement_pr_no', 'invoices_procurement_contractor', 'contract_boq_procurement_pr_no', 'meetings_procurement_contractor', 'procurement_invoice_count', 'procurement_invoiced_total']) {
      expect(keys).toContain(k);
    }
    const roll = (s.rows[0].value.rules as { key: string; direction?: string; aggregate?: string }[]).find((r) => r.key === 'procurement_invoiced_total');
    expect(roll).toMatchObject({ direction: 'reverse', aggregate: 'sum' });
  });
  it('rolls up invoice count and total on the order', async () => {
    const pr = await mkRecord('procurement', 'order', {}, 'approved');
    await mkRecord('invoices', 'invoice', { procurement_record_id: pr.entity_id, amount: '100' });
    await mkRecord('invoices', 'invoice', { procurement_record_id: pr.entity_id, amount: '250.5' });
    const v = await derive([pr.id]);
    expect(v[pr.id]?.invoice_count).toBe(2);
    expect(Number(v[pr.id]?.invoiced_total)).toBeCloseTo(350.5);
  });
  it('derives the contractor on dismantle through its order link (G-B18)', async () => {
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`DRV party ${Date.now()}`])).rows[0];
    const pr = await mkRecord('procurement', 'order', {}, 'approved', party.id);
    const dis = await mkRecord('dismantle', 'dismantle', { procurement_order_id: pr.entity_id });
    const v = await derive([dis.id]);
    expect((v[dis.id]?.procurement_contractor as { name: string }).name).toContain('DRV party');
  });
});
