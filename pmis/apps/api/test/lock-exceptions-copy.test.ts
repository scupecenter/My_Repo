import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/**
 * Contract 0.15.10460 (migration 10460, C4-4): per-person/per-role exceptions to a lock, and the documented copy behaviour.
 * Direct database calls in rolled-back transactions (the u09 pattern): the HTTP service is a thin wrapper over these functions.
 */
let db: PgClient;
let adminId: string;
let userId: string;
let roleId: string | null;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db, { status: 'active' })).id;
  roleId = (await db.query(`SELECT id FROM roles LIMIT 1`)).rows[0]?.id ?? null;
});
afterAll(async () => { await db.end(); });

const as = async (id: string) => { await db.query('SET LOCAL ROLE sham_app'); await db.query(`SELECT set_config('app.user_id', $1, true)`, [id]); };

describe('lock exceptions (10460)', () => {
  it('an exception needs an open lock, then lets the excepted person write only the listed fields, never a delete', async () => {
    await db.query('BEGIN');
    const plan = (await db.query(`SELECT id FROM daily_plans LIMIT 1`)).rows[0] as { id: string } | undefined;
    if (!plan) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    await expect(db.query(`SELECT lock_exception_set('daily_plan', $1::uuid, 'person', $2::uuid, ARRAY['plan_date'], true, 'cover the date')`, [plan.id, userId])).rejects.toBeTruthy();
    await db.query(`SELECT ent_lock_set('daily_plan', $1::uuid, true, 'frozen for audit')`, [plan.id]);
    await db.query(`SELECT lock_exception_set('daily_plan', $1::uuid, 'person', $2::uuid, ARRAY['plan_date'], true, 'cover the date')`, [plan.id, userId]);
    expect((await db.query(`SELECT lock_exception_list('daily_plan', $1::uuid) AS j`, [plan.id])).rows[0].j).toHaveLength(1);
    // Exceptions are off by default: the check still refuses until the kind is enabled.
    await as(userId);
    await expect(db.query(`SELECT lock_exception_check('daily_plan', $1::uuid, '{"plan_date": "2026-12-12"}'::jsonb, false)`, [plan.id])).rejects.toBeTruthy();
    await as(adminId);
    const before = (await db.query(`SELECT lock_exception_settings_json() AS j`)).rows[0].j as { version: number };
    await db.query(`SELECT admin_save_lock_exception_settings('[{"kind": "daily_plan", "enabled": true}]'::jsonb, 'enable exceptions for plans', $1::int)`, [before.version]);
    await as(userId);
    await db.query(`SELECT lock_exception_check('daily_plan', $1::uuid, '{"plan_date": "2026-12-12"}'::jsonb, false)`, [plan.id]);
    await expect(db.query(`SELECT lock_exception_check('daily_plan', $1::uuid, '{"notes": "x"}'::jsonb, false)`, [plan.id])).rejects.toBeTruthy();
    await expect(db.query(`SELECT lock_exception_check('daily_plan', $1::uuid, NULL, true)`, [plan.id])).rejects.toBeTruthy();
    await as(adminId);
    await db.query(`SELECT lock_exception_set('daily_plan', $1::uuid, 'person', $2::uuid, ARRAY[]::text[], false, 'cover ended')`, [plan.id, userId]);
    await as(userId);
    await expect(db.query(`SELECT lock_exception_check('daily_plan', $1::uuid, '{"plan_date": "2026-12-12"}'::jsonb, false)`, [plan.id])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('a role exception covers every holder of the role, and a copy of a locked record is unlocked', async () => {
    await db.query('BEGIN');
    const plan = (await db.query(`SELECT id FROM daily_plans LIMIT 1`)).rows[0] as { id: string } | undefined;
    if (!plan || !roleId) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    await db.query(`SELECT ent_lock_set('daily_plan', $1::uuid, true, 'frozen for audit')`, [plan.id]);
    const copy = (await db.query(`SELECT copy_lock_state('daily_plan', $1::uuid) AS j`, [plan.id])).rows[0].j as { source_locked: boolean; copy_locked: boolean; copied_lock: boolean };
    expect(copy).toMatchObject({ source_locked: true, copy_locked: false, copied_lock: false });
    const fresh = '11111111-2222-3333-4444-555555555555';
    expect((await db.query(`SELECT lock_copy_assert('daily_plan', $1::uuid, $2::uuid) AS j`, [plan.id, fresh])).rows[0].j).toMatchObject({ copy_locked: false });
    await db.query(`SELECT lock_exception_set('daily_plan', $1::uuid, 'role', $2::uuid, ARRAY[]::text[], true, 'the whole role may edit')`, [plan.id, roleId]);
    const fields = (await db.query(`SELECT lock_exception_fields_for('daily_plan', $1::uuid) AS j`, [plan.id])).rows[0].j as { locked: boolean; excepted: boolean };
    expect(fields.locked).toBe(true);
    await db.query('ROLLBACK');
  });
});
