import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 6203 (ML-07): alert_rules_job_summary() answers only inside the signed background-job context named alert_rules with no signed-in person.
 */
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

describe('alert_rules_job_summary (6203)', () => {
  it('answers the alert_rules job with the enabled count and the count per kind', async () => {
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'alert_rules' });
    const r = (await db.query('SELECT alert_rules_job_summary() AS s')).rows[0].s as { rules_enabled: number; by_kind: Record<string, number> };
    expect(typeof r.rules_enabled).toBe('number');
    expect(Object.values(r.by_kind).reduce((a, b) => a + b, 0)).toBe(r.rules_enabled);
    await db.query('ROLLBACK');
  });

  it('refuses a signed-in person, another job and a plain request', async () => {
    const refused = async (setup: () => Promise<unknown>) => {
      await db.query('BEGIN');
      await setup();
      await expect(db.query('SELECT alert_rules_job_summary()')).rejects.toThrow(/alert_rules job only/);
      await db.query('ROLLBACK');
    };
    await refused(() => beginAs(db, adminId));
    await refused(() => beginAs(db, adminId, { via: 'job', jobName: 'alert_rules' }));
    await refused(() => beginAs(db, null, { via: 'job', jobName: 'daily_digest' }));
    await refused(() => beginAs(db, null, { via: 'manual' }));
  });
});
