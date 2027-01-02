import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migration 202701011605 (K-1, DAY1-31): the record-open choice gains an organization default `record_open` (drawer, page;
 * default drawer) in the appearance profile (ui.identity defaults, Settings > Identity). A person without a personal
 * choice sees the organization default; without either, the drawer.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);

/** Test files run in parallel on one shared database, so a version read at the top of a test can be stale by the time of the write (412 before the body is even checked). Read the version right before each write and retry when another file got in between. */
async function putIdentity(who: Actor, body: unknown): Promise<Awaited<ReturnType<Actor['api']['call']>>> {
  let res = await who.api.call('put', '/settings/identity', body, { 'If-Match': String((await who.api.call('get', '/settings/identity')).headers.etag) });
  for (let i = 0; i < 5 && res.status === 412; i += 1) {
    res = await who.api.call('put', '/settings/identity', body, { 'If-Match': String((await who.api.call('get', '/settings/identity')).headers.etag) });
  }
  return res;
}

describe('Settings > Identity: the record-open organization default (202701011605)', () => {
  it('the migration adds the dimension and its drawer default to the database list', async () => {
    const opts = await db.query("SELECT ui_pref_options() -> 'record_open' AS v");
    expect(opts.rows[0].v).toEqual(['drawer', 'page']);
    const defs = await db.query("SELECT ui_pref_defaults() ->> 'record_open' AS v");
    expect(defs.rows[0].v).toBe('drawer');
  });

  it('an admin saves page as the default and back to drawer; an invalid value is refused; a plain user cannot save', async () => {
    const cur = await admin.api.call('get', '/settings/identity');
    expect(cur.status).toBe(200);
    const ok = await putIdentity(admin, {
      default_brand: cur.body.default_brand,
      allow_user_choice: cur.body.allow_user_choice,
      defaults: { ...cur.body.defaults, record_open: 'page' },
      reason: 'Records open on their own page by default',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.defaults.record_open).toBe('page');
    expect((await plain.api.call('get', '/settings/identity')).body.defaults.record_open).toBe('page');
    const bad = await putIdentity(admin, {
      default_brand: cur.body.default_brand,
      allow_user_choice: cur.body.allow_user_choice,
      defaults: { record_open: 'bogus' },
      reason: 'Bad value',
    });
    expect(bad.status).toBe(422);
    expect((await putIdentity(plain, {
      default_brand: cur.body.default_brand,
      allow_user_choice: cur.body.allow_user_choice,
      defaults: { ...cur.body.defaults, record_open: 'drawer' },
      reason: 'Try it',
    })).status).toBe(403);
    const back = await putIdentity(admin, {
      default_brand: cur.body.default_brand,
      allow_user_choice: cur.body.allow_user_choice,
      defaults: { ...cur.body.defaults, record_open: 'drawer' },
      reason: 'Back to the drawer default',
    });
    expect(back.status).toBe(200);
    expect(back.body.defaults.record_open).toBe('drawer');
    expect(etag(back)).not.toBe(etag(cur));
  });
});
