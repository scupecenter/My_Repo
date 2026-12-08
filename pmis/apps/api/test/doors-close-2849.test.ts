import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

// Door rule for 4880_field_lists_one_store: close doors ( field_lists_folded ).
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('door rule (4880_field_lists_one_store.sql)', () => {
  it('field_lists_folded: pmis_app has no EXECUTE on it', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT field_lists_folded()`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});
