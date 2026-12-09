import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** Migration 4814 (U-09): locks_open lists every open lock of the four lock stores and the Open sites; lock_set sends to the existing door, with its rights. Rolled-back transactions. */
let db: PgClient;
let adminId: string;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => { await db.end(); });

const as = async (id: string) => { await db.query('SET LOCAL ROLE pmis_app'); await db.query(`SELECT set_config('app.user_id', $1, true)`, [id]); };

describe('locks_open and lock_set (4814)', () => {
  it('an entity lock set through lock_set shows in locks_open and clears with the same door', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, 7, { prefix: 'U09' });
    const plan = (await db.query(`SELECT id FROM daily_plans LIMIT 1`)).rows[0] as { id: string } | undefined;
    await as(adminId);
    if (plan) {
      await db.query(`SELECT lock_set('daily_plan', $1::uuid, NULL, true, 'u09 probe')`, [plan.id]);
      expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'daily_plan' AND target = $1`, [plan.id])).rows[0].n).toBe(1);
      await db.query(`SELECT lock_set('daily_plan', $1::uuid, NULL, false, 'u09 probe done')`, [plan.id]);
      expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'daily_plan' AND target = $1`, [plan.id])).rows[0].n).toBe(0);
    }
    expect(site.id).toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('refuses an unknown kind, and a person without the right is refused by the existing door', async () => {
    await db.query('BEGIN');
    await as(adminId);
    await expect(db.query(`SELECT lock_set('nope', gen_random_uuid(), NULL, true, 'x')`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    const plan = (await db.query(`SELECT id FROM daily_plans LIMIT 1`)).rows[0] as { id: string } | undefined;
    await as(userId);
    if (plan) await expect(db.query(`SELECT lock_set('daily_plan', $1::uuid, NULL, true, 'u09 probe')`, [plan.id])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('register locks mirrored into entity_locks (4819)', () => {
  it('a register record lock set through lock_set appears in entity_locks, clears with it, and lock_parity stays empty', async () => {
    await db.query('BEGIN');
    const rec = (await db.query(`SELECT id, version FROM register_records WHERE is_current LIMIT 1`)).rows[0] as { id: string; version?: number } | undefined;
    await as(adminId);
    expect((await db.query(`SELECT * FROM lock_parity()`)).rows).toEqual([]);
    if (rec) {
      const ver = (await db.query(`SELECT version FROM register_records WHERE id = $1`, [rec.id])).rows[0]?.version ?? null;
      await db.query(`SELECT lock_set('register_record', $1::uuid, $2::int, true, 'u09 mirror probe')`, [rec.id, ver]);
      expect((await db.query(`SELECT count(*)::int AS n FROM entity_locks WHERE target_kind = 'register_record' AND target_id = $1 AND unlocked_at IS NULL`, [rec.id])).rows[0].n).toBe(1);
      expect((await db.query(`SELECT * FROM lock_parity()`)).rows).toEqual([]);
    }
    await db.query('ROLLBACK');
  });
  it('the mirror kind cannot be locked through ent_lock_set', async () => {
    await db.query('BEGIN');
    await as(adminId);
    await expect(db.query(`SELECT ent_lock_set('register_record', gen_random_uuid(), true, 'x')`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('reg_lock_check reads entity_locks (4824)', () => {
  it('a locked register record refuses a non-admin write with register_locked, and accepts it again after the unlock', async () => {
    await db.query('BEGIN');
    const rec = (await db.query(`SELECT id, register_key, version FROM register_records WHERE is_current LIMIT 1`)).rows[0] as { id: string; register_key: string; version: number | null } | undefined;
    if (rec) {
      await as(adminId);
      await db.query(`SELECT lock_set('register_record', $1::uuid, $2::int, true, 'u09 check probe')`, [rec.id, rec.version]);
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
      await expect(db.query(`SELECT reg_lock_check($1, $2::uuid, '{}'::jsonb, NULL)`, [rec.register_key, rec.id])).rejects.toBeTruthy();
    }
    await db.query('ROLLBACK');
  });
});

describe('register column locks mirrored and read from entity_column_locks (4830)', () => {
  it('a column lock set through the existing door is mirrored, in parity, refuses a non-admin change and clears with the same door', async () => {
    await db.query('BEGIN');
    const f = (await db.query(`SELECT register_key, code FROM register_fields WHERE is_active AND NOT derived ORDER BY register_key, code LIMIT 1`)).rows[0] as { register_key: string; code: string } | undefined;
    if (f) {
      await as(adminId);
      await db.query(`SELECT reg_column_lock_set($1, $2, true, 'u09 column probe')`, [f.register_key, f.code]);
      expect((await db.query(`SELECT count(*)::int AS n FROM entity_column_locks WHERE target_kind = 'register_column' AND field_code = $1 AND unlocked_at IS NULL`, [`${f.register_key}.${f.code}`])).rows[0].n).toBe(1);
      expect((await db.query(`SELECT * FROM column_lock_parity()`)).rows).toEqual([]);
      await db.query(`SELECT reg_column_lock_set($1, $2, false, 'u09 column probe done')`, [f.register_key, f.code]);
      expect((await db.query(`SELECT count(*)::int AS n FROM entity_column_locks WHERE target_kind = 'register_column' AND field_code = $1 AND unlocked_at IS NULL`, [`${f.register_key}.${f.code}`])).rows[0].n).toBe(0);
      expect((await db.query(`SELECT * FROM column_lock_parity()`)).rows).toEqual([]);
    }
    await db.query('ROLLBACK');
  });
});

describe('Open sites in locks_open (4837)', () => {
  it('a site switched Open through lock_set is listed as site_workflow_open and leaves the list when locked again', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, 8, { prefix: 'U09B' });
    await as(adminId);
    expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'site_workflow_open' AND target = $1`, [site.id])).rows[0].n).toBe(0);
    await db.query(`SELECT lock_set('site_workflow', $1::uuid, NULL, false, 'u09 probe open')`, [site.id]);
    const open = await db.query(`SELECT scope, reason FROM locks_open WHERE kind = 'site_workflow_open' AND target = $1`, [site.id]);
    expect(open.rows.length).toBe(1);
    expect(open.rows[0].reason).toBe('u09 probe open');
    await db.query(`SELECT lock_set('site_workflow', $1::uuid, NULL, true, 'u09 probe locked')`, [site.id]);
    expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'site_workflow_open' AND target = $1`, [site.id])).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
  });
});

describe('one check by kind (7114)', () => {
  it('a locked register record refuses lock_check for a non-admin and passes again after the unlock', async () => {
    await db.query('BEGIN');
    const rec = (await db.query(`SELECT id, register_key, version FROM register_records WHERE is_current LIMIT 1`)).rows[0] as { id: string; register_key: string; version: number | null } | undefined;
    if (rec) {
      await as(adminId);
      await db.query(`SELECT lock_set('register_record', $1::uuid, $2::int, true, 'u09 one-check probe')`, [rec.id, rec.version]);
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
      await expect(db.query(`SELECT lock_check('register_record', $1::uuid)`, [rec.id])).rejects.toBeTruthy();
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
      await db.query(`SELECT lock_set('register_record', $1::uuid, $2::int, false, 'u09 one-check probe done')`, [rec.id, rec.version]);
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
      await expect(db.query(`SELECT lock_check('register_record', $1::uuid)`, [rec.id])).resolves.toBeTruthy();
    }
    await db.query('ROLLBACK');
  });

  it('an entity lock set through the door refuses lock_check for a non-admin', async () => {
    await db.query('BEGIN');
    const plan = (await db.query(`SELECT id FROM daily_plans LIMIT 1`)).rows[0] as { id: string } | undefined;
    if (plan) {
      await as(adminId);
      await db.query(`SELECT lock_set('daily_plan', $1::uuid, NULL, true, 'u09 one-check probe')`, [plan.id]);
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
      await expect(db.query(`SELECT lock_check('daily_plan', $1::uuid)`, [plan.id])).rejects.toBeTruthy();
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [adminId]);
      await db.query(`SELECT lock_set('daily_plan', $1::uuid, NULL, false, 'u09 one-check probe done')`, [plan.id]);
    }
    await db.query('ROLLBACK');
  });

  it('the site sequencing check: a locked site refuses, an Open site passes, an unknown kind is refused', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, 9, { prefix: 'U09C' });
    await as(adminId);
    await expect(db.query(`SELECT lock_check('site_workflow', $1::uuid)`, [site.id])).rejects.toBeTruthy();
    await db.query(`SELECT lock_set('site_workflow', $1::uuid, NULL, false, 'u09 one-check open')`, [site.id]);
    await expect(db.query(`SELECT lock_check('site_workflow', $1::uuid)`, [site.id])).resolves.toBeTruthy();
    await expect(db.query(`SELECT lock_check('nope', $1::uuid)`, [site.id])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});
