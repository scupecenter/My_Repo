import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, makeUser, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/**
 * 0.15.825 (B5): the weekly status draft of one site. Region 6, site WD-1 with tasks of workflow v1 (one approved, the rest open),
 * one open and one closed issue, current/next milestone set. The stopped-at block follows the 0.15.87 rule (computed, never stored).
 */
const A = 6;
let app: NestExpressApplication;
let db: PgClient;
let siteId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query('SET session_replication_role = replica');
  await db.query(`DELETE FROM register_records WHERE register_key = 'issues' AND site_id IN (SELECT id FROM sites WHERE site_code = 'WD-1')`);
  await db.query(`DELETE FROM task_instances WHERE site_id IN (SELECT id FROM sites WHERE site_code = 'WD-1')`);
  await db.query(`DELETE FROM sites WHERE site_code = 'WD-1'`);
  const wf = (await db.query(`SELECT id::text AS id FROM workflow_definitions WHERE version = 1`)).rows[0]!.id as string;
  const ms = (await db.query(`SELECT code FROM stage_definitions WHERE workflow_id = $1 AND code LIKE 'MS%' ORDER BY seq LIMIT 2`, [wf])).rows.map((r) => r.code as string);
  siteId = (await db.query(
    `INSERT INTO sites (site_code, name, name_ar, region_id, workflow_version_id, delivery_scenario, overall_status, current_milestone, next_milestone, updated_at)
     VALUES ('WD-1', 'Draft Site', 'موقع المسودة', $2, $1, 'new_build', 'in_progress', $3, $4, now()) RETURNING id::text AS id`,
    [wf, A, ms[0] ?? null, ms[1] ?? null],
  )).rows[0]!.id as string;
  await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, actual_date, approved_date, updated_at)
     SELECT $1, $2, td.id, CASE WHEN td.code = 'A1' THEN 'approved' ELSE 'open' END::"TaskState", 0, 1,
            CASE WHEN td.code = 'A1' THEN cal_today() END, CASE WHEN td.code = 'A1' THEN now() END, now()
     FROM task_definitions td WHERE td.workflow_id = $3`,
    [siteId, A, wf],
  );
  const landlord = await makeUser(db, { name: 'Landlord' });
  await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, is_current, data) VALUES
       (gen_random_uuid(), 'issues', $1, $2, 'approved', true,
        jsonb_build_object('pending_issue', 'Access blocked', 'owner_user', $3::text, 'raised_date', (cal_today() - 5)::text, 'issue_status', 'Open')),
       (gen_random_uuid(), 'issues', $1, $2, 'approved', true,
        jsonb_build_object('pending_issue', 'Old fixed issue', 'raised_date', (cal_today() - 40)::text, 'issue_status', 'Closed', 'resolution_date', (cal_today() - 30)::text))`,
    [siteId, A, landlord.id],
  );
});

afterAll(async () => {
  await db.query(`DELETE FROM register_records WHERE register_key = 'issues' AND site_id = $1`, [siteId]);
  await db.query(`DELETE FROM task_instances WHERE site_id = $1`, [siteId]);
  await db.query(`DELETE FROM sites WHERE id = $1`, [siteId]);
  await db.end();
  await app.close();
});

const reader = (regions: number[] | null = [A]) => actor(app, db, { level: 'view', grants: G('sites', 'view'), regions, modules: null });

describe('0.15.825 weekly site status draft', () => {
  it('needs a session (401), the Sites module (403) and a visible site (404)', async () => {
    expect((await request(app.getHttpServer()).get(`${API}/sites/${siteId}/weekly-status-draft`)).status).toBe(401);
    const noSites = await actor(app, db, { level: 'view', grants: G('approvals', 'view'), regions: [A], modules: null });
    expect((await noSites.api.call('get', `/sites/${siteId}/weekly-status-draft`)).status).toBe(403);
    const elsewhere = await reader([7]);
    expect((await elsewhere.api.call('get', `/sites/${siteId}/weekly-status-draft`)).status).toBe(404);
  });

  it('assembles milestone, progress and only the open issues, with EN and AR draft text', async () => {
    const r = await (await reader()).api.call('get', `/sites/${siteId}/weekly-status-draft`);
    expect(r.status).toBe(200);
    const b = r.body;
    expect(b.site).toMatchObject({ id: siteId, site_code: 'WD-1', region_id: A });
    expect(b.week_start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(b.week_end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const site = (await db.query(`SELECT current_milestone AS c, next_milestone AS n FROM sites WHERE id = $1`, [siteId])).rows[0]!;
    expect(b.milestone_current?.code ?? null).toBe(site.c);
    expect(b.milestone_next?.code ?? null).toBe(site.n);
    const exp = (await db.query(
      `SELECT count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na','skipped'))::int AS total,
              count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved')::int AS done
       FROM task_instances t JOIN task_definitions td ON td.id = t.task_def_id WHERE t.site_id = $1`,
      [siteId],
    )).rows[0]!;
    expect(b.progress).toEqual({ done_tasks: exp.done, total_tasks: exp.total, progress_pct: exp.total ? Math.round((exp.done * 1000) / exp.total) / 10 : null });
    expect(b.open_issues.map((i: { title: string }) => i.title)).toEqual(['Access blocked']);
    expect(b.open_issues[0]).toMatchObject({ status: 'open', age_days: 5, owner: 'Landlord' });
    expect(b.open_issues[0]).toHaveProperty('register_entity_id');
    expect(b.stopped_at).toBeNull();
    expect(b.text_en).toContain('DRAFT weekly status - WD-1');
    expect(b.text_en).toContain('Access blocked');
    expect(b.text_ar).toContain('مسودة التقرير الأسبوعي');
    expect(b.text_ar).toContain('موقع المسودة');
  });

  it('shows the computed stopped-at row while a task is rejected, and clears when the cause is gone', async () => {
    await db.query(
      `UPDATE task_instances SET state = 'rejected'::"TaskState" FROM task_definitions td
       WHERE td.id = task_instances.task_def_id AND task_instances.site_id = $1 AND td.code = 'A2' AND NOT td.is_milestone_task`,
      [siteId],
    );
    const r = await (await reader()).api.call('get', `/sites/${siteId}/weekly-status-draft`);
    expect(r.status).toBe(200);
    expect(r.body.stopped_at).toMatchObject({ task_code: 'A2', why: 'rejected', open_blocking_tasks: 1 });
    expect(r.body.stopped_at.task_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.body.text_en).toContain('Stopped at: A2');
    await db.query(
      `UPDATE task_instances SET state = 'open'::"TaskState" FROM task_definitions td
       WHERE td.id = task_instances.task_def_id AND task_instances.site_id = $1 AND td.code = 'A2'`,
      [siteId],
    );
    const r2 = await (await reader()).api.call('get', `/sites/${siteId}/weekly-status-draft`);
    expect(r2.body.stopped_at).toBeNull();
  });
});
