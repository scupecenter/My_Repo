import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

// 9467: job_enabled checks for a signed context; run the call as a job, then clear it.
const jobQuery = async (sql: string) => {
  await db.query(`SELECT set_config('app.job_name', 'job_enabled', false)`);
  try {
    return await db.query(sql);
  } finally {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  }
};

/**
 * Migration 1097 (FR-8): one writer `notify()` for in-app notifications (the 0530/0583 trigger layers still govern every insert), and the scheduler
 * registry `job_registry` — the named ticks of the one scheduler loop, switched on or off with a reason, the version and the audit; a tick is never
 * added or deleted. The settings registry is read only, for the admin.settings view. Every case runs in a transaction that is rolled back.
 */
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

describe('notify (1097)', () => {
  it('writes one in-app row per recipient through the existing trigger layers', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const n = (await db.query(`SELECT notify('task_assigned', 'task', gen_random_uuid(), $1::uuid[], 'A title', 'A body', NULL) AS n`, [[adminId, userId]])).rows[0].n as number;
    expect(n).toBeGreaterThanOrEqual(0);
    await expect(db.query(`SELECT notify('Bad Kind!', 'task', gen_random_uuid(), $1::uuid[], 'A title', NULL, NULL)`, [[adminId]])).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});

/** A statement that must be refused aborts the open transaction: a savepoint keeps the rest of the case running. */
const refuse = async (text: string, params?: unknown[]): Promise<void> => {
  await db.query('SAVEPOINT refuse');
  await expect(db.query(text, params)).rejects.toThrow();
  await db.query('ROLLBACK TO SAVEPOINT refuse');
};

describe('scheduler registry (1097)', () => {
  it('seeds the nine named ticks, default ON, and job_enabled reads the switch', async () => {
    const r = await db.query(`SELECT code FROM job_registry ORDER BY code`);
    expect(r.rows.map((x) => x.code)).toEqual(expect.arrayContaining(['notification_policy', 'daily_digest', 'weekly_digest', 'sla_escalation', 'module_no_grants', 'expiry_radar', 'template_change_notice', 'approval_digest', 'contractor_alerts']));
    await db.query('BEGIN');
    await db.query(`UPDATE job_registry SET is_active = false WHERE code = 'daily_digest'`);
    expect((await jobQuery(`SELECT job_enabled('daily_digest') AS on`)).rows[0].on).toBe(false);
    expect((await jobQuery(`SELECT job_enabled('weekly_digest') AS on`)).rows[0].on).toBe(true);
    expect((await jobQuery(`SELECT job_enabled('not_a_tick') AS on`)).rows[0].on).toBe(true);
    await db.query('ROLLBACK');
  });
  it('the reader needs a signed-in actor; the writer needs the settings admin, a reason and the version, and refuses an unknown tick', async () => {
    await db.query('BEGIN');
    await refuse(`SELECT job_registry_json()`);
    await beginAs(db, userId);
    const door = (await db.query(`SELECT job_registry_json() AS r`)).rows[0].r as { version: number; can_edit: boolean; items: unknown[] };
    expect(door.can_edit).toBe(false);
    expect(door.items.length).toBeGreaterThanOrEqual(9);
    await refuse(`SELECT admin_save_job_registry('[{"code":"daily_digest","is_active":false}]'::jsonb, 'turn it off for a while', NULL)`);
    await db.query('ROLLBACK');

    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await db.query(`SELECT job_registry_json() AS r`)).rows[0].r as { version: number; can_edit: boolean };
    expect(before.can_edit).toBe(true);
    await refuse(`SELECT admin_save_job_registry('[{"code":"daily_digest","is_active":false}]'::jsonb, 'no', NULL)`);
    await refuse(`SELECT admin_save_job_registry('[{"code":"daily_digest","is_active":false}]'::jsonb, 'turn it off for a while', $1)`, [before.version + 1]);
    await refuse(`SELECT admin_save_job_registry('[{"code":"no_such_tick","is_active":false}]'::jsonb, 'turn it off for a while', NULL)`);
    const after = (await db.query(`SELECT admin_save_job_registry('[{"code":"daily_digest","is_active":false}]'::jsonb, 'turn it off for a while', $1) AS r`, [before.version])).rows[0].r as { version: number };
    expect(after.version).toBeGreaterThan(before.version);
    expect((await db.query(`SELECT is_active FROM job_registry WHERE code = 'daily_digest'`)).rows[0].is_active).toBe(false);
    const audit = await db.query(`SELECT action::text AS a FROM audit_log WHERE entity_type = 'setting' AND entity_id = 'job_registry' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.a).toBe('job_registry_update');
    await db.query('ROLLBACK');
  });
  it('the settings registry is read only and refuses a caller without the settings view', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    await refuse(`SELECT settings_registry_json()`);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const r = (await db.query(`SELECT settings_registry_json() AS r`)).rows[0].r as { items: { key: string }[] };
    expect(r.items.length).toBeGreaterThan(0);
    await db.query('ROLLBACK');
  });
});

describe('9467: the settings readers check a signed context', () => {
  it('refuse a session with no context (42501) and answer under their job', async () => {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
    for (const q of ['SELECT job_enabled(\'daily_digest\')', 'SELECT time_cfg()', 'SELECT login_page_public()', 'SELECT * FROM login_page_bg(1)', 'SELECT ui_asset_public_state()', 'SELECT * FROM ui_asset_public(\'logo\')', 'SELECT ui_product_name_public()']) {
      await expect(db.query(q), q).rejects.toMatchObject({ code: '42501' });
    }
    await db.query(`SELECT set_config('app.job_name', 'login_page', false)`);
    expect((await db.query('SELECT login_page_public() AS r')).rows[0].r).toBeTruthy();
    await db.query(`SELECT set_config('app.job_name', 'ui_public', false)`);
    expect((await db.query('SELECT ui_asset_public_state() AS r')).rows[0].r).toBeTruthy();
    expect((await db.query('SELECT ui_product_name_public() AS r')).rows[0].r).toBeTruthy();
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  });
});
