import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpegWithExif } from './doc-helpers';
import { G, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';
import { startApp, superDb } from './helpers';

/**
 * MB-03 (migration 2929): a snag photo with a device point farther than the radius (setting qc.photo_geofence_m, default 300 m) from the site is accepted and flagged
 * outside_geofence for the reviewer; inside is not flagged; no device point reads no_gps; a site without coordinates stays not_checked; the radius is read from the setting.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '300' WHERE key = 'qc.photo_geofence_m'`);
  await db.end();
  await app.close();
});

async function setup(coords: boolean): Promise<{ e: Actor; snagId: string }> {
  const e = await actor(app, db, { level: 'entry', regions: [R], grants: [...G('quality', 'view', 'create', 'edit'), ['sites', 'view'], ['sites', 'edit']] });
  await regCell(db, 'quality', R, 'entry', { user: [e.user.id] });
  const site = await makeSite(db, R, { prefix: 'GF' });
  if (coords) await db.query(`UPDATE sites SET latitude = 32.887200, longitude = 13.191300 WHERE id = $1`, [site.id]);
  else await db.query(`UPDATE sites SET latitude = NULL, longitude = NULL WHERE id = $1`, [site.id]);
  const types = await e.api.call('get', '/snag-types');
  const t = (types.body.items as { code: string; id: string }[]).find((x) => x.code === 'QC_GENERAL')!.id;
  const r = await e.api.call('post', `/sites/${site.id}/snags`, { snag_type_id: t, scope: 'CW', title: 'Geofence check', severity: 'MAJOR' });
  expect(r.status).toBe(201);
  return { e, snagId: r.body.id as string };
}
const upload = (e: Actor, id: string, lat?: number, lon?: number) => {
  let q = e.api.call('post', `/snags/${id}/photos`).attach('file', jpegWithExif(null), { filename: 'g.jpg', contentType: 'image/jpeg' });
  if (lat !== undefined && lon !== undefined) q = q.field('device_lat', String(lat)).field('device_lon', String(lon));
  return q;
};
const photosOf = async (e: Actor, id: string) => (await e.api.call('get', `/snags/${id}`)).body.photos as { outside_geofence: boolean; geofence_ok: boolean | null; distance_m: string | number | null }[];

describe('MB-03: snag photo geofence', () => {
  it('flags a photo farther than 300 m, keeps one inside unflagged, and still accepts both', async () => {
    const { e, snagId } = await setup(true);
    const near = await upload(e, snagId, 32.8875, 13.1913); // about 33 m north
    expect(near.status).toBe(201);
    const far = await upload(e, snagId, 32.8972, 13.1913); // about 1.1 km north
    expect(far.status).toBe(201);
    const ps = await photosOf(e, snagId);
    expect(ps.map((p) => p.outside_geofence)).toEqual([false, true]);
    expect(ps.map((p) => p.geofence_ok)).toEqual([true, false]);
    expect(Number(ps[0]!.distance_m)).toBeLessThan(100);
    expect(Number(ps[1]!.distance_m)).toBeGreaterThan(900);
  });
  it('no device point reads no_gps and is not flagged; a site without coordinates is not checked', async () => {
    const a = await setup(true);
    expect((await upload(a.e, a.snagId)).status).toBe(201);
    expect((await photosOf(a.e, a.snagId))[0]).toMatchObject({ outside_geofence: false, geofence_ok: null });
    const b = await setup(false);
    expect((await upload(b.e, b.snagId, 10, 10)).status).toBe(201);
    expect((await photosOf(b.e, b.snagId))[0]).toMatchObject({ outside_geofence: false, geofence_ok: null });
    const r = await db.query(`SELECT geofence_result::text AS g FROM snag_photos WHERE snag_id = $1`, [a.snagId]);
    expect(r.rows[0].g).toBe('no_gps');
  });
  it('reads the radius from the setting; a wrong value falls back to 300 m', async () => {
    const { e, snagId } = await setup(true);
    await db.query(`UPDATE settings SET value = '2000' WHERE key = 'qc.photo_geofence_m'`);
    expect((await upload(e, snagId, 32.8972, 13.1913)).status).toBe(201);
    await db.query(`UPDATE settings SET value = '"abc"' WHERE key = 'qc.photo_geofence_m'`);
    expect((await upload(e, snagId, 32.8972, 13.1913)).status).toBe(201);
    await db.query(`UPDATE settings SET value = '300' WHERE key = 'qc.photo_geofence_m'`);
    const r = await db.query(`SELECT geofence_result::text AS g, geofence_radius_m AS m FROM snag_photos WHERE snag_id = $1 ORDER BY uploaded_at, id`, [snagId]);
    expect(r.rows).toEqual([{ g: 'inside', m: 2000 }, { g: 'outside', m: 300 }]);
  });
});
