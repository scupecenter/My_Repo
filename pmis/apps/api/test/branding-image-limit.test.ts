import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpsLimitsService } from '../src/ops/ops-limits.service';
import { limit, resetLimits } from '../src/common/ops-limits';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * SET-DEEP-7 (migration 1248): the logo and sign-in background image cap is the operational limit `branding.image_max_kb` (default 256 KiB,
 * range 32 to 2048, group media; the store ceiling stays 2048 KiB). The catalogue row exists, a saved value is honoured by SQL, the cache and
 * the upload door. The suite always puts the setting back to "all defaults" and removes the uploaded background.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const REASON = 'SET-DEEP-7 test';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const bigPng = (kb: number): Buffer => Buffer.concat([PNG, Buffer.alloc(kb * 1024 - PNG.length, 0x42)]);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ops.limits'`);
  await db.query(`DELETE FROM ui_assets WHERE key LIKE 'login_bg_%'`);
  await db.end();
  await app.close();
  resetLimits();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const readOps = () => admin.api.call('get', '/settings/ops-limits');
const putOps = (body: unknown, tag?: string) => admin.api.call('put', '/settings/ops-limits', body, tag === undefined ? {} : { 'If-Match': tag });
const upload = (file: Buffer, tag?: string) => {
  const t = admin.api.call('put', '/settings/login-page/background/3').field('reason', REASON).attach('file', file, { filename: 'bg.png', contentType: 'image/png' });
  return tag === undefined ? t : t.set('If-Match', tag);
};
const slotTag = (res: { body: { bg_slots: { slot: number; version: number }[] } }): string => String(res.body.bg_slots.find((s) => s.slot === 3)!.version);
const reset = async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
  await app.get(OpsLimitsService).refresh();
};

describe('branding.image_max_kb (SET-DEEP-7, migration 1248)', () => {
  it('is in the catalogue with the old number, and SQL agrees', async () => {
    await reset();
    const r = await readOps();
    expect(r.status).toBe(200);
    const item = (r.body.items as { key: string; default: number; value: number; is_default: boolean; min: number; max: number; group: string; unit: string }[]).find((i) => i.key === 'branding.image_max_kb');
    expect(item).toMatchObject({ default: 256, value: 256, is_default: true, min: 32, max: 2048, group: 'media', unit: 'kilobytes' });
    expect((await q<{ v: number }>(db, `SELECT ops_limit('branding.image_max_kb') AS v`))[0]!.v).toBe(256);
    expect(limit('branding.image_max_kb')).toBe(256);
  });

  it('is range-checked like every operational limit', async () => {
    await reset();
    const tag = etag(await readOps());
    expect((await putOps({ values: { 'branding.image_max_kb': 31 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'branding.image_max_kb': 2049 }, reason: REASON }, tag)).status).toBe(422);
  });

  it('the upload door honours a saved cap and the default', async () => {
    await reset();
    // default 256 KiB: a 40 KiB image passes, a 300 KiB image is refused
    expect((await upload(bigPng(300))).status).toBe(422);
    const okDefault = await upload(bigPng(40));
    expect(okDefault.status).toBe(200);
    let tag = slotTag(okDefault);

    const saved = await putOps({ values: { 'branding.image_max_kb': 32 }, reason: REASON }, etag(await readOps()));
    expect(saved.status).toBe(200);
    await app.get(OpsLimitsService).refresh();
    expect(limit('branding.image_max_kb')).toBe(32);
    const over = await upload(bigPng(40));
    expect(over.status).toBe(422);
    expect((over.body.errors as { path: string; message: string }[])[0]).toMatchObject({ path: '/file', message: 'The image must be 32 KiB at most.' });
    const small = await upload(PNG, tag);
    expect(small.status).toBe(200);
    tag = slotTag(small);

    await reset();
    expect(limit('branding.image_max_kb')).toBe(256);
    expect((await upload(bigPng(40), tag)).status).toBe(200);
  });
});
