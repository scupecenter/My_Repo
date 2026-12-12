import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/**
 * Contract 0.15.10462 (migration 10462, C4-6): structural locks — list/view structure and program/portfolio freeze.
 * Direct database calls in rolled-back transactions (the u09 pattern).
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

describe('structural locks (10462)', () => {
  it('a view lock freezes the structure only: a structure change is refused, and it shows in locks_open', async () => {
    await db.query('BEGIN');
    await as(adminId);
    await expect(db.query(`SELECT view_lock_set('saved_view', 'my-view', '{"columns": true}'::jsonb, true, 'quarter close')`)).rejects.toBeTruthy();
    const before = (await db.query(`SELECT structural_lock_settings_json() AS j`)).rows[0].j as { version: number };
    await db.query(`SELECT admin_save_structural_lock_settings('[{"key": "view_locks", "enabled": true}]'::jsonb, 'enable view locks', $1::int)`, [before.version]);
    await db.query(`SELECT view_lock_set('saved_view', 'my-view', '{"columns": true, "order": true, "filters": true}'::jsonb, true, 'quarter close')`);
    expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'view_structure' AND target = 'saved_view.my-view'`)).rows[0].n).toBe(1);
    expect((await db.query(`SELECT view_lock_list('saved_view') AS j`)).rows[0].j).toHaveLength(1);
    await as(userId);
    await expect(db.query(`SELECT view_lock_check('saved_view', 'my-view', '{"columns": true}'::jsonb)`)).rejects.toBeTruthy();
    await db.query(`SELECT view_lock_check('saved_view', 'my-view', '{}'::jsonb)`);
    await as(adminId);
    await db.query(`SELECT view_lock_set('saved_view', 'my-view', NULL, false, 'quarter done')`);
    expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'view_structure' AND target = 'saved_view.my-view'`)).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
  });

  it('a program freeze flows down to its children while the cascade is on, and a portfolio freeze is the same door', async () => {
    await db.query('BEGIN');
    await as(adminId);
    const program = '11111111-2222-3333-4444-555555555555';
    const portfolio = '22222222-3333-4444-5555-666666666666';
    await expect(db.query(`SELECT program_lock_set('program', $1::uuid, true, 'board decision')`, [program])).rejects.toBeTruthy();
    const before = (await db.query(`SELECT structural_lock_settings_json() AS j`)).rows[0].j as { version: number };
    await db.query(`SELECT admin_save_structural_lock_settings('[{"key": "program_locks", "enabled": true}]'::jsonb, 'enable program locks', $1::int)`, [before.version]);
    await db.query(`SELECT program_lock_set('program', $1::uuid, true, 'board decision')`, [program]);
    expect((await db.query(`SELECT program_child_locked($1::uuid) AS r`, [program])).rows[0].r).toBe(true);
    expect((await db.query(`SELECT program_lock_state('program', $1::uuid) AS j`, [program])).rows[0].j).toMatchObject({ locked: true, cascade: true });
    expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'program' AND target = $1`, [program])).rows[0].n).toBe(1);
    await db.query(`SELECT program_lock_set('portfolio', $1::uuid, true, 'board decision')`, [portfolio]);
    expect((await db.query(`SELECT program_child_locked($1::uuid) AS r`, [portfolio])).rows[0].r).toBe(true);
    await db.query(`SELECT program_lock_set('program', $1::uuid, false, 'board lifted')`, [program]);
    expect((await db.query(`SELECT program_child_locked($1::uuid) AS r`, [program])).rows[0].r).toBe(false);
    await db.query('ROLLBACK');
  });
});
