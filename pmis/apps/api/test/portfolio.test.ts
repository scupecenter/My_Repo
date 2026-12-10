/**
 * Migration 2640 / N-133 (Portfolio rollup, Pkg F): GET /portfolio/rollup rolls the sites of the one seeded project 'program'
 * up into the figures the dashboard functions compute per site. This file runs in its own database (TEST_DATABASE_URL_PF):
 * the rollup counts every visible site it holds, like the dashboard suite.
 *
 * What it proves (the owner instruction of 2026-12-02, "the rollup respects each caller's region visibility"):
 *   - a caller restricted to one region sees only the sites and the region rows of their own regions in the project rollup;
 *   - an all-regions caller sees both regions;
 *   - a cancelled site counts nowhere (the dashboard scope);
 *   - while the hub setting is off the rollup answers 404, and without the portfolio.view grant it answers 403.
 */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildFixture } from './dash-fixture';
import { startApp, superDbPf } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

interface RollupRow { project: { code: string }; regions: { region_id: number }[]; sites: number; progress: unknown }

describe('portfolio rollup (N-133)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;
  let viewer: Actor;   // region 1 only
  let reader: Actor;   // every region, no portfolio grant

  beforeAll(async () => {
    app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_PF });
    db = await superDbPf();
    admin = await plainAdmin(app, db);
    viewer = await actor(app, db, { regions: [1], grants: [['portfolio', 'view']] });
    reader = await actor(app, db, { grants: [['dashboard', 'view']] });
    await buildFixture(db, admin.user.id, viewer.user.id);
    // The fixture sites join the one seeded project; T5 is cancelled (it counts nowhere).
    await db.query(
      `UPDATE sites SET project_id = (SELECT id FROM projects WHERE code = 'program')
        WHERE site_code = ANY (ARRAY['DASH-T1','DASH-T2','DASH-T3','DASH-T4','DASH-T5','DASH-T6','DASH-B1','DASH-B2','DASH-B3'])`,
    );
    // The rollup shows a project only to its members and System Admins (2640): the fixture actors join the seeded project.
    await db.query(
      `INSERT INTO project_members (project_id, user_id, is_default)
       SELECT p.id, u.uid, u.def FROM projects p
        CROSS JOIN (VALUES ($1::uuid, true), ($2::uuid, false)) AS u(uid, def)
       WHERE p.code = 'program'
       ON CONFLICT (project_id, user_id) DO NOTHING`,
      [viewer.user.id, admin.user.id],
    );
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
    expect((await db.query(`SELECT count(*)::int AS n FROM projects WHERE code = 'PMIS'`)).rows[0].n).toBe(0);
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

  it('keeps the rollup off the API while the hub setting is off, and without the grant', async () => {
    // No portfolio.view grant: the route refuses.
    expect((await reader.api.call('get', '/portfolio/rollup')).status).toBe(403);
    // Setting back off: the rollup answers 404, as the screen does.
    const settings = await admin.api.call('get', '/settings/dashboard/portfolio');
    const put = await admin.api.call('put', '/settings/dashboard/portfolio', { reason: 'N-133 fixture: close the hub setting', enabled: false }, { 'if-match': `"${settings.body.version}"` });
    expect(put.status).toBe(200);
    expect((await admin.api.call('get', '/portfolio/rollup')).status).toBe(404);
  });
});
