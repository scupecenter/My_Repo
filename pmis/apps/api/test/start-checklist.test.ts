import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, plainAdmin } from './wf-helpers';

/** Contract 0.15.660: GET /settings/start-checklist is read only, answers every item with its Settings link, and refuses a non-admin. */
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

describe('start checklist (0.15.660)', () => {
  it('answers the items with counts and links, changes nothing, and is admin only', async () => {
    // The suites share one database across parallel files, so a global audit_log count can catch another file's row:
    // assert that this file's own admin wrote nothing (every file has its own users).
    const mine = async (): Promise<number> =>
      (await db.query('SELECT count(*)::int AS c FROM audit_log WHERE actor_id = $1', [admin.user.id])).rows[0].c;
    const before = await mine();
    const res = await admin.api.call('get', '/settings/start-checklist');
    expect(res.status).toBe(200);
    const b = res.body as { items: { key: string; done: boolean; count: number; link: string }[]; done: number; total: number };
    expect(b.total).toBe(9);
    expect(b.items.map((i) => i.key)).toContain('calendar');
    expect(b.items.every((i) => i.link.startsWith('/admin/settings/'))).toBe(true);
    expect(b.done).toBe(b.items.filter((i) => i.done).length);
    expect(await mine()).toBe(before);
    expect((await plain.api.call('get', '/settings/start-checklist')).status).toBe(403);
  });
});
