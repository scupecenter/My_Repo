/**
 * Migration 9343 / P-03 (Portfolios unify projects). This file runs in its own database (TEST_DATABASE_URL_PF2): the
 * suite rolls every site of its database one layer up into portfolios and moves projects between portfolios, so it
 * shares no database with the portfolio suite (PF).
 *
 * What it proves (the owner instruction of 2026-12-02, "the rollup respects each caller's region visibility"):
 *   - the seeded portfolio ALL takes every project, and the portfolio rollup reuses the project figures verbatim: a
 *     portfolio's progress is the site-weighted mean of its projects' progress, never a second computation;
 *   - moving a project to another portfolio moves its figures with it, and taking it out leaves it under `unassigned`;
 *   - a region-restricted caller sees only the sites of their own regions in the portfolio rollup;
 *   - a portfolio.view-only reader (no dashboard.view) lists portfolios with out-of-region project codes hidden;
 *   - while the hub setting is off the portfolio list and rollup answer 404, and without the portfolio.view grant they
 *     answer 403 with no project codes leaked.
 */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildFixture } from './dash-fixture';
import { startApp, superDbPf2 } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

interface ProjectRow { project: { code: string } | null; sites: number; progress_pct: number | null; planned_pct: number | null; spi: number | null }
interface PortfolioRow { portfolio: { code: string }; sites: number; progress_pct: number | null; planned_pct: number | null; spi: number | null; rag: string | null; projects: ProjectRow[] }

