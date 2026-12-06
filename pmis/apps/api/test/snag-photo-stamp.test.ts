import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpegWithExif } from './doc-helpers';
import { G, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';
import { startApp, superDb } from './helpers';

/**
 * MB-02 (migration 2931): a snag photo marked as taken with the in-app camera stores the nine stamp fields (site id, name, address, registered coordinates, device GPS, date and time,
 * engineer, task) in stamp_meta and returns them as stamp; a photo not taken in the app has no stamp.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function setup(coords: boolean): Promise<{ e: Actor; snagId: string }> {
  const e = await actor(app, db, { level: 'entry', regions: [R], grants: [...G('quality', 'view', 'create', 'edit'), ['sites', 'view'], ['sites', 'edit']] });
  await regCell(db, 'quality', R, 'entry', { user: [e.user.id] });
  const site = await makeSite(db, R, { prefix: 'ST' });
  if (coords) await db.query(`UPDATE sites SET latitude = 32.887200, longitude = 13.191300 WHERE id = $1`, [site.id]);
  else await db.query(`UPDATE sites SET latitude = NULL, longitude = NULL WHERE id = $1`, [site.id]);
  const types = await e.api.call('get', '/snag-types');
  const t = (types.body.items as { code: string; id: string }[]).find((x) => x.code === 'QC_GENERAL')!.id;
  const r = await e.api.call('post', `/sites/${site.id}/snags`, { snag_type_id: t, scope: 'CW', title: 'Stamp check', severity: 'MAJOR' });
  expect(r.status).toBe(201);
  return { e, snagId: r.body.id as string };
}

const post = (e: Actor, id: string, inApp: boolean) => {
  let q = e.api.call('post', `/snags/${id}/photos`).attach('file', jpegWithExif(null), { filename: 's.jpg', contentType: 'image/jpeg' });
  if (inApp) q = q.field('in_app_camera', 'true').field('device_lat', '32.8875').field('device_lon', '13.1913');
  return q;
};

describe('MB-02: photo stamp metadata', () => {
  it('stores the nine stamp fields of an in-app photo and returns them; a web photo has none', async () => {
    const { e, snagId } = await setup(true);
    expect((await post(e, snagId, true)).status).toBe(201);
    expect((await post(e, snagId, false)).status).toBe(201);
    const ps = (await e.api.call('get', `/snags/${snagId}`)).body.photos as { in_app_camera: boolean; stamp: Record<string, unknown> | null }[];
    const app_ = ps.find((p) => p.in_app_camera)!;
    expect(Object.keys(app_.stamp!).sort()).toEqual(['captured_at', 'device_lat', 'device_lon', 'engineer', 'site_address', 'site_id', 'site_lat', 'site_lon', 'site_name', 'task']);
    expect(app_.stamp).toMatchObject({ device_lat: 32.8875, device_lon: 13.1913, engineer: { id: e.user.id } });
    expect(Number(app_.stamp!.site_lat)).toBeCloseTo(32.8872, 4);
    expect(typeof app_.stamp!.site_id).toBe('string');
    expect(typeof app_.stamp!.task).toBe('string');
    expect(ps.find((p) => !p.in_app_camera)!.stamp).toBeNull();
  });
});
