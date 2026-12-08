import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client as PgClient } from 'pg';
import { beginAs, makeAdmin, superDb } from './helpers';

/** The file limits and the job hours are read once at start, before any session: the SQL door takes a signed-in actor or the signed boot context, and nothing else. */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const CALLS = ['file_limits_json()', 'job_hours_json()'];

describe('boot config readers', () => {
  it('refuse a session with no actor and no signed boot context', async () => {
    const bare = await superDb();
    try {
      for (const call of CALLS) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/sign in or boot context required/);
      }
      await beginAs(bare, null, { via: 'job', jobName: 'other_job' });
      for (const call of CALLS) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/sign in or boot context required/);
      }
    } finally {
      await bare.end();
    }
  });

  it('answer the signed boot context and a signed-in actor', async () => {
    await beginAs(db, null, { via: 'job', jobName: 'boot_config' });
    for (const call of CALLS) expect((await db.query(`SELECT ${call} AS j`)).rows[0].j).toBeTruthy();
    await beginAs(db, adminId);
    for (const call of CALLS) expect((await db.query(`SELECT ${call} AS j`)).rows[0].j).toBeTruthy();
  });
});
