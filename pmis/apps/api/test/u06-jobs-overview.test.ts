import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Migration 3925 (U-06): jobs_overview lists the caller's own jobs with one status set; scope=all adds everyone's jobs and the log tables for the log-read right only. Every case is rolled back. */
let db: PgClient;
let adminId: string;
let userId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
});
afterAll(async () => {
  await db.end();
});

const seed = async (): Promise<void> => {
  await db.query(
    `INSERT INTO document_export_jobs (requested_by, scope, status, progress, expires_at) VALUES
       ($1, '{"kind":"zip_export"}', 'running', 0.5, NULL),
       ($1, '{"kind":"master_export"}', 'done', 1, now() - interval '1 hour'),
       ($1, '{"kind":"master_export"}', 'done', 1, now() + interval '1 day'),
       ($2, '{"kind":"zip_export"}', 'queued', 0, NULL)`,
    [userId, adminId],
  );
};

describe('jobs_overview (3925)', () => {
  it('lists only the caller\'s own jobs, maps an elapsed done file to expired, and narrows by kind', async () => {
    await db.query('BEGIN');
    await seed();
    await beginAs(db, userId);
    const all = (await db.query(`SELECT kind, status FROM jobs_overview(NULL, 50, false)`)).rows as { kind: string; status: string }[];
    expect(all).toHaveLength(3);
    expect(all.map((r) => r.status).sort()).toEqual(['done', 'expired', 'running']);
    const masters = (await db.query(`SELECT kind FROM jobs_overview(ARRAY['master_export'], 50, false)`)).rows;
    expect(masters).toHaveLength(2);
    await db.query('ROLLBACK');
  });

  it('shows an admin only their own jobs, and honours the limit', async () => {
    await db.query('BEGIN');
    await seed();
    await beginAs(db, adminId);
    const own = (await db.query(`SELECT kind FROM jobs_overview(NULL, 50, false)`)).rows;
    expect(own).toHaveLength(1);
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM jobs_overview(NULL, 1, false)`)).rows).toHaveLength(1);
    await db.query('ROLLBACK');
  });

  it('scope=all: an admin sees everyone\'s exports and the scheduled job runs, a plain user asking for all gets own jobs only', async () => {
    await db.query('BEGIN');
    await seed();
    await db.query(`INSERT INTO job_runs (name, outcome, rows) VALUES ('u06_probe', 'ok', 3), ('u06_probe_skip', 'skipped', 0)`);
    await beginAs(db, adminId);
    const all = (await db.query(`SELECT kind, status, label FROM jobs_overview(NULL, 200, true)`)).rows as { kind: string; status: string; label: string | null }[];
    expect(all.filter((r) => r.kind === 'zip_export' || r.kind === 'master_export')).toHaveLength(4);
    const runs = all.filter((r) => r.kind === 'job_run' && String(r.label).startsWith('u06_probe'));
    expect(runs.map((r) => r.status).sort()).toEqual(['cancelled', 'done']);
    await beginAs(db, userId);
    const mine = (await db.query(`SELECT kind FROM jobs_overview(NULL, 200, true)`)).rows as { kind: string }[];
    expect(mine).toHaveLength(3);
    expect(mine.some((r) => r.kind === 'job_run')).toBe(false);
    await db.query('ROLLBACK');
  });

  it('maps a failed run to failed with its error, and a data reset shows only id, status and times (no reason)', async () => {
    await db.query('BEGIN');
    await db.query(`INSERT INTO job_runs (name, outcome, rows, error) VALUES ('u06_fail', 'failed', 0, 'boom')`);
    await db.query(`INSERT INTO data_reset_requests (database_name, requested_by, requested_session, request_reason, expires_at) VALUES (current_database(), $1, gen_random_uuid(), 'u06 secret reason', now() + interval '1 hour')`, [userId]);
    await beginAs(db, adminId);
    const res = await db.query(`SELECT kind, status, error, label FROM jobs_overview(NULL, 200, true)`);
    expect(res.fields.map((f) => f.name)).not.toContain('request_reason');
    const rows = res.rows as { kind: string; status: string; error: string | null; label: string | null }[];
    expect(rows.find((r) => r.kind === 'job_run' && r.label === 'u06_fail')).toMatchObject({ status: 'failed', error: 'boom' });
    expect(rows.find((r) => r.kind === 'data_reset')?.status).toBe('queued');
    expect(JSON.stringify(rows)).not.toContain('u06 secret reason');
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM jobs_overview(ARRAY['data_reset'], 50, true)`)).rows).toHaveLength(0);
    await db.query('ROLLBACK');
  });
});
