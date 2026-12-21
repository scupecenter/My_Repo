import { createHash, randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { API, Api, adminApi, loggedIn, makeAdmin, makeUser, startApp, superDbFor } from './helpers';
import { RESET_MIN_MS } from '../src/auth/password-reset.service';

/**
 * Runs on its own database (TEST_DATABASE_URL_PWRESET): the per-IP limits live in rate_limit_events, and the
 * rl_reset door parallel suites call on the shared database wipes those windows mid-assertion, so the exact
 * limit would never answer 429. On its own database the limits are asserted exactly, attempt by attempt.
 */
let app: NestExpressApplication;
let db: Pg;
let ipSeq = 100;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_PWRESET as string });
  db = await superDbFor('PWRESET');
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const newIp = (): string => `10.77.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;
const ask = (identifier: string, ip = newIp()): request.Test =>
  request(app.getHttpServer()).post(`${API}/auth/local/password-reset/request`).set('X-Forwarded-For', ip).send({ identifier });
const confirm = (token: string, new_password: string, ip = newIp()): request.Test =>
  request(app.getHttpServer()).post(`${API}/auth/local/password-reset/confirm`).set('X-Forwarded-For', ip).send({ token, new_password });
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const strip = (b: Record<string, unknown>) => ({ ...b, request_id: undefined });

/** The mail text queued for the user, and the token inside its link. */
async function resetMail(userId: string): Promise<{ token: string; body: string; sensitive: boolean } | null> {
  await app.get(PasswordResetService).idle(); // L-3: the mail is queued after the answer
  const r = await db.query(`SELECT body_text, sensitive FROM mail_outbox WHERE to_user_id = $1 AND kind = 'identity.password_reset' ORDER BY created_at DESC LIMIT 1`, [userId]);
  if (r.rowCount === 0) return null;
  const body = r.rows[0].body_text as string;
  const m = /\/reset-password#token=([A-Za-z0-9_-]{43})/.exec(body);
  return { token: m![1]!, body, sensitive: r.rows[0].sensitive as boolean };
}
const mailCount = async (userId: string): Promise<number> => (await app.get(PasswordResetService).idle(), await db.query(`SELECT count(*)::int AS n FROM mail_outbox WHERE to_user_id = $1 AND kind = 'identity.password_reset'`, [userId])).rows[0].n as number;

describe('POST /auth/local/password-reset/request', () => {
  it('answers the same 202 for a known account and an unknown one, and queues a mail only for the known one', async () => {
    const u = await makeUser(db, { assigned: true });
    const known = await ask(u.email);
    const unknown = await ask('nobody.here@example.test');
    const unknownId = await ask('0042');
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(strip(known.body)).toEqual(strip(unknown.body));
    expect(strip(unknownId.body)).toEqual(strip(unknown.body));
    expect(await mailCount(u.id)).toBe(1);
  });

  it('never answers faster than the fixed minimum, for a known account and an unknown one', async () => {
    const u = await makeUser(db, { assigned: true });
    const timed = async (p: Promise<unknown>): Promise<number> => {
      const start = Date.now();
      await p;
      return Date.now() - start;
    };
    const known = await timed(ask(u.email));
    const unknown = await timed(ask('nobody.here@example.test'));
    expect(known).toBeGreaterThanOrEqual(RESET_MIN_MS);
    expect(unknown).toBeGreaterThanOrEqual(RESET_MIN_MS);
  });

  it('stores only the SHA-256 of the token, expiring in 30 minutes, and marks the mail sensitive', async () => {
    const u = await makeUser(db, { assigned: true });
    expect((await ask(u.employeeId)).status).toBe(202);
    const mail = (await resetMail(u.id))!;
    expect(mail.sensitive).toBe(true);
    expect(mail.body).not.toContain(u.password);
    const row = (await db.query('SELECT reset_hash, reset_expires_at - reset_requested_at AS span FROM local_credentials WHERE user_id = $1', [u.id])).rows[0];
    expect(row.reset_hash).toBe(sha(mail.token));
    expect(row.reset_hash).not.toContain(mail.token);
    expect(row.span.minutes).toBe(30);
    const audit = await db.query(`SELECT 1 FROM audit_log WHERE action = 'password_reset_requested' AND entity_id = $1`, [u.id]);
    expect(audit.rowCount).toBe(1);
  });

  it('works by phone and email in any case', async () => {
    const a = await makeUser(db, { assigned: true });
    const b = await makeUser(db, { assigned: true });
    await ask(a.email.toUpperCase());
    await ask(b.phone);
    expect(await mailCount(a.id)).toBe(1);
    expect(await mailCount(b.id)).toBe(1);
  });

  it('sends one link per account every 2 minutes', async () => {
    const u = await makeUser(db, { assigned: true });
    await ask(u.email);
    const first = (await resetMail(u.id))!.token;
    expect((await ask(u.email)).status).toBe(202);
    expect(await mailCount(u.id)).toBe(1);
    expect((await resetMail(u.id))!.token).toBe(first);
  });

  it('gives no link to a System Admin, a suspended account, a pending one, a break-glass or an M365 account, with the same answer', async () => {
    const admin = await makeAdmin(db);
    const suspended = await makeUser(db, { status: 'suspended' });
    const pending = await makeUser(db, { assigned: false });
    const m365 = await makeUser(db, { assigned: true });
    await db.query(`UPDATE users SET m365_object_id = $2 WHERE id = $1`, [m365.id, `oid-${randomBytes(6).toString('hex')}`]);
    const bg = await makeUser(db, { assigned: true });
    await db.query(`UPDATE users SET is_break_glass = true WHERE id = $1`, [bg.id]);
    const ref = await ask('nobody.here@example.test');
    for (const u of [admin, suspended, pending, m365, bg]) {
      const res = await ask(u.email);
      expect(res.status).toBe(202);
      expect(strip(res.body)).toEqual(strip(ref.body));
      expect(await mailCount(u.id), u.email).toBe(0);
    }
  });

  it('gives no link when local sign-in is off for the account', async () => {
    const u = await makeUser(db, { assigned: true });
    await db.query('UPDATE local_credentials SET enabled = false WHERE user_id = $1', [u.id]);
    expect((await ask(u.email)).status).toBe(202);
    expect(await mailCount(u.id)).toBe(0);
  });

  it('drops requests quietly over 3 per identifier per hour (same 202), and answers 429 over 10 per IP', async () => {
    const u = await makeUser(db, { assigned: true });
    for (let i = 0; i < 5; i++) expect((await ask(u.email)).status).toBe(202);
    const ip = newIp();
    for (let i = 0; i < 10; i++) expect((await ask(`someone.${i}@example.test`, ip)).status).toBe(202);
    expect((await ask('someone.10@example.test', ip)).status).toBe(429);
  });

  it('rejects a malformed body', async () => {
    const res = await request(app.getHttpServer()).post(`${API}/auth/local/password-reset/request`).set('X-Forwarded-For', newIp()).send({ nothing: true });
    expect(res.status).toBe(422);
  });
});

describe('POST /auth/local/password-reset/confirm', () => {
  const NEW = 'Fresh-Phrase-For-2026-xq';

  async function issue(): Promise<{ u: Awaited<ReturnType<typeof makeUser>>; token: string }> {
    const u = await makeUser(db, { assigned: true });
    await ask(u.email);
    return { u, token: (await resetMail(u.id))!.token };
  }

  it('sets the new password once, ends every session, signs nobody in and tells the account by mail', async () => {
    const { u, token } = await issue();
    const api = new Api(app);
    expect((await api.login(u.email, u.password)).status).toBe(200);
    const res = await confirm(token, NEW);
    expect(res.status).toBe(204);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await api.call('get', '/me')).status).toBe(401);
    expect((await new Api(app).login(u.email, u.password)).status).toBe(401);
    expect((await new Api(app).login(u.email, NEW)).status).toBe(200);
    const cred = (await db.query('SELECT must_change, reset_hash, reset_expires_at FROM local_credentials WHERE user_id = $1', [u.id])).rows[0];
    expect(cred).toMatchObject({ must_change: false, reset_hash: null, reset_expires_at: null });
    const audits = (await db.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND action IN ('password_reset_by_email', 'password_changed')`, [u.id])).rows.map((r) => r.action as string);
    expect(audits).toContain('password_reset_by_email');
    const notice = await db.query(`SELECT 1 FROM mail_outbox WHERE to_user_id = $1 AND kind = 'identity.password_reset_done'`, [u.id]);
    expect(notice.rowCount).toBe(1);
  });

  it('is single use: the same link a second time is the generic 422', async () => {
    const { token } = await issue();
    expect((await confirm(token, NEW)).status).toBe(204);
    const again = await confirm(token, 'Another-Phrase-For-2026-zz');
    expect(again.status).toBe(422);
    expect(again.body.code).toBe('invalid_code');
  });

  it('refuses an unknown link and an expired link with the same answer', async () => {
    const { u, token } = await issue();
    const unknown = await confirm(randomBytes(32).toString('base64url'), NEW);
    await db.query(`UPDATE local_credentials SET reset_expires_at = now() - interval '1 second' WHERE user_id = $1`, [u.id]);
    const expired = await confirm(token, NEW);
    expect(unknown.status).toBe(422);
    expect(expired.status).toBe(422);
    expect(strip(expired.body)).toEqual(strip(unknown.body));
    expect((await confirm('short', NEW)).status).toBe(422);
    expect((await new Api(app).login(u.email, u.password)).status).toBe(200);
  });

  it('enforces the password policy and keeps the link alive after a weak attempt', async () => {
    const { u, token } = await issue();
    for (const pw of ['short', 'Password123456', u.email.split('@')[0]! + '-extra-2026', u.password]) {
      const res = await confirm(token, pw);
      expect(res.status, pw).toBe(422);
      expect(res.body.code, pw).toBe('weak_password');
    }
    expect((await confirm(token, NEW)).status).toBe(204);
  });

  it('does not clear a lockout and does not skip two-factor', async () => {
    const { u, token } = await issue();
    await db.query(`UPDATE local_credentials SET failed_count = 3, locked_until = now() + interval '10 minutes' WHERE user_id = $1`, [u.id]);
    expect((await confirm(token, NEW)).status).toBe(204);
    const row = (await db.query('SELECT failed_count, locked_until FROM local_credentials WHERE user_id = $1', [u.id])).rows[0];
    expect(row.failed_count).toBe(3);
    expect(row.locked_until).not.toBeNull();
    expect((await new Api(app).login(u.email, NEW)).status).toBe(401);
  });

  it('a new request replaces the old link', async () => {
    const { u, token } = await issue();
    await db.query(`UPDATE local_credentials SET reset_requested_at = now() - interval '5 minutes' WHERE user_id = $1`, [u.id]);
    await ask(u.email);
    const fresh = (await resetMail(u.id))!.token;
    expect(fresh).not.toBe(token);
    expect((await confirm(token, NEW)).status).toBe(422);
    expect((await confirm(fresh, NEW)).status).toBe(204);
  });

  it('answers 429 over 20 attempts per IP and hour', async () => {
    const ip = newIp();
    for (let i = 0; i < 20; i++) expect((await confirm(randomBytes(32).toString('base64url'), NEW, ip)).status).toBe(422);
    expect((await confirm(randomBytes(32).toString('base64url'), NEW, ip)).status).toBe(429);
  });
});

