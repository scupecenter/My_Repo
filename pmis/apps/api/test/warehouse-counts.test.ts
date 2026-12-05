import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migration 3520 (WH-CNT): cycle counting of the central stock, off by default. A closed sheet makes one draft adjustment; the freeze stops documents on counted items.
 * Only the definer functions write; the app role has SELECT on the tables and no write grant.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let viewer: Actor;
let item: string;
let sheetId = '';
const TAG = `CNT${Date.now().toString(36).toUpperCase()}`;
const R = { reason: 'Count test' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  viewer = await actor(app, db, { level: 'view', regions: [7], grants: [['warehouse', 'view']] });
  item = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, 'WL', $1) RETURNING id`, [`${TAG}-1`])).rows[0].id as string;
});
afterAll(async () => {
  await db.query(`DELETE FROM warehouse_count_sheets WHERE id = $1`, [sheetId]).catch(() => undefined);
  await db.query(`DELETE FROM settings WHERE key = 'warehouse.counts.enabled'`).catch(() => undefined);
  await app?.close();
  await db?.end();
});

const put = async (body: Record<string, unknown>) => {
  const cur = await admin.api.call('get', '/settings/warehouse-counts');
  return admin.api.call('put', '/settings/warehouse-counts', { ...body, ...R }, { 'If-Match': `"${(cur.body as { version: number }).version}"` });
};

describe('cycle counting', () => {
  it('is off by default: the list is empty and opening a sheet is refused', async () => {
    expect((await admin.api.call('get', '/settings/warehouse-counts')).body).toMatchObject({ enabled: false, freeze: false, require_reason: false });
    expect((await admin.api.call('get', '/warehouse/counts')).body).toMatchObject({ items: [] });
    expect((await admin.api.call('post', '/warehouse/counts', { item_ids: [item], ...R })).status).toBe(409);
  });

  it('the setting is System Admin only and needs a reason and the current version', async () => {
    expect((await viewer.api.call('get', '/settings/warehouse-counts')).status).toBe(403);
    expect((await admin.api.call('put', '/settings/warehouse-counts', { enabled: true, reason: 'x' }, { 'If-Match': '"0"' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/warehouse-counts', { enabled: true, ...R }, { 'If-Match': '"99"' })).status).toBe(412);
    expect((await put({ enabled: true, freeze: true })).body).toMatchObject({ enabled: true, freeze: true });
  });

  it('opens a sheet with a snapshot, freezes the item, takes counts and closes into one draft adjustment', async () => {
    const o = await admin.api.call('post', '/warehouse/counts', { item_ids: [item], ...R });
    expect(o.status).toBe(201);
    sheetId = (o.body as { id: string }).id;
    expect(o.body).toMatchObject({ status: 'open', freeze: true, lines: [{ item_id: item, snapshot_qty: 0 }] });
    // frozen: a receipt for the counted item is refused
    const rec = await admin.api.call('post', '/warehouse/movements', { record_type: 'pl', lines: [{ item_id: item, qty: 5 }] });
    expect(rec.status).toBe(409);
    expect((await admin.api.call('put', `/warehouse/counts/${sheetId}/lines`, { lines: [{ item_id: item, counted_qty: 'x' }], ...R })).status).toBe(422);
    const e = await admin.api.call('put', `/warehouse/counts/${sheetId}/lines`, { lines: [{ item_id: item, counted_qty: 4, reason_code: 'found' }], ...R });
    expect(e.status).toBe(200);
    expect((e.body as { lines: { variance: number }[] }).lines[0]?.variance).toBe(4);
    const c = await admin.api.call('post', `/warehouse/counts/${sheetId}/close`, R);
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'closed' });
    expect((c.body as { adjustment_record_id: string | null }).adjustment_record_id).toBeTruthy();
    const mv = await db.query(`SELECT m.kind, m.status, l.qty FROM wh_movements m JOIN wh_movement_lines l ON l.movement_id = m.id WHERE m.id = (SELECT adjustment_movement_id FROM warehouse_count_sheets WHERE id = $1)`, [sheetId]);
    expect(mv.rows).toEqual([{ kind: 'adjustment', status: 'pending', qty: '4.000' }]);
    expect((await admin.api.call('post', `/warehouse/counts/${sheetId}/close`, R)).status).toBe(409);
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'warehouse_count' AND entity_id = $1 ORDER BY id`, [sheetId]);
    expect(audit.rows.map((r) => r.action)).toEqual(['warehouse_count_open', 'warehouse_count_enter', 'warehouse_count_close']);
  });

  it('a view-only user cannot write; the app role has no direct write on the tables', async () => {
    expect((await viewer.api.call('post', '/warehouse/counts', { item_ids: [item], ...R })).status).toBe(403);
    const g = await db.query(`SELECT has_table_privilege('pmis_app', 'warehouse_count_sheets', 'INSERT') AS i, has_table_privilege('pmis_app', 'warehouse_count_lines', 'UPDATE') AS u, has_table_privilege('pmis_app', 'warehouse_count_sheets', 'SELECT') AS s`);
    expect(g.rows[0]).toEqual({ i: false, u: false, s: true });
  });
});
