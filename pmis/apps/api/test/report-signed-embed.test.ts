import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
import {
  hashEmbedPassword,
  passwordStrength,
  verifyEmbedPassword,
} from '../src/reports/report-signed-embed.password';

/**
 * Migration 10324 (C1-17): view limit + optional password on signed embeds.
 * The pure password module is covered without a database; the HTTP surface
 * runs against the test database like the dashboard-shares suite (advisory
 * lock 770324 serialises this file against the other report suites).
 * The public open routes need no session (@Public); the test calls them
 * through the admin client, which is equivalent — the door, not the
 * session, decides.
 */
describe('embed passwords (pure)', () => {
  it('hashes with a random salt and verifies only the right password', () => {
    const a = hashEmbedPassword('correct-horse-1');
    const b = hashEmbedPassword('correct-horse-1');
    expect(a.hash).toHaveLength(128);
    expect(a.salt).toHaveLength(32);
    expect(a.hash).not.toBe(b.hash);
    expect(a.salt).not.toBe(b.salt);
    expect(verifyEmbedPassword('correct-horse-1', a.hash, a.salt)).toBe(true);
    expect(verifyEmbedPassword('correct-horse-2', a.hash, a.salt)).toBe(false);
    expect(verifyEmbedPassword('correct-horse-1', a.hash, b.salt)).toBe(false);
  });
  it('reports the strength hint (minimum length, a digit, a letter)', () => {
    expect(passwordStrength('short', 8).ok).toBe(false);
    expect(passwordStrength('longenough', 8).issues).toContain('a digit');
    expect(passwordStrength('12345678', 8).issues).toContain('a letter');
    expect(passwordStrength('correct-horse-1', 8).ok).toBe(true);
  });
});

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770324)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770324)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/reports/signed-embeds';
const SNAPSHOT = { rows: [{ site: 'A', progress: 40 }, { site: 'B', progress: 55 }] };
const REASON = 'C1-17 test: signed embed checks.';

async function createEmbed(body: Record<string, unknown>) {
  const res = await admin.api.call('post', PATH, { body: { report_key: 'c1-17-test-report', snapshot: SNAPSHOT, days: 30, reason: REASON, ...body } });
  expect(res.status).toBe(200);
  return res.body as { id: string; token: string; has_password: boolean; max_views: number | null; open_count: number };
}

