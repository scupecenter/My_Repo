import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OPS_LIMIT_DEFAULTS, resetLimits } from '../src/common/ops-limits';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/** Migration 2801: export.download_days (days, default 7, 1 to 30) in PUT /settings/ops-limits. Refused values, the edges, and the put-back. Stacked on ops-limits.test.ts. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const REASON = 'Export days negative test';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ops.limits'`);
  await db.end();
  await app.close();
  resetLimits();
});

const read = () => admin.api.call('get', '/settings/ops-limits');
const put = async (value: unknown, reason = REASON) => {
  const cur = await read();
  return admin.api.call('put', '/settings/ops-limits', { values: { 'export.download_days': value }, reason }, { 'If-Match': String(cur.headers.etag) });
};
const stored = async () => (await db.query(`SELECT value FROM settings WHERE key = 'ops.limits'`)).rows[0]?.value as Record<string, unknown> | undefined;

describe('export.download_days (2801)', () => {
  it('is in the catalogue with default 7, from 1 to 30 days, and matches the code default', async () => {
    await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
    expect(OPS_LIMIT_DEFAULTS['export.download_days']).toBe(7);
    const r = await read();
    expect(r.status).toBe(200);
    const item = (r.body.items as { key: string; default: number; min: number; max: number; unit: string; value: number }[]).find((x) => x.key === 'export.download_days');
    expect(item).toMatchObject({ default: 7, min: 1, max: 30, unit: 'days', value: 7 });
  });
  it('refuses 0, 31, a fraction, a text, null and a short reason, and stores nothing', async () => {
    await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
    for (const v of [0, 31, -1, 2.5, '7', null, 365]) expect((await put(v)).status, JSON.stringify(v)).toBe(422);
    expect((await put(10, 'x')).status).toBe(422);
    expect((await stored())?.['export.download_days']).toBeUndefined();
  });
  it('accepts the edges 1 and 30, then goes back to the default', async () => {
    expect((await put(1)).status).toBe(200);
    expect((await stored())?.['export.download_days']).toBe(1);
    expect((await put(30)).status).toBe(200);
    expect((await stored())?.['export.download_days']).toBe(30);
    const back = await put(7);
    expect(back.status).toBe(200);
  });
});
