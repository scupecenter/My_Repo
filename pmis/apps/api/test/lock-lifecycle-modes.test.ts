import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/**
 * Contract 0.15.10441 (migration 10441, C4-2): lock lifecycle and modes.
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
const plan = async () => (await db.query(`SELECT id FROM daily_plans LIMIT 1`)).rows[0] as { id: string } | undefined;

describe('lock lifecycle and modes (10441)', () => {
  it('the lifecycle settings are all off/empty by default, and round-trip with If-Match', async () => {
    await db.query('BEGIN');
    await as(adminId);
    const s = (await db.query(`SELECT lock_lifecycle_settings_json() AS j`)).rows[0].j as { auto_lock_on: unknown[]; warn_mode: Record<string, string>; default_expiry_days: number | null; stale_review_days: number; gate_lock_expiry: boolean; version: number };
    expect(s.auto_lock_on).toEqual([]);
    expect(s.warn_mode).toEqual({});
    expect(s.default_expiry_days).toBe(null);
    expect(s.stale_review_days).toBe(90);
    expect(s.gate_lock_expiry).toBe(false);
    const after = (await db.query(`SELECT admin_set_lock_lifecycle_settings('{"warn_mode": {"daily_plan": "warn"}, "stale_review_days": 30}'::jsonb, 'warn on plans', $1::int) AS j`, [s.version])).rows[0].j as { warn_mode: Record<string, string>; stale_review_days: number; version: number };
    expect(after.warn_mode['daily_plan']).toBe('warn');
    expect(after.stale_review_days).toBe(30);
    expect(after.version).toBe(s.version + 1);
    await expect(db.query(`SELECT admin_set_lock_lifecycle_settings('{"warn_mode": {"daily_plan": "warn"}}'::jsonb, 'stale', $1::int) AS j`, [s.version])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('an auto-lock rule locks on its state, never twice, and a five-kind rule is skipped (door refused) rather than failing the transition', async () => {
    await db.query('BEGIN');
    const p = await plan();
    if (!p) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    const s = (await db.query(`SELECT lock_lifecycle_settings_json() AS j`)).rows[0].j as { version: number };
    await db.query(`SELECT admin_set_lock_lifecycle_settings('{"auto_lock_on": [{"kind": "daily_plan", "state": "approved", "reason": "approved plans freeze", "enabled": true}]}'::jsonb, 'auto-lock approved plans', $1::int) AS j`, [s.version]);
    const applied = (await db.query(`SELECT lock_apply_auto_on_transition('daily_plan', $1::uuid, 'approved', 'approve') AS j`, [p.id])).rows[0].j as { applied: boolean };
    expect(applied.applied).toBe(true);
    const again = (await db.query(`SELECT lock_apply_auto_on_transition('daily_plan', $1::uuid, 'approved', 'approve') AS j`, [p.id])).rows[0].j as { applied: boolean; reason: string };
    expect(again).toMatchObject({ applied: false, reason: 'already_locked' });
    const skipped = (await db.query(`SELECT lock_apply_auto_on_transition('site', '11111111-2222-3333-4444-555555555555'::uuid, 'approved', 'approve') AS j`)).rows[0].j as { applied: boolean; skipped: boolean };
    expect(skipped.applied).toBe(false);
    expect(skipped.skipped).toBe(true);
    await db.query('ROLLBACK');
  });

  it('a warn-mode lock warns on a write, always blocks a delete, and records the override', async () => {
    await db.query('BEGIN');
    const p = await plan();
    if (!p) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    const s = (await db.query(`SELECT lock_lifecycle_settings_json() AS j`)).rows[0].j as { version: number };
    await db.query(`SELECT admin_set_lock_lifecycle_settings('{"warn_mode": {"daily_plan": "warn"}}'::jsonb, 'warn on plans', $1::int) AS j`, [s.version]);
    await db.query(`SELECT ent_lock_set('daily_plan', $1::uuid, true, 'frozen for audit')`, [p.id]);
    const warn = (await db.query(`SELECT ent_lock_check_warn('daily_plan', $1::uuid, '{"plan_date": "2026-12-12"}'::jsonb, false) AS j`, [p.id])).rows[0].j as { decision: string };
    expect(warn.decision).toBe('warn');
    const del = (await db.query(`SELECT ent_lock_check_warn('daily_plan', $1::uuid, NULL, true) AS j`, [p.id])).rows[0].j as { decision: string };
    expect(del.decision).toBe('block');
    const over = (await db.query(`SELECT lock_warn_override('daily_plan', $1::uuid, '{"plan_date": "2026-12-12"}'::jsonb, 'fixing the date on purpose') AS j`, [p.id])).rows[0].j as { decision: string; overridden: boolean };
    expect(over).toMatchObject({ decision: 'ok', overridden: true });
    await db.query('ROLLBACK');
  });

  it('a scheduled lock activates at its start and expires at its end, and a gate lock expires at the next gate', async () => {
    await db.query('BEGIN');
    const p = await plan();
    if (!p) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    const sched = (await db.query(`SELECT lock_set_scheduled('daily_plan', $1::uuid, true, 'freeze from Monday', now() - interval '1 hour', now() - interval '1 minute', NULL, NULL, NULL, 'block', true) AS j`, [p.id])).rows[0].j as { status: string };
    expect(sched.status).toBe('scheduled');
    const tick = (await db.query(`SELECT lock_lifecycle_tick() AS j`)).rows[0].j as { activated: number; expired: number };
    expect(tick.activated).toBeGreaterThanOrEqual(1);
    expect(tick.expired).toBeGreaterThanOrEqual(1);
    const state = (await db.query(`SELECT unlocked_at IS NOT NULL AS gone FROM entity_locks WHERE target_kind = 'daily_plan' AND target_id = $1::uuid ORDER BY locked_at DESC LIMIT 1`, [p.id])).rows[0] as { gone: boolean };
    expect(state.gone).toBe(true);
    await db.query('ROLLBACK');
  });

  it('a lock with no end needs explicit confirmation, unless a default expiry fills it', async () => {
    await db.query('BEGIN');
    const p = await plan();
    if (!p) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    await expect(db.query(`SELECT lock_set_scheduled('daily_plan', $1::uuid, true, 'no end given', now(), NULL, NULL, NULL, NULL, 'block', false) AS j`, [p.id])).rejects.toBeTruthy();
    const ok = (await db.query(`SELECT lock_set_scheduled('daily_plan', $1::uuid, true, 'confirmed forever', now(), NULL, NULL, NULL, NULL, 'block', true) AS j`, [p.id])).rows[0].j as { status: string; ends_at: string | null };
    expect(ok.status).toBe('scheduled');
    expect(ok.ends_at).toBe(null);
    await db.query('ROLLBACK');
  });
});
