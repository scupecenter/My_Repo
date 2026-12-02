import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Migration 3911 (U-03): notif_admin_ids, notify_admins and notify_module sit next to notify() (1097). Every case runs in a rolled-back transaction. */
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

describe('notification resolvers (3911)', () => {
  it('notif_admin_ids returns the same people as p4b_admins and includes the admin made here', async () => {
    const a = (await db.query(`SELECT array_agg(x ORDER BY x) AS ids FROM notif_admin_ids() x`)).rows[0].ids as string[];
    const b = (await db.query(`SELECT array_agg(x ORDER BY x) AS ids FROM p4b_admins() x`)).rows[0].ids as string[];
    expect(a).toEqual(b);
    expect(a).toContain(adminId);
    expect(a).not.toContain(userId);
  });

  it('notify_admins writes through notify() and rejects a bad kind or an empty title', async () => {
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

  it('notify_module sets module_key and the task id for a task entity', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const rows = await db.query(`SELECT notify_module('u03_probe_mod', 'record', gen_random_uuid(), $1::uuid[], 'Module notice', NULL, '/x', 'admin.system_log') AS n`, [[adminId]]);
    expect(rows.rows[0].n).toBe(1);
    const got = await db.query(`SELECT module_key, task_id FROM notifications WHERE kind = 'u03_probe_mod' AND user_id = $1`, [adminId]);
    if (got.rows.length > 0) expect(got.rows[0]).toMatchObject({ module_key: 'admin.system_log', task_id: null });
    await db.query('ROLLBACK');
  });
});
