import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, loggedIn, makeAdmin, startApp, superDb } from './helpers';

/**
 * Audit 2026-12-08 (job-registry): pausing a security tick of the scheduler registry is a security-relevant act and needs a recent step-up;
 * every other switch stays a plain settings edit. The guard runs before the database door.
 */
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

const pause = (code: string) => ({ jobs: [{ code, is_active: false }], reason: 'audit: pause a security tick' });

describe('PUT /settings/job-registry - security tick step-up', () => {
  it('pausing malware_rescan without a step-up answers 401 step_up_required and writes nothing', async () => {
    const plain = await loggedIn(app, await makeAdmin(db));
    const res = await plain.call('put', '/settings/job-registry', pause('malware_rescan'));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('step_up_required');
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'job_registry_update' AND reason = 'audit: pause a security tick'`);
    expect(audit.rows[0].n).toBe(0);
  });

  it('with a step-up the guard passes (the door itself then answers; malware_rescan is not a registered tick on this build)', async () => {
    const { api } = await adminApi(app, db);
    const res = await api.call('put', '/settings/job-registry', pause('malware_rescan'));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('validation_failed');
  });

  it('pausing an ordinary tick stays a plain settings edit (no step-up asked)', async () => {
    const plain = await loggedIn(app, await makeAdmin(db));
    try {
      const res = await plain.call('put', '/settings/job-registry', pause('daily_digest'));
      expect(res.status).toBe(200);
    } finally {
      const back = await plain.call('put', '/settings/job-registry', { jobs: [{ code: 'daily_digest', is_active: true }], reason: 'audit: restore the tick' });
      expect(back.status).toBe(200);
    }
  });
});
