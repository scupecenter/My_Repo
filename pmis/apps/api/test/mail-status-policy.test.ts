import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, loggedIn, makeUser, startApp, superDb } from './helpers';

/**
 * REP2-A4 (contract 0.15.9346, no migration): GET /admin/mail/status reports the mail policy. With SMTP set and the
 * policy off, the screen used to call the channel verified while every notification mail was suppressed at enqueue;
 * the status now carries `policy` (the `mail.policy` switch, the mode, the kinds switched off) so the off state is
 * visible. Mandatory mail (security alerts, test mail) is unchanged: the policy never stops it (0364).
 */
let app: NestExpressApplication;
let db: PgClient;
let saved: unknown;

const policy = (v: object) =>
  // settings.updated_at is NOT NULL with no database default (Prisma @updatedAt is application-level only), so a raw
  // upsert must set it explicitly — otherwise the INSERT path fails with a not-null violation when the row does not
  // exist yet (migration 0364 and admin_save_mail_policy both set it the same way).
  db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ('mail.policy', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [JSON.stringify({ version: 1, enabled: true, mode: 'internal_only', internal_domains: [], kinds: {}, ...v })],
  );

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  saved = (await db.query(`SELECT value FROM settings WHERE key = 'mail.policy'`)).rows[0]?.value ?? null;
  await policy({});
});

afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'mail.policy'`, [JSON.stringify(saved)]);
  else await db.query(`DELETE FROM settings WHERE key = 'mail.policy'`);
  await db.end();
  await app.close();
});

describe('REP2-A4 mail status reports the policy', () => {
  it('reports the policy on by default, with no kinds switched off', async () => {
    const { api } = await adminApi(app, db);
    const st = await api.call('get', '/admin/mail/status');
    expect(st.status).toBe(200);
    expect(st.body.policy).toEqual({ enabled: true, mode: 'internal_only', kinds_off: [] });
  });

  it('reports the policy off and names the kinds switched off, without changing the transport fields', async () => {
    await policy({ enabled: false, kinds: { expiry_radar: { enabled: false, mode: 'inherit' }, task_assigned: { enabled: true, mode: 'inherit' } } });
    const { api } = await adminApi(app, db);
    const st = await api.call('get', '/admin/mail/status');
    expect(st.status).toBe(200);
    expect(st.body.policy).toEqual({ enabled: false, mode: 'internal_only', kinds_off: ['expiry_radar'] });
    expect(st.body).toMatchObject({ enabled: false, state: 'disabled', settings: null });
    await policy({ enabled: true, kinds: { weekly_digest: { enabled: false, mode: 'inherit' } } });
    const on = await api.call('get', '/admin/mail/status');
    expect(on.body.policy).toEqual({ enabled: true, mode: 'internal_only', kinds_off: ['weekly_digest'] });
  });

  it('still refuses the mail screens to a user without the right', async () => {
    const u = await makeUser(db, { assigned: true });
    const api = await loggedIn(app, u);
    expect((await api.call('get', '/admin/mail/status')).status).toBe(403);
  });
});
