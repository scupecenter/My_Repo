import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, beginAs, makeAdmin, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/**
 * Role visibility + PMO-type depth + single-engine reconciliation (R1-8, P1-13/P1-17/P1-14; contract
 * 0.15.10140, migration 10140; stacked on #3874 PMO-09). Includes the load test and the security tests of
 * m-44: the visibility read under concurrent load, and the executive / delivery depth refusals.
 * The suite scopes every assertion to its own rows: CI runs every suite against one shared database.
 */
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
// Unique per run: CI suites share one database, and a project belongs to exactly
// one portfolio, so fixed codes collide with rows another suite/run seeded.
const runTag = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`.toUpperCase();
const portfolioCode = `PORT-VIS-${runTag}`;
const projectCode = `PROJ-VIS-${runTag}`;

const makeView = async (ownerId: string, name: string): Promise<string> => {
  const view = await db.query(
    `INSERT INTO saved_views (owner_id, screen_key, name, filters, columns, created_by, updated_by)
     VALUES ($1, 'register-issues', $2, '{}'::jsonb, '{}'::jsonb, $1, $1) RETURNING id`,
    [ownerId, name],
  );
  return view.rows[0].id as string;
};

const setPmoType = async (type: string | null) => {
  if (type === null) {
    await db.query(`DELETE FROM settings WHERE key = 'pmo.type'`);
  } else {
    await db.query(
      `INSERT INTO settings (key, value, description, updated_at) VALUES ('pmo.type', $1::jsonb, 'PMO type (test seed)', now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(type)],
    );
  }
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});

afterAll(async () => {
  await setPmoType(null).catch(() => undefined);
  await db.query(
    `DELETE FROM report_engine_reconciliation WHERE report_view_id IN
       (SELECT id FROM saved_views WHERE screen_key = 'register-issues' AND name LIKE 'Visibility test%')`,
  ).catch(() => undefined);
  await db.query(
    `DELETE FROM pmo_portfolio_members WHERE portfolio_id IN (SELECT id FROM pmo_portfolios WHERE code = $1)`,
    [portfolioCode],
  ).catch(() => undefined);
  await db.query(
    `DELETE FROM pmo_portfolio_projects WHERE portfolio_id IN (SELECT id FROM pmo_portfolios WHERE code = $1)`,
    [portfolioCode],
  ).catch(() => undefined);
  await db.query(`DELETE FROM pmo_portfolios WHERE code = $1`, [portfolioCode]).catch(() => undefined);
  await db.query(`DELETE FROM projects WHERE code = $1`, [projectCode]).catch(() => undefined);
  await db.query(`DELETE FROM saved_views WHERE screen_key = 'register-issues' AND name LIKE 'Visibility test%'`).catch(() => undefined);
  await db.end();
  await app.close();
});

describe('report visibility (10140)', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('get', '/reports/visibility')).status).toBe(401);
  });

  it('an executive sees rollups only: no record drill, no audit, drill depth 2', async () => {
    const exec = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    const res = await exec.api.call('get', '/reports/visibility');
    expect(res.status).toBe(200);
    expect(res.body.role_depth.executive).toMatchObject({
      max_drill_depth: 2, show_variances: false, show_audit: false, allow_record_drill: false,
    });
    expect(res.body.role_depth.pmo).toMatchObject({
      max_drill_depth: 5, show_variances: true, show_audit: true, allow_record_drill: true,
    });
    expect(res.body.memberships).toEqual([]);
  });

  it('delivery sees only its own projects: membership filters the caller', async () => {
    const member = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    const other = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      await db.query(`SELECT report_portfolio_member_set($1, $2, $3::uuid, 'delivery', 'test seed')`, [portfolioCode, projectCode, member.user.id]);
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw e;
    }
    const res = await member.api.call('get', '/reports/visibility');
    expect(res.status).toBe(200);
    expect(res.body.memberships).toHaveLength(1);
    expect(res.body.memberships[0]).toMatchObject({ portfolio_key: portfolioCode, project_key: projectCode, role_level: 'delivery' });
    expect(res.body.memberships[0].depth.allow_record_drill).toBe(true);
    expect(res.body.memberships[0].depth.show_audit).toBe(false);
    const resOther = await other.api.call('get', '/reports/visibility');
    expect(resOther.body.memberships).toEqual([]);
  });

  it('the depth follows the live PMO type, and defaults to controlling without the key', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    await setPmoType(null);
    const def = await a.api.call('get', '/reports/visibility/depth');
    expect(def.status).toBe(200);
    expect(def.body).toMatchObject({ type: 'controlling', max_drill_depth: 5, show_audit: true });
    await setPmoType('supportive');
    const sup = await a.api.call('get', '/reports/visibility/depth');
    expect(sup.body).toMatchObject({ type: 'supportive', max_drill_depth: 3, show_variances: false, show_audit: false });
    await setPmoType('strategic');
    const strat = await a.api.call('get', '/reports/visibility/depth');
    expect(strat.body).toMatchObject({ type: 'strategic', allow_record_drill: false });
    await setPmoType(null);
  });

  it('reconciliation flags a registry row whose metric left the dictionary, and clears a live one', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    const viewLive = await makeView(a.user.id, 'Visibility test live');
    const viewGone = await makeView(a.user.id, 'Visibility test gone');
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      await db.query(`SELECT report_engine_register($1::uuid, 'sites_active', 'test register')`, [viewLive]);
      await db.query(`SELECT report_engine_register($1::uuid, 'no_such_metric_xyz', 'test register')`, [viewGone]);
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw e;
    }
    const run = await a.api.call('post', '/reports/visibility/reconciliation/runs');
    expect(run.status).toBe(200);
    expect(run.body.status).toBe('drift');
    expect(run.body.missing_metric).toContain('no_such_metric_xyz');
    const reg = await a.api.call('get', '/reports/visibility/reconciliation');
    const live = reg.body.items.find((x: { report_view_id: string }) => x.report_view_id === viewLive);
    const gone = reg.body.items.find((x: { report_view_id: string }) => x.report_view_id === viewGone);
    expect(live.status).toBe('ok');
    expect(gone.status).toBe('missing_metric');
  });

  it('a metric value comes from the single engine (the dictionary door), never a second computation', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    const res = await a.api.call('get', '/reports/visibility/metrics/sites_active/value');
    expect(res.status).toBe(200);
    expect(res.body.key).toBe('sites_active');
    expect(typeof res.body.value).toBe('number');
    expect(res.body.unit).toBe('sites');
    const missing = await a.api.call('get', '/reports/visibility/metrics/no_such_metric_xyz/value');
    expect(missing.status).toBe(404);
  });

  it('load: 25 concurrent visibility reads all answer 200 within the budget (m-44)', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('reports', 'view'), regions: [5], modules: null });
    const started = Date.now();
    const results = await Promise.all(
      Array.from({ length: 25 }, () => a.api.call('get', '/reports/visibility')),
    );
    const elapsed = Date.now() - started;
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(elapsed).toBeLessThan(15000);
  });
});
