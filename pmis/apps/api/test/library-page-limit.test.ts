import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpsLimitsService } from '../src/ops/ops-limits.service';
import { applyLimits, limit, resetLimits } from '../src/common/ops-limits';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * SET-DEEP-9 (migration 1246): the Library archive list page cap is the operational limit `library.page_max` (default 200, range 10 to 1000,
 * group media). The catalogue row exists, a saved value is honoured by SQL and the cache, and the list route refuses a page size above the cap.
 * The suite always puts the setting back to "all defaults".
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const REASON = 'SET-DEEP-9 test';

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

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const readOps = () => admin.api.call('get', '/settings/ops-limits');
const putOps = (body: unknown, tag?: string) => admin.api.call('put', '/settings/ops-limits', body, tag === undefined ? {} : { 'If-Match': tag });
const page = (n: number) => admin.api.call('get', `/document-library?limit=${n}`);
const reset = async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
  await app.get(OpsLimitsService).refresh();
};

describe('library.page_max (SET-DEEP-9, migration 1246)', () => {
  it('is in the catalogue with the old number, and the SQL side agrees', async () => {
    await reset();
    const r = await readOps();
    expect(r.status).toBe(200);
    const item = (r.body.items as { key: string; default: number; value: number; is_default: boolean; min: number; max: number; group: string }[]).find((i) => i.key === 'library.page_max');
    expect(item).toMatchObject({ default: 200, value: 200, is_default: true, min: 10, max: 1000, group: 'media' });
    expect((await q<{ v: number }>(db, `SELECT ops_limit('library.page_max') AS v`))[0]!.v).toBe(200);
    expect(limit('library.page_max')).toBe(200);
  });

  it('is range-checked like every operational limit', async () => {
    await reset();
    const tag = etag(await readOps());
    expect((await putOps({ values: { 'library.page_max': 9 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'library.page_max': 1001 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'library.page_max': 20.5 }, reason: REASON }, tag)).status).toBe(422);
  });

  it('a saved value reaches SQL and the cache, and the list route refuses a page above the cap', async () => {
    await reset();
    expect((await page(200)).status).toBe(200);
    const tooBig = await page(201);
    expect(tooBig.status).toBe(422);
    expect((tooBig.body.errors as { path: string }[])[0]!.path).toBe('/limit');

    const saved = await putOps({ values: { 'library.page_max': 20 }, reason: REASON }, etag(await readOps()));
    expect(saved.status).toBe(200);
    expect((await q<{ v: number }>(db, `SELECT ops_limit('library.page_max') AS v`))[0]!.v).toBe(20);
    await app.get(OpsLimitsService).refresh();
    expect(limit('library.page_max')).toBe(20);
    expect((await page(20)).status).toBe(200);
    const over = await page(21);
    expect(over.status).toBe(422);
    expect((over.body.errors as { message: string }[])[0]!.message).toBe('limit is an integer from 1 to 20.');
  });

  it('the in-process cache alone also narrows the cap (applyLimits path)', async () => {
    await reset();
    applyLimits({ 'library.page_max': 12 }, ['library.page_max']);
    try {
      expect((await page(12)).status).toBe(200);
      expect((await page(13)).status).toBe(422);
    } finally {
      resetLimits();
    }
    expect(limit('library.page_max')).toBe(200);
  });
});
