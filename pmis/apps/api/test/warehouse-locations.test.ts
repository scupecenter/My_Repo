import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migration 3490 (WH-LOC): aisle, rack and bin locations below a store, off by default, building on the bins of 1491.
 * Only the definer functions write; the app role has SELECT on the table and no write grant.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let viewer: Actor;
let item: string;
let siteId: string;
const TAG = `LOC${Date.now().toString(36).toUpperCase()}`;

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
  await db.query(`DELETE FROM warehouse_locations WHERE site_id = $1`, [siteId]).catch(() => undefined);
  await db.query(`DELETE FROM settings WHERE key IN ('warehouse.bins.enabled', 'warehouse.locations.enabled')`).catch(() => undefined);
  await app?.close();
  await db?.end();
});

const setting = async (path: string, enabled: boolean) => {
  const cur = await admin.api.call('get', path);
  return admin.api.call('put', path, { enabled, reason: 'Location test' }, { 'If-Match': `"${(cur.body as { version: number }).version}"` });
};
const R = { reason: 'Location test' };

describe('warehouse locations', () => {
  it('is off by default: the list says so and a write is refused', async () => {
    expect((await admin.api.call('get', '/settings/warehouse-locations')).body).toMatchObject({ enabled: false });
    expect(await admin.api.call('get', `/warehouse/locations?site_id=${siteId}`)).toMatchObject({ status: 200, body: { enabled: false, items: [] } });
    expect((await admin.api.call('post', '/warehouse/locations', { site_id: siteId, kind: 'aisle', code: 'A', ...R })).status).toBe(409);
  });

  it('the setting is System Admin only and needs a reason and the current version', async () => {
    expect((await viewer.api.call('get', '/settings/warehouse-locations')).status).toBe(403);
    expect((await admin.api.call('put', '/settings/warehouse-locations', { enabled: true, reason: 'x' }, { 'If-Match': '"0"' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/warehouse-locations', { enabled: true, ...R }, { 'If-Match': '"99"' })).status).toBe(412);
    expect((await setting('/settings/warehouse-bins', true)).status).toBe(200);
    expect((await setting('/settings/warehouse-locations', true)).status).toBe(200);
  });

  it('builds an aisle, rack and bin tree; the path, the kind order and duplicates are enforced', async () => {
    const mk = (body: Record<string, unknown>) => admin.api.call('post', '/warehouse/locations', { site_id: siteId, ...body, ...R });
    const a = await mk({ kind: 'aisle', code: 'A1' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ path: 'A1', kind: 'aisle' });
    expect((await mk({ kind: 'aisle', code: 'A1' })).status).toBe(409);
    expect((await mk({ kind: 'aisle', code: 'bad code' })).status).toBe(422);
    const aid = (a.body as { id: string }).id;
    expect((await mk({ kind: 'aisle', code: 'X', parent_id: aid })).status).toBe(422);
    const r = await mk({ kind: 'rack', code: 'R2', parent_id: aid });
    expect(r.body).toMatchObject({ path: 'A1/R2' });
    const b = await mk({ kind: 'bin', code: 'B3', parent_id: (r.body as { id: string }).id });
    expect(b.body).toMatchObject({ path: 'A1/R2/B3' });
    const list = await admin.api.call('get', `/warehouse/locations?site_id=${siteId}`);
    expect((list.body as { items: { path: string }[] }).items.map((x) => x.path)).toEqual(['A1', 'A1/R2', 'A1/R2/B3']);
    // a location with inner locations cannot be deleted
    expect((await admin.api.call('delete', `/warehouse/locations/${aid}`, R)).status).toBe(409);
  });

  it('places an item, the bin text follows the location, the pick order follows the path, and a used location cannot be deleted', async () => {
    const list = await admin.api.call('get', `/warehouse/locations?site_id=${siteId}`);
    const bin = (list.body as { items: { id: string; path: string }[] }).items.find((x) => x.path === 'A1/R2/B3')!;
    const put = await admin.api.call('put', `/warehouse/bins/${item}/${siteId}/location`, { location_id: bin.id, ...R });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ location_id: bin.id, bin_location: 'A1/R2/B3' });
    const bl = await admin.api.call('get', `/warehouse/bins?item_id=${item}`);
    expect((bl.body as { items: { location_path: string }[] }).items[0]?.location_path).toBe('A1/R2/B3');
    const po = await admin.api.call('post', '/warehouse/pick-order', { site_id: siteId, item_ids: [item] });
    expect(po.status).toBe(200);
    expect((po.body as { items: { location_path: string }[] }).items[0]?.location_path).toBe('A1/R2/B3');
    expect((await admin.api.call('delete', `/warehouse/locations/${bin.id}`, R)).status).toBe(409);
    expect((await admin.api.call('put', `/warehouse/bins/${item}/${siteId}/location`, { location_id: null, ...R })).status).toBe(200);
    expect((await admin.api.call('delete', `/warehouse/locations/${bin.id}`, R)).status).toBe(200);
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'warehouse_item_bin' AND entity_id = $1 ORDER BY id`, [`${item}:${siteId}`]);
    expect(audit.rows.map((r) => r.action)).toEqual(['warehouse_item_location_set', 'warehouse_item_location_clear']);
  });

  it('a view-only user cannot write; the app role has no direct write on the table', async () => {
    expect((await viewer.api.call('post', '/warehouse/locations', { site_id: siteId, kind: 'aisle', code: 'Z', ...R })).status).toBe(403);
    const g = await db.query(`SELECT has_table_privilege('pmis_app', 'warehouse_locations', 'INSERT') AS i, has_table_privilege('pmis_app', 'warehouse_locations', 'UPDATE') AS u, has_table_privilege('pmis_app', 'warehouse_locations', 'DELETE') AS d, has_table_privilege('pmis_app', 'warehouse_locations', 'SELECT') AS s`);
    expect(g.rows[0]).toEqual({ i: false, u: false, d: false, s: true });
  });
});
