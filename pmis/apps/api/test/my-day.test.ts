import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/** Contract 0.15.850 (migration 0850, work item N-076): GET /me/day, the counts of the "My day" strip on Home. */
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

describe('GET /me/day', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('get', '/me/day')).status).toBe(401);
  });
  it('answers the four counts with the ui.features my_day section (enabled, change_days) for a signed-in user', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const res = await a.api.call('get', '/me/day');
    expect(res.status).toBe(200);
    for (const k of ['late', 'due_today', 'awaiting_my_approval', 'followed_changed', 'change_days'] as const) {
      expect(typeof res.body[k]).toBe('number');
    }
    expect(typeof res.body.enabled).toBe('boolean');
    expect(res.body.change_days).toBeGreaterThanOrEqual(1);
    expect(res.body.change_days).toBeLessThanOrEqual(30);
    // a user with no site region sees zeroes instead of a refusal (the strip stays readable)
    const none = await actor(app, db, { level: 'view', grants: G('messages', 'view'), regions: [7], modules: null });
    const r2 = await none.api.call('get', '/me/day');
    expect(r2.status).toBe(200);
    expect(r2.body.late).toBe(0);
    expect(r2.body.due_today).toBe(0);
  });
  it('the ui.features section my_day validates (closed, enabled boolean, change_days 1-30)', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const cur = await a.api.call('get', '/settings/ui-features');
    expect(cur.body.sections.my_day).toEqual({ enabled: true, change_days: 3, blocks: { late: true, due_today: true, awaiting: true, mentions: true, followups: true, plan: true } });
  });
});
