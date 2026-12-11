import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask } from './wf-helpers';

/**
 * FR-6 (0.15.925, no migration): one comment reader for every kind with the comments feature. It must give exactly what the task reader gives, to the same
 * people only: a stranger gets 404 on both. Region 8, shared with nobody else.
 */
const REGION = 8;
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO regions (id, code, name_en, name_ar) VALUES (8, 'T8', 'T8', 'T8'), (9, 'T9', 'T9', 'T9') ON CONFLICT (id) DO NOTHING`);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('one comment reader', () => {
  it('returns the same thread as the task reader, and a stranger gets 404 on both', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION + 1], modules: null });
    await a.api.call('post', `/tasks/${tid}/comments`, { body: 'one reader' });
    const old = await a.api.call('get', `/tasks/${tid}/comments`);
    const one = await a.api.call('get', `/entities/task/${tid}/comments`);
    expect(one.status).toBe(200);
    expect(one.body.items.map((x: any) => x.id)).toEqual(old.body.items.map((x: any) => x.id));
    expect((await stranger.api.call('get', `/tasks/${tid}/comments`)).status).toBe(404);
    expect((await stranger.api.call('get', `/entities/task/${tid}/comments`)).status).toBe(404);
  });

  it('refuses a bad kind or id, a kind without the feature, and follows the Settings switch', async () => {
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const u = '00000000-0000-4000-8000-000000000001';
    expect((await a.api.call('get', `/entities/Bad-Kind/${u}/comments`)).status).toBe(422);
    expect((await a.api.call('get', `/entities/task/not-a-uuid/comments`)).status).toBe(422);
    expect((await a.api.call('get', `/entities/company/${u}/comments`)).status).toBe(404);
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A2', 'open');
    expect((await a.api.call('get', `/entities/task/${tid}/comments`)).status).toBe(200);
    await db.query(`UPDATE entity_features SET is_active = false WHERE code = 'task_comments'`);
    try {
      expect((await a.api.call('get', `/entities/task/${tid}/comments`)).status).toBe(404);
    } finally {
      await db.query(`UPDATE entity_features SET is_active = true WHERE code = 'task_comments'`);
    }
  });
});
