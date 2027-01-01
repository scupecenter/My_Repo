import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { JobsService } from '../src/jobs/jobs.service';

/**
 * CORE-17 smoke: start the API on the fresh test database, run the
 * registered job passes once, and fail on any failed job_runs row they
 * create (CORE-02/CORE-05 class: jobs failing on every run while the
 * required gates stayed green).
 */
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

describe('CORE-17 job smoke', () => {
  it('registered job passes leave no failed job_runs row', async () => {
    const before = await db.query(
      `SELECT clock_timestamp() AS at`,
    );
    const jobs = app.get(JobsService);
    await jobs.runOnce();
    await jobs.runPolicyTick();
    await jobs.runApprovalEscalationTick();
    const failed = await db.query(
      `SELECT name, error FROM job_runs
        WHERE started_at >= $1 AND outcome = 'failed' ORDER BY started_at`,
      [before.rows[0].at],
    );
    expect(failed.rows).toEqual([]);
  });
});
