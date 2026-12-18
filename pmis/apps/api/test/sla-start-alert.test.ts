import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';
import { addAssignment, makeSite, taskDef } from './wf-helpers';

/**
 * Migration 1561 (S3): sla_missing_attachment_alerts() tells the holder of a started step that a mandatory attachment is still missing after a share of its SLA.
 * Migration 1560 (S1): sla_start_alerts() tells the holder of a step that nobody has started it once the step has been open for a share of its SLA.
 * Off by default; once per opening; only the holder when to_leads is off; a step inside the share is left alone.
 */
// the suites share one database: a row lock held by a parallel suite (ui.features, sla_rules) can make a statement wait longer than the 30 s default
vi.setConfig({ testTimeout: 120_000 });
const REGION = 7;
const PREFIX = `SSA${randomBytes(3).toString('hex').toUpperCase()}`;
let db: PgClient;
let calendarId: string;
let adminId: string;
let ruleDay = Math.floor(Math.random() * 8000) + 31000;

beforeAll(async () => {
  db = await superDb();
  const c = await db.query('INSERT INTO work_calendars (code, name, weekend_days) VALUES ($1, $1, $2::int[]) RETURNING id', [`SSA${randomBytes(4).toString('hex')}`, []]);
  calendarId = c.rows[0].id as string;
  adminId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => {
  await db.end();
});

async function rule(taskCode: string, max: number): Promise<string> {
  const td = await taskDef(db, taskCode);
  ruleDay += 1;
  const r = await db.query(
    `INSERT INTO sla_rules (task_def_id, min_working_days, max_working_days, start_event, calendar_id, effective_from, effective_to, reason, changed_by)
     VALUES ($1, 1, $2, 'OPEN', $3, DATE '1900-01-01' + $5::int, DATE '1900-01-01' + $5::int + 1, 'SLA start alert test rule', $4) RETURNING id`,
    [td.id, max, calendarId, adminId, ruleDay],
  );
  return r.rows[0].id as string;
}

async function openStep(siteId: string, code: string, ruleId: string, holder: string, openedDaysAgo: number, state = 'open'): Promise<string> {
  const td = await taskDef(db, code);
  const r = await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, sla_rule_id, ball_in_court_user_id, level_opened_at, level_round, updated_at, sla_start_date)
     VALUES ($1, $2, $3, $7::"TaskState", 1, 3, $4, $5, now() - ($6::int * interval '1 day'), 1, now(), (now() - ($6::int * interval '1 day'))::date) RETURNING id`,
    [siteId, REGION, td.id, ruleId, holder, openedDaysAgo, state],
  );
  return r.rows[0].id as string;
}

const notified = async (taskId: string): Promise<string[]> =>
  (await db.query(`SELECT user_id::text AS u FROM notifications WHERE kind = 'sla_not_started' AND task_id = $1 ORDER BY 1`, [taskId])).rows.map((x) => x.u as string);

async function setSection(section: Record<string, unknown>): Promise<void> {
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('ui.features', jsonb_build_object('sections', jsonb_build_object('sla_alerts', $1::jsonb), 'version', 0), 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = jsonb_set(jsonb_set(settings.value, '{sections}', coalesce(settings.value -> 'sections', '{}'::jsonb)), '{sections,sla_alerts}', $1::jsonb)`,
    [JSON.stringify(section)],
  );
}