describe('signed embed routes (10324)', () => {
  it('reads the settings defaults', async () => {
    const cfg = await admin.api.call('get', `${PATH}/settings`);
    expect(cfg.status).toBe(200);
    expect(cfg.body.max_views_cap).toBe(1000);
    expect(cfg.body.min_password_length).toBe(8);
    expect(cfg.body.max_failed_attempts).toBe(5);
    expect(cfg.body.lock_minutes).toBe(30);
    expect(cfg.body.rate_per_minute).toBe(30);
    expect(cfg.body.notify_at_pct).toBe(80);
  });

  it('creates an embed without a password and opens it with no limit', async () => {
    const e = await createEmbed({ label: 'Monthly progress' });
    expect(e.token).toHaveLength(32);
    expect(e.has_password).toBe(false);
    expect(e.max_views).toBeNull();
    const meta = await admin.api.call('get', `/public/reports/${e.token}`);
    expect(meta.status).toBe(200);
    expect(meta.body.has_password).toBe(false);
    expect(meta.body.label).toBe('Monthly progress');
    const open = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: {} });
    expect(open.status).toBe(200);
    expect(open.body.ok).toBe(true);
    expect(open.body.snapshot).toEqual(SNAPSHOT);
    expect(open.body.row_count).toBe(2);
    expect(open.body.open_count).toBe(1);
    await admin.api.call('post', `${PATH}/${e.id}/revoke`, { body: { reason: REASON } });
    const gone = await admin.api.call('get', `/public/reports/${e.token}`);
    expect(gone.status).toBe(410);
  });

  it('enforces the view limit: at the limit the embed answers "not found" and revokes itself', async () => {
    const e = await createEmbed({ max_views: 2 });
    const first = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: {} });
    expect(first.status).toBe(200);
    expect(first.body.open_count).toBe(1);
    const second = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: {} });
    expect(second.status).toBe(200);
    expect(second.body.open_count).toBe(2);
    const third = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: {} });
    expect(third.status).toBe(410);
    const meta = await admin.api.call('get', `/public/reports/${e.token}`);
    expect(meta.status).toBe(410);
    const list = await admin.api.call('get', PATH);
    expect(list.status).toBe(200);
    const mine = (list.body as { id: string; revoked_at: string | null }[]).find((x) => x.id === e.id);
    expect(mine?.revoked_at).not.toBeNull();
  });

  it('refuses a limit below the opens already counted', async () => {
    const e = await createEmbed({ max_views: 5 });
    await admin.api.call('post', `/public/reports/${e.token}/open`, { body: {} });
    await admin.api.call('post', `/public/reports/${e.token}/open`, { body: {} });
    const res = await admin.api.call('put', `${PATH}/${e.id}/limit`, { body: { max_views: 1, reason: REASON } });
    expect(res.status).toBe(422);
    await admin.api.call('post', `${PATH}/${e.id}/revoke`, { body: { reason: REASON } });
  });

  it('asks for the password, refuses the wrong one, and opens with the right one', async () => {
    const e = await createEmbed({ password: 'correct-horse-1' });
    expect(e.has_password).toBe(true);
    const meta = await admin.api.call('get', `/public/reports/${e.token}`);
    expect(meta.body.has_password).toBe(true);
    const noPassword = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: {} });
    expect(noPassword.status).toBe(401);
    expect(noPassword.body.reason).toBe('password_required');
    const wrong = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: { password: 'correct-horse-2' } });
    expect(wrong.status).toBe(401);
    expect(wrong.body.reason).toBe('wrong_password');
    expect(wrong.body.attempts_left).toBe(4);
    const right = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: { password: 'correct-horse-1' } });
    expect(right.status).toBe(200);
    expect(right.body.open_count).toBe(1);
    await admin.api.call('post', `${PATH}/${e.id}/revoke`, { body: { reason: REASON } });
  });

  it('locks the embed after five failed password attempts', async () => {
    const e = await createEmbed({ password: 'correct-horse-1' });
    for (let i = 0; i < 5; i += 1) {
      const wrong = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: { password: 'wrong-password' } });
      expect(wrong.status).toBe(401);
      expect(wrong.body.attempts_left).toBe(4 - i);
    }
    const locked = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: { password: 'correct-horse-1' } });
    expect(locked.status).toBe(403);
    expect(locked.body.reason).toBe('locked');
    expect(locked.body.locked_until).not.toBeNull();
    await admin.api.call('post', `${PATH}/${e.id}/revoke`, { body: { reason: REASON } });
  });

  it('rotates the password (the old one stops working) and removes it', async () => {
    const e = await createEmbed({});
    const set = await admin.api.call('post', `${PATH}/${e.id}/password`, { body: { password: 'first-password-1', reason: REASON } });
    expect(set.status).toBe(200);
    expect(set.body.has_password).toBe(true);
    const first = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: { password: 'first-password-1' } });
    expect(first.status).toBe(200);
    const rotate = await admin.api.call('post', `${PATH}/${e.id}/password`, { body: { password: 'second-password-2', reason: REASON } });
    expect(rotate.status).toBe(200);
    const old = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: { password: 'first-password-1' } });
    expect(old.status).toBe(401);
    const fresh = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: { password: 'second-password-2' } });
    expect(fresh.status).toBe(200);
    const remove = await admin.api.call('delete', `${PATH}/${e.id}/password`, { body: { reason: REASON } });
    expect(remove.status).toBe(200);
    expect(remove.body.has_password).toBe(false);
    const open = await admin.api.call('post', `/public/reports/${e.token}/open`, { body: {} });
    expect(open.status).toBe(200);
    await admin.api.call('post', `${PATH}/${e.id}/revoke`, { body: { reason: REASON } });
  });

  it('answers 404 for an unknown token', async () => {
    const res = await admin.api.call('get', '/public/reports/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(res.status).toBe(404);
  });
});
