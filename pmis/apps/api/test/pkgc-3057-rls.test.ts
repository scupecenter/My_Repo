import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 9309 (package C, PR #3057): row-level security is enabled and forced and the application role holds no right on the closed tables. */
let db: Client;
let app: Client;
beforeAll(async () => {
  db = await superDb();
  app = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await app.connect();
});
afterAll(async () => {
  await app.end();
  await db.end();
});

describe('pr3057 tables are closed to the application role', () => {
  it.each(['export_schedule_deliveries'])('%s: RLS enabled and forced, pmis_app holds no privilege', async (t) => {
    const r = await db.query(
      `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS frc,
              has_table_privilege('pmis_app', $1, 'SELECT') AS s, has_table_privilege('pmis_app', $1, 'INSERT') AS i, has_table_privilege('pmis_app', $1, 'UPDATE') AS u,
              has_table_privilege('pmis_app', $1, 'DELETE') AS d, has_table_privilege('pmis_app', $1, 'TRUNCATE') AS t
         FROM pg_class c WHERE c.oid = $1::regclass`,
      [t],
    );
    expect(r.rows[0]).toEqual({ rls: true, frc: true, s: false, i: false, u: false, d: false, t: false });
  });

  it('a direct read by the application role is refused', async () => {
    await expect(app.query(`SELECT 1 FROM export_schedule_deliveries LIMIT 1`)).rejects.toMatchObject({ code: '42501' });
  });
});
