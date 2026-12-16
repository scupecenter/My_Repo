import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Migration 9486 (U-03): notify_admins sends through notify() to notify_admin_ids(). Every case runs in a rolled-back transaction. */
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

describe('notify_admins (9486)', () => {
  it('reaches the same people as notify_admin_ids and not a plain user', async () => {
    const ids = (await db.query(`SELECT array_agg(x) AS ids FROM notify_admin_ids() x`)).rows[0].ids as string[];
    expect(ids).toContain(adminId);
    expect(ids).not.toContain(userId);
  });

  it('writes through notify() and rejects a bad kind or an empty title', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const n = (await db.query(`SELECT notify_admins('u03_probe', 'task', gen_random_uuid(), 'A title', 'A body', NULL) AS n`)).rows[0].n as number;
    expect(n).toBeGreaterThanOrEqual(1);
    await db.query('SAVEPOINT s1');
    await expect(db.query(`SELECT notify_admins('Bad Kind!', 'task', gen_random_uuid(), 'A title')`)).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT s1');
    await expect(db.query(`SELECT notify_admins('u03_probe', 'task', gen_random_uuid(), '  ')`)).rejects.toThrow();
    await db.query('ROLLBACK');
  });

  it('refuses a bare session and accepts a signed job', async () => {
    await db.query('BEGIN');
    await expect(db.query(`SELECT notify_admins('u03_probe', 'task', gen_random_uuid(), 'A title')`)).rejects.toThrow(/permission denied/);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'daily_digest' });
    const n = (await db.query(`SELECT notify_admins('u03_probe', 'task', gen_random_uuid(), 'A title') AS n`)).rows[0].n as number;
    expect(n).toBeGreaterThanOrEqual(1);
    await db.query('ROLLBACK');
  });

  it('delivers one row per active admin with the title, body and link, and none to a plain user or a suspended admin', async () => {
    const gone = await makeAdmin(db);
    await db.query('BEGIN');
    await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [gone.id]);
    await beginAs(db, adminId);
    const eid = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
    const n = (await db.query(`SELECT notify_admins('u03_seeded', 'task', $1::uuid, 'U03 seeded title', 'U03 body', '/x/y') AS n`, [eid])).rows[0].n as number;
    const ids = (await db.query(`SELECT array_agg(x) AS ids FROM notify_admin_ids() x`)).rows[0].ids as string[];
    expect(n).toBe(ids.length);
    const rows = (await db.query(`SELECT user_id, title, body, link FROM notifications WHERE kind = 'u03_seeded'`)).rows as { user_id: string; title: string; body: string | null; link: string | null }[];
    const got = new Set(rows.map((r) => r.user_id));
    expect(got.has(adminId)).toBe(true);
    expect(got.has(userId)).toBe(false);
    expect(got.has(gone.id)).toBe(false);
    expect(rows.find((r) => r.user_id === adminId)).toMatchObject({ title: 'U03 seeded title', body: 'U03 body', link: '/x/y' });
    await db.query('ROLLBACK');
  });
});
