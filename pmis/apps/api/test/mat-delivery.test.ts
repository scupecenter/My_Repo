import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** G-12 (migration 3360): the delivery confirmation computed from the posted DN movements. The function exists, rides the
 * warehouse.reconciliation switch (computed ON by default) and refuses a caller with no signed-in actor. Uses its own
 * database (TEST_DB_NAME=mat_delivery_test, set by the run command), so no other suite sees its changes. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('delivery confirmation computed (G-12)', () => {
  it('has the function and the guarded setting it rides', async () => {
    expect((await db.query(`SELECT to_regprocedure('mat_delivery_computed(uuid)') IS NOT NULL AS ok`)).rows[0].ok).toBe(true);
    const r = await db.query(`SELECT mat_recon_cfg() ->> 'computed' AS c`);
    expect(r.rows[0].c).toBe('true');
  });
  it('refuses an anonymous call (no signed-in actor)', async () => {
    await expect(db.query(`SELECT * FROM mat_delivery_computed('00000000-0000-4000-a000-000000000099')`)).rejects.toThrow();
  });
});
