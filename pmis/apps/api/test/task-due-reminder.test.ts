import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JOB_REGISTRY_CODES } from '../src/jobs/job-gate';
import { makeUser, superDb } from './helpers';
import { addAssignment, makeSite, makeTask } from './wf-helpers';

/**
 * Migration 9620: the direct task-due reminder. An open task whose due date is within the lead days of the
 * tasks.due_reminder setting writes one `task_due` notice to its holder (ball_in_court_user_id); a past-due task
 * writes one `task_overdue` notice. The tick runs at noon in the test so the 07:00 morning gate always passes and
 * the day it reads is the database day. Every test restores the stored setting and policy.
 */
const REGION = 5;
const TICK_MS = 120000;
let db: PgClient;
let savedSetting: { had: boolean; value: unknown };
let savedPolicy: { had: boolean; value: unknown };

async function setReminder(v: Record<string, unknown> | null): Promise<void> {
  if (v === null) await db.query(`DELETE FROM settings WHERE key = 'tasks.due_reminder'`);
  else await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('tasks.due_reminder', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(v)]);
}
async function setPolicy(p: Record<string, unknown>): Promise<void> {
  const v = JSON.stringify({ version: 0, ...p });
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('notifications.policy', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [v]);
}
async function day(offset: number): Promise<string> {
  return (await db.query('SELECT (public.cal_today() + $1::int)::text AS d', [offset])).rows[0].d as string;
}
const tick = async (): Promise<number> =>
  (await db.query(`SELECT task_due_notify((public.cal_today() + time '12:00')::timestamptz) AS n`)).rows[0].n as number;
const count = async (user: string, kind: string): Promise<number> =>
  (await db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = $2', [user, kind])).rows[0].n as number;

async function holder(): Promise<string> {
  const u = await makeUser(db, { status: 'active' });
  await addAssignment(db, u.id);
  return u.id;
}
async function dueTask(who: string, dueInDays: number, state = 'open'): Promise<string> {
  const site = await makeSite(db, REGION);
  const id = await makeTask(db, site, 'A1', state, { dueDate: await day(dueInDays) });
  await db.query('UPDATE task_instances SET ball_in_court_user_id = $1 WHERE id = $2', [who, id]);
  return id;
}

beforeAll(async () => {
  db = await superDb();
  const r = await db.query(`SELECT value FROM settings WHERE key = 'tasks.due_reminder'`);
  savedSetting = { had: r.rowCount === 1, value: r.rows[0]?.value };
  const p = await db.query(`SELECT value FROM settings WHERE key = 'notifications.policy'`);
  savedPolicy = { had: p.rowCount === 1, value: p.rows[0]?.value };
  await setPolicy({ enabled: true });
});
afterAll(async () => {
  if (savedSetting.had) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'tasks.due_reminder'`, [JSON.stringify(savedSetting.value)]);
  else await db.query(`DELETE FROM settings WHERE key = 'tasks.due_reminder'`);
  if (savedPolicy.had) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'notifications.policy'`, [JSON.stringify(savedPolicy.value)]);
  else await db.query(`DELETE FROM settings WHERE key = 'notifications.policy'`);
  await db.end();
});

describe('task due reminder (9620)', () => {
  it('is a registered job tick', () => {
    expect(JOB_REGISTRY_CODES).toContain('task_due');
  });

  it('catalogue ords are 73/74, clear of the merged due_date kinds (70/71/72)', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.notif_catalogue()'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain("(73, 'task_due'");
    expect(def).toContain("(74, 'task_overdue'");
    expect(def).not.toContain("(71, 'task_due'");
    expect(def).not.toContain("(72, 'task_overdue'");
  }, TICK_MS);

  it('off by default: no setting row, and enabled false, write nothing', async () => {
    const who = await holder();
    await dueTask(who, 3);
    await setReminder(null);
    expect(await tick()).toBe(0);
    await setReminder({ enabled: false, lead_days: [3, 1, 0], overdue: true });
    expect(await tick()).toBe(0);
    expect(await count(who, 'task_due')).toBe(0);
    await setReminder({ enabled: true, lead_days: [3, 1, 0], overdue: true });
  }, TICK_MS);

  it('due in 3 days: one task_due notice to the holder, linked to the task, and a second run adds nothing', async () => {
    const who = await holder();
    const id = await dueTask(who, 3);
    await tick();
    expect(await count(who, 'task_due')).toBe(1);
    const row = (await db.query(`SELECT task_id::text AS t, link, region_id, module_key FROM notifications WHERE user_id = $1 AND kind = 'task_due'`, [who])).rows[0];
    expect(row.t).toBe(id);
    expect(row.link).toBe(`/tasks/${id}#task-due-${id}-${await day(3)}-3`);
    expect(row.region_id).toBe(REGION);
    expect(row.module_key).toBe('sites');
    await tick();
    expect(await count(who, 'task_due')).toBe(1);
  }, TICK_MS);

  it('each lead day writes its own notice: due tomorrow, then due today', async () => {
    const who = await holder();
    await dueTask(who, 1);
    await dueTask(who, 0);
    await tick();
    expect(await count(who, 'task_due')).toBe(2);
  }, TICK_MS);

  it('past due: one task_overdue notice, once, and no task_due for it', async () => {
    const who = await holder();
    await dueTask(who, -2);
    await tick();
    expect([await count(who, 'task_overdue'), await count(who, 'task_due')]).toEqual([1, 0]);
    await tick();
    expect(await count(who, 'task_overdue')).toBe(1);
  }, TICK_MS);

  it('overdue off: a past-due task gets nothing', async () => {
    const who = await holder();
    await dueTask(who, -2);
    await setReminder({ enabled: true, lead_days: [3, 1, 0], overdue: false });
    await tick();
    expect(await count(who, 'task_overdue')).toBe(0);
    await setReminder({ enabled: true, lead_days: [3, 1, 0], overdue: true });
  }, TICK_MS);

  it('no holder, and a closed task, write nothing', async () => {
    const who = await holder();
    const site = await makeSite(db, REGION);
    await makeTask(db, site, 'A1', 'open', { dueDate: await day(1) }); // no ball holder
    await dueTask(who, 1, 'approved');
    await tick();
    expect(await count(who, 'task_due')).toBe(0);
  }, TICK_MS);

  it('the policy governs it: switch off, and in-app off in the matrix, each write nothing', async () => {
    const who = await holder();
    const id = await dueTask(who, 3);
    await setPolicy({ enabled: false });
    await tick();
    expect(await count(who, 'task_due')).toBe(0);
    await setPolicy({ enabled: true, matrix: [{ type_code: 'task_due', channels: { in_app: false, email: false }, cells: [] }] });
    await tick();
    expect(await count(who, 'task_due')).toBe(0);
    await setPolicy({ enabled: true });
    await tick();
    expect(await count(who, 'task_due')).toBe(1);
    const row = (await db.query(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'task_due'`, [who])).rows[0];
    expect(row.title).toBe('Your task is due');
    expect(id).toBeTruthy();
  }, TICK_MS);
});
