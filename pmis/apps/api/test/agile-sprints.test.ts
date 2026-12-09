import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** FT-28/FT-29/FT-30 (migration 4285): sprints, backlog, report, burndown/burnup + cumulative flow, velocity. */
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

async function makeTask(code: string): Promise<string> {
  await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT $1, $2, 1, id, now() FROM workflow_definitions WHERE version = 1
     ON CONFLICT DO NOTHING`,
    [code, `agile test ${code}`],
  );
  const task = await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, planned_date, due_date, updated_at)
     SELECT s.id, 1, td.id, 'open', 0, 2, CURRENT_DATE, CURRENT_DATE + 7, now()
     FROM sites s JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = 'B9' WHERE s.site_code = $1
     RETURNING id`,
    [code],
  );
  return task.rows[0].id as string;
}

const today = () => new Date().toISOString().slice(0, 10);
const plus = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

describe('agile sprints (4285)', () => {
  it('plan → start → move items → report, series and velocity agree, audited', async () => {
    const { api } = await adminApi(app, db);
    const t1 = await makeTask('ZZ-AGILE-1');
    const t2 = await makeTask('ZZ-AGILE-2');

    const backlog = await api.call('get', '/agile/backlog?region_id=1&limit=500');
    expect(backlog.status).toBe(200);
    const backlogIds = (backlog.body.items as Record<string, unknown>[]).map((x) => x.task_id);
    expect(backlogIds).toContain(t1);

    const created = await api.call('post', '/agile/sprints', {
      name: 'Wave 1', goal: 'two sites', region_id: 1, starts_on: today(), ends_on: plus(13),
      capacity_points: 20, reason: 'agile test',
    });
    expect(created.status).toBe(201);
    const sprint = created.body as Record<string, unknown>;
    expect(sprint.status).toBe('planned');

    const i1 = await api.call('post', `/agile/sprints/${sprint.id}/items`, { task_id: t1, points: 5, reason: 'plan' });
    expect(i1.status).toBe(201);
    const i2 = await api.call('post', `/agile/sprints/${sprint.id}/items`, { task_id: t2, points: 3, reason: 'plan' });
    expect(i2.status).toBe(201);
    // the same task cannot join twice
    expect((await api.call('post', `/agile/sprints/${sprint.id}/items`, { task_id: t1, points: 1, reason: 'again' })).status).toBe(409);

    const started = await api.call('post', `/agile/sprints/${sprint.id}/transition`, { to: 'active', reason: 'start wave' });
    expect(started.status).toBe(200);
    expect(started.body.status).toBe('active');

    const moved = await api.call('patch', `/agile/sprint-items/${i1.body.id}`, { status: 'done', reason: 'finished' });
    expect(moved.status).toBe(200);
    expect(moved.body.status).toBe('done');

    const report = await api.call('get', `/agile/sprints/${sprint.id}/report`);
    expect(report.status).toBe(200);
    expect(Number(report.body.committed_points)).toBe(8);
    expect(Number(report.body.scope_points)).toBe(8);
    expect(Number(report.body.done_points)).toBe(5);
    expect(Number(report.body.remaining_points)).toBe(3);
    expect(report.body.completion_pct).toBe(62.5);

    const series = await api.call('get', `/agile/sprints/${sprint.id}/series`);
    expect(series.status).toBe(200);
    const days = series.body.days as Record<string, unknown>[];
    expect(days.length).toBeGreaterThanOrEqual(1);
    const last = days[days.length - 1]!;
    expect(Number(last.scope_points)).toBe(8);
    expect(Number(last.done_points)).toBe(5);
    expect(Number(last.remaining_points)).toBe(3);
    expect(Number(last.done)).toBe(1);
    expect(Number(last.todo)).toBe(1);

    const done = await api.call('post', `/agile/sprints/${sprint.id}/transition`, { to: 'completed', reason: 'wave review' });
    expect(done.status).toBe(200);
    const report2 = await api.call('get', `/agile/sprints/${sprint.id}/report`);
    expect(Number(report2.body.carried_over_items)).toBe(1);
    // a finished sprint is read only
    expect((await api.call('patch', `/agile/sprint-items/${i2.body.id}`, { status: 'done', reason: 'late' })).status).toBe(409);

    const velocity = await api.call('get', '/agile/velocity?region_id=1');
    expect(velocity.status).toBe(200);
    const mine = (velocity.body.sprints as Record<string, unknown>[]).find((s) => s.sprint_id === sprint.id)!;
    expect(mine).toBeDefined();
    expect(Number(mine.done_points)).toBe(5);

    const audit = await db.query(
      `SELECT action FROM audit_log WHERE entity_type = 'agile_sprint' AND entity_id = $1 ORDER BY id`,
      [sprint.id],
    );
    expect(audit.rows.map((x) => x.action)).toEqual([
      'agile_sprint_created', 'agile_sprint_item_added', 'agile_sprint_item_added',
      'agile_sprint_active', 'agile_sprint_item_status', 'agile_sprint_completed',
    ]);
  });

  it('validation, scope and settings: too long, viewer cannot write, settings door is admin-only', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/agile/sprints', {
      name: 'too long', region_id: 1, starts_on: today(), ends_on: plus(90), reason: 'agile test',
    })).status).toBe(422);

    const u = await makeUser(db, { assigned: false });
    await grantProfile(db, u.id, [['sites', 'view']]);
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
    const viewer: Api = await loggedIn(app, u);
    expect((await viewer.call('post', '/agile/sprints', {
      name: 'nope', region_id: 1, starts_on: today(), ends_on: plus(6), reason: 'agile test',
    })).status).toBe(403);

    const settings = await api.call('get', '/settings/agile');
    expect(settings.status).toBe(200);
    expect(settings.body.enabled).toBe(true);
    expect(settings.body.default_length_days).toBe(14);
  });
});
