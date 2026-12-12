import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emptyFlow, scoreOf, type Flow, type PerfRow, type ScoreConfig } from '../src/contractors/company-score.engine';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** K5 (migration 0878): the score is computed on read; its settings and manual input are audited and bounded. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const cfg: ScoreConfig = {
  weights: { schedule: 25, quality: 25, snags: 10, delays: 10, cost_of_delay: 10, completed_work: 10, compliance: 5, responsiveness: 5 },
  adjust_bound: 10, delay_ceiling: 30, grace_days: 7, cost_ceiling_pct: 10, min_sample: 3,
};
const row = (o: Partial<PerfRow> = {}): PerfRow => ({
  party_id: 'p1', name: 'A', type: 'Contractor', delay_days: 0,
  snags: { total: 10, overdue_pct: 0, returned_pct: 0 }, quality: { total: 10, fail_pct: 10 },
  orders: { total: 10, open: 0 }, contract: { active: 1, days_left: 100 }, ...o,
});
const flow = (o: Partial<Flow> = {}): Flow => ({ ...emptyFlow(), ...o });

describe('engine', () => {
  it('schedule is the on-time share of the SLA tasks and responsiveness the share of sites started within the grace', () => {
    const s = scoreOf(row(), flow({ tasks: 10, late_tasks: 2, late_days: 6, sites: 4, started_in_time: 3 }), cfg, null);
    const v = (f: string) => s.factors.find((x) => x.factor === f)!.value;
    expect(v('schedule')).toBe(80);
    expect(v('responsiveness')).toBe(75);
    expect(v('delays')).toBe(80); // 6 late days of a 30 day ceiling
  });
  it('cost of delay needs a rate and a PO value, else the factor has no data and the others are re-weighted', () => {
    const none = scoreOf(row(), flow({ tasks: 10, late_days: 5 }), cfg, null);
    expect(none.factors.find((f) => f.factor === 'cost_of_delay')!.source).toBe('none');
    expect(none.factors.reduce((a, f) => a + f.used_weight, 0)).toBeCloseTo(100, 0);
    const some = scoreOf(row(), flow({ tasks: 10, late_days: 5, rate_per_day: 100, po_value: 10000 }), cfg, null);
    expect(some.flow.delay_cost).toBe(500);
    expect(some.factors.find((f) => f.factor === 'cost_of_delay')!.value).toBe(50); // 5 percent of the PO value, ceiling 10 percent
  });
  it('the adjustment stays inside the bound and the 0 to 100 range', () => {
    const s = scoreOf(row(), flow(), cfg, { party_id: 'p1', points: 50, reason: 'r', entered_at: '', entered_by: null });
    expect(s.manual).toBe(true);
    expect(s.adjustment!.points).toBe(10);
    expect(s.total).toBe(Math.min(100, (s.base as number) + 10));
  });
  it('no data at all gives no total', () => {
    const r = row({ snags: { total: 0, overdue_pct: null, returned_pct: null }, quality: { total: 0, fail_pct: null }, orders: { total: 0, open: 0 }, contract: { active: 0, days_left: null } });
    expect(scoreOf(r, flow(), cfg, null).total).toBeNull();
  });
});

describe('company score API', () => {
  it('a caller without the contractors view is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/reports/company-score')).status).toBe(403);
  });

  it('settings need a reason, If-Match, weights adding up to 100, and are audited', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const g = await api.call('get', '/settings/company-score');
    expect(g.status).toBe(200);
    const h = { 'If-Match': `"${g.body.version}"` };
    const bad = await api.call('put', '/settings/company-score', { reason: 'test bad', weights: { ...g.body.weights, quality: 40 }, adjust_bound: 10, delay_ceiling: 30, grace_days: 7, cost_ceiling_pct: 10 }, h);
    expect(bad.status).toBe(422);
    const ok = await api.call('put', '/settings/company-score', { reason: 'test ok', weights: g.body.weights, adjust_bound: 20, delay_ceiling: 45, grace_days: 5, cost_ceiling_pct: 20 }, h);
    expect(ok.status).toBe(200);
    expect(ok.body.adjust_bound).toBe(20);
    const stale = await api.call('put', '/settings/company-score', { reason: 'test stale', weights: g.body.weights, adjust_bound: 10, delay_ceiling: 30, grace_days: 7, cost_ceiling_pct: 10 }, h);
    expect(stale.status).toBe(412);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'company_score_config'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    const back = await api.call('put', '/settings/company-score', { reason: 'test restore', weights: g.body.weights, adjust_bound: 10, delay_ceiling: 30, grace_days: 7, cost_ceiling_pct: 10 }, { 'If-Match': `"${ok.body.version}"` });
    expect(back.status).toBe(200);
  });

  it('an adjustment is stored with its reason, the bound is enforced, and the factors are computed', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ('Score Test Co', 'cw_contractor') RETURNING id`);
    const id = p.rows[0].id;
    expect((await api.call('post', `/companies/${id}/score/adjustment`, { points: 11, reason: 'too much' })).status).toBe(422);
    expect((await api.call('post', `/companies/${id}/score/adjustment`, { points: -5, reason: 'late reports' })).status).toBe(200);
    const s = await api.call('get', `/companies/${id}/score`);
    expect(s.status).toBe(200);
    expect(s.body.manual).toBe(true);
    expect(s.body.adjustment.points).toBe(-5);
    expect(s.body.factors.every((f: { source: string }) => f.source !== 'manual')).toBe(true);
    const r = await api.call('get', '/reports/company-score');
    expect(r.body.items.some((i: { party_id: string }) => i.party_id === id)).toBe(true);
  });

  it('with the cap set to no limit (100) the largest adjustment (50, the table limit) is accepted, and 5 refuses what 10 would allow', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ('Score Cap Co', 'cw_contractor') RETURNING id`);
    const id = p.rows[0].id;
    const put = async (bound: number) => {
      const g = await api.call('get', '/settings/company-score');
      return api.call('put', '/settings/company-score', { reason: 'test cap', weights: g.body.weights, adjust_bound: bound, delay_ceiling: g.body.delay_ceiling, grace_days: g.body.grace_days, cost_ceiling_pct: g.body.cost_ceiling_pct }, { 'If-Match': `"${g.body.version}"` });
    };
    try {
      expect((await put(5)).status).toBe(200);
      expect((await api.call('post', `/companies/${id}/score/adjustment`, { points: 8, reason: 'over the cap of 5' })).status).toBe(422);
      expect((await put(100)).status).toBe(200);
      const big = await api.call('post', `/companies/${id}/score/adjustment`, { points: 50, reason: 'no limit set' });
      expect(big.status, JSON.stringify(big.body)).toBe(200);
      expect((await api.call('get', `/companies/${id}/score`)).body.adjustment.points).toBe(50);
    } finally {
      await put(10);
    }
  });
});
