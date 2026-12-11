import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 10200 (record locks UI, م-9): the unlock request (any signed-in user may ask, only a System Admin decides, an approval
 * unlocks through ent_lock_set), the PMO freeze hooks (re-runnable attach, a skipped freeze is audited, never raised), and the
 * system freeze. The lock rows are placed directly (superuser) so the test reads the request flow, not the lock right of L4-1.
 * Rolled-back transactions.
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
const lockTarget = async (kind: string) => {
  const id = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
  await db.query(`INSERT INTO public.entity_locks (target_kind, target_id, reason, locked_by) VALUES ($1, $2::uuid, 'test lock', $3)`, [kind, id, adminId]);
  return id;
};

describe('unlock requests (10200)', () => {
  it('a user asks, a second ask is refused, a non-admin cannot decide, an admin approval unlocks, a second decision is refused', async () => {
    await db.query('BEGIN');
    const target = await lockTarget('wh_item');
    await as(userId);
    const req = (await db.query(`SELECT record_lock_unlock_request('wh_item', $1::uuid, 'please unlock') AS id`, [target])).rows[0].id as string;
    expect(req).toBeTruthy();
    await expect(db.query(`SELECT record_lock_unlock_request('wh_item', $1::uuid, 'please unlock again')`, [target])).rejects.toBeTruthy();
    const listed = (await db.query(`SELECT record_lock_unlock_requests_json('pending') AS j`)).rows[0].j as { id: string; kind: string; status: string }[];
    expect(listed.some((r) => r.id === req && r.kind === 'wh_item' && r.status === 'pending')).toBe(true);
    await expect(db.query(`SELECT record_lock_unlock_decide($1::uuid, true, 'ok')`, [req])).rejects.toBeTruthy();
    await as(adminId);
    await db.query(`SELECT record_lock_unlock_decide($1::uuid, true, 'approved')`, [req]);
    expect((await db.query(`SELECT count(*)::int AS n FROM public.entity_locks WHERE target_kind = 'wh_item' AND target_id = $1::uuid AND unlocked_at IS NULL`, [target])).rows[0].n).toBe(0);
    expect((await db.query(`SELECT status FROM public.entity_lock_unlock_requests WHERE id = $1`, [req])).rows[0].status).toBe('approved');
    expect((await db.query(`SELECT count(*)::int AS n FROM public.audit_log WHERE action = 'entity_lock_unlock_request' AND entity_id = $1`, [target])).rows[0].n).toBeGreaterThan(0);
    await expect(db.query(`SELECT record_lock_unlock_decide($1::uuid, true, 'again')`, [req])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('an unlock request for a record that is not locked, or of an unknown kind, is refused', async () => {
    await db.query('BEGIN');
    await as(userId);
    await expect(db.query(`SELECT record_lock_unlock_request('wh_item', gen_random_uuid(), 'please unlock')`)).rejects.toBeTruthy();
    await expect(db.query(`SELECT record_lock_unlock_request('nope', gen_random_uuid(), 'please unlock')`)).rejects.toBeTruthy();
    await expect(db.query(`SELECT record_lock_unlock_decide(gen_random_uuid(), true, 'ok')`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('system freeze and PMO hooks (10200)', () => {
  it('a freeze locks, a second freeze reports already-locked, and the attach reports what it attached', async () => {
    await db.query('BEGIN');
    await as(adminId);
    const target = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
    expect((await db.query(`SELECT record_lock_system_freeze('wh_item', $1::uuid, 'test freeze', $2::uuid) AS r`, [target, adminId])).rows[0].r).toBe('frozen');
    expect((await db.query(`SELECT record_lock_system_freeze('wh_item', $1::uuid, 'test freeze', $2::uuid) AS r`, [target, adminId])).rows[0].r).toBe('already-locked');
    const attached = (await db.query(`SELECT record_lock_attach_pmo_hooks() AS r`)).rows[0].r as string;
    expect(attached === 'no PMO tables yet' || attached.startsWith('attached: ')).toBe(true);
    await db.query('ROLLBACK');
  });

  it('a freeze of a kind the lock store does not yet carry is skipped and audited, never raised', async () => {
    await db.query('BEGIN');
    await as(adminId);
    const target = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
    const r = (await db.query(`SELECT record_lock_system_freeze('site', $1::uuid, 'test freeze', $2::uuid) AS r`, [target, adminId])).rows[0].r as string;
    expect(['frozen', 'skipped']).toContain(r);
    if (r === 'skipped') {
      expect((await db.query(`SELECT count(*)::int AS n FROM public.audit_log WHERE action = 'entity_lock_freeze_skipped' AND entity_id = $1`, [target])).rows[0].n).toBe(1);
    } else {
      expect((await db.query(`SELECT count(*)::int AS n FROM public.entity_locks WHERE target_kind = 'site' AND target_id = $1::uuid AND unlocked_at IS NULL`, [target])).rows[0].n).toBe(1);
    }
    await db.query('ROLLBACK');
  });
});
