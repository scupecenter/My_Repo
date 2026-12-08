import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Door rule for 5138_chg_cutover_window_s2: close doors ( sla_s2_from_change ).
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('door rule (5138_chg_cutover_window_s2.sql)', () => {
  it('sla_s2_from_change: pmis_app has no EXECUTE on it', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT sla_s2_from_change('00000000-0000-0000-0000-000000000000'::uuid)`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
