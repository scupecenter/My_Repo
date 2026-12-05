import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeUser, superDb } from './helpers';
import { addAssignment, makeSite, taskDef } from './wf-helpers';

/**
 * Migration 1561 (S3): sla_missing_attachment_alerts() tells the holder of a started step that a mandatory attachment is still missing after a share of its SLA.
 * Migration 1560 (S1): sla_start_alerts() tells the holder of a step that nobody has started it once the step has been open for a share of its SLA.
 * Off by default; once per opening; only the holder when to_leads is off; a step inside the share is left alone.
 */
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
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, sla_rule_id, ball_in_court_user_id, level_opened_at, level_round, updated_at)
     VALUES ($1, $2, $3, $7::"TaskState", 1, 3, $4, $5, now() - ($6::int * interval '1 day'), 1, now()) RETURNING id`,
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
    const old = await openStep(site.id, 'D6', r, holder.id, 3);
    const young = await openStep(site.id, 'D6', r, holder.id, 0);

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
    const late = await openStep(site.id, 'D6', r, holder.id, 5, 'entry');
    const young = await openStep(site.id, 'D6', r, holder.id, 0, 'entry');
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
    }
  });
});
