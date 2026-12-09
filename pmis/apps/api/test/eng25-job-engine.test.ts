import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 3060 (ENG-25): the shared job engine switch `jobs.engine` (default OFF, guarded setting, audited door `admin_save_job_engine`), the registry rows of
 * every timer, and the cadence list. Every case runs in a transaction that is rolled back.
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

/** Door rule: the reader proves a signed job inside the database, so this test signs one (beginAs) in a transaction that is rolled back. */
const asJob = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { jobName: 'door_test' });
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
};


const refuse = async (text: string, params?: unknown[]): Promise<void> => {
  await db.query('SAVEPOINT refuse');
  await expect(db.query(text, params)).rejects.toThrow();
  await db.query('ROLLBACK TO SAVEPOINT refuse');
};

describe('job engine (3060)', () => {
  it('is OFF by default and every timer is listed in the registry, default ON', async () => {
    expect((await asJob(() => db.query(`SELECT job_engine_on() AS on`))).rows[0].on).toBe(false);
    const codes = (await db.query(`SELECT code FROM job_registry WHERE is_active`)).rows.map((x) => x.code as string);
    expect(codes).toEqual(expect.arrayContaining([
      'export_schedules', 'mail_queue', 'import_resume', 'ops_limits', 'integrity_chain', 'security_alerts', 'historical_waiver_expire', 'daily_plan', 'backup_check',
      'log_purge', 'push_send', 'outbound_queue', 'document_text', 'storage_purge', 'storage_rescan', 'data_reset_notices', 'jobs_daily', 'jobs_policy',
      'notification_policy', 'daily_digest',
    ]));
  });

  it('the setting changes only through its door: the settings admin, a reason, the version, audited', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    await refuse(`SELECT admin_save_job_engine(true, 'switch it on for a trial', NULL)`);
    // a direct write is refused for the application role (the guard 0072 lets only the definer path and the migration role write the key);
    // the test connection is a member of the migration role, so the write is tried as the application role, as the other guarded-key tests do
    await refuse(`SET LOCAL ROLE pmis_app; UPDATE settings SET value = '{"enabled": true, "rev": 9}'::jsonb WHERE key = 'jobs.engine'`);
    await refuse(`SET LOCAL ROLE pmis_app; DELETE FROM settings WHERE key = 'jobs.engine'`);
    await db.query('ROLLBACK');

    const trg = await db.query(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'settings'::regclass AND tgname LIKE 'b_settings_jobs_engine%' ORDER BY tgname`);
    expect(trg.rows.map((r) => r.tgname)).toEqual(['b_settings_jobs_engine', 'b_settings_jobs_engine_delete', 'b_settings_jobs_engine_update']);

    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await db.query(`SELECT job_registry_json() AS r`)).rows[0].r as { version: number; engine: boolean };
    expect(before.engine).toBe(false);
    await refuse(`SELECT admin_save_job_engine(true, 'no', NULL)`);
    await refuse(`SELECT admin_save_job_engine(NULL, 'switch it on for a trial', NULL)`);
    await refuse(`SELECT admin_save_job_engine(true, 'switch it on for a trial', $1)`, [before.version + 1]);
    const after = (await db.query(`SELECT admin_save_job_engine(true, 'switch it on for a trial', $1) AS r`, [before.version])).rows[0].r as { version: number; engine: boolean };
    expect(after.engine).toBe(true);
    expect(after.version).toBeGreaterThan(before.version);
    expect((await db.query(`SELECT job_engine_on() AS on`)).rows[0].on).toBe(true);
    const audit = await db.query(`SELECT action::text AS a FROM audit_log WHERE entity_type = 'setting' AND entity_id = 'jobs.engine' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.a).toBe('job_engine_update');
    await db.query('ROLLBACK');
  });

  it('the registry still switches a timer off, and job_enabled reads it', async () => {
    await db.query('BEGIN');
    await db.query(`UPDATE job_registry SET is_active = false WHERE code = 'mail_queue'`);
    expect((await db.query(`SELECT job_enabled('mail_queue') AS on`)).rows[0].on).toBe(false);
    expect((await db.query(`SELECT job_enabled('push_send') AS on`)).rows[0].on).toBe(true);
    await db.query('ROLLBACK');
  });
});
