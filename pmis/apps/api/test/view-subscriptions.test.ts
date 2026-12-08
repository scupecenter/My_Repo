import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Migration 1163 (FR-11): view_subscriptions exists, is row-secured, and its functions are registered; the digest writes only through view_digest_post. */
let db: PgClient;
let app: NestExpressApplication;
const TAG = randomBytes(3).toString('hex');
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('view subscriptions (1163)', () => {
  it('has the table with row security forced and the four functions', async () => {
    const t = await db.query(`SELECT relrowsecurity AS rls, relforcerowsecurity AS frc FROM pg_class WHERE relname = 'view_subscriptions'`);
    expect(t.rows[0]).toEqual({ rls: true, frc: true });
    const f = await db.query(`SELECT proname FROM pg_proc WHERE proname IN ('view_subscribe','view_unsubscribe','view_subscriptions_list','view_digest_post') ORDER BY 1`);
    expect(f.rows.map((r) => r.proname)).toEqual(['view_digest_post', 'view_subscribe', 'view_subscriptions_list', 'view_unsubscribe']);
  });
  it('is on the data reset keep list', async () => {
    const r = await db.query(`SELECT position('''view_subscriptions''' IN pg_get_functiondef('public.data_reset_plan()'::regprocedure)) AS p`);
    expect(r.rows[0].p).toBeGreaterThan(0);
  });
});

describe('subscribing, listing, digests and privacy (1163)', () => {
  const SITES_VIEW: [string, string][] = [['sites', 'view']];
  const mk = (a: Awaited<ReturnType<typeof actor>>, name: string) => a.api.call('post', '/saved-views', { screen_key: 'sites', name: `${name} ${TAG}`, filters: { bucket: 'late' } });

  it('subscribes, changes the frequency, lists, and unsubscribes; a stranger cannot subscribe to my private view', async () => {
    const ann = await actor(app, db, { grants: SITES_VIEW });
    const ben = await actor(app, db, { grants: SITES_VIEW });
    const id = (await mk(ann, 'Late')).body.id as string;
    expect((await ann.api.call('put', `/saved-views/${id}/subscription`, { frequency: 'weekly' })).body).toEqual({ view_id: id, frequency: 'weekly' });
    expect((await ann.api.call('put', `/saved-views/${id}/subscription`, { frequency: 'daily' })).body).toEqual({ view_id: id, frequency: 'daily' });
    expect((await ann.api.call('put', `/saved-views/${id}/subscription`, { frequency: 'hourly' })).status).toBe(422);
    const list = await ann.api.call('get', '/me/view-subscriptions');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ view_id: id, frequency: 'daily', due: true, last_count: null });
    expect((await ben.api.call('put', `/saved-views/${id}/subscription`, { frequency: 'daily' })).status).toBe(404);
    expect((await ben.api.call('get', '/me/view-subscriptions')).body.items).toHaveLength(0);
    expect((await ann.api.call('delete', `/saved-views/${id}/subscription`)).body).toEqual({ view_id: id, frequency: null });
    expect((await ann.api.call('get', '/me/view-subscriptions')).body.items).toHaveLength(0);
  });

  it('writes one digest per due subscription, shows the change next time, writes nothing when not due, and ignores a view that is not subscribed', async () => {
    const ann = await actor(app, db, { grants: SITES_VIEW });
    const id = (await mk(ann, 'Digest')).body.id as string;
    const other = (await mk(ann, 'Not subscribed')).body.id as string;
    await ann.api.call('put', `/saved-views/${id}/subscription`, { frequency: 'daily' });
    const notes = async () => (await db.query(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'daily_digest' ORDER BY created_at, id`, [ann.user.id])).rows.map((r) => r.body as string);
    expect((await ann.api.call('post', '/me/view-subscriptions/digest', { items: [{ view_id: id, count: 7 }, { view_id: other, count: 3 }] })).body).toEqual({ written: 1 });
    expect(await notes()).toEqual(['7 matching now']);
    expect((await ann.api.call('post', '/me/view-subscriptions/digest', { items: [{ view_id: id, count: 9 }] })).body).toEqual({ written: 0 }); // not due yet
    await db.query(`UPDATE view_subscriptions SET last_digest_at = now() - interval '24 hours' WHERE user_id = $1 AND view_id = $2`, [ann.user.id, id]);
    expect((await ann.api.call('post', '/me/view-subscriptions/digest', { items: [{ view_id: id, count: 9 }] })).body).toEqual({ written: 1 });
    expect(await notes()).toEqual(['7 matching now', '9 matching now, +2 since the last digest.']);
    expect((await ann.api.call('post', '/me/view-subscriptions/digest', { items: [{ view_id: id, count: -1 }] })).status).toBe(422);
  });

  it('refuses a 21st subscribed view', async () => {
    const ann = await actor(app, db, { grants: SITES_VIEW });
    for (let i = 0; i < 20; i++) {
      const id = (await mk(ann, `Cap ${i}`)).body.id as string;
      expect((await ann.api.call('put', `/saved-views/${id}/subscription`, { frequency: 'daily' })).status).toBe(200);
    }
    const extra = (await mk(ann, 'Cap extra')).body.id as string;
    expect((await ann.api.call('put', `/saved-views/${extra}/subscription`, { frequency: 'daily' })).status).toBe(422);
  });
});
