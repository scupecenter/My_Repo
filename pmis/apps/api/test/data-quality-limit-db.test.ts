import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, startApp, superDb, type Api } from './helpers';

/**
 * #1339 on a real database: the report limits rows in SQL. With 12 active sites that have no address and max_rows at its lowest (10), the report returns exactly 10 rows
 * ordered by site code (binary order), `count` is the real total (at least 12) and `truncated` is true. The settings are put back and the test sites are removed afterwards.
 */
let app: NestExpressApplication;
let db: PgClient;
let api: Api;
let original: { enabled: boolean; checks: string[]; required_site_fields: string[]; max_rows: number } | null = null;
const PREFIX = `DQL${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
const REGION = 6;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  ({ api } = await adminApi(app, db));
  const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
  for (let i = 0; i < 12; i++) {
    const code = `${PREFIX}${String(i).padStart(2, '0')}`;
    await db.query(`INSERT INTO sites (site_code, owner_site_id, name, region_id, workflow_version_id, updated_at) VALUES ($1, $2, $3, $4, $5, now())`, [code, `OWN-${code}`, `Site ${code}`, REGION, wf.rows[0].id]);
  }
  const cur = await api.call('get', '/settings/data-quality');
  expect(cur.status).toBe(200);
  original = cur.body;
  const put = await api.call('put', '/settings/data-quality', { enabled: true, checks: ['site_required_empty'], required_site_fields: ['address'], max_rows: 10, reason: 'test of the SQL limit' }, { 'If-Match': cur.headers.etag as string });
  expect(put.status).toBe(200);
});
afterAll(async () => {
  if (original) {
    const cur = await api.call('get', '/settings/data-quality');
    await api.call('put', '/settings/data-quality', { enabled: original.enabled, checks: original.checks, required_site_fields: original.required_site_fields, max_rows: original.max_rows, reason: 'put back after the test' }, { 'If-Match': cur.headers.etag as string });
  }
  await db.query('DELETE FROM sites WHERE site_code LIKE $1', [`${PREFIX}%`]);
  await db.end();
  await app.close();
});

describe('data quality report limit on PostgreSQL (#1339)', () => {
  it('returns max_rows rows in binary site-code order with the true total and truncated', async () => {
    const res = await api.call('get', `/reports/data-quality?check=site_required_empty&region_id=${REGION}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const c = res.body.checks[0];
    expect(c.check).toBe('site_required_empty');
    expect(c.rows).toHaveLength(10);
    expect(c.count).toBeGreaterThanOrEqual(12);
    expect(c.truncated).toBe(true);
    expect(c.rows[0]).not.toHaveProperty('total');
    const codes: string[] = c.rows.map((r: { site_code: string }) => r.site_code);
    expect(codes).toEqual([...codes].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  });
});
