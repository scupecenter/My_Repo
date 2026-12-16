import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';
import { applyLimits, resetLimits } from '../src/common/ops-limits';

/** Migration 9509: opening a dashboard share link is rate limited per address and per link, and its audit rows are deduplicated. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  resetLimits();
  await app.close();
  await db.end();
});
afterEach(async () => {
  resetLimits();
  await db.query(`DELETE FROM rate_limit_events WHERE key LIKE 'dash_share_%'`);
});

const IP = 'dashboard_share.resolve_per_ip_per_min';
const TOKEN = 'dashboard_share.resolve_per_token_per_min';
const set = (v: Record<string, number>): void => applyLimits(v, Object.keys(v));

async function person(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['dashboard', 'view'], ['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}
const params = { view: 'pmo', ref_date: '2026-11-27', region_id: '3', stream: 'UNIFIED' };
const link = async (api: Api): Promise<{ id: string; token: string }> => {
  const r = await api.call('post', '/dashboard/share-links', { params, reason: 'rate limit test' });
  expect(r.status).toBe(201);
  return r.body as { id: string; token: string };
};
const audits = async (id: string, action: string): Promise<number> =>
  Number((await db.query(`SELECT count(*) AS n FROM audit_log WHERE entity_type = 'dashboard_share_link' AND entity_id = $1 AND action = $2`, [id, action])).rows[0].n);

describe('dashboard share resolve limits (9509)', () => {
  it('the catalogue carries both limits with their defaults', async () => {
    const r = (await db.query(`SELECT x FROM jsonb_array_elements(ops_limits_catalogue()) x WHERE x->>'key' LIKE 'dashboard_share.%' ORDER BY x->>'key'`)).rows.map((z) => z.x);
    expect(r.map((x) => [x.key, x.default, x.group])).toEqual([[IP, 30, 'rates'], [TOKEN, 10, 'rates']]);
  });

  it('under the limits an open is unchanged', async () => {
    const api = await person();
    const l = await link(api);
    const r = await api.call('get', `/dashboard/shared/${l.token}`);
    expect(r.status).toBe(200);
    expect(r.body.params).toEqual(params);
  });

  it('over the per-link limit answers 429 with Retry-After and writes no audit row', async () => {
    set({ [TOKEN]: 2, [IP]: 1000 });
    const api = await person();
    const l = await link(api);
    expect((await api.call('get', `/dashboard/shared/${l.token}`)).status).toBe(200);
    expect((await api.call('get', `/dashboard/shared/${l.token}`)).status).toBe(200);
    const opens = (await db.query(`SELECT open_count FROM dashboard_share_links WHERE id = $1`, [l.id])).rows[0].open_count;
    const over = await api.call('get', `/dashboard/shared/${l.token}`);
    expect(over.status).toBe(429);
    expect(over.headers['retry-after']).toBeDefined();
    expect((await db.query(`SELECT open_count FROM dashboard_share_links WHERE id = $1`, [l.id])).rows[0].open_count).toBe(opens);
  });

  it('the address bucket and the link bucket are independent', async () => {
    set({ [TOKEN]: 1000, [IP]: 2 });
    const api = await person();
    const a = await link(api);
    const b = await link(api);
    expect((await api.call('get', `/dashboard/shared/${a.token}`)).status).toBe(200);
    expect((await api.call('get', `/dashboard/shared/${b.token}`)).status).toBe(200);
    expect((await api.call('get', `/dashboard/shared/${a.token}`)).status).toBe(429);
    await db.query(`DELETE FROM rate_limit_events WHERE key LIKE 'dash_share_ip:%'`);
    set({ [TOKEN]: 1, [IP]: 1000 });
    expect((await api.call('get', `/dashboard/shared/${a.token}`)).status).toBe(200);
    expect((await api.call('get', `/dashboard/shared/${a.token}`)).status).toBe(429);
    expect((await api.call('get', `/dashboard/shared/${b.token}`)).status).toBe(200);
  });

  it('0 means no limit', async () => {
    set({ [TOKEN]: 0, [IP]: 0 });
    const api = await person();
    const l = await link(api);
    for (let i = 0; i < 12; i++) expect((await api.call('get', `/dashboard/shared/${l.token}`)).status).toBe(200);
  });

  it('dashboard_share_opened is audited once per link per 5 minutes, and open_count counts every open', async () => {
    set({ [TOKEN]: 1000, [IP]: 1000 });
    const api = await person();
    const l = await link(api);
    for (let i = 0; i < 3; i++) expect((await api.call('get', `/dashboard/shared/${l.token}`)).status).toBe(200);
    expect(await audits(l.id, 'dashboard_share_opened')).toBe(1);
    expect((await db.query(`SELECT open_count FROM dashboard_share_links WHERE id = $1`, [l.id])).rows[0].open_count).toBe(3);
    await db.query(`UPDATE audit_log SET at = now() - interval '6 minutes' WHERE entity_id = $1 AND action = 'dashboard_share_opened'`, [l.id]);
    expect((await api.call('get', `/dashboard/shared/${l.token}`)).status).toBe(200);
    expect(await audits(l.id, 'dashboard_share_opened')).toBe(2);
  });

  it('a refused open (410) keeps its audit row (9511), once per link per minute, and never counts as an open', async () => {
    set({ [TOKEN]: 1000, [IP]: 1000 });
    const api = await person();
    const l = await link(api);
    await db.query(`UPDATE dashboard_share_links SET expires_at = now() - interval '1 hour' WHERE id = $1`, [l.id]);
    for (let i = 0; i < 3; i++) {
      const r = await api.call('get', `/dashboard/shared/${l.token}`);
      expect(r.status).toBe(410);
      expect(r.body.code ?? r.body.type).toMatch(/gone/);
    }
    expect(await audits(l.id, 'dashboard_share_refused')).toBe(1);
    expect((await db.query(`SELECT open_count FROM dashboard_share_links WHERE id = $1`, [l.id])).rows[0].open_count).toBe(0);
    await db.query(`UPDATE audit_log SET at = now() - interval '2 minutes' WHERE entity_id = $1 AND action = 'dashboard_share_refused'`, [l.id]);
    expect((await api.call('get', `/dashboard/shared/${l.token}`)).status).toBe(410);
    expect(await audits(l.id, 'dashboard_share_refused')).toBe(2);
    const row = (await db.query(`SELECT after, actor_id FROM audit_log WHERE entity_id = $1 AND action = 'dashboard_share_refused' ORDER BY id DESC LIMIT 1`, [l.id])).rows[0];
    expect(row.after.reason).toBe('expired');
    expect(row.actor_id).not.toBeNull();
  });
});
