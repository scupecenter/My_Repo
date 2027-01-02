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
    const before = (await db.query('SELECT count(*)::int AS c FROM audit_log')).rows[0].c;
    const res = await admin.api.call('get', '/settings/start-checklist');
    expect(res.status).toBe(200);
    const b = res.body as { items: { key: string; done: boolean; count: number; link: string }[]; done: number; total: number };
    expect(b.total).toBe(14);
    expect(b.items.map((i) => i.key)).toContain('calendar');
    expect(b.items.map((i) => i.key)).toEqual(expect.arrayContaining(['mail_sending', 'web_push', 'background_jobs', 'license', 'backup']));
    expect(b.items.every((i) => i.link.startsWith('/admin/settings/'))).toBe(true);
    expect(b.done).toBe(b.items.filter((i) => i.done).length);
    expect((await db.query('SELECT count(*)::int AS c FROM audit_log')).rows[0].c).toBe(before);
    expect((await plain.api.call('get', '/settings/start-checklist')).status).toBe(403);
  });
});
