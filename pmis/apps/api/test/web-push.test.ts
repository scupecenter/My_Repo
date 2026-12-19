import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb, TEST_FILE_ENC_KEY, TEST_TOTP_ENC_KEY } from './helpers';
import { PUSH_PAYLOAD, PushService } from '../src/push/push.service';
import { loadConfig } from '../src/config/config';
import { TEST_CONTEXT_KEY } from './global-setup';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Item 13 (migration 0256, contract 0.15.156): Web Push is off without keys; own browsers only; the sender pushes a fixed payload with no text. */
let off: NestExpressApplication;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let a: Actor;
let b: Actor;
const U = randomUUID().slice(0, 8);
const ep = (n: string) => `https://push.example.test/${U}/${n}`;
const sub = (n: string) => ({ endpoint: ep(n), keys: { p256dh: 'BPublicKeyForTestingOnly1234567890', auth: 'authsecret12345' } });

beforeAll(async () => {
  off = await startApp();
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  // Web Push activates only from Settings (12412): no server-environment fallback.
  const saved = await admin.api.call('put', '/admin/web-push/transport', {
    enabled: true, reason: 'activate web push from settings in push suite', secret: 'a'.repeat(43),
    config: { public_key: 'B' + 'A'.repeat(86), subject: 'mailto:ops@example.test' },
  });
  expect(saved.status).toBe(200);
  a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  b = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
  await off.close();
});

const BASE_ENV = {
  NODE_ENV: 'test', DATABASE_URL: 'postgresql://x@127.0.0.1/x', LOG_HMAC_KEY: 'test-only-hmac-key-0123456789abcdef', TOTP_ENC_KEY: TEST_TOTP_ENC_KEY, FILE_ENC_KEY: TEST_FILE_ENC_KEY, SHAM_CONTEXT_KEY: TEST_CONTEXT_KEY,
};

describe('push registration config (9496)', () => {
  it('is off when unset, off when half-set, on when complete; bad shapes are refused', () => {
    expect(loadConfig({ ...BASE_ENV }).pushRegistration).toEqual({
      firebase: { registered: false, projectId: '', clientEmail: '', privateKey: '' },
      supabase: { registered: false, url: '', anonKey: '' },
    });
    expect(loadConfig({ ...BASE_ENV, FIREBASE_PROJECT_ID: 'p1' }).pushRegistration!.firebase.registered).toBe(false);
    expect(loadConfig({ ...BASE_ENV, SUPABASE_URL: 'https://abc.supabase.co' }).pushRegistration!.supabase.registered).toBe(false);
    const full = loadConfig({ ...BASE_ENV, FIREBASE_PROJECT_ID: 'p1', FIREBASE_CLIENT_EMAIL: 'a@b.iam.gserviceaccount.com', FIREBASE_PRIVATE_KEY: 'k', SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_ANON_KEY: 'anon' });
    expect(full.pushRegistration!.firebase).toMatchObject({ registered: true, projectId: 'p1' });
    expect(full.pushRegistration!.supabase).toMatchObject({ registered: true, url: 'https://abc.supabase.co' });
    expect(() => loadConfig({ ...BASE_ENV, SUPABASE_URL: 'http://insecure.example' })).toThrow(/SUPABASE_URL/);
    expect(() => loadConfig({ ...BASE_ENV, FIREBASE_CLIENT_EMAIL: 'not-an-email' })).toThrow(/FIREBASE_CLIENT_EMAIL/);
  });
});

