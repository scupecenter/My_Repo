import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDbAlertRules } from './helpers';
import { addAssignment, makeSite, makeTask, setCell } from './wf-helpers';

/**
 * Migration 8202 (GAP2-02): the alert rule kind task_overdue reminds the holders of a task that is past its planned date while it waits for its entry,
 * again every repeat_days, and stops when the task leaves the entry states. Notifications only.
 */
const REGION = 2;
const PREFIX = `tod${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDbAlertRules();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const save = (rule: unknown, reason: string) => db.query('SELECT admin_alert_rule_save($1::jsonb, $2, NULL::uuid, NULL::int) AS j', [JSON.stringify(rule), reason]);
const rule = (code: string, params: Record<string, unknown> = {}, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  code, kind: 'task_overdue', params, audience: { type: 'system_admin' },
  title_en: 'Late task: {{task}}', title_ar: 'مهمة متأخرة: {{task}}', body_en: '{{days}} days late in {{region}}.', body_ar: 'متأخرة {{days}} يوما في {{region}}.', ...over,
});
// RUN-02: bounded reads; the repeated full-row scans were the shard-1 timeout.
const notes = async (userId: string, taskId: string) =>
  (await db.query(`SELECT title, link FROM notifications WHERE kind = 'alert_rule' AND user_id = $1 AND link = '/tasks/' || $2::text ORDER BY created_at LIMIT 3`, [userId, taskId])).rows;

describe('task_overdue alert rule (8202)', () => {
  it('checks its params with field errors', async () => {
    for (const [params, re] of [[{ days_late: 400 }, /days_late/], [{ repeat_days: 0 }, /repeat_days/], [{ holders: 'yes' }, /holders/], [{ days: 3 }, /params/]] as const) {
      await db.query('BEGIN');
      try {
        await beginAs(db, adminId);
        await expect(save(rule(`${PREFIX}-bad`, params), 'try bad params')).rejects.toThrow(re);
      } finally {
        await db.query('ROLLBACK');
      }
    }
  });

  it('reminds the entry holder of a late task, repeats every repeat_days, skips tasks that are not late or no longer waiting for entry', async () => {
    await db.query('BEGIN');
    try {
    await beginAs(db, adminId);
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { regions: [REGION], level: 'entry' });
    const site = await makeSite(db, REGION);
    await setCell(db, 'A1', REGION, 'entry', { user: [holder.id] });
    const late = await makeTask(db, site, 'A1', 'entry');
    const early = await makeTask(db, site, 'A2', 'entry');
    const reviewing = await makeTask(db, site, 'A3', 'in_review');
    await db.query(`UPDATE task_instances SET planned_date = '2031-03-01' WHERE id = $1`, [late]);
    await db.query(`UPDATE task_instances SET planned_date = '2031-03-20' WHERE id = $1`, [early]);
    await db.query(`UPDATE task_instances SET planned_date = '2031-03-01' WHERE id = $1`, [reviewing]);
    await beginAs(db, adminId);
    await save(rule(`${PREFIX}-od`, { days_late: 2, repeat_days: 7 }), 'late task reminder');
    await db.query(`UPDATE alert_rules SET enabled = false WHERE code <> $1`, [`${PREFIX}-od`]);

    await db.query(`SELECT alert_rules_run('2031-03-02'::date)`);        // 1 day late: below days_late
    expect(await notes(holder.id, late)).toHaveLength(0);
    await db.query(`SELECT alert_rules_run('2031-03-03'::date)`);        // 2 days late: first reminder
    const first = await notes(holder.id, late);
    expect(first).toHaveLength(1);
    expect(first[0].title).toContain('Late task');
    expect(first[0].link).toBe(`/tasks/${late}`);
    expect(await notes(adminId, late)).toHaveLength(1);                   // the rule audience as well
    await db.query(`SELECT alert_rules_run('2031-03-03'::date)`);        // same day again: nothing
    await db.query(`SELECT alert_rules_run('2031-03-06'::date)`);        // same step: nothing
    expect(await notes(holder.id, late)).toHaveLength(1);
    await db.query(`SELECT alert_rules_run('2031-03-10'::date)`);        // 9 days late: step 1, a repeat
    expect(await notes(holder.id, late)).toHaveLength(2);
    expect(await notes(holder.id, early)).toHaveLength(0);
    expect(await notes(holder.id, reviewing)).toHaveLength(0);
    // approved: no more reminders
    await db.query(`UPDATE task_instances SET state = 'approved' WHERE id = $1`, [late]);
    await db.query(`SELECT alert_rules_run('2031-03-20'::date)`);
    expect(await notes(holder.id, late)).toHaveLength(2);
    // the task itself is untouched
    expect((await db.query('SELECT planned_date::text AS p FROM task_instances WHERE id = $1', [late])).rows[0].p).toBe('2031-03-01');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('holders false reminds the audience only, and the ball in court person is the holder when set', async () => {
    await db.query('BEGIN');
    try {
    await beginAs(db, adminId);
    const owner = await makeUser(db, { status: 'active' });
    const site = await makeSite(db, REGION);
    const t = await makeTask(db, site, 'A1', 'entry');
    await db.query(`UPDATE task_instances SET planned_date = '2031-04-01', ball_in_court_user_id = $2 WHERE id = $1`, [t, owner.id]);
    const r = await save(rule(`${PREFIX}-nh`, { holders: false }), 'audience only');
    await db.query(`UPDATE alert_rules SET enabled = false WHERE code <> $1`, [`${PREFIX}-nh`]);
    await db.query(`SELECT alert_rules_run('2031-04-05'::date)`);
    expect(await notes(owner.id, t)).toHaveLength(0);
    expect(await notes(adminId, t)).toHaveLength(1);
    await db.query(`UPDATE alert_rules SET params = '{}'::jsonb WHERE id = $1`, [r.rows[0].j.id]);
    await db.query(`SELECT alert_rules_run('2031-04-06'::date)`);
    expect(await notes(owner.id, t)).toHaveLength(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