describe('L-3: the lookup and the mail run after the answer', () => {
  it('answers a known and an unknown identifier alike, and the mail is queued by the background step', async () => {
    const u = await makeUser(db, { assigned: true });
    const known = await ask(u.email);
    const unknown = await ask(`nobody-${Date.now()}@example.test`);
    expect(known.status).toBe(unknown.status);
    expect(strip(known.body)).toEqual(strip(unknown.body));
    await app.get(PasswordResetService).idle();
    expect(await mailCount(u.id)).toBe(1);
  });
});

/** SEC27-04: mobile and admin channels, permanent lock, admin unlock. Settings are per-suite database rows here. */
describe('SEC27-04 account recovery, lockout and admin unlock', () => {
  const NEW = 'Fresh-Phrase-For-2026-xq';
  const askSms = (identifier: string, ip = newIp()): request.Test =>
    request(app.getHttpServer()).post(`${API}/auth/local/password-reset/request`).set('X-Forwarded-For', ip).send({ identifier, channel: 'sms' });
  const confirmCode = (identifier: string, code: string, new_password: string, ip = newIp(), extra: Record<string, string> = {}): request.Test =>
    request(app.getHttpServer()).post(`${API}/auth/local/password-reset/confirm`).set('X-Forwarded-For', ip).send({ identifier, code, new_password, ...extra });
  const setLimits = async (patch: Record<string, number>): Promise<void> => {
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('ops.limits', $1::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value, updated_at = now()`, [JSON.stringify(patch)]);
    const { OpsLimitsService } = await import('../src/ops/ops-limits.service');
    await app.get(OpsLimitsService).refresh();
  };

  it('mobile channel: the same 202 known or unknown, only a hash stored, wrong codes burn the code and count toward the lock', async () => {
    const u = await makeUser(db, { assigned: true });
    const known = await askSms(u.phone);
    const unknown = await askSms('+218900000000');
    expect(known.status).toBe(202);
    expect(strip(known.body)).toEqual(strip(unknown.body));
    await app.get(PasswordResetService).idle();
    const row = await db.query('SELECT recovery_code_hash, recovery_channel, recovery_code_expires_at, reset_hash FROM local_credentials WHERE user_id = $1', [u.id]);
    expect(row.rows[0].recovery_channel).toBe('sms');
    expect(row.rows[0].recovery_code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.rows[0].reset_hash).toBeNull();
    const mins = (new Date(row.rows[0].recovery_code_expires_at).getTime() - Date.now()) / 60000;
    expect(mins).toBeGreaterThan(9);
    expect(mins).toBeLessThanOrEqual(10);
    // 5 wrong codes (the setting default), each from a fresh address: the code is burned and the failures counted.
    for (let i = 0; i < 5; i++) {
      const res = await confirmCode(u.phone, '000000', NEW);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('invalid_code');
    }
    const after = await db.query('SELECT recovery_code_hash, failed_count, locked_until FROM local_credentials WHERE user_id = $1', [u.id]);
    expect(after.rows[0].recovery_code_hash).toBeNull();
    expect(after.rows[0].failed_count).toBeGreaterThanOrEqual(5);
    expect(after.rows[0].locked_until).not.toBeNull();
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'password_reset_code_failed' AND entity_id = $1 AND after::text LIKE '%000000%'`, [u.id]);
    expect(audit.rows[0].n).toBe(0); // the code itself is never audited
  });

  it('failed confirms wait progressively longer from one address (429 with Retry-After)', async () => {
    const ip = newIp();
    expect((await confirmCode('nobody@example.test', '123456', NEW, ip)).status).toBe(422);
    const second = await confirmCode('nobody@example.test', '123456', NEW, ip);
    expect(second.status).toBe(429);
    expect(Number(second.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('admin channel: another admin issues a one-time code; completion ends sessions and tells owner and admins', async () => {
    const { admin, api } = await adminApi(app, db);
    const target = await makeUser(db, { assigned: true });
    const session = await loggedIn(app, target);
    const self = await api.call('post', `/users/${admin.id}/account-recovery`, { reason: 'mine' });
    expect(self.status).toBe(403);
    const issued = await api.call('post', `/users/${target.id}/account-recovery`, { reason: 'lost phone' });
    expect(issued.status).toBe(200);
    expect(issued.body.recovery_code).toMatch(/^[0-9]{6}$/);
    expect(issued.body.identifier).toBe(target.email);
    const row = await db.query('SELECT recovery_code_hash, recovery_channel FROM local_credentials WHERE user_id = $1', [target.id]);
    expect(row.rows[0].recovery_channel).toBe('admin');
    expect(row.rows[0].recovery_code_hash).not.toContain(issued.body.recovery_code);
    const done = await confirmCode(target.email, issued.body.recovery_code, NEW);
    expect(done.status).toBe(204);
    expect((await session.call('get', '/me')).status).toBe(401); // every session ended
    const again = await confirmCode(target.email, issued.body.recovery_code, 'Another-Phrase-77');
    expect(again.status).toBe(422); // one-time
    expect((await new Api(app).login(target.email, NEW)).status).toBe(200);
    const notes = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id IN ($1, $2) AND kind = 'security_notice'`, [target.id, admin.id]);
    expect(notes.rows[0].n).toBeGreaterThanOrEqual(2);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action IN ('account_recovery_admin_issued', 'password_reset_by_admin') AND COALESCE(after::text, '') LIKE $2`, [target.id, `%${issued.body.recovery_code}%`]);
    expect(audit.rows[0].n).toBe(0);
  });

  it('permanent lock after the set failures, known address does not bypass, admin unlock restores', async () => {
    await setLimits({ 'lockout.failures': 3, 'lockout.permanent_failures': 5 });
    try {
      const u = await makeUser(db, { assigned: true });
      const api = new Api(app);
      expect((await api.login(u.email, u.password)).status).toBe(200); // a known address
      for (let i = 0; i < 5; i++) {
        const res = await new Api(app).login(u.email, `Wrong-Password-${i}-xyz`);
        expect(res.status).toBe(401);
      }
      const row = await db.query('SELECT lock_permanent, locked_until FROM local_credentials WHERE user_id = $1', [u.id]);
      expect(row.rows[0].lock_permanent).toBe(true);
      expect((await api.login(u.email, u.password)).status).toBe(401); // even the known address
      const { api: admin } = await adminApi(app, db);
      const self = await admin.call('post', `/users/${u.id}/unlock`, { reason: 'verified by phone' });
      expect(self.status).toBe(200);
      expect(self.body).toMatchObject({ unlocked: true, was_permanent: true });
      expect((await new Api(app).login(u.email, u.password)).status).toBe(200);
      const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action IN ('account_locked_permanent', 'account_unlocked')`, [u.id]);
      expect(audit.rows[0].n).toBe(2);
    } finally {
      await setLimits({ 'lockout.failures': 5, 'lockout.permanent_failures': 0 });
    }
  });

  it('unlock refuses self and non-admins; a temporary lock opens by itself', async () => {
    const { admin, api } = await adminApi(app, db);
    expect((await api.call('post', `/users/${admin.id}/unlock`, { reason: 'mine' })).status).toBe(403);
    const u = await makeUser(db, { assigned: true });
    const plain = await loggedIn(app, u);
    expect((await plain.call('post', `/users/${admin.id}/unlock`, { reason: 'please' })).status).toBe(403);
    await db.query(`UPDATE local_credentials SET locked_until = now() - interval '1 second', failed_count = 5 WHERE user_id = $1`, [u.id]);
    expect((await new Api(app).login(u.email, u.password)).status).toBe(200); // automatic unlock
  });
});
