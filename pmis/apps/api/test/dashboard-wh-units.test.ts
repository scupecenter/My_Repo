import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Migration 7211, PX-07 WH Complete Units: need, dispatched, remaining, available and shortfall per need unit, project-wide. */
let app: NestExpressApplication;
let db: PgClient;
let both: Actor;
let dashOnly: Actor;
let nSites = 0;
const tag = `WU${Date.now() % 100000}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await plainAdmin(app, db);
  both = await actor(app, db, { level: 'view', grants: [...G('dashboard', 'view'), ...G('warehouse', 'view')], regions: [1], modules: null });
  dashOnly = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
  const site = await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, scope_te_full, updated_at)
     SELECT $1, 'wh units test', 1, id, 'yes', now() FROM workflow_definitions WHERE version = 1 RETURNING id`, [`${tag}-S1`]);
  const siteId = site.rows[0].id as string;
  nSites = (await db.query(`SELECT count(*)::int AS n FROM sites WHERE is_active AND scope_te_full = 'yes' AND overall_status::text <> 'cancelled'`)).rows[0].n;
  const mkItem = async (code: string, unit: string, qty: number) => {
    const it = await db.query(`INSERT INTO warehouse_items (item_code, name, unit, item_group) VALUES ($1, $1, 'pcs', 'test') RETURNING id`, [code]);
    await db.query(`INSERT INTO warehouse_item_need_rules (item_id, need_unit, quantity, status) VALUES ($1, $2, $3, 'confirmed')`, [it.rows[0].id, unit, qty]);
    return it.rows[0].id as string;
  };
  const a = await mkItem(`${tag}-A`, `${tag} Unit A`, 1);
  await mkItem(`${tag}-B`, `${tag} Unit B`, 3);
  const mv = async (type: string, kind: string, item: string, qty: number, site: string | null) => {
    const m = await db.query(
      `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, is_global, doc_no, posted_at)
       VALUES (gen_random_uuid(), gen_random_uuid(), $1, $2, 'posted', $3::uuid, CASE WHEN $3::uuid IS NULL THEN NULL ELSE 1 END, $3::uuid IS NULL, $4, now()) RETURNING id`, [type, kind, site, `${tag}-${type}`]);
    await db.query(`INSERT INTO wh_movement_lines (movement_id, item_id, qty) VALUES ($1, $2, $3)`, [m.rows[0].id, item, qty]);
  };
  await mv('open', 'receipt', a, 5, null); // central stock 5
  await mv('te_dn', 'issue', a, 1, siteId); // 1 dispatched to the new site (stock 4)
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('WH Complete Units (PX-07)', () => {
  it('rolls the need up per unit: Need, Dispatched, Remaining, Available, Shortfall = max(0, Remaining - Available)', async () => {
    const res = await both.api.call('get', '/dashboard/wh-units');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.project_wide).toBe(true);
    const rows = res.body.items as Record<string, number | string>[];
    const a = rows.find((r) => r.need_unit === `${tag} Unit A`)!;
    const b = rows.find((r) => r.need_unit === `${tag} Unit B`)!;
    expect(a).toMatchObject({ need: nSites, dispatched: 1, remaining: nSites - 1, available: 4 });
    expect(a.shortfall).toBe(Math.max(0, nSites - 1 - 4));
    expect(b).toMatchObject({ need: 3 * nSites, dispatched: 0, remaining: 3 * nSites, available: 0, shortfall: 3 * nSites });
  });
  it('needs the warehouse view grant as well as the dashboard one, and accepts no filter', async () => {
    expect((await dashOnly.api.call('get', '/dashboard/wh-units')).status).toBe(403);
    const f = await both.api.call('get', '/dashboard/wh-units?region_id=2');
    expect(f.status).toBe(200);
    expect(f.body.items.length).toBeGreaterThan(0);
  });
});
