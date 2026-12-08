import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';

/* Migration 9485: notify() proves its caller in the database: a signed-in person or a signed job (any job). No context is refused. */

let db: PgClient;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  userId = (await makeUser(db)).id;
});
afterAll(async () => {
  await db.end();
});

const send = async (who: { job?: string; user?: string } | null): Promise<void> => {
  await db.query('BEGIN');
  try {
    if (who?.job) await beginAs(db, null, { via: 'job', jobName: who.job });
    else if (who?.user) await beginAs(db, who.user);
    await db.query(`SELECT notify('notify_gate_probe', 'task', gen_random_uuid(), $1::uuid[], 'A title', NULL, NULL)`, [[userId]]);
    await db.query('ROLLBACK');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};

describe('notify gate', () => {
  it('refuses no session; accepts a signed-in person and any signed job', async () => {
    await expect(send(null)).rejects.toThrow(/permission denied/);
    await send({ user: userId });
    await send({ job: 'daily_digest' });
    await send({ job: 'expiry_radar' });
  });
  it('still rejects a bad event kind and an empty title for an allowed caller', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, userId);
      await db.query('SAVEPOINT s1');
      await expect(db.query(`SELECT notify('Bad Kind!', 'task', gen_random_uuid(), $1::uuid[], 'A title', NULL, NULL)`, [[userId]])).rejects.toThrow(/bad event kind/);
      await db.query('ROLLBACK TO SAVEPOINT s1');
      await expect(db.query(`SELECT notify('notify_gate_probe', 'task', gen_random_uuid(), $1::uuid[], '  ', NULL, NULL)`, [[userId]])).rejects.toThrow(/title is required/);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
