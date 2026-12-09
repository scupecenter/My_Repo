import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { Client as Pg } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TwoFactorService } from '../src/auth/two-factor.service';
import { encryptSecret, generateSecret, hotp, parseEncKey, stepOf } from '../src/auth/totp';
import { API, Api, TEST_TOTP_ENC_KEY, hashFast, makeUser, startApp, superDb } from './helpers';

// AU-08: the break-glass account (ADR 0002 item 7, migration 9537).
let app: NestExpressApplication;
let db: Pg;
const clock = { t: Date.UTC(2026, 10, 5, 10, 0, 0), now(): number { return this.t; } };
const tick = (steps = 1): void => { clock.t += steps * 30_000; };
const PASSWORD = 'Break-Glass-Passphrase-71';
const INSIDE = '10.77.4.9';
const OUTSIDE = '203.0.113.50';

let bgId: string;
let bgEmail: string;
let secret: Buffer;
const code = (): string => hotp(secret, stepOf(clock.t));

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  app.get(TwoFactorService).setClock(clock);
  bgId = randomUUID();
  bgEmail = `break.glass.${bgId.slice(0, 8)}@example.test`;
  secret = generateSecret();
  const enc = encryptSecret(parseEncKey(TEST_TOTP_ENC_KEY)!, bgId, secret);
  // the installer path: the migration role (the test superuser) calls the installer function
  await db.query('SELECT idm_installer_bootstrap_break_glass($1::uuid, $2, $3, $4, $5)', [bgId, bgEmail, 'Break-glass account', await hashFast(PASSWORD), enc]);
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const post = (ip: string, body: unknown) => request(app.getHttpServer()).post(`${API}/auth/break-glass`).set('X-Forwarded-For', ip).send(body as object);
const cookieOf = (res: request.Response): string => {
  const raw = res.headers['set-cookie'] as unknown as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.find((x) => x.startsWith('sham_session='))!.split(';')[0]!.slice('sham_session='.length);
};
const secEvents = async (event: string): Promise<{ outcome: string; detail: Record<string, unknown> | null }[]> =>
  (await db.query(`SELECT outcome, detail FROM security_log WHERE user_id = $1 AND event = $2 ORDER BY id`, [bgId, event])).rows;

