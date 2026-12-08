import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 9311 (package C, PR #3102): row-level security is enabled and forced and the application role holds no right on the closed tables. */
let db: Client;
let app: Client;
beforeAll(async () => {
  db = await superDb();
  app = new Client({ connectionString: process.env.DATABASE_URL });
  await app.connect();
});
afterAll(async () => {
  await app.end();
  await db.end();
});

describe('pr3102 tables are closed to the application role', () => {
  it.each(['github_repos', 'github_links', 'github_events'])('%s: RLS enabled and forced, pmis_app holds no privilege', async (t) => {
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
    await expect(app.query(`SELECT 1 FROM github_repos LIMIT 1`)).rejects.toMatchObject({ code: '42501' });
  });

  // Migration 9398: the four webhook writers refuse the application role without the signed 'github_webhook' job context.
  it.each([
    [`SELECT github_event_seen('gate-1', gen_random_uuid(), 'ping', NULL, NULL)`],
    [`SELECT github_event_mark('gate-1', true, 'x')`],
    [`SELECT github_link_upsert('{"repo_id":"00000000-0000-0000-0000-000000000000","pr_number":1}'::jsonb)`],
    [`SELECT github_link_ci(gen_random_uuid(), 1, 'success')`],
  ])('%s: refused for the application role without a verified webhook context', async (sql) => {
    await expect(app.query(sql)).rejects.toMatchObject({ code: '42501' });
    // a plain setting does not stand in for the signed context
    await app.query(`SELECT set_config('app.job_name', 'github_webhook', false)`);
    try {
      await expect(app.query(sql)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await app.query(`SELECT set_config('app.job_name', '', false)`);
    }
  });
});
