import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Door rule for 4128_table_links_coverage: close doors ( register_table_link_pairs ).
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('door rule (4128_table_links_coverage.sql)', () => {
  it('register_table_link_pairs: pmis_app has no EXECUTE on it', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT * FROM register_table_link_pairs()`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
