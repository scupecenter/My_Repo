import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** Migration 9311 (package C, PR #3102): row-level security is enabled and forced and the application role holds no right on the closed tables. */
let db: Client;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});
/** Runs the statement as the application role inside its own transaction (a refused statement aborts its transaction, so each expectation gets a fresh one). */
async function asApp(sql: string, jobName?: string): Promise<void> {
  await db.query('BEGIN');
  await db.query('SET LOCAL ROLE pmis_app');
  if (jobName) await db.query(`SELECT set_config('app.job_name', '${jobName}', true)`);
  await expect(db.query(sql)).rejects.toMatchObject({ code: '42501' });
  await db.query('ROLLBACK');
}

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
    await asApp(`SELECT 1 FROM github_repos LIMIT 1`);
  });

  // Migration 9398: the four webhook writers refuse the application role without the signed 'github_webhook' job context.
  it.each([
    [`SELECT github_event_seen('gate-1', gen_random_uuid(), 'ping', NULL, NULL)`],
    [`SELECT github_event_mark('gate-1', true, 'x')`],
    [`SELECT github_link_upsert('{"repo_id":"00000000-0000-0000-0000-000000000000","pr_number":1}'::jsonb)`],
    [`SELECT github_link_ci(gen_random_uuid(), 1, 'success')`],
  ])('%s: refused for the application role without a verified webhook context', async (sql) => {
    await asApp(sql);
    // a plain setting does not stand in for the signed context
    await asApp(sql, 'github_webhook');
  });

  // Migration 9399: the encrypted secret is not returned by the name lookup and is read only in the signed lookup context.
  it('github_repo_for_full_name does not return the secret', async () => {
    // the lookup reads in the signed 'github_webhook_lookup' context (9399): a real app_begin context, not a plain setting
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'github_webhook_lookup' });
    const r = await db.query(`SELECT github_repo_for_full_name(full_name) AS r FROM github_repos LIMIT 1`);
    await db.query('ROLLBACK');
    if (r.rows.length > 0 && r.rows[0].r) expect(Object.keys(r.rows[0].r as object).sort()).toEqual(['active', 'full_name', 'id']);
  });

  it('github_repo_secret is refused for the application role without the signed lookup context', async () => {
    await asApp(`SELECT github_repo_secret(gen_random_uuid())`);
    await asApp(`SELECT github_repo_secret(gen_random_uuid())`, 'github_webhook_lookup');
  });
});