describe('web push', () => {
  it('environment VAPID values are ignored: push stays off until Settings switch it on (fail-closed)', () => {
    const c = loadConfig({ ...BASE_ENV, VAPID_PUBLIC_KEY: 'B' + 'A'.repeat(86), VAPID_PRIVATE_KEY: 'a'.repeat(43), VAPID_SUBJECT: 'mailto:ops@example.test' });
    expect(c.webPush.enabled).toBe(false);
    expect(c.webPush.publicKey).toBe('');
  });

  it('keeps browsers per person, refuses bad input and shows the admin counts to a System Admin only', async () => {
    expect((await a.api.call('get', '/me/push')).body).toMatchObject({ enabled: true, public_key: 'B' + 'A'.repeat(86) });
    expect((await a.api.call('post', '/me/push/subscribe', { endpoint: 'http://insecure.example.test/x', keys: sub('y').keys })).status).toBe(422);
    expect((await a.api.call('post', '/me/push/subscribe', sub('a1'))).status).toBe(200);
    expect((await a.api.call('get', `/me/push?endpoint=${encodeURIComponent(ep('a1'))}`)).body).toMatchObject({ count: 1, this_browser: true });
    expect((await b.api.call('get', `/me/push?endpoint=${encodeURIComponent(ep('a1'))}`)).body).toMatchObject({ count: 0, this_browser: false });
    const other = await b.api.call('post', '/me/push/unsubscribe', { endpoint: ep('a1') });
    expect(other.body.removed).toBe(0);                                   // not b's browser
    expect((await a.api.call('get', '/me/push')).body.count).toBe(1);
    expect((await a.api.call('get', '/admin/web-push')).status).toBe(403);
    const ad = await admin.api.call('get', '/admin/web-push');
    expect(ad.status).toBe(200);
    expect(ad.body.enabled).toBe(true);
    expect(ad.body.subscriptions).toBeGreaterThanOrEqual(1);
    const w = await db.query(`SELECT has_table_privilege('sham_app', 'push_subscriptions', 'INSERT') AS w`);
    expect(w.rows[0].w).toBe(false);
  });

  it('push registration status (9496): System Admin only, booleans and identities, never the keys', async () => {
    expect((await a.api.call('get', '/admin/push-providers')).status).toBe(403);
    const st = await admin.api.call('get', '/admin/push-providers');
    expect(st.status).toBe(200);
    expect(st.body).toEqual({ webpush: { enabled: true }, firebase: { registered: false, project_id: null }, supabase: { registered: false, url: null } });
    const reg = await startApp({ pushRegistration: {
      firebase: { registered: true, projectId: 'sham-pmis-test', clientEmail: 'push@sham-pmis-test.iam.gserviceaccount.com', privateKey: 'SECRET-PRIVATE-KEY' },
      supabase: { registered: true, url: 'https://abc123.supabase.co', anonKey: 'SECRET-ANON-KEY' },
    } });
    try {
      const regAdmin = await plainAdmin(reg, db);
      const r = await regAdmin.api.call('get', '/admin/push-providers');
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ webpush: { enabled: true }, firebase: { registered: true, project_id: 'sham-pmis-test' }, supabase: { registered: true, url: 'https://abc123.supabase.co' } });
      expect(JSON.stringify(r.body)).not.toContain('SECRET');
    } finally {
      await reg.close();
    }
  });

  it('sends one fixed payload per browser with new unread notifications, moves the cursor, and drops a gone browser', async () => {
    const svc = app.get(PushService);
    const calls: { endpoint: string; payload: string }[] = [];
    svc.send = async (s, payload) => { calls.push({ endpoint: s.endpoint, payload }); if (s.endpoint === ep('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 }); return { statusCode: 201 }; };
    expect((await a.api.call('post', '/me/push/subscribe', sub('a2'))).status).toBe(200);
    expect((await b.api.call('post', '/me/push/subscribe', sub('gone'))).status).toBe(200);
    await db.query(`UPDATE push_subscriptions SET last_notification_at = now() - interval '1 hour' WHERE endpoint LIKE $1`, [`%/${U}/%`]);
    await db.query(`INSERT INTO notifications (user_id, channel, kind, title, body) VALUES ($1, 'in_app', 'assigned', 'SECRET-SITE-TITLE', 'secret body')`, [a.user.id]);
    await db.query(`INSERT INTO notifications (user_id, channel, kind, title, body) VALUES ($1, 'in_app', 'assigned', 'x', 'y')`, [b.user.id]);
    const r = await svc.sendDue();
    expect(r.sent).toBeGreaterThanOrEqual(2);
    const mine = calls.filter((c) => c.endpoint.includes(`/${U}/`));
    expect(mine.map((c) => c.endpoint).sort()).toEqual([ep('a1'), ep('a2'), ep('gone')].sort());
    for (const c of mine) { expect(c.payload).toBe(PUSH_PAYLOAD); expect(c.payload).not.toContain('SECRET'); }
    const left = await db.query(`SELECT endpoint FROM push_subscriptions WHERE endpoint LIKE $1`, [`%/${U}/%`]);
    expect(left.rows.map((x: { endpoint: string }) => x.endpoint)).not.toContain(ep('gone'));
    calls.length = 0;
    await svc.sendDue();
    expect(calls.filter((c) => c.endpoint.includes(`/${U}/`))).toHaveLength(0);   // cursor moved: nothing new, nothing sent
  });

  it('test-send (DIRECT-ACT-41): one real push to the admin own browsers only, no cursor move', async () => {
    const svc = app.get(PushService);
    const calls: { endpoint: string; payload: string }[] = [];
    svc.send = async (sub2, payload) => { calls.push({ endpoint: sub2.endpoint, payload }); return { statusCode: 201 }; };
    expect((await admin.api.call('post', '/me/push/subscribe', sub('admin1'))).status).toBe(200);
    expect((await a.api.call('post', '/admin/web-push/test-send')).status).toBe(403);
    expect(calls).toHaveLength(0);
    const before = await db.query(`SELECT last_notification_at FROM push_subscriptions WHERE endpoint = $1`, [ep('admin1')]);
    const r = await admin.api.call('post', '/admin/web-push/test-send');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, browsers: 1, sent: 1, failed: 0 });
    expect(calls.map((c) => c.endpoint)).toEqual([ep('admin1')]);   // a/b browsers never receive the admin test
    expect(calls[0].payload).toBe(PUSH_PAYLOAD);
    const after = await db.query(`SELECT last_notification_at FROM push_subscriptions WHERE endpoint = $1`, [ep('admin1')]);
    expect(after.rows[0].last_notification_at).toEqual(before.rows[0].last_notification_at);
  });
});
