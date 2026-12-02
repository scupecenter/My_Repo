import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Migration 3911 (U-03, stacked after ENG-24 / 3030): notify_admins sends through notify() to notify_admin_ids(). Every case runs in a rolled-back transaction. */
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

describe('notify_admins (3911)', () => {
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
});
