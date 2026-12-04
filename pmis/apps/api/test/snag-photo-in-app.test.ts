import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jpegWithExif } from './doc-helpers';
import { G, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';
import { startApp, superDb } from './helpers';

/**
 * MB-04 (migration 2930): with the setting qc.require_in_app_camera on, a snag photo without the in-app camera mark is refused (422 in_app_camera_required); one with the mark is accepted;
 * with the setting off (the default) the web upload is allowed.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = 'false' WHERE key = 'qc.require_in_app_camera'`);
  await db.end();
  await app.close();
});

async function setup(coords: boolean): Promise<{ e: Actor; snagId: string }> {
  const e = await actor(app, db, { level: 'entry', regions: [R], grants: [...G('quality', 'view', 'create', 'edit'), ['sites', 'view'], ['sites', 'edit']] });
  await regCell(db, 'quality', R, 'entry', { user: [e.user.id] });
  const site = await makeSite(db, R, { prefix: 'IA' });
  if (coords) await db.query(`UPDATE sites SET latitude = 32.887200, longitude = 13.191300 WHERE id = $1`, [site.id]);
  else await db.query(`UPDATE sites SET latitude = NULL, longitude = NULL WHERE id = $1`, [site.id]);
  const types = await e.api.call('get', '/snag-types');
  const t = (types.body.items as { code: string; id: string }[]).find((x) => x.code === 'QC_GENERAL')!.id;
  const r = await e.api.call('post', `/sites/${site.id}/snags`, { snag_type_id: t, scope: 'CW', title: 'In-app check', severity: 'MAJOR' });
  expect(r.status).toBe(201);
  return { e, snagId: r.body.id as string };
}
const upload = (e: Actor, id: string) => e.api.call('post', `/snags/${id}/photos`).attach('file', jpegWithExif(null), { filename: 'g.jpg', contentType: 'image/jpeg' });

describe('MB-04: in-app camera required for snag photos', () => {
  it('is off by default and allows the web upload', async () => {
    const r = await db.query(`SELECT value::text AS v FROM settings WHERE key = 'qc.require_in_app_camera'`);
    expect(r.rows[0].v).toBe('false');
    const { e, snagId } = await setup(true);
    expect((await upload(e, snagId)).status).toBe(201);
  });
  it('when on, refuses a photo without the in-app mark and accepts one with it', async () => {
    const { e, snagId } = await setup(true);
    await db.query(`UPDATE settings SET value = 'true' WHERE key = 'qc.require_in_app_camera'`);
    const no = await upload(e, snagId);
    expect(no.status).toBe(422);
    expect(JSON.stringify(no.body)).toContain('in_app_camera_required');
    const yes = await e.api.call('post', `/snags/${snagId}/photos`).attach('file', jpegWithExif(null), { filename: 'g.jpg', contentType: 'image/jpeg' }).field('in_app_camera', 'true');
    expect(yes.status).toBe(201);
    await db.query(`UPDATE settings SET value = 'false' WHERE key = 'qc.require_in_app_camera'`);
    const n = await db.query(`SELECT count(*)::int AS n FROM snag_photos WHERE snag_id = $1`, [snagId]);
    expect(n.rows[0].n).toBe(1);
  });
});
