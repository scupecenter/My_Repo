/**
 * Migration 2640 / N-133 (Portfolio rollup, Pkg F): GET /portfolio/rollup rolls the sites of the one seeded project 'program'
 * up into the figures the dashboard functions compute per site. This file runs in its own database (TEST_DATABASE_URL_PF):
 * the rollup counts every visible site it holds, like the dashboard suite.
 *
 * What it proves (the owner instruction of 2026-12-02, "the rollup respects each caller's region visibility"):
 *   - a caller restricted to one region sees only the sites and the region rows of their own regions in the project rollup;
 *   - an all-regions caller sees both regions;
 *   - a cancelled site counts nowhere (the dashboard scope);
 *   - while the hub setting is off the rollup answers 404, and without the dashboard.view grant it answers 403.
 */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildFixture } from './dash-fixture';
import { startApp, superDbPf } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

interface PortfolioLayerRow { portfolio: { code: string }; sites: number; progress_pct: number; projects: RollupRow[]; best_project: { code: string; progress_pct: number } | null; worst_project: { code: string; progress_pct: number } | null }
interface RollupRow { project: { code: string }; regions: { region_id: number; sites: number; progress_pct: number }[]; sites: number; progress: unknown; progress_pct: number; best_site: { site_code: string; progress_pct: number } | null; worst_site: { site_code: string; progress_pct: number } | null; owner: { id: string; display_name: string } | null; team_code: string | null; go_live_date: string | null }

