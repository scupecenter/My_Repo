import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** DOM-16 execution proof as sham_app: the three catalogue entries are
 * readable by the app role and direct writes are refused. */
let db: PgClient; let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe('DOM-16 nav catalogue as sham_app', () => {
  it('entries readable as sham_app; direct insert refused', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId, {});
      await db.query('SET LOCAL ROLE sham_app');
      const rows = (await db.query(
        `SELECT key FROM public.nav_item_catalogue
          WHERE key IN ('pmo_reports','pmo_library','pmo_launch_scenarios')
          ORDER BY key`)).rows;
      expect(rows.map((r: { key: string }) => r.key)).toEqual(
        ['pmo_launch_scenarios', 'pmo_library', 'pmo_reports']);
      await db.query('SAVEPOINT dom16_refused');
      await expect(db.query(
        `INSERT INTO public.nav_item_catalogue (key, default_group, ord, added_in)
         VALUES ('dom16_forged', 'registers', 9999, 'dom16')`))
        .rejects.toThrow(/privilege|policy|permission/i);
      await db.query('ROLLBACK TO SAVEPOINT dom16_refused');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
