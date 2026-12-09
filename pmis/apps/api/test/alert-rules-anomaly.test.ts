import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite, makeTask } from './wf-helpers';

// 9518: the scheduled-producer doors refuse a session without their signed job context; run the call as that job, then clear it.
const jobQuery = async (job: string, sql: string, params?: unknown[]) => {
  await db.query(`SELECT set_config('app.job_name', $1, false)`, [job]);
  try {
    return await db.query(sql, params);
  } finally {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  }
};


/**
 * Migration 0801: the anomaly kinds of the generic alert rules (region_progress_drop, stuck_site, contractor_rejection_spike), notifications only.
 * Every assertion is scoped to the fire rows of the rule the test creates (the database is shared with other suites), and every test rolls back.
 */
const REGION = 7;
const PREFIX = `ano${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const save = (rule: unknown, reason: string) =>
  db.query('SELECT admin_alert_rule_save($1::jsonb, $2, NULL::uuid, NULL::int) AS j', [JSON.stringify(rule), reason]);

const rule = (code: string, kind: string, params: Record<string, unknown>): Record<string, unknown> => ({
  code, kind, params, audience: { type: 'system_admin' },
  title_en: 'T {{region}} {{site}} {{contractor}} {{drop}} {{count}}', title_ar: 'ع {{region}} {{site}} {{contractor}}',
  body_en: 'B {{days}} {{from}} {{to}} {{previous}}', body_ar: 'ن {{days}}',
});

const fireTargets = async (ruleId: string): Promise<string[]> =>
  (await db.query('SELECT target FROM alert_rule_fires WHERE rule_id = $1 ORDER BY target', [ruleId])).rows.map((r) => r.target as string);

describe('anomaly alert kinds (0801)', () => {
  it('checks the params of the three kinds with field errors', async () => {
    const fails = async (r: Record<string, unknown>, re: RegExp): Promise<void> => {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await expect(save(r, 'try an invalid rule')).rejects.toThrow(re);
      await db.query('ROLLBACK');
    };
    await fails(rule(`${PREFIX}-p1`, 'region_progress_drop', { points: 0 }), /\/params\/points/);
    await fails(rule(`${PREFIX}-p2`, 'region_progress_drop', { days: 91 }), /\/params\/days/);
    await fails(rule(`${PREFIX}-p3`, 'region_progress_drop', { window: 3 }), /\/params/);
    await fails(rule(`${PREFIX}-s1`, 'stuck_site', { days: 400 }), /\/params\/days/);
    await fails(rule(`${PREFIX}-s2`, 'stuck_site', { points: 1 }), /\/params/);
    await fails(rule(`${PREFIX}-c1`, 'contractor_rejection_spike', { min_rejections: 0 }), /\/params\/min_rejections/);
    await fails(rule(`${PREFIX}-c2`, 'contractor_rejection_spike', { factor: 'a' }), /\/params\/factor/);
    await fails(rule(`${PREFIX}-c3`, 'contractor_rejection_spike', { days: 0 }), /\/params\/days/);
    await db.query('BEGIN');
    await beginAs(db, adminId);
    for (const [k, p] of [['region_progress_drop', { points: 2.5, days: 7 }], ['stuck_site', { days: 14 }], ['contractor_rejection_spike', { days: 7, min_rejections: 3, factor: 2 }]] as const) {
      const made = await save(rule(`${PREFIX}-ok-${k.slice(0, 4)}`, k, p), 'add the rule');
      expect(made.rows[0].j.version).toBe(1);
    }
    await db.query('ROLLBACK');
  });

  it('region_progress_drop fires once per region and week when the latest snapshot lost the points', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const r = await save(rule(`${PREFIX}-drop`, 'region_progress_drop', { points: 2, days: 7 }), 'add the drop rule');
    const ws = (await db.query('SELECT id FROM weight_sets LIMIT 1')).rows[0].id as string;
    const snap = (day: string, pct: number) => db.query(
      `INSERT INTO progress_snapshots (snapshot_date, weight_set_id, region_id, is_global, actual_pct, values) VALUES ($1::date, $2, $3, false, $4, '{}'::jsonb)`, [day, ws, REGION, pct]);
    await snap('2031-03-12', 50);
    await snap('2031-03-20', 45);
    await jobQuery('alert_rules', `SELECT alert_rules_run('2031-03-21'::date)`);
    expect(await fireTargets(r.rows[0].j.id)).toEqual([String(REGION)]);
    await jobQuery('alert_rules', `SELECT alert_rules_run('2031-03-22'::date)`);
    expect(await fireTargets(r.rows[0].j.id)).toEqual([String(REGION)]);
    // a drop below the threshold does not fire
    const quiet = await save(rule(`${PREFIX}-drop2`, 'region_progress_drop', { points: 6, days: 7 }), 'add a stricter rule');
    await jobQuery('alert_rules', `SELECT alert_rules_run('2031-03-23'::date)`);
    expect(await fireTargets(quiet.rows[0].j.id)).toEqual([]);
    await db.query('ROLLBACK');
  });

  it('stuck_site fires for an In Progress site with open tasks that did not change for the days, not for a fresh one', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const r = await save(rule(`${PREFIX}-stuck`, 'stuck_site', { days: 14 }), 'add the stuck rule');
    const stuck = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const fresh = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const done = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    await makeTask(db, stuck, 'A1', 'open');
    await makeTask(db, fresh, 'A1', 'open');
    await makeTask(db, done, 'A1', 'approved');
    await db.query(`UPDATE task_instances SET updated_at = now() - interval '30 days' WHERE site_id = ANY($1::uuid[])`, [[stuck.id, done.id]]);
    await db.query(`UPDATE sites SET updated_at = now() - interval '30 days' WHERE id = ANY($1::uuid[])`, [[stuck.id, done.id]]);
    await jobQuery('alert_rules', `SELECT alert_rules_run(current_date)`);
    const targets = await fireTargets(r.rows[0].j.id);
    expect(targets).toContain(stuck.id);
    expect(targets).not.toContain(fresh.id);
    expect(targets).not.toContain(done.id);
    await db.query('ROLLBACK');
  });

  it('contractor_rejection_spike fires for a company whose returns reach the minimum and the factor, not for a steady one', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const r = await save(rule(`${PREFIX}-rej`, 'contractor_rejection_spike', { days: 7, min_rejections: 3, factor: 2 }), 'add the spike rule');
    const mkParty = async (name: string) => (await db.query(`INSERT INTO external_parties (name, type) VALUES ($1, 'cw_contractor') RETURNING id`, [name])).rows[0].id as string;
    const spike = await mkParty(`${PREFIX} spike`);
    const steady = await mkParty(`${PREFIX} steady`);
    const reject = async (party: string, daysAgo: number): Promise<void> => {
      // one site per rejection: a site holds one instance of a task definition
      const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
      const t = await makeTask(db, site, 'A1', 'open');
      await db.query('UPDATE task_instances SET external_party_id = $1 WHERE id = $2', [party, t]);
      await db.query(`INSERT INTO audit_log (action, entity_type, entity_id, site_id, region_id, at) VALUES ('task_reject', 'task', $1, $2, $3, now() - make_interval(days => $4::int))`, [t, site.id, REGION, daysAgo]);
    };
    for (let i = 0; i < 3; i++) await reject(spike, 2);
    await reject(spike, 10);
    for (let i = 0; i < 3; i++) await reject(steady, 2);
    for (let i = 0; i < 3; i++) await reject(steady, 10);
    await jobQuery('alert_rules', `SELECT alert_rules_run(current_date)`);
    const targets = await fireTargets(r.rows[0].j.id);
    expect(targets).toContain(spike);
    expect(targets).not.toContain(steady);
    await db.query('ROLLBACK');
  });
});
