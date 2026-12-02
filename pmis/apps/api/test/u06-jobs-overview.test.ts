import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Migration 3925 (U-06 step a): jobs_overview lists only the caller's own export jobs, with one status set. Every case is rolled back. */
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
    const all = (await db.query(`SELECT kind, status FROM jobs_overview()`)).rows as { kind: string; status: string }[];
    expect(all).toHaveLength(3);
    expect(all.map((r) => r.status).sort()).toEqual(['done', 'expired', 'running']);
    const masters = (await db.query(`SELECT kind FROM jobs_overview(ARRAY['master_export'])`)).rows;
    expect(masters).toHaveLength(2);
    await db.query('ROLLBACK');
  });

  it('shows an admin only their own jobs, and honours the limit', async () => {
    await db.query('BEGIN');
    await seed();
    await beginAs(db, adminId);
    const own = (await db.query(`SELECT kind FROM jobs_overview()`)).rows;
    expect(own).toHaveLength(1);
    await beginAs(db, userId);
    expect((await db.query(`SELECT 1 FROM jobs_overview(NULL, 1)`)).rows).toHaveLength(1);
    await db.query('ROLLBACK');
  });
});
