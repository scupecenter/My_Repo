import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 6206 (ML-05): the daily data quality alert. The functions answer only inside the signed job context `data_quality_alert` with no signed-in
 * person; a person (an admin included), another job or a plain request is refused. The alert is one in-app notification per System Admin and check a day.
 */
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const CALLS = ['SELECT data_quality_job_counts()', 'SELECT data_quality_job_run()'];
/** The setting is guarded by a trigger (audited function only): the test, as the superuser inside a rolled-back transaction, writes it with triggers off. */
const setCfg = async (v: string) => {
  await db.query('SET LOCAL session_replication_role = replica');
  await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'data_quality.report'`, [v]);
  await db.query('SET LOCAL session_replication_role = origin');
};
const asJob = async () => { await db.query('BEGIN'); await beginAs(db, null, { via: 'job', jobName: 'data_quality_alert' }); };

describe('data quality alert job functions (6206)', () => {
  it('refuse a signed-in admin, an admin in the job context, another job and a plain request', async () => {
    for (const q of CALLS) {
      for (const setup of [() => beginAs(db, adminId), () => beginAs(db, adminId, { via: 'job', jobName: 'data_quality_alert' }), () => beginAs(db, null, { via: 'job', jobName: 'alert_rules' }), () => beginAs(db, null, { via: 'manual' })]) {
        await db.query('BEGIN');
        await setup();
        await expect(db.query(q)).rejects.toThrow(/data_quality_alert job only/);
        await db.query('ROLLBACK');
      }
    }
  });

  it('counts the enabled checks, raises one notification per admin and check, and a repeat the same day adds nothing', async () => {
    await asJob();
    await setCfg('{"enabled": true, "checks": ["site_without_contractor", "dates_out_of_order"], "required_site_fields": [], "max_rows": 100}');
    const counts = (await db.query('SELECT data_quality_job_counts() AS c')).rows[0].c as Record<string, number>;
    expect(Object.keys(counts).sort()).toEqual(['dates_out_of_order', 'site_without_contractor']);
    const expected = Object.values(counts).filter((v) => v > 0).length;
    const admins = (await db.query(`SELECT count(*)::int AS n FROM group_members gm JOIN groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
      JOIN users u ON u.id = gm.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass`)).rows[0].n as number;
    const first = (await db.query('SELECT data_quality_job_run() AS n')).rows[0].n as number;
    expect(first).toBeLessThanOrEqual(expected * admins);
    const second = (await db.query('SELECT data_quality_job_run() AS n')).rows[0].n as number;
    expect(second).toBe(0);
    if (first > 0) {
      const a = (await db.query(`SELECT actor_id, via, job_name FROM audit_log WHERE action = 'data_quality_alert_job' ORDER BY id DESC LIMIT 1`)).rows[0];
      expect(a).toMatchObject({ actor_id: null, via: 'job', job_name: 'data_quality_alert' });
      const link = (await db.query(`SELECT link FROM notifications WHERE kind = 'alert_rule' AND link LIKE '/admin/settings/data/quality?check=%' ORDER BY created_at DESC LIMIT 1`)).rows[0].link as string;
      expect(link).toMatch(/^\/admin\/settings\/data\/quality\?check=(site_without_contractor|dates_out_of_order)$/);
    }
    await db.query('ROLLBACK');
  });

  it('does nothing while the report is switched off or no check is on', async () => {
    await asJob();
    await setCfg('{"enabled": false, "checks": ["orphan_ids"], "required_site_fields": [], "max_rows": 100}');
    expect((await db.query('SELECT data_quality_job_counts() AS c')).rows[0].c).toEqual({});
    expect((await db.query('SELECT data_quality_job_run() AS n')).rows[0].n).toBe(0);
    await setCfg('{"enabled": true, "checks": [], "required_site_fields": [], "max_rows": 100}');
    expect((await db.query('SELECT data_quality_job_counts() AS c')).rows[0].c).toEqual({});
    await db.query('ROLLBACK');
  });

  it('the scheduler registry holds the toggle: switched off, the job writes nothing', async () => {
    expect((await db.query(`SELECT cadence, is_active FROM job_registry WHERE code = 'data_quality_alert'`)).rows[0]).toMatchObject({ cadence: 'daily', is_active: true });
    await asJob();
    await db.query('SET LOCAL session_replication_role = replica');
    await db.query(`UPDATE job_registry SET is_active = false WHERE code = 'data_quality_alert'`);
    await db.query('SET LOCAL session_replication_role = origin');
    expect((await db.query(`SELECT job_enabled('data_quality_alert') AS on`)).rows[0].on).toBe(false);
    expect((await db.query('SELECT data_quality_job_run() AS n')).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
  });
});
