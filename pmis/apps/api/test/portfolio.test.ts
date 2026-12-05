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

  it('rolls every visible site of the project up for an all-regions caller', async () => {
    const res = await admin.api.call('get', '/portfolio/rollup');
    expect(res.status).toBe(200);
    const row = (res.body.projects as RollupRow[]).find((p) => p.project.code === 'program');
    expect(row).toBeTruthy();
    // 8 sites: 6 in region 1 (T5 cancelled counts nowhere) and 3 in region 5.
    expect(row!.sites).toBe(8);
    expect(row!.regions.map((r) => r.region_id)).toEqual([1, 5]);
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
