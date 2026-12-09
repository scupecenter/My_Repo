import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, startApp, superDb } from './helpers';

/** FT-04 (migration 4265): recurring tasks — a finished task resets on its schedule, dates shifted, checklist unticked. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const today = (): string => new Date().toISOString().slice(0, 10);
const plusDays = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function makeSiteTask(code: string, state: 'approved' | 'open'): Promise<{ taskId: string; siteId: string }> {
  await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT $1, $2, 1, id, now() FROM workflow_definitions WHERE version = 1`,
    [code, `recurring test ${code}`],
  );
  const task = await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, planned_date, due_date, actual_date, approved_date, updated_at)
     SELECT s.id, 1, td.id, $2::"TaskState", 2, 2, $3::date, $4::date, $5::date, $5::date, now()
     FROM sites s JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = 'B9' WHERE s.site_code = $1
     RETURNING id, site_id`,
    [code, state, today(), plusDays(7), state === 'approved' ? today() : null],
  );
  return { taskId: task.rows[0].id as string, siteId: task.rows[0].site_id as string };
}

const ruleBody = (taskId: string, over: Record<string, unknown> = {}) => ({
  // Tomorrow, not today: the test host (UTC) and the database (Africa/Tripoli) can disagree about "today" near midnight.
  task_id: taskId, frequency: 'daily', interval: 7, next_run_at: plusDays(1), active: true, reason: 'recurring test', ...over,
});

describe('recurring tasks (4265)', () => {
  it('create → list → run-now resets an approved task, dates shifted, checklist unticked', async () => {
    const { api } = await adminApi(app, db);
    const { taskId } = await makeSiteTask('ZZ-REC-1', 'approved');
    const item = await api.call('post', `/tasks/${taskId}/checklist`, { label: 'check the meter' });
    expect(item.status).toBe(201);
    const itemId = (item.body as Record<string, unknown>).id as string;
    expect((await api.call('patch', `/tasks/${taskId}/checklist/${itemId}`, { done: true })).status).toBe(200);

    const res = await api.call('post', '/recurring-tasks', ruleBody(taskId), { 'If-Match': '*' });
    expect(res.status).toBe(201);
    const rule = res.body as Record<string, unknown>;
    expect(rule.task_id).toBe(taskId);
    expect(rule.next_run_at).toBe(plusDays(1));

    const list = await api.call('get', '/recurring-tasks');
    expect((list.body.items as Record<string, unknown>[]).some((r) => r.id === rule.id)).toBe(true);

    const run = await api.call('post', `/recurring-tasks/${rule.id}/run`);
    expect(run.status).toBe(200);
    expect(run.body.next_run_at).toBe(plusDays(8));
    expect(run.body.cycles).toBe(1);

    const t = await db.query('SELECT state, planned_date::text AS planned, due_date::text AS due, actual_date FROM task_instances WHERE id = $1', [taskId]);
    expect(t.rows[0].state).toBe('open');
    expect(t.rows[0].planned).toBe(plusDays(7));
    expect(t.rows[0].due).toBe(plusDays(14));
    expect(t.rows[0].actual_date).toBeNull();
    const items = await db.query('SELECT done FROM task_checklist_items WHERE task_id = $1', [taskId]);
    expect(items.rows).toHaveLength(1);
    expect(items.rows[0].done).toBe(false);

    // The task is open now: a second run-now is a conflict, and the rule is still there.
    expect((await api.call('post', `/recurring-tasks/${rule.id}/run`)).status).toBe(409);
    expect((await api.call('post', '/recurring-tasks', ruleBody(taskId), { 'If-Match': '*' })).status).toBe(409);
  });

  it('validation: weekly needs weekdays, monthly needs a day, the next run is today or later', async () => {
    const { api } = await adminApi(app, db);
    const { taskId } = await makeSiteTask('ZZ-REC-2', 'approved');
    expect((await api.call('post', '/recurring-tasks', ruleBody(taskId, { frequency: 'weekly' }), { 'If-Match': '*' })).status).toBe(422);
    expect((await api.call('post', '/recurring-tasks', ruleBody(taskId, { frequency: 'monthly' }), { 'If-Match': '*' })).status).toBe(422);
    expect((await api.call('post', '/recurring-tasks', ruleBody(taskId, { frequency: 'hourly' }), { 'If-Match': '*' })).status).toBe(422);
    expect((await api.call('post', '/recurring-tasks', ruleBody(taskId, { next_run_at: '2020-01-01' }), { 'If-Match': '*' })).status).toBe(422);
    const weekly = await api.call('post', '/recurring-tasks', ruleBody(taskId, { frequency: 'weekly', interval: 1, weekdays: [1], next_run_at: plusDays(30) }), { 'If-Match': '*' });
    expect(weekly.status).toBe(201);
    expect((weekly.body as Record<string, unknown>).weekdays).toEqual([1]);
  });

  it('the tick resets only due rules on finished tasks, and skips a switched-off rule', async () => {
    const { api } = await adminApi(app, db);
    const a = await makeSiteTask('ZZ-REC-3', 'approved');
    const b = await makeSiteTask('ZZ-REC-4', 'open');
    const c = await makeSiteTask('ZZ-REC-5', 'approved');
    const ra = await api.call('post', '/recurring-tasks', ruleBody(a.taskId), { 'If-Match': '*' });
    const rb = await api.call('post', '/recurring-tasks', ruleBody(b.taskId), { 'If-Match': '*' });
    const rc = await api.call('post', '/recurring-tasks', ruleBody(c.taskId), { 'If-Match': '*' });
    expect(ra.status).toBe(201);
    expect(rb.status).toBe(201);
    expect(rc.status).toBe(201);
    // Switch the third rule off: the tick must leave its task approved.
    const item = (await api.call('get', '/recurring-tasks')).body.items as Record<string, unknown>[];
    const rcRow = item.find((r) => r.id === (rc.body as Record<string, unknown>).id)!;
    const off = await api.call('put', `/recurring-tasks/${rcRow.id}`, ruleBody(c.taskId, { active: false }), { 'If-Match': `"${rcRow.version}"` });
    expect(off.status).toBe(200);
    // Make all three rules due (directly: the API refuses a past next run, by design).
    await db.query("UPDATE recurring_tasks SET next_run_at = CURRENT_DATE - 1 WHERE id = ANY($1::uuid[])", [
      [(ra.body as Record<string, unknown>).id, (rb.body as Record<string, unknown>).id, (rc.body as Record<string, unknown>).id],
    ]);

    const tick = await db.query('SELECT recurring_tasks_tick() AS n');
    expect(Number(tick.rows[0].n)).toBe(1);
    const states = await db.query('SELECT id, state FROM task_instances WHERE id = ANY($1::uuid[])', [[a.taskId, b.taskId, c.taskId]]);
    const byId = new Map(states.rows.map((r) => [r.id as string, r.state as string]));
    expect(byId.get(a.taskId)).toBe('open');
    expect(byId.get(b.taskId)).toBe('open');
    expect(byId.get(c.taskId)).toBe('approved');

    // A monthly rule advances to the same day next month (clamped on short months).
    const d = await makeSiteTask('ZZ-REC-6', 'approved');
    const monthly = await api.call('post', '/recurring-tasks', ruleBody(d.taskId, { frequency: 'monthly', interval: 1, day_of_month: 15, next_run_at: plusDays(10) }), { 'If-Match': '*' });
    expect(monthly.status).toBe(201);
    const next = await db.query("SELECT recurring_next_after('monthly', 1, '{}'::int[], 31, '2026-01-31'::date, '2026-01-31'::date) AS d");
    expect((next.rows[0].d as Date).toISOString().slice(0, 10)).toBe('2026-02-28');
  });

  it('a rule is deleted without touching the task', async () => {
    const { api } = await adminApi(app, db);
    const { taskId } = await makeSiteTask('ZZ-REC-7', 'approved');
    const res = await api.call('post', '/recurring-tasks', ruleBody(taskId), { 'If-Match': '*' });
    expect(res.status).toBe(201);
    const id = (res.body as Record<string, unknown>).id as string;
    const del = await api.call('delete', `/recurring-tasks/${id}`, { reason: 'no longer needed' });
    expect(del.status).toBe(200);
    const t = await db.query('SELECT state FROM task_instances WHERE id = $1', [taskId]);
    expect(t.rows[0].state).toBe('approved');
    expect((await db.query('SELECT count(*)::int AS n FROM recurring_tasks WHERE id = $1', [id])).rows[0].n).toBe(0);
    expect((await api.call('get', '/recurring-tasks')).body.items as unknown[]).not.toContainEqual(expect.objectContaining({ id }));
  });
});
