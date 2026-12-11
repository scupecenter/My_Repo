import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/** C5-13 (migration 10560, contract 0.15.10560): GET /me/day/meetings — today's meetings from the meetings register. */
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

describe('GET /me/day/meetings', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('get', '/me/day/meetings')).status).toBe(401);
  });
  it('answers available:true with the meetings source and an empty list for a user with no meetings today', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const res = await a.api.call('get', '/me/day/meetings');
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    expect(res.body.source).toBe('meetings');
    expect(typeof res.body.timezone).toBe('string');
    expect(typeof res.body.today).toBe('string');
    expect(res.body.items).toEqual([]);
    expect(res.body.total).toBe(0);
    expect(res.body.more).toBe(0);
  });
  it('the ui.features section my_day validates the meetings keys (meetings_box boolean, meetings_limit 1-24)', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const cur = await a.api.call('get', '/settings/ui-features');
    expect(cur.body.sections.my_day).toEqual({ enabled: true, change_days: 3, meetings_box: true, meetings_limit: 8 });
  });
});
