import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * The Settings door of the two photo rules (migration 2933): photo_geofence_m (50 to 100000, default 300) and require_in_app_camera (default false) on
 * /settings/documents-qc: defaults, validation, If-Match, and the values reach the settings rows. The values are put back.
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
  await db.query(`UPDATE settings SET value = '300' WHERE key = 'qc.photo_geofence_m'`);
  await db.query(`UPDATE settings SET value = 'false' WHERE key = 'qc.require_in_app_camera'`);
  await db.end();
  await app.close();
});

const get = () => admin.api.call('get', '/settings/documents-qc');
const put = (body: Record<string, unknown>, version: number) => admin.api.call('put', '/settings/documents-qc', { reason: 'Photo rules test', ...body }, { 'If-Match': `"${version}"` });

describe('photo rules settings door', () => {
  it('reads the defaults and saves both keys with the version, the rows follow', async () => {
    const cur = await get();
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ photo_geofence_m: 300, require_in_app_camera: false });
    const r = await put({ photo_geofence_m: 500, require_in_app_camera: true }, cur.body.version);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ photo_geofence_m: 500, require_in_app_camera: true, version: cur.body.version + 1 });
    const rows = await db.query(`SELECT key, value::text AS v FROM settings WHERE key IN ('qc.photo_geofence_m', 'qc.require_in_app_camera') ORDER BY key`);
    expect(rows.rows).toEqual([{ key: 'qc.photo_geofence_m', v: '500' }, { key: 'qc.require_in_app_camera', v: 'true' }]);
    expect((await put({ photo_geofence_m: 300, require_in_app_camera: false }, r.body.version)).status).toBe(200);
  });
  it('refuses a radius out of range, a non-boolean switch, and a stale version', async () => {
    const cur = (await get()).body;
    for (const bad of [{ photo_geofence_m: 49 }, { photo_geofence_m: 100001 }, { photo_geofence_m: 120.5 }, { photo_geofence_m: '300' }, { require_in_app_camera: 'yes' }]) {
      expect((await put(bad, cur.version)).status).toBe(422);
    }
    expect((await put({ photo_geofence_m: 400 }, cur.version - 1)).status).toBe(412);
    expect((await get()).body.photo_geofence_m).toBe(300);
  });
});
