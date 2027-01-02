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
 *
 * Each pass is its own test with an explicit 120s budget (the hookTimeout
 * precedent in vitest.config.mts), not the generic 30s unit timeout: one
 * pass is dozens of sequential job steps over the shared throw-away
 * database, and on main the whole suite runs in a single coverage run
 * after ~950 files have accumulated data in that database, so the three
 * passes together legitimately exceed 30s (2027-01-01 main: the combined
 * test timed out at 30s while the file itself completed in 55.863s; the
 * same test passed on its pull request, where the suite is quartered
 * across 4 shards). The assertion is unchanged and now scoped per pass,
 * so a failed job_runs row still fails the gate and names its pass.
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

async function expectNoFailedJobRuns(runPass: (jobs: JobsService) => Promise<unknown>): Promise<void> {
  const before = await db.query(
    `SELECT clock_timestamp() AS at`,
  );
  await runPass(app.get(JobsService));
  const failed = await db.query(
    `SELECT name, error FROM job_runs
      WHERE started_at >= $1 AND outcome = 'failed' ORDER BY started_at`,
    [before.rows[0].at],
  );
  expect(failed.rows).toEqual([]);
}

describe('CORE-17 job smoke', () => {
  it('daily job pass leaves no failed job_runs row', async () => {
    await expectNoFailedJobRuns((jobs) => jobs.runOnce());
  }, 120_000);

  it('notification policy tick leaves no failed job_runs row', async () => {
    await expectNoFailedJobRuns((jobs) => jobs.runPolicyTick());
  }, 120_000);

  it('approval escalation tick leaves no failed job_runs row', async () => {
    await expectNoFailedJobRuns((jobs) => jobs.runApprovalEscalationTick());
  }, 120_000);
});
