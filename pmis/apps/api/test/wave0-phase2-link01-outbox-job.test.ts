import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';

/**
 * Wave 0 LINK-01 (migration 202612311243): the signed automation_event_bus
 * job reaches the same automation doors as automation_flows. The pending,
 * fire and notify guards accept exactly those two signed job names; any
 * other job name and a context with no job are still refused. Calls run
 * inside a transaction that is always rolled back, so no rule fires and
 * no outbox row is drained by this suite.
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

async function inJob<T>(jobName: string | null, run: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await db.query('SET LOCAL ROLE sham_app');
    if (jobName === null) {
      await beginAs(db, null, {});
    } else {
      await beginAs(db, null, { via: 'job', jobName });
    }
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
}

const MISSING_RULE = randomUUID();

describe('LINK-01 automation doors accept both signed job names', () => {
  it.each(['automation_flows', 'automation_event_bus'])(
    'pending, fire and notify pass the guard for %s',
    async (jobName) => {
      await inJob(jobName, async () => {
        const pending = await db.query('SELECT count(*)::int AS n FROM automation_flows_pending()');
        expect(pending.rows[0].n).toBeGreaterThanOrEqual(0);
        const one = await db.query('SELECT count(*)::int AS n FROM automation_flow_pending($1::uuid)', [MISSING_RULE]);
        expect(one.rows[0].n).toBe(0);
        const fire = await db.query('SELECT automation_flow_fire($1::uuid, $2, $3) AS n', [
          MISSING_RULE,
          'link01-probe',
          'link01-probe',
        ]);
        expect(Number(fire.rows[0].n)).toBe(0);
        const notify = await db.query(
          `SELECT automation_flow_notify($1::uuid, 'link01-probe', 'link01-probe', NULL,
             '{"en":"probe","ar":"probe"}'::jsonb, '{"en":"probe","ar":"probe"}'::jsonb,
             NULL, 'sites', '{"type":"explicit"}'::jsonb, NULL) AS n`,
          [MISSING_RULE],
        );
        expect(Number(notify.rows[0].n)).toBe(0);
      });
    },
  );

  it('refuses a third job name and a context with no job', async () => {
    await inJob('mail_send', async () => {
      await expect(db.query('SELECT count(*) FROM automation_flows_pending()')).rejects.toThrow(
        /automation job or a System Admin required/,
      );
    });
    await inJob(null, async () => {
      await expect(
        db.query('SELECT automation_flow_fire($1::uuid, $2, $3) AS n', [MISSING_RULE, 'link01-probe', 'link01-probe']),
      ).rejects.toThrow(/automation job, the event intake or a System Admin required/);
    });
  });
});
