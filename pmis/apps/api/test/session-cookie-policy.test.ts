import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OpsLimitsService } from '../src/ops/ops-limits.service';
import { API, Api, loggedIn, makeUser, setCookies, startApp, superDb, tokenFromSetCookie, type TestUser } from './helpers';

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterEach(async () => { await setPolicy({}); });
afterAll(async () => { await setPolicy({}); await app.close(); await db.end(); });

async function setPolicy(values: Record<string, number>): Promise<void> {
  await db.query(`INSERT INTO settings (key, value, description, updated_at) VALUES ('ops.limits', $1::jsonb, 'SEC27 test', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(values)]);
  await app.get(OpsLimitsService).refresh();
}

async function login(u: TestUser, opts: { remember?: boolean; ip?: string; ua?: string } = {}): Promise<{ api: Api; res: request.Response }> {
  const api = new Api(app, opts.ip);
  const res = await request(app.getHttpServer()).post(`${API}/auth/local/login`)
    .set('X-Forwarded-For', api.ip)
    .set('User-Agent', opts.ua ?? 'SEC27 Browser A')
    .send({ identifier: u.email, password: u.password, ...(opts.remember === undefined ? {} : { remember_me: opts.remember }) });
  if (res.status === 200 && res.body.authenticated) {
    api.token = tokenFromSetCookie(res);
    api.csrf = res.body.csrf_token;
  }
  return { api, res };
}

const cookieOf = (res: request.Response): string => setCookies(res).find((c) => c.includes('sham_session=')) ?? '';
const rows = async (userId: string) => (await db.query(
  `SELECT id, remember_me, idle_hours, expires_at, revoked_at, revoke_reason, device_fingerprint_hash, bound_ip_key, binding_mode
     FROM user_sessions WHERE user_id = $1 ORDER BY created_at, id`, [userId])).rows;

describe('SEC27-20261221-03 session cookie, remember-me, limits, binding, privilege revocation and audit', () => {
  it('remember-me uses its independent idle/absolute deadlines and persistent cookie; creation and ending are audited', async () => {
    await setPolicy({ 'session.remember_idle_hours': 2, 'session.remember_absolute_hours': 3 });
    const u = await makeUser(db, { assigned: true });
    const { api, res } = await login(u, { remember: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ remember_me: true });
    expect(cookieOf(res)).toMatch(/Max-Age=10800/i);
    expect(cookieOf(res)).toMatch(/HttpOnly/i);
    const [row] = await rows(u.id);
    expect(row).toMatchObject({ remember_me: true, idle_hours: 2 });
    expect(new Date(row.expires_at).getTime() - Date.now()).toBeGreaterThan(2.9 * 3600_000);
    expect((await api.call('get', '/me/sessions')).body.items[0]).toMatchObject({ remember_me: true, binding_mode: 'monitor' });
    expect((await api.call('post', '/auth/logout')).status).toBe(204);
    const events = await db.query(`SELECT event, detail FROM security_log WHERE user_id = $1 AND session_id = $2 ORDER BY id`, [u.id, row.id]);
    expect(events.rows.map((r: { event: string }) => r.event)).toContain('session_created');
    expect(events.rows.map((r: { event: string }) => r.event)).toContain('signed_out');
  });

  it('cookie attributes come from settings without allowing Domain or script access', async () => {
    await setPolicy({
      'session.cookie_same_site': 1,
      'session.cookie_host_prefix': 0,
      'session.cookie_path_mode': 1,
      'session.cookie_priority': 2,
      'session.cookie_max_age_mode': 3,
    });
    const u = await makeUser(db, { assigned: true });
    const { res } = await login(u);
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/^sham_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api/i);
    expect(cookie).toMatch(/Priority=High/i);
    expect(cookie).not.toMatch(/Domain=/i);
    expect(cookie).not.toMatch(/Max-Age=/i);
  });

  it('concurrent user limit ends the oldest excess session, or rejects the new one when configured', async () => {
    const u = await makeUser(db, { assigned: true });
    await setPolicy({ 'session.max_per_user': 2, 'session.concurrent_action': 0 });
    const a = await login(u); const b = await login(u); const c = await login(u);
    expect((await a.api.call('get', '/auth/session')).status).toBe(401);
    expect((await b.api.call('get', '/auth/session')).status).toBe(200);
    expect((await c.api.call('get', '/auth/session')).status).toBe(200);
    expect((await rows(u.id)).filter((r: { revoke_reason: string }) => r.revoke_reason === 'concurrent_limit')).toHaveLength(1);

    const v = await makeUser(db, { assigned: true });
    await setPolicy({ 'session.max_per_user': 1, 'session.concurrent_action': 1 });
    const first = await login(v);
    const second = await login(v);
    expect(second.res.status).toBe(409);
    expect(second.res.body.code).toBe('session_limit');
    expect((await first.api.call('get', '/auth/session')).status).toBe(200);
  });

  it('device limit is independent from the user limit', async () => {
    await setPolicy({ 'session.max_per_device': 1, 'session.concurrent_action': 0 });
    const u = await makeUser(db, { assigned: true });
    const a = await login(u, { ip: '198.51.100.10', ua: 'Device A' });
    const otherDevice = await login(u, { ip: '198.51.100.11', ua: 'Device B' });
    const sameDevice = await login(u, { ip: '198.51.100.10', ua: 'Device A' });
    expect((await a.api.call('get', '/auth/session')).status).toBe(401);
    expect((await otherDevice.api.call('get', '/auth/session')).status).toBe(200);
    expect((await sameDevice.api.call('get', '/auth/session')).status).toBe(200);
  });

  it('enforced IP/fingerprint binding revokes a mismatched session and audits it; monitor only audits', async () => {
    const u = await makeUser(db, { assigned: true });
    await setPolicy({ 'session.binding_mode': 2, 'session.binding_ip_mode': 1, 'session.binding_fingerprint_mode': 1, 'session.binding_mismatch_action': 0 });
    const { api } = await login(u, { ip: '198.51.100.20', ua: 'Bound Browser' });
    const moved = new Api(app, '198.51.100.21');
    moved.token = api.token; moved.csrf = api.csrf;
    expect((await moved.call('get', '/auth/session', undefined, { 'User-Agent': 'Other Browser' })).status).toBe(401);
    expect((await rows(u.id))[0]).toMatchObject({ revoke_reason: 'binding_mismatch' });
    const audit = await db.query(`SELECT event FROM security_log WHERE user_id = $1 AND event = 'session_binding_mismatch'`, [u.id]);
    expect(audit.rowCount).toBe(1);

    const v = await makeUser(db, { assigned: true });
    await setPolicy({ 'session.binding_mode': 1, 'session.binding_ip_mode': 1, 'session.binding_fingerprint_mode': 1 });
    const monitored = await login(v, { ip: '198.51.100.30', ua: 'Monitor Browser' });
    const moved2 = new Api(app, '198.51.100.31');
    moved2.token = monitored.api.token; moved2.csrf = monitored.api.csrf;
    expect((await moved2.call('get', '/auth/session', undefined, { 'User-Agent': 'Moved Browser' })).status).toBe(200);
  });

  it('binding mismatch can require step-up and then rebinds after the password check', async () => {
    await setPolicy({ 'session.binding_mode': 2, 'session.binding_ip_mode': 1, 'session.binding_fingerprint_mode': 1, 'session.binding_mismatch_action': 1 });
    const u = await makeUser(db, { assigned: true });
    const { api } = await login(u, { ip: '198.51.100.40', ua: 'Before Move' });
    const moved = new Api(app, '198.51.100.41');
    moved.token = api.token; moved.csrf = api.csrf;
    const blocked = await moved.call('get', '/me', undefined, { 'User-Agent': 'After Move' });
    expect(blocked.status).toBe(401);
    expect(blocked.body.code).toBe('step_up_required');
    const stepped = await moved.call('post', '/auth/local/step-up', { password: u.password }, { 'User-Agent': 'After Move' });
    expect(stepped.status).toBe(200);
    moved.token = tokenFromSetCookie(stepped); moved.csrf = stepped.body.csrf_token;
    expect((await moved.call('get', '/me', undefined, { 'User-Agent': 'After Move' })).status).toBe(200);
  });

  it('removing an assignment or group membership revokes the affected sessions', async () => {
    await setPolicy({ 'session.privilege_revoke_mode': 1 });
    const u = await makeUser(db, { assigned: true });
    const api = await loggedIn(app, u);
    await db.query(`DELETE FROM user_role_assignments WHERE user_id = $1`, [u.id]);
    expect((await api.call('get', '/auth/session')).status).toBe(401);
    expect((await rows(u.id)).at(-1)).toMatchObject({ revoke_reason: 'privilege_revoked' });

    const v = await makeUser(db, { assigned: true });
    const group = await db.query(`INSERT INTO groups (name, description) VALUES ($1, 'SEC27') RETURNING id`, [`sec27-${Date.now()}`]);
    await db.query(`INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)`, [group.rows[0].id, v.id]);
    const vApi = await loggedIn(app, v);
    await db.query(`DELETE FROM group_members WHERE group_id = $1 AND user_id = $2`, [group.rows[0].id, v.id]);
    expect((await vApi.call('get', '/auth/session')).status).toBe(401);
  });
});
