import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, plainAdmin } from './wf-helpers';

/** Contract 0.15.4840 (U-09 step 5): GET /locks/open reads locks_open, writes nothing, narrows by kind and refuses a non-admin. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('open lock list (0.15.4840)', () => {
  it('answers the open locks, changes nothing, narrows by kind and is admin only', async () => {
    const before = (await db.query('SELECT count(*)::int AS c FROM audit_log')).rows[0].c;
    const res = await admin.api.call('get', '/locks/open');
    expect(res.status).toBe(200);
    const b = res.body as { items: { kind: string; target: string; locked_at: string }[]; truncated: boolean };
    expect(Array.isArray(b.items)).toBe(true);
    expect(typeof b.truncated).toBe('boolean');
    const narrow = await admin.api.call('get', '/locks/open?kind=no_such_kind');
    expect(narrow.status).toBe(200);
    expect((narrow.body as { items: unknown[] }).items).toEqual([]);
    expect((await db.query('SELECT count(*)::int AS c FROM audit_log')).rows[0].c).toBe(before);
    expect((await plain.api.call('get', '/locks/open')).status).toBe(403);
  });
});
