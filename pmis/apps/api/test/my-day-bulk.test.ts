import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/** C5-14 (migration 10561, contract 0.15.10561): POST /me/day/bulk — bulk actions from inside the My Day page. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('POST /me/day/bulk', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('post', '/me/day/bulk', { box: 'mentions', action: 'mark_read', ids: [randomUUID()] })).status).toBe(401);
  });
  it('refuses approve and start: they stay in their full screens', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    for (const action of ['approve', 'start']) {
      const res = await a.api.call('post', '/me/day/bulk', { box: 'mentions', action, ids: [randomUUID()] });
      expect(res.status).toBe(422);
    }
  });
  it('marks the caller''s own mentions read, skips ids that are not theirs, and writes one audit row', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const userId = a.user.id;
    const b = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const otherUserId = b.user.id;
    const mine = randomUUID();
    const other = randomUUID();
    await db.query(`INSERT INTO notifications (id, user_id, channel, kind, title, body) VALUES ($1, $2, 'in_app', 'mention', 'bulk test mention', NULL)`, [mine, userId]);
    await db.query(`INSERT INTO notifications (id, user_id, channel, kind, title, body) VALUES ($1, $2, 'in_app', 'mention', 'someone else mention', NULL)`, [other, otherUserId]);
    const before = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'my_day_bulk'`);
    const res = await a.api.call('post', '/me/day/bulk', { box: 'mentions', action: 'mark_read', ids: [mine, other, randomUUID()] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ box: 'mentions', action: 'mark_read', requested: 3, applied: 1, skipped: 2 });
    const after = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'my_day_bulk'`);
    expect(after.rows[0].n).toBe(before.rows[0].n + 1);
    const row = await db.query(`SELECT read_at IS NOT NULL AS read FROM notifications WHERE id = $1`, [mine]);
    expect(row.rows[0].read).toBe(true);
  });
  it('refuses a snooze without until, and a snooze in the past', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    expect((await a.api.call('post', '/me/day/bulk', { box: 'followed', action: 'snooze', ids: [randomUUID()] })).status).toBe(422);
    expect((await a.api.call('post', '/me/day/bulk', { box: 'followed', action: 'snooze', ids: [randomUUID()], until: '2020-01-01' })).status).toBe(422);
  });
  it('the ui.features section my_day carries bulk_max_items (default 50)', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const cur = await a.api.call('get', '/settings/ui-features');
    expect(cur.body.sections.my_day.bulk_max_items).toBe(50);
  });
});
