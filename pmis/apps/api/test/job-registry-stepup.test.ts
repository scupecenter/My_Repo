import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Switching a scheduled job off (malware_rescan among them) needs a recent password check. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

describe('PUT /settings/job-registry', () => {
  it('is refused without a step-up and accepted after one', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const read = await api.call('get', '/settings/job-registry');
    expect(read.status).toBe(200);
    const body = { version: read.body.version, jobs: [{ code: 'malware_rescan', is_active: false }], reason: 'test: stop the rescan' };
    const refused = await api.call('put', '/settings/job-registry', body);
    expect(refused.status).toBe(401);
    expect(refused.body.code).toBe('step_up_required');
    expect((await api.stepUp(admin.password)).status).toBe(200);
    const ok = await api.call('put', '/settings/job-registry', body);
    expect(ok.status).toBe(200);
    const back = await api.call('put', '/settings/job-registry', { version: ok.body.version, jobs: [{ code: 'malware_rescan', is_active: true }], reason: 'test: switch it back' });
    expect(back.status).toBe(200);
  });
});