describe('sla_start_alerts (1560, S1)', () => {
  it('is off by default, alerts the holder once per opening after the share of the SLA, and leaves a young step alone', async () => {
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { regions: [REGION], modules: ['sites'] });
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    const r = await rule('D6', 4);                                   // 4 working days, alert at 50 percent = 2 days
    const site2 = await makeSite(db, REGION, { prefix: PREFIX });
    const old = await openStep(site.id, 'D6', r, holder.id, 3);
    const young = await openStep(site2.id, 'D6', r, holder.id, 0);

    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      await setSection({ start_alert: false, start_after_pct: 50, to_assignee: true, to_leads: false });
      expect((await db.query('SELECT sla_start_alerts() AS n')).rows[0].n).toBe(0);       // off by default
      expect(await notified(old)).toEqual([]);

      await setSection({ start_alert: true, start_after_pct: 50, to_assignee: true, to_leads: false });
      const n1 = (await db.query('SELECT sla_start_alerts() AS n')).rows[0].n as number;
      expect(n1).toBeGreaterThanOrEqual(1);
      expect(await notified(old)).toEqual([holder.id]);
      expect(await notified(young)).toEqual([]);                    // inside the share
      await db.query('SELECT sla_start_alerts()');
      expect(await notified(old)).toEqual([holder.id]);             // once per opening
      const row = (await db.query(`SELECT link, channel::text AS channel FROM notifications WHERE kind = 'sla_not_started' AND task_id = $1`, [old])).rows[0];
      expect(row).toMatchObject({ link: `/tasks/${old}`, channel: 'in_app' });
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

describe('sla_missing_attachment_alerts (1561, S3)', () => {
  it('is off by default and alerts the holder once, only while a mandatory attachment is missing and the share of the SLA has passed', async () => {
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { regions: [REGION], modules: ['sites'] });
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    const r = await rule('D6', 5);                                   // 5 working days, alert at 80 percent = 4 days
    const site2 = await makeSite(db, REGION, { prefix: PREFIX });
    const late = await openStep(site.id, 'D6', r, holder.id, 5, 'entry');
    const young = await openStep(site2.id, 'D6', r, holder.id, 0, 'entry');
    const td = await taskDef(db, 'D6');
    const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'SLA test doc', now()) RETURNING id`, [`SSD${randomBytes(3).toString('hex').toUpperCase()}`]);
    const place = await db.query(`INSERT INTO document_type_placements (doc_type_id, kind, task_def_id) VALUES ($1, 'task', $2) RETURNING id`, [dt.rows[0].id, td.id]);
    const missing = async (taskId: string): Promise<string[]> =>
      (await db.query(`SELECT user_id::text AS u FROM notifications WHERE kind = 'sla_missing_attachment' AND task_id = $1 ORDER BY 1`, [taskId])).rows.map((x) => x.u as string);
    try {
      await db.query('BEGIN');
      try {
        await beginAs(db, adminId);
        await setSection({ missing_attachment: false, missing_after_pct: 80 });
        expect((await db.query('SELECT sla_missing_attachment_alerts() AS n')).rows[0].n).toBe(0);   // off by default
        expect(await missing(late)).toEqual([]);

        await setSection({ missing_attachment: true, missing_after_pct: 80 });
        await db.query('SELECT sla_missing_attachment_alerts()');
        expect(await missing(late)).toEqual([holder.id]);
        expect(await missing(young)).toEqual([]);                  // inside the share
        await db.query('SELECT sla_missing_attachment_alerts()');
        expect(await missing(late)).toEqual([holder.id]);          // once per opening
      } finally {
        await db.query('ROLLBACK');
      }
    } finally {
      await db.query('DELETE FROM document_type_placements WHERE id = $1', [place.rows[0].id]);
      await db.query('DELETE FROM document_types WHERE id = $1', [dt.rows[0].id]);
    }
  });
});

/**
 * Migration 1562 (S2, R10): sla_clock_alerts() writes the clock and warning notices. Off by default (no clock, no warning, no escalation). A register clock tells the holder once when it
 * is past its end (sla_record_breach) and once when warn_at_pct of its days have passed (sla_record_warning); the Team Leads (else the admins) get sla_record_overdue once the clock is
 * overdue_after_days past its end. A step with an SLA rule gets sla_task_warning (holder) and sla_task_overdue (Team Leads). Every notice is once per clock run.
 */
describe('sla_clock_alerts (1562, S2 and R10)', () => {
  const REG = 'meetings';
  const FROM = `sla_from_${randomBytes(3).toString('hex')}`;
  const TO = `sla_to_${randomBytes(3).toString('hex')}`;
  const dayOffset = (d: number): string => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);

  async function clockRecord(siteId: string, holder: string, ageDays: number, to = ''): Promise<{ id: string; link: string }> {
    const r = await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, current_level, levels_required, level_round, data, created_by, ball_in_court_user_id, is_current)
       VALUES (gen_random_uuid(), $1, $2, $3, 'approved', 1, 1, 1, $4::jsonb, $5, $6, true) RETURNING id`,
      [REG, siteId, REGION, JSON.stringify({ [FROM]: dayOffset(ageDays), [TO]: to }), adminId, holder],
    );
    return { id: r.rows[0].id as string, link: `/registers/${REG}/records/${r.rows[0].id as string}` };
  }
  const byLink = async (kind: string, link: string): Promise<string[]> =>
    (await db.query(`SELECT user_id::text AS u FROM notifications WHERE kind = $1 AND link = $2 ORDER BY 1`, [kind, link])).rows.map((x) => x.u as string);
  const byTask = async (kind: string, taskId: string): Promise<string[]> =>
    (await db.query(`SELECT user_id::text AS u FROM notifications WHERE kind = $1 AND task_id = $2 ORDER BY 1`, [kind, taskId])).rows.map((x) => x.u as string);
  const run = async (): Promise<number> => (await db.query('SELECT sla_clock_alerts() AS n')).rows[0].n as number;
  const clock = (over: Record<string, unknown> = {}) => ({ register_key: REG, from_field: FROM, to_field: TO, days: 20, enabled: true, ...over });

  beforeAll(async () => {
    await db.query(`INSERT INTO register_fields (register_key, code, label_en, field_type, in_list, sort_order, is_active) VALUES ($1, $2, 'SLA test start', 'date', true, 9100, true)`, [REG, FROM]);
    await db.query(`INSERT INTO register_fields (register_key, code, label_en, field_type, in_list, sort_order, is_active) VALUES ($1, $2, 'SLA test end', 'text', true, 9101, true)`, [REG, TO]);
  });
  afterAll(async () => {
    await db.query(`DELETE FROM register_records WHERE register_key = $1 AND data ? $2`, [REG, FROM]);
    await db.query(`DELETE FROM register_fields WHERE register_key = $1 AND code = ANY($2::text[])`, [REG, [FROM, TO]]);
  });

  it('is off by default: no clocks, no warning and no escalation write anything', async () => {
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { regions: [REGION], modules: ['sites'] });
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    const rec = await clockRecord(site.id, holder.id, 60);
    const r = await rule('D6', 4);
    const step = await openStep(site.id, 'D6', r, holder.id, 10);
    await db.query(`UPDATE task_instances SET sla_start_date = $2::date WHERE id = $1`, [step, dayOffset(10)]);
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      await setSection({ clocks: [], warn_before_breach: false, overdue_escalate: false });
      await run();
      for (const k of ['sla_record_breach', 'sla_record_warning', 'sla_record_overdue']) expect(await byLink(k, rec.link)).toEqual([]);
      for (const k of ['sla_task_warning', 'sla_task_overdue']) expect(await byTask(k, step)).toEqual([]);
      await setSection({ clocks: [clock({ enabled: false })], warn_before_breach: true, overdue_escalate: true });
      await run();
      expect(await byLink('sla_record_breach', rec.link)).toEqual([]);     // a switched-off clock does nothing
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('tells the holder once when a record clock has run out, and leaves a closed or running one alone', async () => {
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { regions: [REGION], modules: ['sites'] });
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    const late = await clockRecord(site.id, holder.id, 60);
    const done = await clockRecord(site.id, holder.id, 60, dayOffset(30));    // the end field is set
    const running = await clockRecord(site.id, holder.id, 0);
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      await setSection({ clocks: [clock({ days: 3 })], warn_before_breach: false, overdue_escalate: false });
      expect(await run()).toBeGreaterThanOrEqual(1);
      expect(await byLink('sla_record_breach', late.link)).toEqual([holder.id]);
      expect(await byLink('sla_record_breach', done.link)).toEqual([]);
      expect(await byLink('sla_record_breach', running.link)).toEqual([]);
      await run();
      expect(await byLink('sla_record_breach', late.link)).toEqual([holder.id]);   // once per clock run
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('warns the holder once at warn_at_pct of the days, only while the clock has not run out, and escalates an overdue clock once', async () => {
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { regions: [REGION], modules: ['sites'] });
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    const mid = await clockRecord(site.id, holder.id, 11);                    // 20 days, 11 passed: past 50 percent, not over
    const young = await clockRecord(site.id, holder.id, 0);
    const over = await clockRecord(site.id, holder.id, 60);
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      await setSection({ clocks: [clock()], warn_before_breach: true, warn_at_pct: 50, overdue_escalate: true, overdue_after_days: 1 });
      await run();
      expect(await byLink('sla_record_warning', mid.link)).toEqual([holder.id]);
      expect(await byLink('sla_record_warning', young.link)).toEqual([]);
      expect(await byLink('sla_record_warning', over.link)).toEqual([]);        // past its end: breach, not warning
      expect(await byLink('sla_record_breach', over.link)).toEqual([holder.id]);
      const lead = await byLink('sla_record_overdue', over.link);              // the Team Leads of the region, else the admins
      expect(lead.length).toBeGreaterThanOrEqual(1);
      expect(await byLink('sla_record_overdue', mid.link)).toEqual([]);
      await run();
      expect(await byLink('sla_record_warning', mid.link)).toEqual([holder.id]);
      expect(await byLink('sla_record_overdue', over.link)).toEqual(lead);      // once per clock run
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('warns the holder of a step at the share of its SLA maximum and escalates a step past it, once each', async () => {
    const holder = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { regions: [REGION], modules: ['sites'] });
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    const r20 = await rule('D6', 20);
    const r4 = await rule('D6', 4);
    const site2 = await makeSite(db, REGION, { prefix: PREFIX });
    const site3 = await makeSite(db, REGION, { prefix: PREFIX });
    const mid = await openStep(site.id, 'D6', r20, holder.id, 15);
    const young = await openStep(site2.id, 'D6', r20, holder.id, 0);
    const over = await openStep(site3.id, 'D6', r4, holder.id, 10);
    for (const [id, d] of [[mid, 15], [young, 0], [over, 10]] as [string, number][]) await db.query(`UPDATE task_instances SET sla_start_date = $2::date WHERE id = $1`, [id, dayOffset(d)]);
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      await setSection({ clocks: [], warn_before_breach: true, warn_at_pct: 50, overdue_escalate: true, overdue_after_days: 1 });
      await run();
      expect(await byTask('sla_task_warning', mid)).toEqual([holder.id]);
      expect(await byTask('sla_task_warning', young)).toEqual([]);
      expect(await byTask('sla_task_warning', over)).toEqual([]);               // past the maximum
      const lead = await byTask('sla_task_overdue', over);
      expect(lead.length).toBeGreaterThanOrEqual(1);
      expect(await byTask('sla_task_overdue', mid)).toEqual([]);
      await run();
      expect(await byTask('sla_task_warning', mid)).toEqual([holder.id]);
      expect(await byTask('sla_task_overdue', over)).toEqual(lead);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('lists the five kinds in the notification catalogue and calls the clock job from the hourly tick', async () => {
    const kinds = (await db.query(`SELECT t ->> 'code' AS code FROM jsonb_array_elements(public.notif_catalogue()) AS t WHERE t ->> 'code' LIKE 'sla\\_%'`)).rows.map((x) => x.code as string);
    for (const k of ['sla_record_breach', 'sla_record_warning', 'sla_record_overdue', 'sla_task_warning', 'sla_task_overdue']) expect(kinds).toContain(k);
    const def = (await db.query(`SELECT pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain('sla_clock_alerts');
  });
});
