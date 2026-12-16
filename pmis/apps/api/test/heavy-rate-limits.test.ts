import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter';
import { applyLimits, resetLimits } from '../src/common/ops-limits';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * S-3 (migration 0913): the heavy routes are limited per person per minute (ops.limits rate.export_per_minute, rate.import_per_minute,
 * rate.search_per_minute). The limit is set to 1: the first call is let through (whatever it answers), the second in the same minute is refused with
 * 429 rate_limited, a Retry-After header and a warn row in system_log; a limit of 0 means no limit. The nginx zones are checked by
 * tools/install/test-nginx-ratelimits.sh.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  resetLimits();
  await db.end();
  await app.close();
});
beforeEach(() => {
  (app.get(RateLimiter) as unknown as { hits: Map<string, number[]> }).hits.clear();
});

const logged = async (message: string): Promise<number> => {
  const r = await db.query(`SELECT 1 FROM system_log WHERE message = $1 AND user_id = $2`, [message, admin.user.id]);
  return r.rowCount ?? 0;
};
const upload = () => {
  const r = admin.api.raw('post', '/master-import/runs');
  if (admin.api.csrf) r.set('X-CSRF-Token', admin.api.csrf);
  return r.attach('file', Buffer.from('not a workbook'), { filename: 'x.xlsx', contentType: 'application/octet-stream' });
};

describe('S-3 heavy routes are rate limited', () => {
  it('search: the second search in a minute is 429 and logged; 0 = no limit', async () => {
    try {
      applyLimits({ 'rate.search_per_minute': 1 }, ['rate.search_per_minute']);
      const first = await admin.api.call('get', '/search?q=abc');
      expect(first.status, JSON.stringify(first.body)).not.toBe(429);
      const refused = await admin.api.call('get', '/search?q=abc');
      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ code: 'rate_limited' });
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect(await logged('search_rate_limited')).toBeGreaterThan(0);
      applyLimits({ 'rate.search_per_minute': 0 }, ['rate.search_per_minute']);
      expect((await admin.api.call('get', '/search?q=abc')).status).not.toBe(429);
    } finally { resetLimits(); }
  });
  it('Site ID lookup shares the search limit', async () => {
    try {
      applyLimits({ 'rate.search_per_minute': 1 }, ['rate.search_per_minute']);
      await admin.api.call('post', '/search/site-ids', { ids: ['X1'] });
      const refused = await admin.api.call('post', '/search/site-ids', { ids: ['X1'] });
      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ code: 'rate_limited' });
    } finally { resetLimits(); }
  });
  it('export: the second Master export start in a minute is 429 and logged', async () => {
    try {
      applyLimits({ 'rate.export_per_minute': 1 }, ['rate.export_per_minute']);
      const first = await admin.api.call('post', '/exports/master', {});
      expect(first.status, JSON.stringify(first.body)).not.toBe(429);
      const refused = await admin.api.call('post', '/exports/master', {});
      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ code: 'rate_limited' });
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect(await logged('export_rate_limited')).toBeGreaterThan(0);
    } finally { resetLimits(); }
  });
  it('import: the second Master upload in a minute is 429 and logged', async () => {
    try {
      applyLimits({ 'rate.import_per_minute': 1 }, ['rate.import_per_minute']);
      const first = await upload();
      expect(first.status, JSON.stringify(first.body)).not.toBe(429);
      const refused = await upload();
      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ code: 'rate_limited' });
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect(await logged('import_rate_limited')).toBeGreaterThan(0);
    } finally { resetLimits(); }
  });
});