describe('portfolio rollup (N-133)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;
  let viewer: Actor;   // region 1 only
  let reader: Actor;   // every region, no dashboard grant

  beforeAll(async () => {
    app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_PF });
    db = await superDbPf();
    admin = await plainAdmin(app, db);
    viewer = await actor(app, db, { regions: [1], grants: [['dashboard', 'view']] });
    reader = await actor(app, db, { grants: [['sites', 'view']] });
    await buildFixture(db, admin.user.id, viewer.user.id);
    await db.query(`INSERT INTO project_members (project_id, user_id, is_default) SELECT id, $1, true FROM projects WHERE code = 'program' ON CONFLICT DO NOTHING`, [viewer.user.id]);
    // The fixture sites join the one seeded project; T5 is cancelled (it counts nowhere).
    await db.query(`UPDATE sites SET project_id = (SELECT id FROM projects WHERE code = 'program')`);
    // The hub setting is opened, so the screen and the rollup are on.
    const settings = await admin.api.call('get', '/settings/dashboard/portfolio');
    expect(settings.status).toBe(200);
    const put = await admin.api.call('put', '/settings/dashboard/portfolio', { reason: 'N-133 fixture: open the hub setting', enabled: true }, { 'if-match': `"${settings.body.version}"` });
    expect(put.status).toBe(200);
  }, 300000);

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('keeps projects behind forced row-level security with every row still readable, and the seeded project is program', async () => {
    const c = (await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.projects'::regclass`)).rows[0];
    expect(c).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const p = (await db.query(`SELECT code, name_en, name_ar FROM projects WHERE code = 'program'`)).rows;
    expect(p).toEqual([{ code: 'program', name_en: 'Program', name_ar: 'البرنامج' }]);
    expect((await db.query(`SELECT count(*)::int AS n FROM projects WHERE code = 'program'`)).rows[0].n).toBe(1);
  });

  it('rolls every visible site of the project up for an all-regions caller', async () => {
    const res = await admin.api.call('get', '/portfolio/rollup');
    expect(res.status).toBe(200);
    const row = (res.body.projects as RollupRow[]).find((p) => p.project.code === 'program');
    expect(row).toBeTruthy();
    // 8 sites: 6 in region 1 (T5 cancelled counts nowhere) and 3 in region 5.
    expect(row!.sites).toBe(8);
    expect(row!.regions.map((r) => r.region_id)).toEqual([1, 5]);
    // 9395 (P-03): nothing is left out for an all-regions caller.
    expect(res.body.partial).toBe(false);
    expect(res.body.excluded).toEqual({ sites: 0, regions: 0 });
    // owner/team/go-live ride the rollup row (9647 columns); unset stays null, never invented
    expect(row!.owner).toBeNull();
    expect(row!.team_code).toBeNull();
    expect(row!.go_live_date).toBeNull();
    await db.query(`UPDATE projects SET owner_user_id = $1, team_code = 'CW-1', go_live_date = '2027-01-15' WHERE code = 'program'`, [admin.user.id]);
    const again = await admin.api.call('get', '/portfolio/rollup');
    const wired = (again.body.projects as RollupRow[]).find((p) => p.project.code === 'program');
    expect(wired!.owner?.id).toBe(admin.user.id);
    expect(wired!.owner?.display_name).toBeTruthy();
    expect(wired!.team_code).toBe('CW-1');
    expect(wired!.go_live_date).toBe('2027-01-15');
  });

  it('shows a region-restricted caller only the sites and region rows of their own regions', async () => {
    const res = await viewer.api.call('get', '/portfolio/rollup');
    expect(res.status).toBe(200);
    const rows = res.body.projects as RollupRow[];
    expect(rows).toHaveLength(1);
    // Region 1 only: T1..T4 and T6 (T5 cancelled), never the region-5 sites.
    expect(rows[0]!.regions.map((r) => r.region_id)).toEqual([1]);
    expect(rows[0]!.sites).toBe(5);
    expect(rows[0]!.progress).not.toBeNull();
    // 9395 (P-03): the region-5 sites (3, one region) are counted as left out, by count only.
    expect(res.body.partial).toBe(true);
    expect(res.body.excluded).toEqual({ sites: 3, regions: 1 });
  });

  it('seeds program membership, lists only member projects and saves full settings off by default', async () => {
    const c = (await db.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.project_members'::regclass`)).rows[0];
    expect(c).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const dir = await viewer.api.call('get', '/projects');
    expect(dir.status).toBe(200);
    expect(dir.body.settings).toMatchObject({ enabled: false, picker_after_login: false, default_project_code: 'program', allow_cross_project_links: false });
    expect(dir.body.current_project_code).toBe('program');
    expect(dir.body.projects.map((p: { code: string }) => p.code)).toEqual(['program']);
    const settings = await admin.api.call('get', '/settings/multi-project');
    expect(settings.status).toBe(200);
    const put = await admin.api.call('put', '/settings/multi-project', {
      reason: 'Multi Project fixture: enable picker', enabled: true, picker_after_login: true, switcher_visible: true,
      default_project_code: 'program', allow_cross_project_links: false, portfolio_readonly: true,
    }, { 'if-match': `"${settings.body.version}"` });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ enabled: true, picker_after_login: true });
    const def = await viewer.api.call('put', '/projects/default', { code: 'program' });
    expect(def.status).toBe(200);
    expect((await viewer.api.call('put', '/projects/default', { code: 'NOPE' })).status).toBe(422);
  });

  it('live execution returns to the portfolio and the dashboard with a consistent drill-down (item 8)', async () => {
    const rowOf = (body: { projects: RollupRow[] }): RollupRow =>
      body.projects.find((p) => p.project.code === 'program')!;
    const layerOf = (body: { portfolios: PortfolioLayerRow[] }): PortfolioLayerRow =>
      body.portfolios.find((p) => p.portfolio.code === 'LIVE8')!;
    // the project sits in one named portfolio, so the top of the drill-down
    // (portfolio -> project -> region -> site) is read, not only the project
    const created = await admin.api.call('post', '/project-portfolios', { reason: 'item 8: live portfolio', code: 'LIVE8', name_en: 'Live execution portfolio' });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const programId = (await db.query(`SELECT id FROM projects WHERE code = 'program'`)).rows[0].id as string;
    const assigned = await admin.api.call('post', '/project-portfolios/assign', { reason: 'item 8: program joins LIVE8', project_id: programId, portfolio_code: 'LIVE8' });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    const layerBeforeRes = await admin.api.call('get', '/project-portfolios/rollup');
    expect(layerBeforeRes.status, JSON.stringify(layerBeforeRes.body).slice(0, 300)).toBe(200);
    const layerBefore = layerOf(layerBeforeRes.body);
    const before = rowOf((await admin.api.call('get', '/portfolio/rollup')).body);
    const dashDiag = await admin.api.call('get', '/dashboard');
    const weightDiag = (await db.query(
      `SELECT (SELECT count(*)::int FROM task_instances ti JOIN sites s ON s.id = ti.site_id
                WHERE s.site_code LIKE 'DASH-%' AND ti.state = 'approved') AS approved_tasks,
              public.weight_set_in_force('project_status', public.cal_today())::text AS weight_set`,
    )).rows[0] as { approved_tasks: number; weight_set: string | null };
    expect(typeof before.progress_pct, JSON.stringify({
      before, layerBefore,
      dashboard_progress_pct: dashDiag.body?.headline?.project_status?.progress_pct ?? null,
      ...weightDiag,
    })).toBe('number');
    expect(typeof layerBefore.progress_pct, JSON.stringify(layerBefore)).toBe('number');
    expect(layerBefore.sites).toBe(before.sites);
    expect(layerBefore.progress_pct).toBeCloseTo(before.progress_pct, 3);
    expect(layerBefore.projects.map((p) => p.project.code)).toEqual(['program']);
    const region1Before = before.regions.find((r) => r.region_id === 1)!;
    const region5Before = before.regions.find((r) => r.region_id === 5)!;
    const dashBefore = await admin.api.call('get', '/dashboard');
    expect(dashBefore.status).toBe(200);

    // live execution advances: DASH-T3 (region 1, not started, no milestone
    // done) completes its first five milestones and enters progress
    await db.query('SET session_replication_role = replica');
    await db.query(
      `UPDATE task_instances ti
          SET state = 'approved', actual_date = cal_today(), approved_date = cal_today(),
              current_level = 0, updated_at = now()
         FROM sites s, task_definitions td
         JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1
        WHERE ti.site_id = s.id AND ti.task_def_id = td.id
          AND s.site_code = 'DASH-T3' AND td.code IN ('MS1', 'MS2', 'MS3', 'MS4', 'MS5')`,
    );
    await db.query(`UPDATE sites SET overall_status = 'in_progress' WHERE site_code = 'DASH-T3'`);
    await db.query('SET session_replication_role = origin');

    // the portfolio figure moves, only through the region that executed
    const after = rowOf((await admin.api.call('get', '/portfolio/rollup')).body);
    expect(after.sites).toBe(8);
    expect(typeof after.progress_pct, JSON.stringify(after)).toBe('number');
    expect(after.progress_pct).toBeGreaterThan(before.progress_pct);
    const region1 = after.regions.find((r) => r.region_id === 1)!;
    const region5 = after.regions.find((r) => r.region_id === 5)!;
    expect(region1.progress_pct).toBeGreaterThan(region1Before.progress_pct);
    expect(region5.progress_pct).toBeCloseTo(region5Before.progress_pct, 3);

    // drill-down is consistent: region rows sum to the project, the project
    // figure sits between its regions, and best/worst name real sites
    expect(after.regions.reduce((n, r) => n + r.sites, 0)).toBe(after.sites);
    expect(after.progress_pct).toBeGreaterThanOrEqual(Math.min(region1.progress_pct, region5.progress_pct));
    expect(after.progress_pct).toBeLessThanOrEqual(Math.max(region1.progress_pct, region5.progress_pct));
    expect(after.best_site?.site_code).toBe('DASH-T4');
    // B2 and B3 both measure 0: B2's one done milestone (MS1) is not a
    // weighted item, and the weighted milestones (MS4/MS6/MS7/MS8/MS9) are
    // done at neither site, so the worst-site tie is broken
    // deterministically by site_code and names DASH-B2 at 0.
    expect(after.worst_site).toEqual({ site_code: 'DASH-B2', progress_pct: 0 });

    // the portfolio layer itself returns the same live figure: it moves by
    // the execution, its nested project row is the drill-down row verbatim,
    // and best/worst project name that one project at the moved figure
    const layerAfterRes = await admin.api.call('get', '/project-portfolios/rollup');
    expect(layerAfterRes.status).toBe(200);
    const layerAfter = layerOf(layerAfterRes.body);
    expect(layerAfter.sites).toBe(8);
    expect(layerAfter.progress_pct).toBeGreaterThan(layerBefore.progress_pct);
    expect(layerAfter.progress_pct).toBeCloseTo(after.progress_pct, 3);
    expect(layerAfter.projects).toHaveLength(1);
    expect(layerAfter.projects[0]!.progress_pct).toBeCloseTo(after.progress_pct, 3);
    expect(layerAfter.projects[0]!.regions.map((r) => r.region_id)).toEqual([1, 5]);
    expect(layerAfter.best_project).toEqual({ code: 'program', progress_pct: layerAfter.progress_pct });
    expect(layerAfter.worst_project).toEqual({ code: 'program', progress_pct: layerAfter.progress_pct });

    // the dashboard reads the same live execution: its project progress
    // moves by the same figure and the status counts shift by the one site
    const dashAfter = await admin.api.call('get', '/dashboard');
    expect(dashAfter.status).toBe(200);
    expect(dashAfter.body.headline.project_status.progress_pct)
      .toBeGreaterThan(dashBefore.body.headline.project_status.progress_pct);
    expect(dashAfter.body.headline.project_status.progress_pct).toBeCloseTo(after.progress_pct, 1);
    expect(dashAfter.body.headline.by_overall_status.not_started)
      .toBe(dashBefore.body.headline.by_overall_status.not_started - 1);
    expect(dashAfter.body.headline.by_overall_status.in_progress)
      .toBe(dashBefore.body.headline.by_overall_status.in_progress + 1);

    // the region drill-down a region-restricted caller sees is the same
    // region row the all-regions rollup reports, never a second figure
    const viewerRow = rowOf((await viewer.api.call('get', '/portfolio/rollup')).body);
    expect(viewerRow.sites).toBe(5);
    expect(viewerRow.regions.map((r) => r.region_id)).toEqual([1]);
    expect(viewerRow.progress_pct).toBeCloseTo(region1.progress_pct, 3);
  });

  it('keeps the rollup off the API while the hub setting is off, and without the grant', async () => {
    // No dashboard.view grant: the route refuses.
    expect((await reader.api.call('get', '/portfolio/rollup')).status).toBe(403);
    // Setting back off: the rollup answers 404, as the screen does.
    const settings = await admin.api.call('get', '/settings/dashboard/portfolio');
    const put = await admin.api.call('put', '/settings/dashboard/portfolio', { reason: 'N-133 fixture: close the hub setting', enabled: false }, { 'if-match': `"${settings.body.version}"` });
    expect(put.status).toBe(200);
    expect((await admin.api.call('get', '/portfolio/rollup')).status).toBe(404);
  });
});
