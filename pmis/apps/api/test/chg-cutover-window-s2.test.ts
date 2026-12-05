import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';
import { makeSite, makeTask, taskDef } from './wf-helpers';

/** AUD-RG-CHG-APPROVAL-EFFECTS (migration 5138): a Cutover Window change drives S-2 (request date to approval date) and the D10b task date. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const day = (offset: number): string => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

describe('Cutover Window change and S-2', () => {
  it('has the task source rule for D10b, editable in Settings', async () => {
    const r = await db.query(`SELECT date_field, data_eq, is_active FROM register_task_sources WHERE register_key = 'change_control' AND task_code = 'D10b'`);
    expect(r.rows[0].date_field).toBe('request_date');
    expect(r.rows[0].data_eq).toEqual({ change_type: 'Cutover Window' });
  });

  it('measures S-2 from the request date to the approval date and dates the task at the approval', async () => {
    const site = await makeSite(db, 5);
    const task = await makeTask(db, site, 'D10b', 'approved', { actualDate: day(-10) });
    const td = await taskDef(db, 'D10b');
    const rule = await db.query(`SELECT id FROM sla_rules WHERE task_def_id = $1 AND code = 'S-2' AND is_active LIMIT 1`, [td.id]);
    await db.query(`UPDATE task_instances SET sla_rule_id = $2, sla_start_date = $3, approved_date = $4 WHERE id = $1`, [task, rule.rows[0].id, day(-10), day(-1)]);
    await db.query(`SET session_replication_role = replica`);
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, state, data, task_id, is_current, version_no, approved_at, record_type, region_id)
       VALUES (gen_random_uuid(), 'change_control', $1, 'approved', $2::jsonb, $3, true, 1, now(), 'change', 5)`,
      [site.id, JSON.stringify({ change_type: 'Cutover Window', request_date: day(-20), approval_date: day(-13) }), task],
    );
    await db.query(`SET session_replication_role = origin`);
    await db.query(`SELECT sla_s2_from_change($1)`, [task]);
    const t = (await db.query(`SELECT actual_date::text AS a, sla_start_date::text AS s, sla_end_date::text AS e, sla_elapsed_wd AS wd FROM task_instances WHERE id = $1`, [task])).rows[0];
    expect(t.s).toBe(day(-20));
    expect(t.e).toBe(day(-13));
    expect(t.a).toBe(day(-13));
    const wd = (await db.query(`SELECT cal_workdays_between($1::date, $2::date, (SELECT calendar_id FROM sla_rules WHERE id = $3))::int AS wd`, [day(-20), day(-13), rule.rows[0].id])).rows[0].wd;
    expect(t.wd).toBe(wd);
  });

  it('leaves a D10b task closed some other way untouched', async () => {
    const site = await makeSite(db, 5);
    const task = await makeTask(db, site, 'D10b', 'approved', { actualDate: day(-3) });
    const before = (await db.query(`SELECT actual_date::text AS a FROM task_instances WHERE id = $1`, [task])).rows[0].a;
    await db.query(`SELECT sla_s2_from_change($1)`, [task]);
    expect((await db.query(`SELECT actual_date::text AS a FROM task_instances WHERE id = $1`, [task])).rows[0].a).toBe(before);
  });
});
