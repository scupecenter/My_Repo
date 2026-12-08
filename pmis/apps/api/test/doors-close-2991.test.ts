import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Door rule for 7113_snag_register_switch: close doors ( snag_register_ready ).
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('door rule (7113_snag_register_switch.sql)', () => {
  it('snag_register_ready: pmis_app has no EXECUTE on it', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT * FROM snag_register_ready()`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
