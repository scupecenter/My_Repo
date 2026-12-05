import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpegWithExif } from './doc-helpers';
import { Api, adminApi, startApp, superDb } from './helpers';
import { G, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/** MB-03: the snag photo read carries outside_geofence for the reviewer (true only when geofence_ok is false). */
let app: NestExpressApplication;
let db: PgClient;
let admin: Api;
const R = 7;
let e: Actor;

let siteId = '';
let typeId = '';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = (await adminApi(app, db)).api;
  e = await actor(app, db, { level: 'entry', regions: [R], grants: [...G('quality', 'view', 'create', 'edit'), ['sites', 'view'], ['sites', 'edit'], ['sites.documents', 'download_documents']] });
  await actor(app, db, { level: 'entry', regions: [R], grants: G('quality', 'view', 'create') });
  const a = await actor(app, db, { level: 'approve', regions: [R], grants: G('quality', 'view', 'approve') });
  await regCell(db, 'quality', R, 'entry', { user: [e.user.id] });
  await regCell(db, 'quality', R, 'approve', { user: [a.user.id] });
  typeId = (await admin.call('get', '/snag-types')).body.items.find((t: { code: string }) => t.code === 'QC_GENERAL').id as string;
  siteId = (await makeSite(db, R, { prefix: 'GF' })).id;
  await db.query(`UPDATE sites SET latitude = 32.887200, longitude = 13.191300 WHERE id = $1`, [siteId]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function newSnag(): Promise<string> {
  const r = await e.api.call('post', `/sites/${siteId}/snags`, { snag_type_id: typeId, scope: 'CW', title: 'Geofence test', severity: 'minor' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
}
const upload = (id: string, fields: Record<string, string>) => {
  let req = e.api.call('post', `/snags/${id}/photos`);
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  return req.attach('file', jpegWithExif(null), { filename: 'fix.jpg', contentType: 'image/jpeg' });
};
// 0.001 degree of latitude is about 111 m
const at = (dLat: number) => ({ in_app_camera: 'true', device_lat: String(32.8872 + dLat), device_lon: '13.1913' });

describe('MB-03 outside_geofence flag', () => {
  it('a far photo reads outside_geofence true, a near one and one without a point read false', async () => {
    const id = await newSnag();
    expect((await upload(id, at(0.0005))).status).toBe(201);
    expect((await upload(id, at(0.01))).status).toBe(201);
    expect((await upload(id, {})).status).toBe(201);
    const ps = (await e.api.call('get', `/snags/${id}`)).body.photos as { outside_geofence: boolean; geofence_ok: boolean | null }[];
    expect(ps.map((p) => p.geofence_ok)).toEqual([true, false, null]);
    expect(ps.map((p) => p.outside_geofence)).toEqual([false, true, false]);
  });
});
