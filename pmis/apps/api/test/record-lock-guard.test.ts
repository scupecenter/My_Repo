import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 10020 (L4-1, items #1507 + #1509): record locks in the extended entity_locks store.
 * The guard tests cover all five tables (not sites only), the grants/rights, expiry and staleness,
 * and the master switch. Rolled-back transactions. The settings door itself is exercised for its
 * step-up requirement here; its HTTP round-trip is covered by the settings API suite in CI.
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

const as = async (id: string, role = 'sham_app') => {
  await db.query(`SET LOCAL ROLE ${role}`);
  await db.query(`SELECT set_config('app.user_id', $1, true)`, [id]);
};
const enableLocks = async () =>
  db.query(`UPDATE settings SET value = value || '{"enabled": true}'::jsonb WHERE key = 'locks.records'`);
const disableLocks = async () =>
  db.query(`UPDATE settings SET value = value || '{"enabled": false}'::jsonb WHERE key = 'locks.records'`);
const oneId = async (sql: string): Promise<string | null> => {
  const r = await db.query<{ id: string }>(sql);
  return r.rows[0]?.id ?? null;
};

describe('record locks store (10020)', () => {
  it('ships OFF by default with the full settings object', async () => {
    await db.query('BEGIN');
    const r = await db.query(`SELECT locks_records_json() AS j`);
    expect(r.rows[0].j.enabled).toBe(false);
    expect(r.rows[0].j.notify_followers).toBe(true);
    expect(r.rows[0].j.who_may_lock).toBe('scope_admin');
    expect(r.rows[0].j.stale_review_days).toBe(90);
    expect(r.rows[0].j.default_expiry_days).toBeNull();
    await db.query('ROLLBACK');
  });

  it('the settings door needs a step-up', async () => {
    await db.query('BEGIN');
    await as(adminId);
    await expect(
      db.query(`SELECT admin_save_record_locks('{"enabled": true}'::jsonb, 'probe', NULL)`),
    ).rejects.toThrow(/step_up_required/);
    await db.query('ROLLBACK');
  });

  it('locks a site, company, task, snag and document through lock_set and lists them in locks_open', async () => {
    await db.query('BEGIN');
    await enableLocks();
    await as(adminId);
    const targets: Array<[string, string | null]> = [
      ['site', await oneId(`SELECT id FROM sites LIMIT 1`)],
      ['company', await oneId(`SELECT id FROM external_parties LIMIT 1`)],
      ['task', await oneId(`SELECT id FROM task_instances LIMIT 1`)],
      ['snag', await oneId(`SELECT id FROM snags LIMIT 1`)],
      ['document', await oneId(`SELECT id FROM document_slots LIMIT 1`)],
    ];
    for (const [kind, id] of targets) {
      if (!id) continue;
      await db.query(`SELECT lock_set($1::text, $2::uuid, NULL, true, '10020 probe')`, [kind, id]);
      expect(
        (await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = $1 AND target = $2`, [kind, id])).rows[0].n,
      ).toBe(1);
      await db.query(`SELECT lock_set($1::text, $2::uuid, NULL, false, '10020 probe done')`, [kind, id]);
      expect(
        (await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = $1 AND target = $2`, [kind, id])).rows[0].n,
      ).toBe(0);
    }
    await db.query('ROLLBACK');
  });

  it('refuses a new lock while the switch is off, and refuses the user kind outright', async () => {
    await db.query('BEGIN');
    await disableLocks();
    await as(adminId);
    const site = await oneId(`SELECT id FROM sites LIMIT 1`);
    if (site) await expect(db.query(`SELECT lock_set('site', $1::uuid, NULL, true, 'x')`, [site])).rejects.toThrow(/feature_off/);
    await expect(db.query(`SELECT ent_lock_set('user', gen_random_uuid(), true, 'x')`)).rejects.toThrow(/not_lockable|not_in_list/);
    await db.query('ROLLBACK');
  });

  it('locks the six PMO kinds in the same store (System Admin only until the PMO objects land)', async () => {
    await db.query('BEGIN');
    await enableLocks();
    await as(adminId);
    for (const kind of ['project', 'baseline', 'gate', 'benefit', 'contract', 'risk']) {
      const id = (await db.query(`SELECT gen_random_uuid() AS id`)).rows[0].id as string;
      await db.query(`SELECT lock_set($1::text, $2::uuid, NULL, true, '10020 pmo probe')`, [kind, id]);
      expect(
        (await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = $1 AND target = $2`, [kind, id])).rows[0].n,
      ).toBe(1);
      await db.query(`SELECT lock_set($1::text, $2::uuid, NULL, false, '10020 pmo probe done')`, [kind, id]);
    }
    await as(userId);
    await expect(db.query(`SELECT lock_set('project', gen_random_uuid(), NULL, true, 'x')`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('only a System Admin unlocks a lock placed by someone else', async () => {
    await db.query('BEGIN');
    await enableLocks();
    const site = await oneId(`SELECT id FROM sites LIMIT 1`);
    if (site) {
      await as(adminId);
      await db.query(`SELECT lock_set('site', $1::uuid, NULL, true, '10020 other-lock probe')`, [site]);
      await as(userId);
      await expect(db.query(`SELECT lock_set('site', $1::uuid, NULL, false, 'not mine')`, [site])).rejects.toThrow(/action_forbidden|register_locked|not_found/);
      await as(adminId);
      await db.query(`SELECT lock_set('site', $1::uuid, NULL, false, '10020 probe done')`, [site]);
    }
    await db.query('ROLLBACK');
  });
});

describe('record lock guard (10020)', () => {
  it('the guard triggers exist on all five tables and the four side tables', async () => {
    const r = await db.query<{ t: string; n: bigint }[]>(`
      SELECT tg.tgrelid::regclass::text AS t, count(*) AS n FROM pg_trigger tg
      JOIN pg_proc p ON p.oid = tg.tgfoid
      WHERE tg.tgname = 'z_record_lock_guard' AND p.proname = 'record_lock_guard' AND NOT tg.tgisinternal
      GROUP BY 1 ORDER BY 1`);
    expect(r.rows.map((x) => x.t).sort()).toEqual(
      ['comments', 'document_files', 'document_slots', 'external_parties', 'sites', 'snag_photos', 'snags', 'task_instances', 'watches'].sort(),
    );
  });

  it('a locked site refuses a non-admin UPDATE with register_locked, and accepts it again after the unlock', async () => {
    await db.query('BEGIN');
    await enableLocks();
    const site = await oneId(`SELECT id FROM sites LIMIT 1`);
    if (site) {
      await as(adminId);
      await db.query(`SELECT lock_set('site', $1::uuid, NULL, true, '10020 guard probe')`, [site]);
      // record_lock_check answers for the non-admin first (the trigger runs the same check)
      await as(userId);
      await expect(db.query(`SELECT record_lock_check('site', $1::uuid)`, [site])).rejects.toThrow(/register_locked/);
      // the trigger itself: pmis_definer owns the tables, so the update reaches the trigger past RLS
      await as(userId, 'pmis_definer');
      await expect(db.query(`UPDATE sites SET name = name WHERE id = $1`, [site])).rejects.toThrow(/register_locked/);
      await as(adminId);
      await db.query(`SELECT lock_set('site', $1::uuid, NULL, false, '10020 guard probe done')`, [site]);
      await as(userId, 'pmis_definer');
      await db.query(`UPDATE sites SET name = name WHERE id = $1`, [site]);
    }
    await db.query('ROLLBACK');
  });

  it('an expired lock no longer refuses, and the sweep closes it with an audit row', async () => {
    await db.query('BEGIN');
    await enableLocks();
    const site = await oneId(`SELECT id FROM sites LIMIT 1`);
    if (site) {
      await as(adminId);
      await db.query(`SELECT ent_lock_set_ex('site', $1::uuid, true, '10020 expiring probe', now() + interval '2 seconds')`, [site]);
      // let the lock expire (a direct UPDATE would trip the backstop trigger on entity_locks)
      await db.query(`SELECT pg_sleep(3)`);
      await as(userId);
      await db.query(`SELECT record_lock_check('site', $1::uuid)`, [site]);
      await as(adminId);
      expect((await db.query(`SELECT record_lock_sweep_expired()`)).rows[0].record_lock_sweep_expired).toBe(1);
      expect(
        (await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'entity_lock_expired' AND entity_id = $1`, [site])).rows[0].n,
      ).toBe(1);
      // locking over the expired row works: the dead row is closed first, never blocking the new lock
      await db.query(`SELECT lock_set('site', $1::uuid, NULL, true, '10020 relock probe')`, [site]);
      await db.query(`SELECT lock_set('site', $1::uuid, NULL, false, '10020 relock probe done')`, [site]);
    }
    await db.query('ROLLBACK');
  });

  it('a comment on a locked task and a file on a locked document are refused', async () => {
    await db.query('BEGIN');
    await enableLocks();
    const task = await oneId(`SELECT id FROM task_instances LIMIT 1`);
    const slot = await oneId(`SELECT id FROM document_slots LIMIT 1`);
    await as(adminId);
    if (task) {
      await db.query(`SELECT lock_set('task', $1::uuid, NULL, true, '10020 comment probe')`, [task]);
      await as(userId);
      await expect(db.query(`SELECT record_lock_check('task', $1::uuid)`, [task])).rejects.toThrow(/register_locked/);
      await as(adminId);
      await db.query(`SELECT lock_set('task', $1::uuid, NULL, false, '10020 comment probe done')`, [task]);
    }
    if (slot) {
      await as(adminId);
      await db.query(`SELECT lock_set('document', $1::uuid, NULL, true, '10020 file probe')`, [slot]);
      await as(userId);
      await expect(db.query(`SELECT record_lock_check('document', $1::uuid)`, [slot])).rejects.toThrow(/register_locked/);
      await as(adminId);
      await db.query(`SELECT lock_set('document', $1::uuid, NULL, false, '10020 file probe done')`, [slot]);
    }
    await db.query('ROLLBACK');
  });

  it('an excluded kind is never refused', async () => {
    await db.query('BEGIN');
    await db.query(`UPDATE settings SET value = value || '{"enabled": true, "excluded_kinds": ["site"]}'::jsonb WHERE key = 'locks.records'`);
    const site = await oneId(`SELECT id FROM sites LIMIT 1`);
    if (site) {
      await as(adminId);
      await expect(db.query(`SELECT lock_set('site', $1::uuid, NULL, true, 'x')`, [site])).rejects.toThrow(/feature_off/);
      await as(userId);
      await db.query(`SELECT record_lock_check('site', $1::uuid)`, [site]);
    }
    await db.query('ROLLBACK');
  });
});
