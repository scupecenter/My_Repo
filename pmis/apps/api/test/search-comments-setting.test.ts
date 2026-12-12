import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Migration 1445, contract 0.15.1445 (ENG-3): the option that includes comments in the global search. Off by default; admin only; reason, If-Match and audit. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
const REASON = 'Let people find comments from the search box';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'search.include_comments'`);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const read = (who: Actor) => who.api.call('get', '/settings/documents/search-comments');
const put = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/documents/search-comments', body, tag === undefined ? {} : { 'If-Match': tag });

describe('comments in search, the option', () => {
  it('is off by default and only an admin reads it', async () => {
    const r = await read(admin);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, version: 0 });
    expect((await read(plain)).status).toBe(403);
  });

  it('is changed only by an admin with a reason and a version, and records before and after', async () => {
    const r = await read(admin);
    expect((await put(plain, { enabled: true, reason: REASON }, etag(r))).status).toBe(403);
    expect((await put(admin, { enabled: true, reason: 'x' }, etag(r))).status).toBe(422);
    expect((await put(admin, { enabled: true, reason: REASON })).status).toBe(428);
    expect((await put(admin, { enabled: 'yes', reason: REASON }, etag(r))).status).toBe(422);
    expect((await put(admin, { enabled: true, reason: REASON }, '"99999"')).status).toBe(412);
    const ok = await put(admin, { enabled: true, reason: REASON }, etag(r));
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ enabled: true });
    const a = (await db.query(`SELECT reason, before, after FROM audit_log WHERE action = 'search_comments_update' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(a.reason).toBe(REASON);
    expect(a.before).toMatchObject({ enabled: false });
    expect(a.after).toMatchObject({ enabled: true });
  });
});
