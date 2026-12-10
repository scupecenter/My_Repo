import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** Migration 1532: contract_and_end_reminders(). Off by default; the two keys sit inside expiry.radar. Needs a database. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
  // Migration 1532 doors contract_and_end_reminders behind a signed context: this suite calls it as the expiry_radar job.
  await db.query('BEGIN');
  await beginAs(db, null, { via: 'job', jobName: 'expiry_radar' });
});
afterAll(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

describe('contract_and_end_reminders', () => {
  it('is off by default and writes nothing', async () => {
    const v = (await db.query(`SELECT value FROM settings WHERE key = 'expiry.radar'`)).rows[0].value as Record<string, { enabled?: boolean }>;
    expect(v.contract_payments?.enabled).toBe(false);
    expect(v.delegation_ends?.enabled).toBe(false);
    const n = (await db.query('SELECT contract_and_end_reminders() AS n')).rows[0].n as number;
    expect(n).toBe(0);
  });
  it('is safe to repeat', async () => {
    await db.query('SELECT contract_and_end_reminders()');
    const again = (await db.query('SELECT contract_and_end_reminders() AS n')).rows[0].n as number;
    expect(again).toBe(0);
  });
});