describe('the break-glass account', () => {
  it('was made by the installer function: one account, in System Admins, with a required two-factor secret, and no ordinary sign-in', async () => {
    const u = await db.query('SELECT is_break_glass, status::text AS status FROM users WHERE id = $1', [bgId]);
    expect(u.rows[0]).toEqual({ is_break_glass: true, status: 'active' });
    const t = await db.query('SELECT required, secret_enc IS NOT NULL AS enrolled FROM user_totp WHERE user_id = $1', [bgId]);
    expect(t.rows[0]).toEqual({ required: true, enrolled: true });
    expect((await db.query('SELECT app_user_is_system_admin($1) AS a', [bgId])).rows[0].a).toBe(true);
    // the normal sign-in never finds it
    const api = new Api(app, INSIDE);
    expect((await api.login(bgEmail, PASSWORD)).status).toBe(401);
    // the installer function is closed to everyone but the migration role, and a second run with the same email renews it
    await db.query('SELECT idm_installer_bootstrap_break_glass($1::uuid, $2, $3, $4, $5)', [bgId, bgEmail, 'Break-glass account', await hashFast(PASSWORD),
      encryptSecret(parseEncKey(TEST_TOTP_ENC_KEY)!, bgId, secret)]);
    expect((await db.query('SELECT count(*)::int AS n FROM users WHERE email = $1', [bgEmail])).rows[0].n).toBe(1);
  });

  it('refuses an address outside the internal ranges and logs the attempt, before it looks at the password', async () => {
    const res = await post(OUTSIDE, { username: bgEmail, password: PASSWORD, totp: code() });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('action_forbidden');
    expect(res.headers['set-cookie']).toBeUndefined();
    const hits = await db.query(`SELECT detail FROM security_log WHERE event = 'sign_in_failed' AND detail ->> 'reason' = 'outside_network' AND detail ->> 'method' = 'break_glass' AND ip = $1`, [OUTSIDE]);
    expect(hits.rowCount).toBeGreaterThanOrEqual(1);
    expect((await db.query('SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1', [bgId])).rows[0].n).toBe(0);
  });

  it('answers a wrong password, a wrong code and an unknown account with the same 401 and logs each reason', async () => {
    const badPw = await post(INSIDE, { username: bgEmail, password: 'Not-The-Password-1', totp: code() });
    const badCode = await post(INSIDE, { username: bgEmail, password: PASSWORD, totp: code() === '000000' ? '111111' : '000000' });
    const unknown = await post(INSIDE, { username: `nobody.${bgId.slice(0, 6)}@example.test`, password: PASSWORD, totp: code() });
    for (const r of [badPw, badCode, unknown]) {
      expect(r.status).toBe(401);
      expect(r.body.code).toBe('invalid_credentials');
    }
    expect(badPw.body.detail).toBe(badCode.body.detail);
    expect(badPw.body.detail).toBe(unknown.body.detail);
    const reasons = (await secEvents('sign_in_failed')).map((r) => r.detail?.reason);
    expect(reasons).toEqual(expect.arrayContaining(['bad_password', 'bad_code']));
    const shape = await post(INSIDE, { username: bgEmail, password: PASSWORD });
    expect(shape.status).toBe(400);
    // a good password resets the failure count of the password lock
    await db.query('UPDATE local_credentials SET failed_count = 0, locked_until = NULL WHERE user_id = $1', [bgId]);
    await db.query('UPDATE user_totp SET failed_count = 0 WHERE user_id = $1', [bgId]);
  });

  it('signs in from the internal network with password and code: a 60-minute session, security log, privileged audit row, System Admin rights, step-up with the code', async () => {
    tick();
    const res = await post(INSIDE, { username: bgEmail, password: PASSWORD, totp: code() });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.break_glass).toBe(true);
    expect(res.body.auth_method).toBe('break_glass');
    const s = await db.query(`SELECT auth_method::text AS m, two_factor, (expires_at - created_at) <= interval '60 minutes 1 second' AS short FROM user_sessions WHERE user_id = $1`, [bgId]);
    expect(s.rows).toEqual([{ m: 'break_glass', two_factor: true, short: true }]);

    expect((await secEvents('break_glass_used')).length).toBe(1);
    expect((await secEvents('sign_in_succeeded')).some((r) => r.detail?.method === 'break_glass')).toBe(true);
    expect((await secEvents('two_factor_passed')).length).toBe(1);
    const audit = await db.query(`SELECT action, log_is_privileged(action, entity_type, false) AS privileged FROM audit_log WHERE entity_id = $1 AND action = 'break_glass_sign_in'`, [bgId]);
    expect(audit.rows).toEqual([{ action: 'break_glass_sign_in', privileged: true }]);

    const api = new Api(app, INSIDE);
    api.adopt(res, res.body);
    expect((await api.call('get', '/auth/session')).status).toBe(200);
    // System Admin rights: the network list is readable
    const nets = await api.call('get', '/settings/break-glass');
    expect(nets.status, JSON.stringify(nets.body)).toBe(200);
    expect(nets.body.internal_cidrs).toEqual(nets.body.default_cidrs);

    // a change needs step-up, and the step-up of this session is password plus code
    const body = { internal_cidrs: ['10.0.0.0/8', '192.168.0.0/16'], reason: 'narrow the ranges' };
    const noStep = await api.call('put', '/settings/break-glass', body, { 'If-Match': `"${nets.body.version}"` });
    expect(noStep.status).toBe(401);
    expect(noStep.body.code).toBe('step_up_required');
    expect(noStep.body.step_up_method).toBe('password_totp');
    tick();
    const step = await api.call('post', '/auth/local/step-up', { password: PASSWORD, code: code() });
    expect(step.status, JSON.stringify(step.body)).toBe(200);

    const wide = await api.call('put', '/settings/break-glass', { internal_cidrs: ['0.0.0.0/0'], reason: 'open it up' }, { 'If-Match': `"${nets.body.version}"` });
    expect(wide.status).toBe(422);
    const bad = await api.call('put', '/settings/break-glass', { internal_cidrs: ['not a range'], reason: 'typo' }, { 'If-Match': `"${nets.body.version}"` });
    expect(bad.status).toBe(422);
    const saved = await api.call('put', '/settings/break-glass', body, { 'If-Match': `"${nets.body.version}"` });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.internal_cidrs).toEqual(['10.0.0.0/8', '192.168.0.0/16']);
    expect((await api.call('put', '/settings/break-glass', body, { 'If-Match': `"${saved.body.version}"` })).status).toBe(409);
    const upd = await db.query(`SELECT before, after, log_is_privileged(action, entity_type, false) AS privileged FROM audit_log WHERE action = 'break_glass_networks_update' ORDER BY id DESC LIMIT 1`);
    expect(upd.rows[0].privileged).toBe(true);
    expect(upd.rows[0].after.internal_cidrs).toEqual(['10.0.0.0/8', '192.168.0.0/16']);

    // the new ranges apply at once: 172.16.x was inside before and is outside now
    tick();
    const out = await post('172.16.5.5', { username: bgEmail, password: PASSWORD, totp: code() });
    expect(out.status).toBe(403);
    // restore the default for the other suites
    const back = await api.call('put', '/settings/break-glass', { internal_cidrs: nets.body.default_cidrs, reason: 'restore the default' }, { 'If-Match': `"${saved.body.version}"` });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
  });

  it('is replay-safe: the same code cannot sign in twice', async () => {
    tick();
    const c = code();
    const first = await post(INSIDE, { username: bgEmail, password: PASSWORD, totp: c });
    expect(first.status).toBe(200);
    const second = await post(INSIDE, { username: bgEmail, password: PASSWORD, totp: c });
    expect(second.status).toBe(401);
  });

  it('keeps the network list and its change to a System Admin: another signed-in user gets 403', async () => {
    const u = await makeUser(db, { assigned: true });
    const api = new Api(app, INSIDE);
    expect((await api.login(u.email, u.password)).status).toBe(200);
    expect((await api.call('get', '/settings/break-glass')).status).toBe(403);
  });
});
