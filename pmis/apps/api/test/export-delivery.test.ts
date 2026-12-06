import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Contract 0.15.4251 (migration 4251): scheduled (pushed) dashboard/report delivery — who else a finished schedule is delivered to. */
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

describe('export schedule delivery', () => {
  it('saves and reads a delivery list, and validates it', async () => {
    const owner = await actor(app, db, { level: 'entry', regions: [5] });
    const other = await makeUser(db, { status: 'active' });
    const saved = await owner.api.call('put', '/exports/schedules', { name: 'FT-16 test', cadence: 'daily', spec: {} });
    expect(saved.status).toBe(200);
    const schedule = (saved.body.items as { id: string; name: string }[]).find((x) => x.name === 'FT-16 test');
    expect(schedule).toBeDefined();
    const id = schedule!.id;

    const empty = await owner.api.call('get', `/exports/schedules/${id}/delivery`);
    expect(empty.status).toBe(200);
    expect(empty.body.emails).toEqual([]);
    expect(empty.body.push).toBe(false);

    const bad = await owner.api.call('put', `/exports/schedules/${id}/delivery`, { emails: ['not-an-email'], user_ids: [], push: false });
    expect(bad.status).toBe(422);
    const badUser = await owner.api.call('put', `/exports/schedules/${id}/delivery`, { emails: [], user_ids: ['00000000-0000-0000-0000-000000000000'], push: false });
    expect(badUser.status).toBe(422);

    const set = await owner.api.call('put', `/exports/schedules/${id}/delivery`, { emails: [other.email], user_ids: [owner.user.id], push: true });
    expect(set.status).toBe(200);
    expect(set.body.emails).toEqual([other.email.toLowerCase()]);
    expect(set.body.user_ids).toEqual([owner.user.id]);
    expect(set.body.push).toBe(true);

    const again = await owner.api.call('get', `/exports/schedules/${id}/delivery`);
    expect(again.body.emails).toEqual([other.email.toLowerCase()]);

    // another owner sees nothing of this delivery, and an unknown schedule is not found
    const stranger = await actor(app, db, { level: 'entry', regions: [5] });
    const foreign = await stranger.api.call('get', `/exports/schedules/${id}/delivery`);
    expect(foreign.status).toBe(200);
    expect(foreign.body.emails).toEqual([]);
    const missing = await owner.api.call('put', '/exports/schedules/00000000-0000-0000-0000-000000000000/delivery', { emails: [], user_ids: [], push: false });
    expect(missing.status).toBe(404);
  });
});
