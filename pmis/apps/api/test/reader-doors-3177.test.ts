import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Reader doors of 999994_grid_power_pr_parity: a session with no signed-in actor, no signed job and no trigger is refused.
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('reader doors (999994_grid_power_pr_parity.sql)', () => {
  it('grid_power_parity_cfg: sham_app without a signed-in actor is refused', async () => {
    await db.query('SET ROLE sham_app');
    try {
      await expect(db.query(`SELECT grid_power_parity_cfg()`)).rejects.toThrow(/no signed-in actor/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
