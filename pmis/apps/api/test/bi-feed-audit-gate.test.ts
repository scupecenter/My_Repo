import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';

/* Migration 9462: bi_feed_audit_read() proves its caller in the database: a signed-in person; a signed job (even bi_feed) cannot write the audit row. */

let db: PgClient;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  userId = (await makeUser(db)).id;
});
afterAll(async () => {
  await db.end();
});

const audit = async (who: { job?: string; user?: string } | null): Promise<void> => {
  await db.query('BEGIN');
  try {
    if (who?.job) await beginAs(db, null, { via: 'job', jobName: who.job });
    else if (who?.user) await beginAs(db, who.user);
    await db.query(`SELECT bi_feed_audit_read('zz_gate_ds', 3, 1, NULL)`);
    await db.query('ROLLBACK');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};

describe('bi_feed_audit_read gate', () => {
  it('refuses no session and every signed job; accepts a signed-in person', async () => {
    await expect(audit(null)).rejects.toThrow(/permission denied/);
    await expect(audit({ job: 'expiry_radar' })).rejects.toThrow(/permission denied/);
    await expect(audit({ job: 'bi_feed' })).rejects.toThrow(/permission denied/);
    await audit({ user: userId });
  });
  it('still rejects a bad dataset key for an allowed caller', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, userId);
      await expect(db.query(`SELECT bi_feed_audit_read('Bad Key', 1, 1, NULL)`)).rejects.toThrow(/not a dataset key/);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
