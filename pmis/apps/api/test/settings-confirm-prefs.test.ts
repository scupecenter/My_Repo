import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeUser, startApp, superDb, TestUser } from './helpers';

/**
 * Migration 10180, contract 0.15.10180: the confirmation preferences are personal appearance dimensions
 * (show_confirmations on/off, confirm_countdown 0/3/5/8/10/15/30 seconds) on PATCH /me/profile ui_prefs — the same
 * door, validation and audit as every other ui_pref dimension, no new endpoint and no new permission.
 */
let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const etagOf = async (api: Api): Promise<string> => {
  const r = await api.call('get', '/me/profile');
  expect(r.status).toBe(200);
  return r.headers.etag as string;
};

describe('profile: confirmation preferences (10180)', () => {
  it('a new user reads the shipped defaults (confirmations on, 5-second countdown)', async () => {
    const u: TestUser = await makeUser(db, { assigned: true });
    const api = await loggedIn(app, u);
    const r = await api.call('get', '/me/profile');
    expect(r.status).toBe(200);
    expect(r.body.appearance).toMatchObject({ show_confirmations: 'on', confirm_countdown: '5' });
  });

  it('saves both dimensions, refuses values outside their lists, and audits the change', async () => {
    const u: TestUser = await makeUser(db, { assigned: true });
    const api = await loggedIn(app, u);
    const badCountdown = await api.call('patch', '/me/profile',
      { ui_prefs: { confirm_countdown: '7' } }, { 'If-Match': await etagOf(api) });
    expect(badCountdown.status).toBe(422);
    const badShow = await api.call('patch', '/me/profile',
      { ui_prefs: { show_confirmations: 'maybe' } }, { 'If-Match': await etagOf(api) });
    expect(badShow.status).toBe(422);
    const r = await api.call('patch', '/me/profile',
      { ui_prefs: { show_confirmations: 'off', confirm_countdown: '15' } }, { 'If-Match': await etagOf(api) });
    expect(r.status).toBe(200);
    expect(r.body.appearance).toMatchObject({ show_confirmations: 'off', confirm_countdown: '15' });
    const again = await api.call('get', '/me/profile');
    expect(again.body.appearance).toMatchObject({ show_confirmations: 'off', confirm_countdown: '15' });
    expect(again.body.ui_prefs).toMatchObject({ show_confirmations: 'off', confirm_countdown: '15' });
    const rows = (await db.query(
      "SELECT before, after FROM audit_log WHERE action = 'profile_updated' AND actor_id = $1 ORDER BY id DESC LIMIT 1", [u.id])).rows;
    expect(rows.length).toBe(1);
    expect(rows[0].after.ui_prefs).toMatchObject({ show_confirmations: 'off', confirm_countdown: '15' });
    const back = await api.call('patch', '/me/profile',
      { ui_prefs: { show_confirmations: 'on', confirm_countdown: '5' } }, { 'If-Match': await etagOf(api) });
    expect(back.status).toBe(200);
  });
});
