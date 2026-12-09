import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildFixture, q } from './dash-fixture';
import { makeUser, startApp, superDbDashP2 } from './helpers';
import { actor } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * Migration 9543 (features-review B11): the Project Status rows (GET /project-status?group_by=region) carry, next to the
 * progress columns, late_tasks (open tasks of the group past their due date on the working-day calendar, the _dtask rule of
 * 0038) and blocked_tasks (locked tasks of the group). Read only. Runs in the dashboard database (TEST_DATABASE_URL_DASHP2)
 * with the dash-fixture data set.
 */
let app: NestExpressApplication;
let db: PgClient;
let viewer: Actor;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DASHP2 as string });
  db = await superDbDashP2();
  const x = await makeUser(db, { assigned: true });
  const y = await makeUser(db, { assigned: true });
  await buildFixture(db, x.id, y.id);
  viewer = await actor(app, db, { regions: null, grants: [['dashboard', 'view']] });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

type J = Record<string, any>;

describe('B11 the region rows carry late and blocked tasks (9543)', () => {
  it('every region row has the progress columns plus late_tasks and blocked_tasks, matching the database', async () => {
    const res = await viewer.api.call('get', '/project-status?group_by=region');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const rows = res.body.rows as J[];
    expect(rows.length).toBeGreaterThanOrEqual(2); // Tripoli and Benghazi of the fixture
    const counts = await q<{ region_id: number; late: string; blocked: string }>(
      db,
      `SELECT s.region_id,
              count(*) FILTER (WHERE t.sla_start_date IS NOT NULL AND t.sla_start_date <= cal_today()
                               AND t.state NOT IN ('locked', 'na', 'skipped') AND NOT t.is_na
                               AND t.due_date IS NOT NULL
                               AND NOT (t.state = 'approved' AND coalesce(t.sla_end_date, t.actual_date, t.approved_date, cal_today()) <= cal_today())
                               AND (SELECT max(d) FROM (SELECT (g)::date AS d, (NOT (extract(dow FROM g)::int = ANY (public.cal_weekend()))
                                                        AND NOT EXISTS (SELECT 1 FROM public.holidays h WHERE h.calendar_id = public.cal_default() AND h.date = g::date)) AS is_wd
                                        FROM generate_series(cal_today() - 400, cal_today(), interval '1 day') g) c
                                WHERE c.is_wd AND c.d <= cal_today()) > t.due_date) AS late,
              count(*) FILTER (WHERE t.state = 'locked') AS blocked
       FROM sites s JOIN task_instances t ON t.site_id = s.id
       WHERE NOT s.cancelled AND s.site_code LIKE 'DASH-%'
       GROUP BY s.region_id`,
    );
    for (const c of counts) {
      const row = rows.find((r) => r.key === String(c.region_id));
      expect(row, `region ${c.region_id}`).toBeTruthy();
      expect(typeof row!.progress_pct).toBe('number');
      expect(row!.late_tasks).toBe(Number(c.late));
      expect(row!.blocked_tasks).toBe(Number(c.blocked));
    }
  });

  it('group_by=none gives no rows', async () => {
    const whole = await viewer.api.call('get', '/project-status');
    expect(whole.status).toBe(200);
    expect(whole.body.rows).toBeUndefined();
  });
});
