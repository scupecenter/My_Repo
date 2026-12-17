import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** 9518: the scheduled-producer doors refuse a session without their signed job context (the scheduled run signs it through JobRunsService). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const DOORS: [string, string][] = [
  ['backup_check', `SELECT backup_missing_check()`],
  ['notification_policy', `SELECT media_notify_tick()`],
  ['notification_policy', `SELECT notif_policy_tick()`],
  ['alert_rules', `SELECT alert_rules_run(NULL)`],
  ['alert_rules', `SELECT alert_rules_kpi_run('{}'::jsonb, NULL)`],
  ['approval_digest', `SELECT approval_digest_notify(NULL)`],
  ['daily_digest', `SELECT daily_digest_notify(NULL)`],
  ['weekly_digest', `SELECT weekly_digest_notify(NULL)`],
  ['module_no_grants', `SELECT modules_no_grants_notify()`],
  ['sla_escalation', `SELECT sla_escalation_notify()`],
  ['template_change_notice', `SELECT template_change_notify()`],
];

describe('9518: the scheduled-producer doors need their signed job context', () => {
  it('a bare session is refused with 42501', async () => {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
    for (const [, call] of DOORS) {
      await expect(db.query(call)).rejects.toMatchObject({ code: '42501' });
    }
  });
  it('the wrong job is refused', async () => {
    await db.query(`SELECT set_config('app.job_name', 'backup_check', false)`);
    await expect(db.query(`SELECT daily_digest_notify(NULL)`)).rejects.toMatchObject({ code: '42501' });
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  });
});