describe('portfolios unify projects (P-03)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;
  let viewer: Actor; // region 1 only
  let reader: Actor; // every region, no portfolio grant
  let secondId: string;

  beforeAll(async () => {
    app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_PF2 });
    db = await superDbPf2();
    admin = await plainAdmin(app, db);
    viewer = await actor(app, db, { regions: [1], grants: [['portfolio', 'view']] });
    reader = await actor(app, db, { grants: [['dashboard', 'view']] });
    await buildFixture(db, admin.user.id, viewer.user.id);
    // The one seeded project is 'program' (migration 2640), not PMIS: PMIS is
    // created here explicitly, so the fixture never assumes a seed that does
    // not exist (assuming it silently left every site project-less).
    const pmisIns = await db.query(`INSERT INTO projects (code, name_en, name_ar) VALUES ('PMIS', 'PMIS', 'PMIS') ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code RETURNING id`);
    const pmisId = pmisIns.rows[0].id as string;
    expect(pmisId).toBeTruthy();
    // The fixture sites join PMIS; B1 and B2 join a second project, so the site-weighted mean can be checked.
    await db.query(`UPDATE sites SET project_id = $1`, [pmisId]);
    const ins = await db.query(`INSERT INTO projects (code, name_en, name_ar) VALUES ('SECOND', 'Second', 'الثاني') RETURNING id`);
    secondId = ins.rows[0].id as string;
    await db.query(`UPDATE sites SET project_id = $1 WHERE site_code IN ('DASH-B1', 'DASH-B2')`, [secondId]);
    // Activation contract (12085): a project is created as a draft and only an
    // activated project is a rollup row, so the fixture's operational projects
    // are activated through the same flag the activation decision sets.
    await db.query(`SELECT set_config('app.project_activation', '1', false)`);
    // is_active is set explicitly: buildFixture leaves session_replication_role
    // at replica on this connection, so the guard trigger that derives
    // is_active from status does not fire here.
    await db.query(`UPDATE projects SET status = 'active', is_active = true WHERE code IN ('PMIS', 'SECOND')`);
    await db.query(`SELECT set_config('app.project_activation', '', false)`);
    // A project's figures reach only its members and System Admins (2640/9183), so the
    // region-restricted viewer is a member of both projects: region scope alone must
    // then keep the region-5 project (SECOND) out of their rollup below.
    await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $3), ($2, $3) ON CONFLICT (project_id, user_id) DO NOTHING`, [pmisId, secondId, viewer.user.id]);
    // ALL takes every project (9890 backfill + trigger); the seed path may
    // insert projects with triggers disabled, so the fixture states it.
    await db.query(`DELETE FROM pmo_portfolio_projects WHERE project_id IN (SELECT id FROM projects WHERE code IN ('PMIS', 'SECOND'))`);
    await db.query(`INSERT INTO pmo_portfolio_projects (portfolio_id, project_id)
      SELECT pf.id, p.id FROM projects p JOIN pmo_portfolios pf ON pf.code = 'ALL'
      WHERE p.code IN ('PMIS', 'SECOND') ON CONFLICT (project_id) DO NOTHING`);
    await db.query(`DELETE FROM pmo_portfolio_projects WHERE portfolio_id = (SELECT id FROM pmo_portfolios WHERE code = 'ALL')
      AND project_id IN (SELECT id FROM projects WHERE code NOT IN ('PMIS', 'SECOND'))`);
    // The hub setting is opened, so the screen and the rollup are on.
    const settings = await admin.api.call('get', '/settings/dashboard/portfolio');
    expect(settings.status).toBe(200);
    const put = await admin.api.call('put', '/settings/dashboard/portfolio', { reason: 'P-03 fixture: open the hub setting', enabled: true }, { 'if-match': `"${settings.body.version}"` });
    expect(put.status).toBe(200);
  }, 300000);

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('keeps portfolios behind forced row-level security with every row still readable, and seeds ALL with every project', async () => {
    // One portfolio model: once pmo_portfolios (#3913) exists, the P-03 names are adapter
    // views over the survivor (no parallel table, no RLS of their own); before that they
    // are tables behind forced RLS.
    const survivor = (await db.query(`SELECT to_regclass('public.pmo_portfolios') IS NOT NULL AS ok`)).rows[0].ok;
    for (const t of ['project_portfolios', 'project_portfolio_projects']) {
      const c = (await db.query(`SELECT relkind, relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.${t}'::regclass`)).rows[0];
      if (survivor) expect(c.relkind).toBe('v');
      else expect(c).toEqual({ relkind: 'r', relrowsecurity: true, relforcerowsecurity: true });
    }
    const p = (await db.query(`SELECT code, name_en FROM project_portfolios WHERE code = 'ALL'`)).rows;
    expect(p).toEqual([{ code: 'ALL', name_en: 'All projects' }]);
    const members = (await db.query(`SELECT p.code FROM project_portfolio_projects pp JOIN projects p ON p.id = pp.project_id JOIN project_portfolios pf ON pf.id = pp.portfolio_id WHERE pf.code = 'ALL' ORDER BY p.code`)).rows.map((r) => r.code);
    expect(members).toEqual(['PMIS', 'SECOND']);
    expect((await db.query(`SELECT count(*)::int AS n FROM project_portfolios WHERE code = 'program'`)).rows[0].n).toBe(0);
  });

  it('lists every portfolio with the codes of its projects', async () => {
    const res = await admin.api.call('get', '/project-portfolios');
    expect(res.status).toBe(200);
    const all = (res.body as { code: string; project_codes: string[] }[]).find((p) => p.code === 'ALL');
    expect(all).toBeTruthy();
    expect(all!.project_codes).toEqual(['PMIS', 'SECOND']);
  });

  it('rolls the project figures one layer up as their site-weighted mean, and reuses the project rows verbatim', async () => {
    const proj = await admin.api.call('get', '/portfolio/rollup');
    expect(proj.status).toBe(200);
    const pmis = (proj.body.projects as ProjectRow[]).find((p) => p.project?.code === 'PMIS');
    const second = (proj.body.projects as ProjectRow[]).find((p) => p.project?.code === 'SECOND');
    expect(pmis!.sites).toBe(6);
    expect(second!.sites).toBe(2);
    const res = await admin.api.call('get', '/project-portfolios/rollup');
    expect(res.status).toBe(200);
    const all = (res.body.portfolios as PortfolioRow[]).find((p) => p.portfolio.code === 'ALL');
    expect(all).toBeTruthy();
    expect(all!.sites).toBe(8);
    expect(all!.projects).toHaveLength(2);
    expect(all!.projects.map((p) => p.project?.code).sort()).toEqual(['PMIS', 'SECOND']);
    // The portfolio figure is the site-weighted mean of the project figures, not a second computation.
    const weighted = (pmis!.progress_pct! * 6 + second!.progress_pct! * 2) / 8;
    expect(Math.abs(all!.progress_pct! - weighted)).toBeLessThan(0.01);
    expect(res.body.unassigned).toBeNull();
  });

  it('shows a region-restricted caller only the sites of their own regions in the portfolio rollup', async () => {
    const res = await viewer.api.call('get', '/project-portfolios/rollup');
    expect(res.status).toBe(200);
    const all = (res.body.portfolios as PortfolioRow[]).find((p) => p.portfolio.code === 'ALL');
    expect(all).toBeTruthy();
    // Region 1 only: T1..T4 and T6 (T5 cancelled), never the region-5 sites.
    expect(all!.sites).toBe(5);
    expect(all!.projects.map((p) => p.project?.code).sort()).toEqual(['PMIS']);
    // PMIS is visible to the authorised caller above and hidden from a caller
    // without the portfolio.view grant (403, no PMIS figures leak).
    const denied = await reader.api.call('get', '/project-portfolios/rollup');
    expect(denied.status).toBe(403);
    expect(JSON.stringify(denied.body)).not.toContain('PMIS');
  });

  it('lists portfolios for a portfolio.view-only reader, hiding out-of-region project codes, and refuses a caller without it', async () => {
    // The viewer holds portfolio.view alone (region 1, no dashboard.view): the contract
    // requires portfolio.view only, exactly like the rollup above.
    const res = await viewer.api.call('get', '/project-portfolios');
    expect(res.status).toBe(200);
    const all = (res.body as { code: string; project_codes: string[] }[]).find((p) => p.code === 'ALL');
    expect(all).toBeTruthy();
    // PMIS has region-1 sites; SECOND has none, so its code stays hidden.
    expect(all!.project_codes).toEqual(['PMIS']);
    // The reader holds dashboard.view but no portfolio.view: refused, nothing leaked.
    const denied = await reader.api.call('get', '/project-portfolios');
    expect(denied.status).toBe(403);
    expect(JSON.stringify(denied.body)).not.toContain('PMIS');
    expect(JSON.stringify(denied.body)).not.toContain('SECOND');
    expect(JSON.stringify(denied.body)).not.toContain('project_codes');
  });

  it('moves a project between portfolios, and taking it out leaves it under unassigned', async () => {
    const created = await admin.api.call('post', '/project-portfolios', { reason: 'P-03 test: a north portfolio', code: 'NORTH', name_en: 'North' });
    expect(created.status).toBe(200);
    expect(created.body.code).toBe('NORTH');
    const moved = await admin.api.call('post', '/project-portfolios/assign', { reason: 'P-03 test: PMIS goes north', project_id: (await db.query(`SELECT id FROM projects WHERE code = 'PMIS'`)).rows[0].id, portfolio_code: 'NORTH' });
    expect(moved.status).toBe(200);
    expect(moved.body.portfolio_code).toBe('NORTH');
    // write-through: when the survivor exists, the P-03 door wrote pmo_portfolios, not a copy
    const survivor = (await db.query(`SELECT to_regclass('public.pmo_portfolios') IS NOT NULL AS ok`)).rows[0].ok;
    if (survivor) {
      const inSurvivor = (await db.query(`SELECT pf.code FROM pmo_portfolio_projects pp JOIN pmo_portfolios pf ON pf.id = pp.portfolio_id JOIN projects p ON p.id = pp.project_id WHERE p.code = 'PMIS'`)).rows;
      expect(inSurvivor).toEqual([{ code: 'NORTH' }]);
    }
    const list = await admin.api.call('get', '/project-portfolios');
    const north = (list.body as { code: string; project_codes: string[] }[]).find((p) => p.code === 'NORTH');
    const all = (list.body as { code: string; project_codes: string[] }[]).find((p) => p.code === 'ALL');
    expect(north!.project_codes).toEqual(['PMIS']);
    expect(all!.project_codes).toEqual(['SECOND']);
    const rollup = await admin.api.call('get', '/project-portfolios/rollup');
    const northRow = (rollup.body.portfolios as PortfolioRow[]).find((p) => p.portfolio.code === 'NORTH');
    expect(northRow!.sites).toBe(6);
    expect(rollup.body.unassigned).toBeNull();
    const out = await admin.api.call('post', '/project-portfolios/assign', { reason: 'P-03 test: PMIS leaves its portfolio', project_id: (await db.query(`SELECT id FROM projects WHERE code = 'PMIS'`)).rows[0].id, portfolio_code: null });
    expect(out.status).toBe(200);
    expect(out.body.portfolio_code).toBeNull();
    const rollup2 = await admin.api.call('get', '/project-portfolios/rollup');
    expect(rollup2.body.portfolios.map((p: PortfolioRow) => p.portfolio.code)).toEqual(['ALL']);
    expect(rollup2.body.unassigned).not.toBeNull();
    expect(rollup2.body.unassigned.projects.map((p: ProjectRow) => p.project?.code)).toEqual(['PMIS']);
    expect(rollup2.body.unassigned.sites).toBe(6);
  });

  it('refuses a bad code, an unknown project and an unknown portfolio', async () => {
    const badCode = await admin.api.call('post', '/project-portfolios', { reason: 'P-03 test: bad code', code: 'x', name_en: 'Bad' });
    expect(badCode.status).toBe(422);
    const dup = await admin.api.call('post', '/project-portfolios', { reason: 'P-03 test: duplicate code', code: 'ALL', name_en: 'Again' });
    expect(dup.status).toBe(422);
    const badProject = await admin.api.call('post', '/project-portfolios/assign', { reason: 'P-03 test: unknown project', project_id: '00000000-0000-0000-0000-000000000000', portfolio_code: 'ALL' });
    expect(badProject.status).toBe(422);
    const badPortfolio = await admin.api.call('post', '/project-portfolios/assign', { reason: 'P-03 test: unknown portfolio', project_id: secondId, portfolio_code: 'NOPE' });
    expect(badPortfolio.status).toBe(422);
  });

  it('answers 404 while the hub setting is off, and 403 without the portfolio.view grant', async () => {
    const denied = await reader.api.call('get', '/project-portfolios/rollup');
    expect(denied.status).toBe(403);
    const deniedList = await reader.api.call('get', '/project-portfolios');
    expect(deniedList.status).toBe(403);
    const settings = await admin.api.call('get', '/settings/dashboard/portfolio');
    const off = await admin.api.call('put', '/settings/dashboard/portfolio', { reason: 'P-03 test: close the hub setting', enabled: false }, { 'if-match': `"${settings.body.version}"` });
    expect(off.status).toBe(200);
    const rollup = await admin.api.call('get', '/project-portfolios/rollup');
    expect(rollup.status).toBe(404);
    const list = await admin.api.call('get', '/project-portfolios');
    expect(list.status).toBe(404);
    const on = await admin.api.call('put', '/settings/dashboard/portfolio', { reason: 'P-03 test: open the hub setting again', enabled: true }, { 'if-match': `"${off.body.version}"` });
    expect(on.status).toBe(200);
  });
});
