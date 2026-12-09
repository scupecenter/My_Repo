import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs } from './helpers';

/**
 * Migration 9354 (ML-05): the Data quality report is now read by something. data_quality_daily_check() runs the enabled checks
 * (the same SQL the report uses, system-wide) and sends one in-app alert per check with findings to the System Admins, with a count
 * and a link to the report — one per check per day. Findings are not security events, so they never go through sec_alert_raise.
 *
 * No HTTP, no app start: the function is called straight in the database.
 */
let db: PgClient;
beforeAll(async () => {
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL });
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

describe('data quality daily alert (9354)', () => {
  it('alerts once per check with findings, then nothing more that day, and nothing while off', async () => {
    await db.query('BEGIN');
    try {
      // one live site with no coordinates and no contractor: site_required_empty + site_without_contractor fire, the rest do not
      const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
      await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, delivery_scenario, overall_status, updated_at)
         VALUES ('ML05-A', 'Site ML05-A', 1, $1, 'new_build', 'in_progress', now())`,
        [wf.rows[0].id],
      );
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tripoli', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      // 9485: the check is job-gated, so the test signs the job context it expects (the document-ocr pattern)
      await beginAs(db, null, { via: 'job', jobName: 'data_quality_alert' });
      expect((await db.query('SELECT data_quality_daily_check() AS n')).rows[0].n).toBe(2);
      expect((await db.query('SELECT data_quality_daily_check() AS n')).rows[0].n).toBe(0);
      const notes = await db.query(`SELECT title, link, module_key FROM notifications WHERE kind = 'data_quality' ORDER BY title`);
      expect(notes.rows).toHaveLength(2);
      expect(notes.rows.map((r) => r.title)).toEqual([
        `Data quality: site_required_empty — 1 findings (${today})`,
        `Data quality: site_without_contractor — 1 findings (${today})`,
      ]);
      expect(notes.rows.every((r) => r.link === '/admin/settings/data/quality' && r.module_key === 'data_quality')).toBe(true);
      // off: nothing
      await db.query(`UPDATE settings SET value = value || '{"enabled": false}'::jsonb WHERE key = 'data_quality.report'`);
      expect((await db.query('SELECT data_quality_daily_check() AS n')).rows[0].n).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
