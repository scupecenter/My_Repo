import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { PUSH_MY_DAY_PAYLOAD, PushService } from '../src/push/push.service';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/** C5-15 (migration 10562, contract 0.15.10562): push notifications specific to the My Day page. */
let off: NestExpressApplication;
let app: NestExpressApplication;
let db: PgClient;
const U = randomUUID().slice(0, 8);
const ep = (n: string) => `https://push.example.test/${U}/${n}`;
const sub = (n: string) => ({ endpoint: ep(n), keys: { p256dh: 'BPublicKeyForTestingOnly1234567890', auth: 'authsecret12345' } });

beforeAll(async () => {
  off = await startApp();
  app = await startApp({ webPush: { enabled: true, publicKey: 'BTestPublicKey', privateKey: 'test-private', subject: 'mailto:ops@example.test' } });
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
  await off.close();
});

describe('My Day push', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('get', '/me/push/my-day')).status).toBe(401);
  });
  it('is off by default for every box, saves the switches, and refuses a stale version', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    const cur = await a.api.call('get', '/me/push/my-day');
    expect(cur.status).toBe(200);
    expect(cur.body).toEqual({ version: 0, boxes: { late: false, due_today: false, awaiting_my_approval: false, mentions: false } });
    const saved = await a.api.call('put', '/me/push/my-day', { boxes: { mentions: true, late: true }, version: 0 });
    expect(saved.status).toBe(200);
    expect(saved.body.boxes).toEqual({ late: true, due_today: false, awaiting_my_approval: false, mentions: true });
    expect(saved.body.version).toBe(1);
    expect((await a.api.call('put', '/me/push/my-day', { boxes: { mentions: false }, version: 0 })).status).toBe(412);
    expect((await a.api.call('put', '/me/push/my-day', { boxes: { approve: true }, version: 1 })).status).toBe(422);
  });
  it('pushes the My Day payload once for a switched-on box, then nothing (the cursor moved), and stays quiet in do-not-disturb', async () => {
    const svc = app.get(PushService);
    const calls: { endpoint: string; payload: string }[] = [];
    svc.send = async (s, payload) => { calls.push({ endpoint: s.endpoint, payload }); return { statusCode: 201 }; };
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    const b = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
    expect((await a.api.call('post', '/me/push/subscribe', sub('m1'))).status).toBe(200);
    expect((await b.api.call('post', '/me/push/subscribe', sub('m2'))).status).toBe(200);
    expect((await a.api.call('put', '/me/push/my-day', { boxes: { mentions: true }, version: 0 })).status).toBe(200);
    await db.query(`UPDATE push_subscriptions SET last_notification_at = now() - interval '1 hour' WHERE endpoint LIKE $1`, [`%/${U}/%`]);
    await db.query(`INSERT INTO notifications (user_id, channel, kind, title, body) VALUES ($1, 'in_app', 'mention', 'SECRET-MENTION-TITLE', 'secret body')`, [a.user.id]);
    await db.query(`INSERT INTO notifications (user_id, channel, kind, title, body) VALUES ($1, 'in_app', 'mention', 'other mention', 'y')`, [b.user.id]);
    const r = await svc.sendMyDayDue();
    expect(r.sent).toBe(1);
    const mine = calls.filter((c) => c.endpoint === ep('m1'));
    expect(mine).toHaveLength(1);
    expect(mine[0].payload).toBe(PUSH_MY_DAY_PAYLOAD);
    expect(mine[0].payload).toContain('/my-work/my-day');
    expect(mine[0].payload).not.toContain('SECRET');
    expect(calls.filter((c) => c.endpoint === ep('m2'))).toHaveLength(0); // b never switched the box on
    calls.length = 0;
    expect((await svc.sendMyDayDue()).sent).toBe(0); // cursor moved: nothing new, nothing sent
    // do-not-disturb: a whole-day window silences the pass, and lifting it lets the next one through
    await db.query(`INSERT INTO notification_user_prefs (user_id, dnd_enabled, dnd_start, dnd_end, dnd_days) VALUES ($1, true, 0, 1439, ARRAY[0,1,2,3,4,5,6]) ON CONFLICT (user_id) DO UPDATE SET dnd_enabled = true, dnd_start = 0, dnd_end = 1439, dnd_days = ARRAY[0,1,2,3,4,5,6]`, [a.user.id]);
    await db.query(`UPDATE push_subscriptions SET last_notification_at = now() - interval '1 hour' WHERE endpoint = $1`, [ep('m1')]);
    await db.query(`INSERT INTO notifications (user_id, channel, kind, title, body) VALUES ($1, 'in_app', 'mention', 'quiet mention', 'y')`, [a.user.id]);
    expect((await svc.sendMyDayDue()).sent).toBe(0);
    await db.query(`UPDATE notification_user_prefs SET dnd_enabled = false WHERE user_id = $1`, [a.user.id]);
    expect((await svc.sendMyDayDue()).sent).toBe(1);
  });
});
