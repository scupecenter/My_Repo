import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client as PgClient } from 'pg';
import { beginAs, makeAdmin, superDb } from './helpers';

/** imp_existing_mode: a signed-in actor or a signed job context (background staging); nothing else. */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

describe('imp_existing_mode door', () => {
  it('refuses a session with no actor and no job context', async () => {
    const bare = await superDb();
    try {
      await expect(bare.query(`SELECT imp_existing_mode('sites')`)).rejects.toThrow(/sign in or job context required/);
    } finally {
      await bare.end();
    }
  });

  it('answers a signed-in actor and the signed import_batch_resume job', async () => {
    await beginAs(db, adminId);
    expect((await db.query(`SELECT imp_existing_mode('sites') AS m`)).rows[0].m).toMatch(/^(skip|update|create)$/);
    await beginAs(db, null, { via: 'job', jobName: 'import_batch_resume' });
    expect((await db.query(`SELECT imp_existing_mode('sites') AS m`)).rows[0].m).toMatch(/^(skip|update|create)$/);
  });
});
