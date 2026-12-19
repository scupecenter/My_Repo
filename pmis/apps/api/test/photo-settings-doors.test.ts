import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * The Settings door of the in-app camera switch (migration 8034): require_in_app_camera (default false) on /settings/documents-qc next to the geofence radius of 7220:
 * default, validation, If-Match, the value reaches the settings row, and the radius still saves. The values are put back.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = 'false' WHERE key = 'qc.require_in_app_camera'`);
  await db.query(`UPDATE settings SET value = '300' WHERE key = 'qc.geofence_radius_m'`);
  await db.end();
  await app.close();
});

const get = () => admin.api.call('get', '/settings/documents-qc');
const put = (body: Record<string, unknown>, version: number) => admin.api.call('put', '/settings/documents-qc', { reason: 'Photo rules test', ...body }, { 'If-Match': `"${version}"` });

describe('in-app camera switch door', () => {
  it('reads the default and saves the switch with the radius, the rows follow', async () => {
    const cur = await get();
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ geofence_radius_m: 300, require_in_app_camera: false });
    const r = await put({ geofence_radius_m: 500, require_in_app_camera: true }, cur.body.version);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ geofence_radius_m: 500, require_in_app_camera: true, version: cur.body.version + 1 });
    const rows = await db.query(`SELECT key, value::text AS v FROM settings WHERE key IN ('qc.geofence_radius_m', 'qc.require_in_app_camera') ORDER BY key`);
    expect(rows.rows).toEqual([{ key: 'qc.geofence_radius_m', v: '500' }, { key: 'qc.require_in_app_camera', v: 'true' }]);
    expect((await put({ geofence_radius_m: 300, require_in_app_camera: false }, r.body.version)).status).toBe(200);
  });
  it('refuses a non-boolean switch and a stale version', async () => {
    const cur = (await get()).body;
    expect((await put({ require_in_app_camera: 'yes' }, cur.version)).status).toBe(422);
    expect((await put({ require_in_app_camera: true }, cur.version - 1)).status).toBe(412);
    expect((await get()).body.require_in_app_camera).toBe(false);
  });
});
