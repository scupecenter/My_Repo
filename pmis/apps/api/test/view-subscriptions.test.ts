import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, Actor } from './wf-helpers';

/**
 * F10 (migration 9523, contract 0.15.9523): subscribe to a saved view. In-app notices only: view_changed (instant mode, never to the person who changed
 * the view) and view_digest (one per person per day, digest mode). A view the caller cannot read cannot be subscribed to (404).
 */
const TAG = randomBytes(3).toString('hex');
let app: NestExpressApplication;
let db: PgClient;

const SITES_VIEW: [string, string][] = [['sites', 'view']];
const LEAD: [string, string][] = [['sites', 'view'], ['issues', 'view'], ['views', 'create'], ['views', 'share']];

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const notes = async (userId: string, kind: string) => (await db.query('SELECT title, body, channel::text AS channel FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at, id', [userId, kind])).rows;

async function sharedView(lead: Actor, with_: Actor[], name: string): Promise<{ id: string; version: number }> {
  const res = await lead.api.call('post', '/saved-views', { screen_key: 'sites', name: `${name} ${TAG}`, filters: {}, audience: { user_ids: with_.map((a) => a.user.id) } });
  expect(res.status).toBe(201);
  return { id: res.body.id as string, version: res.body.version as number };
}
const rename = (lead: Actor, id: string, version: number, name: string) =>
  lead.api.call('patch', `/saved-views/${id}`, { name: `${name} ${TAG}`, reason: 'testing' }, { 'If-Match': `"${version}"` });

describe('view subscriptions', () => {
  it('needs a session and a readable view; a private view of someone else answers 404 and writes nothing', async () => {
    const ann = await actor(app, db, { grants: SITES_VIEW });
    const ben = await actor(app, db, { grants: SITES_VIEW });
    const priv = await ann.api.call('post', '/saved-views', { screen_key: 'sites', name: `Private ${TAG}`, filters: {} });
    expect(priv.status).toBe(201);
    const id = priv.body.id as string;
    expect((await ben.api.call('put', `/saved-views/${id}/subscription`, { mode: 'changes' })).status).toBe(404);
    expect((await ben.api.call('post', `/saved-views/${id}/subscription/seen`)).status).toBe(404);
    expect((await ben.api.call('put', `/saved-views/not-a-uuid/subscription`, {})).status).toBe(404);
    expect((await ann.api.call('put', `/saved-views/${id}/subscription`, { mode: 'weekly' })).status).toBe(422);
    expect((await db.query('SELECT 1 FROM view_subscriptions WHERE user_id = $1', [ben.user.id])).rowCount).toBe(0);
    // the owner can subscribe to her own view
    const own = await ann.api.call('put', `/saved-views/${id}/subscription`, {});
    expect(own.status).toBe(200);
    expect(own.body).toMatchObject({ view_id: id, mode: 'changes', changed: false });
  });

  it('instant mode: one in-app notice to the other subscriber, none to the person who changed it; seen clears the marker', async () => {
    const lead = await actor(app, db, { grants: LEAD });
    const ben = await actor(app, db, { grants: SITES_VIEW });
    const v = await sharedView(lead, [ben], 'Watch');
    expect((await ben.api.call('put', `/saved-views/${v.id}/subscription`, { mode: 'changes' })).status).toBe(200);
    expect((await lead.api.call('put', `/saved-views/${v.id}/subscription`, { mode: 'changes' })).status).toBe(200);
    expect((await rename(lead, v.id, v.version, 'Watch 2')).status).toBe(200);

    const got = await notes(ben.user.id, 'view_changed');
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ channel: 'in_app' });
    expect(got[0]!.title).toContain('Watch 2');
    expect(await notes(lead.user.id, 'view_changed')).toEqual([]);

    const mine = await ben.api.call('get', '/me/view-subscriptions');
    expect(mine.status).toBe(200);
    expect(mine.body.items.find((x: { view_id: string }) => x.view_id === v.id)).toMatchObject({ changed: true, mode: 'changes', version: v.version + 1 });
    const seen = await ben.api.call('post', `/saved-views/${v.id}/subscription/seen`);
    expect(seen.status).toBe(200);
    expect(seen.body.changed).toBe(false);

    // unsubscribed: the next change tells nobody
    expect((await ben.api.call('delete', `/saved-views/${v.id}/subscription`)).status).toBe(204);
    expect((await rename(lead, v.id, v.version + 1, 'Watch 3')).status).toBe(200);
    expect(await notes(ben.user.id, 'view_changed')).toHaveLength(1);
  });

  it('digest mode: no instant notice; the daily step writes one notice per person and day, and only for what changed', async () => {
    const lead = await actor(app, db, { grants: LEAD });
    const ben = await actor(app, db, { grants: SITES_VIEW });
    const v = await sharedView(lead, [ben], 'Digest');
    expect((await ben.api.call('put', `/saved-views/${v.id}/subscription`, { mode: 'digest' })).status).toBe(200);
    expect((await rename(lead, v.id, v.version, 'Digest 2')).status).toBe(200);
    expect(await notes(ben.user.id, 'view_changed')).toEqual([]);

    const day = '2031-05-06';
    await db.query('SELECT view_digest_notify($1::date)', [day]);
    const got = await notes(ben.user.id, 'view_digest');
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ title: `Saved view digest for ${day}`, channel: 'in_app' });
    expect(got[0]!.body).toContain('Digest 2');
    // safe to repeat, and nothing new to say the next day
    await db.query('SELECT view_digest_notify($1::date)', [day]);
    await db.query('SELECT view_digest_notify($1::date)', ['2031-05-07']);
    expect(await notes(ben.user.id, 'view_digest')).toHaveLength(1);
  });

  it('a view that stops being readable drops out of the list and sends nothing', async () => {
    const lead = await actor(app, db, { grants: LEAD });
    const ben = await actor(app, db, { grants: SITES_VIEW });
    const v = await sharedView(lead, [ben], 'Gone');
    expect((await ben.api.call('put', `/saved-views/${v.id}/subscription`, {})).status).toBe(200);
    const off = await lead.api.call('post', `/saved-views/${v.id}/deactivate`, { reason: 'testing' }, { 'If-Match': '*' });
    expect(off.status).toBe(200);
    const mine = await ben.api.call('get', '/me/view-subscriptions');
    expect(mine.body.items.map((x: { view_id: string }) => x.view_id)).not.toContain(v.id);
    expect(await notes(ben.user.id, 'view_changed')).toEqual([]);
    expect((await ben.api.call('delete', `/saved-views/${v.id}/subscription`)).status).toBe(204); // can still leave
  });
});
