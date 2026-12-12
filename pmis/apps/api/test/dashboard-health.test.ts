import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/**
 * M5-6 (v2, contract 0.15.1310): GET /dashboard/health — the ONE endpoint
 * that serves the dashboard rollup's own health computation. The chip number
 * must equal the dashboard card number (R5-27): this test proves the
 * endpoint answers the same score, band, bands and components as
 * GET /dashboard for the same caller, and that the portfolio rollup is the
 * sites-weighted mean of the same rollup's region scores.
 */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('GET /dashboard/health', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('get', '/dashboard/health')).status).toBe(401);
  });
  it('answers the same score, band, bands and components as GET /dashboard, and a portfolio rollup of the same regions', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [7], modules: null });
    const res = await a.api.call('get', '/dashboard/health');
    expect(res.status).toBe(200);
    const dash = await a.api.call('get', '/dashboard');
    expect(dash.status).toBe(200);
    // the chip number equals the dashboard card number (R5-27)
    expect(res.body.score).toBe(dash.body.health.score);
    expect(res.body.band).toBe(dash.body.health.band);
    expect(res.body.bands).toEqual(dash.body.health.bands);
    expect(res.body.components).toEqual(dash.body.health.components);
    expect(typeof res.body.computed_at).toBe('string');
    // the portfolio rollup is the sites-weighted mean of the same rollup's region scores
    const regs = (dash.body.regions?.items ?? []).filter((r: { health_score: unknown; sites_total: unknown }) => typeof r.health_score === 'number' && typeof r.sites_total === 'number' && r.sites_total > 0);
    if (regs.length === 0) expect(res.body.portfolio_score).toBeNull();
    else {
      const mean = regs.reduce((n: number, r: { health_score: number; sites_total: number }) => n + r.health_score * r.sites_total, 0)
        / regs.reduce((n: number, r: { sites_total: number }) => n + r.sites_total, 0);
      expect(res.body.portfolio_score).toBeCloseTo(Math.round(mean * 10) / 10, 5);
    }
    // every region row carries the same score and band the rollup itself reports for that region
    for (const row of res.body.by_region as { region_id: number; score: number | null; band: string | null }[]) {
      const match = (dash.body.health.by_region ?? []).find((x: { region_id: number }) => x.region_id === row.region_id) as { score: number; band: string } | undefined;
      expect(row.score).toBe(match?.score ?? null);
      expect(row.band).toBe(match?.band ?? null);
    }
  });
  it('a caller with no dashboard right is refused, exactly like GET /dashboard', async () => {
    const none = await actor(app, db, { level: 'view', grants: G('messages', 'view'), regions: [7], modules: null });
    expect((await none.api.call('get', '/dashboard/health')).status).toBe(403);
    expect((await none.api.call('get', '/dashboard')).status).toBe(403);
  });
});
