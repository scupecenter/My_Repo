import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config';
import { MailService } from '../src/mail/mail.service';
import { PushService } from '../src/push/push.service';
import { FakeSmtp } from './fake-smtp';
import { TEST_CONTEXT_KEY } from './global-setup';
import { TEST_FILE_ENC_KEY, TEST_TOTP_ENC_KEY, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * AUTO-ACT-SMTP-VAPID-JOBS completion (migration 12412): SMTP and Web Push activate directly from Settings.
 * The app deliberately starts with complete server-environment SMTP values and no VAPID: while the SMTP
 * Settings switch is off (and after it is switched off with its secret cleared) mail must stay off and
 * never fall back to those environment values. The admin enters the values through the transport doors,
 * switches each channel on, and mail sends / browsers subscribe at once. The secret is never returned.
 */
const fake = new FakeSmtp({ user: 'settings-relay', pass: 'settings-secret-Pass-1' });
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let user: Actor;
const PUBLIC_KEY = 'B' + 'A'.repeat(86);
const PRIVATE_KEY = 'a'.repeat(43);

beforeAll(async () => {
  await fake.listen();
  app = await startApp({
    mail: {
      enabled: true, host: '127.0.0.1', port: fake.port, tls: 'none', user: 'env-relay', pass: 'env-secret-Pass-1',
      fromAddress: 'env@sham.test', fromHeader: 'env@sham.test', rejectUnauthorized: true, timeoutMs: 5000, heloName: 'env.test',
    },
  } as never);
  db = await superDb();
  admin = await plainAdmin(app, db);
  user = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
  await fake.close();
});

describe('transport activation from Settings (12412)', () => {
  it('environment alone never activates SMTP or VAPID: no fallback, fail closed', async () => {
    const c = loadConfig({
      NODE_ENV: 'test', DATABASE_URL: 'postgresql://x@127.0.0.1/x', LOG_HMAC_KEY: 'test-only-hmac-key-0123456789abcdef',
      TOTP_ENC_KEY: TEST_TOTP_ENC_KEY, FILE_ENC_KEY: TEST_FILE_ENC_KEY, SHAM_CONTEXT_KEY: TEST_CONTEXT_KEY,
      SMTP_HOST: 'relay.example.test', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FROM: 'pmis@example.test',
      VAPID_PUBLIC_KEY: PUBLIC_KEY, VAPID_PRIVATE_KEY: PRIVATE_KEY, VAPID_SUBJECT: 'mailto:ops@example.test',
    });
    expect('mail' in c).toBe(false);
    expect('webPush' in c).toBe(false);
    // Even a legacy config object still carrying environment values cannot send while the sealed
    // Settings row is off/unreadable: both services fail closed instead of falling back.
    const legacy = {
      ...c,
      mail: { enabled: true, host: 'relay.example.test', port: 587, tls: 'starttls', user: 'u', pass: 'p', fromAddress: 'pmis@example.test', fromHeader: 'pmis@example.test', rejectUnauthorized: true, timeoutMs: 5000, heloName: 'pmis.test' },
      webPush: { enabled: true, publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY, subject: 'mailto:ops@example.test' },
    } as never;
    const noSettings = { client: { $transaction: async () => { throw new Error('settings row unreadable'); } } } as never;
    const mailSvc = new MailService(noSettings, legacy, {} as never);
    expect((await mailSvc.effectiveCfg()).enabled).toBe(false);
    const pushSvc = new PushService(noSettings, {} as never, {} as never, legacy);
    expect((await pushSvc.effectiveVapid()).enabled).toBe(false);
  });

  it('SMTP: off, then entered and switched on in Settings, the test mail sends; off again stops it', async () => {
    const before = await admin.api.call('get', '/admin/mail/status');
    expect(before.body).toMatchObject({ enabled: false, state: 'disabled', settings: null });
    expect((await admin.api.call('post', '/admin/mail/test')).status).toBe(422);
    expect(fake.received.some((r) => r.auth === 'PLAIN env-relay')).toBe(false);

    const saved = await admin.api.call('put', '/admin/mail/transport', {
      enabled: true, reason: 'activate smtp from settings', secret: 'settings-secret-Pass-1',
      config: { host: '127.0.0.1', port: fake.port, tls: 'none', from: 'pmis@sham.test', username: 'settings-relay', allow_plain_auth: true },
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ enabled: true, effective_enabled: true, activation_gate: 'settings', has_secret: true });
    expect(JSON.stringify(saved.body)).not.toContain('settings-secret-Pass-1');

    const status = await admin.api.call('get', '/admin/mail/status');
    expect(status.body.enabled).toBe(true);
    expect(status.body.settings).toMatchObject({ host: '127.0.0.1', port: fake.port, auth: true });

    const test = await admin.api.call('post', '/admin/mail/test');
    expect(test.status).toBe(200);
    expect(test.body.outcome).toBe('sent');
    expect(fake.received.some((r) => r.auth === 'PLAIN settings-relay')).toBe(true);

    const receivedBeforeOff = fake.received.length;
    const off = await admin.api.call('put', '/admin/mail/transport', {
      enabled: false, clear_secret: true, reason: 'switch smtp off and clear its secret', version: saved.body.version,
      config: { host: '127.0.0.1', port: fake.port, tls: 'none', from: 'pmis@sham.test', username: 'settings-relay', allow_plain_auth: true },
    });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ enabled: false, effective_enabled: false, has_secret: false });
    expect((await admin.api.call('get', '/admin/mail/status')).body)
      .toMatchObject({ enabled: false, state: 'disabled', settings: null });
    expect((await admin.api.call('post', '/admin/mail/test')).status).toBe(422);
    expect(fake.received).toHaveLength(receivedBeforeOff);
    expect(fake.received.some((r) => r.auth === 'PLAIN env-relay')).toBe(false);

    // Complete delete from Settings: config and secret both go; nothing revives the channel.
    const deleted = await admin.api.call('put', '/admin/mail/transport', {
      enabled: false, clear_secret: true, reason: 'delete smtp settings completely', version: off.body.version, config: {},
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toMatchObject({ enabled: false, effective_enabled: false, has_secret: false, config: {} });
    expect((await admin.api.call('get', '/admin/mail/status')).body)
      .toMatchObject({ enabled: false, state: 'disabled', settings: null });
    expect((await admin.api.call('post', '/admin/mail/test')).status).toBe(422);
    expect(fake.received).toHaveLength(receivedBeforeOff);
  });

  it('SMTP plain auth: tls none with a username fails closed without allow_plain_auth consent', async () => {
    const cur = await admin.api.call('get', '/admin/mail/transport');
    const saved = await admin.api.call('put', '/admin/mail/transport', {
      enabled: true, reason: 'plain auth without consent must stay off', secret: 'settings-secret-Pass-1',
      version: cur.body.version,
      config: { host: '127.0.0.1', port: fake.port, tls: 'none', from: 'pmis@sham.test', username: 'settings-relay' },
    });
    // The save door itself refuses plain auth without consent (422): nothing is stored switched on.
    expect(saved.status).toBe(422);
    const receivedBefore = fake.received.length;
    expect((await admin.api.call('get', '/admin/mail/status')).body)
      .toMatchObject({ enabled: false, state: 'disabled', settings: null });
    expect((await admin.api.call('post', '/admin/mail/test')).status).toBe(422);
    expect(fake.received).toHaveLength(receivedBefore);
    const deleted = await admin.api.call('put', '/admin/mail/transport', {
      enabled: false, clear_secret: true, reason: 'delete plain-auth probe settings', version: cur.body.version, config: {},
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toMatchObject({ enabled: false, has_secret: false, config: {} });
  });

  it('VAPID: entered and switched on in Settings, browsers subscribe; off again refuses', async () => {
    expect((await user.api.call('get', '/me/push')).body).toMatchObject({ enabled: false, public_key: null });

    const saved = await admin.api.call('put', '/admin/web-push/transport', {
      enabled: true, reason: 'activate web push from settings', secret: PRIVATE_KEY,
      config: { public_key: PUBLIC_KEY, subject: 'mailto:ops@example.test' },
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ enabled: true, effective_enabled: true, activation_gate: 'settings', has_secret: true });
    expect(JSON.stringify(saved.body)).not.toContain(PRIVATE_KEY);

    expect((await user.api.call('get', '/me/push')).body).toMatchObject({ enabled: true, public_key: PUBLIC_KEY });
    const sub = await user.api.call('post', '/me/push/subscribe', {
      endpoint: 'https://push.example.test/activation-12412', keys: { p256dh: 'BPublicKeyForTestingOnly1234567890', auth: 'authsecret12345' },
    });
    expect(sub.status).toBe(200);
    expect((await admin.api.call('get', '/admin/web-push')).body.enabled).toBe(true);
    const prov = await admin.api.call('get', '/admin/push-providers');
    expect(prov.status).toBe(200);
    expect(prov.body.webpush.enabled).toBe(true);

    const off = await admin.api.call('put', '/admin/web-push/transport', {
      enabled: false, reason: 'switch web push off again', version: saved.body.version,
      config: { public_key: PUBLIC_KEY, subject: 'mailto:ops@example.test' },
    });
    expect(off.status).toBe(200);
    expect((await user.api.call('get', '/me/push')).body).toMatchObject({ enabled: false, public_key: null });

    // Clearing the secret also fails closed: no server-environment fallback revives push.
    const cleared = await admin.api.call('put', '/admin/web-push/transport', {
      enabled: false, clear_secret: true, reason: 'clear vapid secret', version: off.body.version,
      config: { public_key: PUBLIC_KEY, subject: 'mailto:ops@example.test' },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.has_secret).toBe(false);
    expect((await user.api.call('get', '/me/push')).body).toMatchObject({ enabled: false, public_key: null });
    expect((await user.api.call('post', '/me/push/subscribe', {
      endpoint: 'https://push.example.test/activation-12412-cleared', keys: { p256dh: 'BPublicKeyForTestingOnly1234567890', auth: 'authsecret12345' },
    })).status).toBe(409);

    // Complete delete from Settings: public key, subject and private key all go; no resurrection.
    const deleted = await admin.api.call('put', '/admin/web-push/transport', {
      enabled: false, clear_secret: true, reason: 'delete vapid settings completely', version: cleared.body.version, config: {},
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toMatchObject({ enabled: false, effective_enabled: false, has_secret: false, config: {} });
    expect((await user.api.call('get', '/me/push')).body).toMatchObject({ enabled: false, public_key: null });
    expect((await admin.api.call('post', '/admin/web-push/test-send')).body)
      .toMatchObject({ ok: false, browsers: 0, sent: 0, failed: 0 });
  });
});
