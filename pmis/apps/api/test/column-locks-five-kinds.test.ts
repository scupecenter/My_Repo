import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/**
 * Contract 0.15.10440 (migration 10440, C4-1): column locks for the five record kinds
 * (site, company, task, snag, document). Direct database calls in rolled-back transactions
 * (the u09 pattern): the HTTP service is a thin wrapper over these functions.
 */
let db: PgClient;
let adminId: string;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => { await db.end(); });

const as = async (id: string) => { await db.query('SET LOCAL ROLE sham_app'); await db.query(`SELECT set_config('app.user_id', $1, true)`, [id]); };

describe('column locks for the five record kinds (10440)', () => {
  it('the per-kind switches are off by default, and a five-kind column lock is refused until its kind is enabled', async () => {
    await db.query('BEGIN');
    await as(adminId);
    const settings = (await db.query(`SELECT column_lock_settings_json() AS j`)).rows[0].j as { enabled_by_kind: Record<string, boolean>; version: number; kinds: string[] };
    expect(settings.kinds).toEqual(['site', 'company', 'task', 'snag', 'document']);
    expect(settings.enabled_by_kind['site'] ?? false).toBe(false);
    await expect(db.query(`SELECT ent_column_lock_set('site', 'status', true, 'freeze the status column')`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('enabling a kind lets the switch round-trip with If-Match, and a stale version is refused', async () => {
    await db.query('BEGIN');
    await as(adminId);
    const before = (await db.query(`SELECT column_lock_settings_json() AS j`)).rows[0].j as { version: number };
    const after = (await db.query(`SELECT admin_set_column_lock_settings('{"site": true}'::jsonb, 'enable site column locks', $1::int) AS j`, [before.version])).rows[0].j as { enabled_by_kind: Record<string, boolean>; version: number };
    expect(after.enabled_by_kind['site']).toBe(true);
    expect(after.version).toBe(before.version + 1);
    await expect(db.query(`SELECT admin_set_column_lock_settings('{"site": false}'::jsonb, 'stale write', $1::int) AS j`, [before.version])).rejects.toBeTruthy();
    await expect(db.query(`SELECT admin_set_column_lock_settings('{"nope": true}'::jsonb, 'unknown kind', $1::int) AS j`, [after.version])).rejects.toBeTruthy();
    await as(userId);
    await expect(db.query(`SELECT admin_set_column_lock_settings('{"site": false}'::jsonb, 'not an admin', $1::int) AS j`, [after.version])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('the widened CHECK accepts a five-kind column lock row, and the lock state lists it', async () => {
    await db.query('BEGIN');
    await as(adminId);
    await db.query(`INSERT INTO public.entity_column_locks (target_kind, field_code, reason, locked_by) VALUES ('site', 'status', 'frozen for audit', $1::uuid)`, [adminId]);
    const state = (await db.query(`SELECT ent_lock_state('site', '11111111-2222-3333-4444-555555555555'::uuid) AS j`)).rows[0].j as { locked: boolean; columns: { field: string }[] };
    expect(state.locked).toBe(false);
    const listed = (await db.query(`SELECT ent_lock_list('site') AS j`)).rows[0].j as { columns: { kind: string; field: string }[] };
    expect(listed.columns.some((c) => c.kind === 'site' && c.field === 'status')).toBe(true);
    await db.query('ROLLBACK');
  });
});
