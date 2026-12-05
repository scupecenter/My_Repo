import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpegWithExif } from './doc-helpers';
import { Api, adminApi, startApp, superDb } from './helpers';
import { G, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/** MB-04: with the switch qc.require_in_app_camera on, a snag photo not marked as taken with the in-app camera is refused; off (default) it is accepted. */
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
  await db.query(`UPDATE settings SET value = 'false' WHERE key = 'qc.require_in_app_camera'`);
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

const setSwitch = (on: boolean) => db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('qc.require_in_app_camera', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [on ? 'true' : 'false']);

describe('MB-04 in-app camera switch', () => {
  it('off by default: a photo from the web is accepted', async () => {
    await setSwitch(false);
    expect((await upload(await newSnag(), {})).status).toBe(201);
  });
  it('on: a photo not marked as in-app is refused, one marked in-app is accepted, and off again accepts both', async () => {
    await setSwitch(true);
    const id = await newSnag();
    const web = await upload(id, {});
    expect(web.status).toBe(422);
    expect(web.body.reason).toBe('in_app_camera_required');
    expect((await upload(id, { in_app_camera: 'true' })).status).toBe(201);
    await setSwitch(false);
    expect((await upload(id, {})).status).toBe(201);
  });
});
