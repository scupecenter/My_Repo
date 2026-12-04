import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpegWithExif } from './doc-helpers';
import { Api, adminApi, startApp, superDb } from './helpers';
import { G, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/** MB-03: a snag photo far from the registered site point is accepted and flagged; the radius is a setting (default 300 m). */
let app: NestExpressApplication;
let db: PgClient;
let admin: Api;
const R = 7;
let e: Actor;
let i: Actor;
let siteId = '';
let typeId = '';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = (await adminApi(app, db)).api;
  e = await actor(app, db, { level: 'entry', regions: [R], grants: [...G('quality', 'view', 'create', 'edit'), ['sites', 'view'], ['sites', 'edit'], ['sites.documents', 'download_documents']] });
  i = await actor(app, db, { level: 'entry', regions: [R], grants: G('quality', 'view', 'create') });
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

describe('MB-03 geofence flag', () => {
  it('a photo near the site is inside, a far one is accepted and flagged outside, a photo without a point has no flag', async () => {
    const id = await newSnag();
    const near = await upload(id, at(0.0005));
    expect(near.status, JSON.stringify(near.body)).toBe(201);
    expect(near.body.geofence_ok).toBe(true);
    expect(near.body.distance_m).toBeGreaterThan(40);
    expect(near.body.distance_m).toBeLessThan(70);
    expect(near.body.geofence_radius_m).toBe(300);
    const far = await upload(id, at(0.01));
    expect(far.status).toBe(201);
    expect(far.body.geofence_ok).toBe(false);
    expect(far.body.distance_m).toBeGreaterThan(1000);
    const none = await upload(id, {});
    expect(none.status).toBe(201);
    expect(none.body.geofence_ok).toBeNull();
    expect(none.body.distance_m).toBeNull();
    const row = (await db.query(`SELECT geofence_result::text AS r FROM snag_photos WHERE id = $1`, [none.body.id])).rows[0];
    expect(row.r).toBe('no_gps');
  });
  it('the radius is a setting: 50 to 5000 m, audited, and used at the next upload', async () => {
    const cur = await admin.call('get', '/settings/documents-qc');
    expect(cur.body.geofence_radius_m).toBe(300);
    const bad = await admin.call('put', '/settings/documents-qc', { reason: 'mb03 test', geofence_radius_m: 10 }, { 'If-Match': String(cur.headers.etag) });
    expect(bad.status).toBe(422);
    const ok = await admin.call('put', '/settings/documents-qc', { reason: 'mb03 test', geofence_radius_m: 50 }, { 'If-Match': String(cur.headers.etag) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.geofence_radius_m).toBe(50);
    try {
      const p = await upload(await newSnag(), at(0.001));
      expect(p.body).toMatchObject({ geofence_ok: false, geofence_radius_m: 50 });
    } finally {
      const c2 = await admin.call('get', '/settings/documents-qc');
      await admin.call('put', '/settings/documents-qc', { reason: 'mb03 test', geofence_radius_m: 300 }, { 'If-Match': String(c2.headers.etag) });
    }
  });
});
