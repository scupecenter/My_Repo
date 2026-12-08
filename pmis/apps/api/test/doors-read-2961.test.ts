import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Door rule for 4127_dq_register_checks: read doors ( dq_register_link_fields ).
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('door rule (4127_dq_register_checks.sql)', () => {
  it('dq_register_link_fields: pmis_app without a signed-in actor is refused', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT * FROM dq_register_link_fields()`)).rejects.toThrow(/no signed-in actor/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
