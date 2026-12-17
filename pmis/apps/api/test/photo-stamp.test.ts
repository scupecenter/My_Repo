import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { burnStamp, parseStamp, stampLines } from '../src/common/photo-stamp';
import { loadSharp } from '../src/common/thumbs';
import { Api, adminApi, startApp, superDb } from './helpers';
import { G, regCell } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/** MB-02: the stamp of the in-app camera is checked, stored with the photo and drawn on the bottom of the image. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Api;
const R = 7;
let e: Actor;
let siteId = '';
let typeId = '';
const STAMP = { site_id: 'ST-001', site_name: 'Test site', address: '1 Test Road', site_lat: 32.8872, site_lon: 13.1913, device_lat: 32.8873, device_lon: 13.1914, captured_at: '2026-12-04T10:00:00Z', engineer: 'Engineer One', task: 'Fix cabinet' };

async function plainJpeg(): Promise<Buffer> {
  const sharp = await loadSharp();
  if (!sharp) throw new Error('sharp is not available');
  return sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 200, g: 200, b: 200 } } }).jpeg().toBuffer();
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = (await adminApi(app, db)).api;
  e = await actor(app, db, { level: 'entry', regions: [R], grants: [...G('quality', 'view', 'create', 'edit'), ['sites', 'view'], ['sites', 'edit'], ['sites.documents', 'view'], ['sites.documents', 'download_documents']] });
  const a = await actor(app, db, { level: 'approve', regions: [R], grants: G('quality', 'view', 'approve') });
  await regCell(db, 'quality', R, 'entry', { user: [e.user.id] });
  await regCell(db, 'quality', R, 'approve', { user: [a.user.id] });
  typeId = (await admin.call('get', '/snag-types')).body.items.find((t: { code: string }) => t.code === 'QC_GENERAL').id as string;
  siteId = (await makeSite(db, R, { prefix: 'ST' })).id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('MB-02 stamp module', () => {
  it('checks the JSON and lists the lines in a fixed order', () => {
    expect(parseStamp(undefined).stamp).toBeNull();
    expect(parseStamp('{bad').errors.length).toBe(1);
    expect(parseStamp(JSON.stringify({ site_lat: 300 })).errors.length).toBe(1);
    expect(parseStamp(JSON.stringify({ other: 1 })).errors.length).toBeGreaterThan(0);
    const p = parseStamp(JSON.stringify(STAMP));
    expect(p.errors).toEqual([]);
    const lines = stampLines(p.stamp!);
    expect(lines[0]).toBe('ST-001  Test site');
    expect(lines.length).toBe(6);
  });
  it('draws on the bottom band only and keeps the size of the picture', async () => {
    const src = await plainJpeg();
    const out = await burnStamp(src, 'image/jpeg', parseStamp(JSON.stringify(STAMP)).stamp!);
    expect(out).not.toBeNull();
    const sharp = (await loadSharp())!;
    const a = await sharp(src).raw().toBuffer({ resolveWithObject: true });
    const b = await sharp(out!).raw().toBuffer({ resolveWithObject: true });
    expect(b.info.width).toBe(a.info.width);
    expect(b.info.height).toBe(a.info.height);
    const row = (img: { data: Buffer; info: { width: number; channels: number } }, y: number) => img.data.subarray(y * img.info.width * img.info.channels, (y + 1) * img.info.width * img.info.channels);
    expect(Buffer.compare(row(a, 5), row(b, 5))).toBe(0);
    expect(Buffer.compare(row(a, 590), row(b, 590))).not.toBe(0);
  });
});

describe('MB-02 snag photo upload', () => {
  const newSnag = async (): Promise<string> => {
    const r = await e.api.call('post', `/sites/${siteId}/snags`, { snag_type_id: typeId, scope: 'CW', title: 'Stamp test', severity: 'minor' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  it('stores the stamp, burns it in and hashes the burned bytes; a bad stamp is a 422', async () => {
    const id = await newSnag();
    const src = await plainJpeg();
    const ok = await e.api.call('post', `/snags/${id}/photos`).field('in_app_camera', 'true').field('stamp', JSON.stringify(STAMP)).attach('file', src, { filename: 'a.jpg', contentType: 'image/jpeg' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const site = (await db.query(`SELECT site_code, name, address, latitude::float8 AS lat, longitude::float8 AS lon FROM sites WHERE id = $1`, [siteId])).rows[0];
    const who = (await db.query(`SELECT display_name FROM users WHERE id = $1`, [e.user.id])).rows[0].display_name as string;
    // the site fields and the engineer are the database's, not what the client sent (a device cannot forge them)
    expect(ok.body.stamp.site_id).toBe(site.site_code);
    expect(ok.body.stamp.site_id).not.toBe(STAMP.site_id);
    expect(ok.body.stamp.burned_in).toBe(true);
    const row = (await db.query(`SELECT size_bytes, stamp_meta FROM snag_photos WHERE id = $1`, [ok.body.id])).rows[0];
    expect(row.stamp_meta.engineer).toBe(who);
    expect(row.stamp_meta.engineer).not.toBe('Engineer One');
    expect(row.stamp_meta.site_id).toBe(site.site_code);
    expect(row.stamp_meta.site_name).toBe(site.name);
    if (site.address) expect(row.stamp_meta.address).toBe(site.address);
    if (site.lat !== null) expect(row.stamp_meta.site_lat).toBe(site.lat);
    if (site.lon !== null) expect(row.stamp_meta.site_lon).toBe(site.lon);
    // the device fields stay as sent
    expect(row.stamp_meta.device_lat).toBe(STAMP.device_lat);
    expect(row.stamp_meta.captured_at).toBe(STAMP.captured_at);
    expect(Number(row.size_bytes)).not.toBe(src.length);
    const bad = await e.api.call('post', `/snags/${id}/photos`).field('stamp', '{"site_lat": 999}').attach('file', src, { filename: 'b.jpg', contentType: 'image/jpeg' });
    expect(bad.status).toBe(422);
    const none = await e.api.call('post', `/snags/${id}/photos`).attach('file', src, { filename: 'c.jpg', contentType: 'image/jpeg' });
    expect(none.status).toBe(201);
    expect(none.body.stamp).toBeNull();
  });
});

describe('MB-04 camera signature', () => {
  it('web upload is allowed by default; once switched off a fix photo needs the in-app flag and the stamp', async () => {
    const r = await e.api.call('post', `/sites/${siteId}/snags`, { snag_type_id: typeId, scope: 'CW', title: 'Signature test', severity: 'minor' });
    const id = r.body.id as string;
    const src = await plainJpeg();
    const send = (fields: Record<string, string>) => {
      let q = e.api.call('post', `/snags/${id}/photos`);
      for (const [k, v] of Object.entries(fields)) q = q.field(k, v);
      return q.attach('file', src, { filename: 'a.jpg', contentType: 'image/jpeg' });
    };
    expect((await send({})).status).toBe(201);
    const cur = await admin.call('get', '/settings/documents-qc');
    expect(cur.body.web_upload_allowed).toBe(true);
    const put = await admin.call('put', '/settings/documents-qc', { reason: 'app is live', web_upload_allowed: false }).set('If-Match', `"${cur.body.version}"`);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body.web_upload_allowed).toBe(false);
    const web = await send({});
    expect(web.status).toBe(422);
    expect(JSON.stringify(web.body)).toContain('camera_signature_required');
    expect((await send({ in_app_camera: 'true' })).status).toBe(422);
    expect((await send({ stamp: JSON.stringify(STAMP) })).status).toBe(422);
    expect((await send({ in_app_camera: 'true', stamp: JSON.stringify(STAMP) })).status).toBe(201);
    const back = await admin.call('put', '/settings/documents-qc', { reason: 'back to web', web_upload_allowed: true }).set('If-Match', `"${put.body.version}"`);
    expect(back.status).toBe(200);
    expect((await send({})).status).toBe(201);
  });
});
