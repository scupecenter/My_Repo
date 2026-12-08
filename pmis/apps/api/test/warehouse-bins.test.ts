import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migration 1491 (item 10): the bin or shelf of an item in one store, off by default; the top level (max_level) of a reorder limit.
 * Only the definer functions write; the app role has SELECT on the table and no write grant.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let viewer: Actor;
let item: string;
let siteId: string;
const TAG = `BIN${Date.now().toString(36).toUpperCase()}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  viewer = await actor(app, db, { level: 'view', regions: [7], grants: [['warehouse', 'view']] });
  item = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, 'WL', $1) RETURNING id`, [`${TAG}-1`])).rows[0].id as string;
  siteId = (await makeSite(db, 7, { prefix: TAG })).id;
});
afterAll(async () => {
  await db.query(`DELETE FROM warehouse_item_bins WHERE item_id = $1`, [item]).catch(() => undefined);
  await db.query(`DELETE FROM warehouse_reorder_limits WHERE item_id = $1`, [item]).catch(() => undefined);
  await db.query(`DELETE FROM settings WHERE key = 'warehouse.bins.enabled'`).catch(() => undefined);
  await app?.close();
  await db?.end();
});

const setBins = async (enabled: boolean) => {
  const cur = await admin.api.call('get', '/settings/warehouse-bins');
  return admin.api.call('put', '/settings/warehouse-bins', { enabled, reason: 'Item 10 test' }, { 'If-Match': `"${(cur.body as { version: number }).version}"` });
};

describe('item 10: the bins switch readers need an actor (1491)', () => {
  it('wh_bins_enabled and wh_bins_settings_json refuse a call with no actor', async () => {
    for (const q of ['SELECT wh_bins_enabled()', 'SELECT wh_bins_settings_json()']) {
      await db.query('BEGIN');
      try {
        await beginAs(db, null);
        await expect(db.query(q)).rejects.toMatchObject({ code: '42501' });
      } finally {
        await db.query('ROLLBACK');
      }
    }
  });
});

describe('item 10: bins per item per store', () => {
  it('is off by default: the list says so and a write is refused', async () => {
    const g = await admin.api.call('get', '/settings/warehouse-bins');
    expect(g.status).toBe(200);
    expect(g.body).toMatchObject({ enabled: false });
    const l = await admin.api.call('get', `/warehouse/bins?item_id=${item}`);
    expect(l.status).toBe(200);
    expect(l.body).toMatchObject({ enabled: false });
    expect((await admin.api.call('put', `/warehouse/bins/${item}/${siteId}`, { bin_location: 'A-01', reason: 'Item 10 test' })).status).toBe(409);
  });

  it('the setting is System Admin only and needs a reason and the current version', async () => {
    expect((await viewer.api.call('get', '/settings/warehouse-bins')).status).toBe(403);
    expect((await admin.api.call('put', '/settings/warehouse-bins', { enabled: true, reason: 'x' }, { 'If-Match': '"0"' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/warehouse-bins', { enabled: true, reason: 'Item 10 test' }, { 'If-Match': '"99"' })).status).toBe(412);
    expect((await setBins(true)).status).toBe(200);
  });

  it('saves, changes and clears a bin; each write is audited and a repeat is refused', async () => {
    expect((await setBins(false)).status).toBe(200);
    expect((await setBins(true)).status).toBe(200);
    const put = (bin: string) => admin.api.call('put', `/warehouse/bins/${item}/${siteId}`, { bin_location: bin, reason: 'Item 10 test' });
    const a = await put('A-01');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ bin_location: 'A-01', version: 1 });
    expect((await put('A-01')).status).toBe(409);
    expect((await put('B-07')).body).toMatchObject({ bin_location: 'B-07', version: 2 });
    const list = await admin.api.call('get', `/warehouse/bins?item_id=${item}`);
    expect(list.body).toMatchObject({ enabled: true });
    expect((list.body as { items: { site_id: string; bin_location: string }[] }).items.some((r) => r.site_id === siteId && r.bin_location === 'B-07')).toBe(true);
    expect((await admin.api.call('put', `/warehouse/bins/${item}/${siteId}`, { bin_location: 'x'.repeat(61), reason: 'Item 10 test' })).status).toBe(422);
    expect((await put('')).status).toBe(200);
    expect((await db.query(`SELECT 1 FROM warehouse_item_bins WHERE item_id = $1`, [item])).rowCount).toBe(0);
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'warehouse_item_bin' AND entity_id = $1 ORDER BY id`, [`${item}:${siteId}`]);
    expect(audit.rows.map((r) => r.action)).toEqual(['warehouse_item_bin_save', 'warehouse_item_bin_save', 'warehouse_item_bin_clear']);
  });

  it('a view-only user cannot write a bin; the app role has no direct write on the table', async () => {
    expect((await viewer.api.call('put', `/warehouse/bins/${item}/${siteId}`, { bin_location: 'Z-99', reason: 'No right' })).status).toBe(403);
    const g = await db.query(`SELECT has_table_privilege('pmis_app', 'warehouse_item_bins', 'INSERT') AS i, has_table_privilege('pmis_app', 'warehouse_item_bins', 'UPDATE') AS u, has_table_privilege('pmis_app', 'warehouse_item_bins', 'DELETE') AS d, has_table_privilege('pmis_app', 'warehouse_item_bins', 'SELECT') AS s`);
    expect(g.rows[0]).toEqual({ i: false, u: false, d: false, s: true });
    const rls = await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'warehouse_item_bins'`);
    expect(rls.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });
});

describe('item 10: the top level of a reorder limit', () => {
  it('needs the limit first, cannot be below the reorder level, shows in the list and can be cleared', async () => {
    const put = (max: number | null) => admin.api.call('put', `/warehouse/reorder-max/${item}`, { max_level: max, reason: 'Item 10 test' });
    expect((await put(100)).status).toBe(404);
    await db.query(`INSERT INTO warehouse_reorder_limits (item_id, reorder_level, reorder_qty) VALUES ($1, 10, 20)`, [item]);
    expect((await put(5)).status).toBe(422);
    expect((await put(100)).status).toBe(200);
    const l = await admin.api.call('get', '/warehouse/reorder-limits');
    const row = (l.body as { items: { item_id: string; max_level: number | null }[] }).items.find((r) => r.item_id === item);
    expect(row?.max_level).toBe(100);
    expect((await put(null)).status).toBe(200);
    expect((await db.query(`SELECT max_level FROM warehouse_reorder_limits WHERE item_id = $1`, [item])).rows[0].max_level).toBeNull();
  });
});
