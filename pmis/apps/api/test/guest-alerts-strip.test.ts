import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * Migration 1377, contract 0.15.1377 (FINAL-D3, client view): the expiry chips of the alerts strip on the read-only client portal. Off by default; only the chips,
 * only in the registers and regions the caller may view; never failed jobs, link health or team certificates; the write needs admin.settings, a reason, If-Match and is audited.
 * The test files share one database, so the chip counts are compared before and after this test's own rows.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let client: Actor;
let outsider: Actor;
let savedRadar: unknown;
const R_IN = 71;
const R_OUT = 72;
const REASON = 'The client reviews permits ahead of the visit';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  // a client-like caller: view-only on permits in one region; another with the same grant in a different region
  client = await actor(app, db, { level: 'view', grants: G('permits_hse', 'view'), regions: [R_IN], modules: null });
  outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [R_OUT], modules: null });
  savedRadar = (await db.query(`SELECT value FROM settings WHERE key = 'expiry.radar'`)).rows[0]?.value;
  await db.query(
    `UPDATE settings SET value = '{"enabled": true, "registers": {"permits_hse": {"field": "valid_to", "lead_days": [14]}}}'::jsonb WHERE key = 'expiry.radar'`,
  );
});
afterAll(async () => {
  if (savedRadar) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'expiry.radar'`, [JSON.stringify(savedRadar)]);
  await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.guest_alerts_strip'`);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = () => admin.api.call('get', '/settings/guest-access/alerts-strip');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/guest-access/alerts-strip', body, tag === undefined ? {} : { 'If-Match': tag });
const set = async (enabled: boolean) => {
  const r = await put(admin, { enabled, reason: REASON }, etag(await read()));
  expect(r.status).toBe(200);
};
const permit = async (region: number, offsetDays: number): Promise<void> => {
  const site = await makeSite(db, region, { prefix: 'GAS' });
  await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, approved_at, current_level)
     VALUES (gen_random_uuid(), 1, 'permits_hse', $1, $2, 'approved', true, jsonb_build_object('valid_to', (cal_today() + $3::int)::text), now(), 3)`,
    [site.id, region, offsetDays],
  );
};
const chips = async (who: Actor) => (await who.api.call('get', '/dashboard/client-alerts-strip')).body as { enabled: boolean; expiries: { register_key: string; expired: number; soon: number }[] };
const permits = (b: { expiries: { register_key: string; expired: number; soon: number }[] }) => b.expiries.find((e) => e.register_key === 'permits_hse') ?? { expired: 0, soon: 0 };

describe('the client view alerts strip', () => {
  it('is off by default: the setting reads false and the endpoint returns no chips', async () => {
    const s = (await db.query(`SELECT value FROM settings WHERE key = 'security.guest_alerts_strip'`)).rows[0]?.value;
    expect(s === undefined || (s as { enabled: boolean }).enabled === false).toBe(true);
    expect((await read()).body).toMatchObject({ enabled: false });
    await permit(R_IN, 3);
    expect(await chips(client)).toEqual({ enabled: false, expiries: [] });
  });

  it('when on, shows only the chips of the caller\'s own registers and regions, and no admin items', async () => {
    await set(true);
    const beforeIn = permits(await chips(client));
    const beforeOut = permits(await chips(outsider));
    await permit(R_IN, 5); // soon, inside the client's region
    await permit(R_IN, -2); // expired, inside
    await permit(R_OUT, 4); // another region: not the client's
    const mine = await chips(client);
    expect(mine.enabled).toBe(true);
    expect(permits(mine).soon - beforeIn.soon).toBe(1);
    expect(permits(mine).expired - beforeIn.expired).toBe(1);
    expect(Object.keys(mine).sort()).toEqual(['enabled', 'expiries']);
    // a caller without the permits view sees no permits chip at all, and nothing of the other region leaks in
    const other = await chips(outsider);
    expect(permits(other)).toEqual(beforeOut);
    // the admin-only parts of the full strip are never in the client answer
    const body = JSON.stringify(await chips(admin));
    expect(body).not.toContain('failed_jobs');
    expect(body).not.toContain('link_health');
    expect(body).not.toContain('team_certs');
    await set(false);
    expect(await chips(client)).toEqual({ enabled: false, expiries: [] });
  });

  it('is changed only by an admin with a reason and a version, and records before and after', async () => {
    const r = await read();
    expect((await put(client, { enabled: true, reason: REASON }, etag(r))).status).toBe(403);
    expect((await put(admin, { enabled: true, reason: 'x' }, etag(r))).status).toBe(422);
    expect((await put(admin, { enabled: true, reason: REASON })).status).toBe(428);
    expect((await put(admin, { enabled: 'yes', reason: REASON }, etag(r))).status).toBe(422);
    await set(true);
    const a = (await db.query(`SELECT reason, before, after FROM audit_log WHERE action = 'guest_alerts_strip_update' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(a.reason).toBe(REASON);
    expect(a.after).toMatchObject({ enabled: true });
    expect(a.before).toMatchObject({ enabled: false });
    await set(false);
  });
});
