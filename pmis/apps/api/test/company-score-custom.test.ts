import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { customValue, emptyFlow, scoreOf, type CustomFactor, type Flow, type PerfRow, type ScoreConfig } from '../src/contractors/company-score.engine';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** K8 (migration 1180): custom factors read a measure from the records the engine already computes; set in Settings with a reason, audited. */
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
  party_id: 'p1', name: 'A', type: 'cw_contractor', delay_days: 0,
  snags: { total: 10, overdue_pct: 20, returned_pct: 0 }, quality: { total: 10, fail_pct: 10 },
  orders: { total: 10, open: 5 }, contract: { active: 1, days_left: 100 }, ...o,
});
const flow = (o: Partial<Flow> = {}): Flow => ({ ...emptyFlow(), ...o });
const cf = (o: Partial<CustomFactor> = {}): CustomFactor => ({
  code: 'open_orders', label_en: 'Open orders', label_ar: 'الطلبات المفتوحة', measure: 'orders_open_pct', good: 0, bad: 100, weight: 20, party_types: [], enabled: true, ...o,
});

describe('engine, custom factors', () => {
  it('good scores 100, bad scores 0, linear between, in either direction', () => {
    expect(customValue(cf(), row(), flow(), 3)).toBe(50); // 50 percent open, 0 good, 100 bad
    expect(customValue(cf({ good: 100, bad: 0 }), row(), flow(), 3)).toBe(50);
    expect(customValue(cf({ good: 60, bad: 100 }), row(), flow(), 3)).toBe(100); // 50 percent is better than the good limit: clamped
  });
  it('a measure below the least sample has no value, and the factor is left out', () => {
    const r = row({ orders: { total: 2, open: 1 } });
    expect(customValue(cf(), r, flow(), 3)).toBeNull();
    const s = scoreOf(r, flow(), cfg, null, [cf()]);
    expect(s.factors.find((f) => f.factor === 'open_orders')!.source).toBe('none');
  });
  it('custom weights are taken from the built-in factors in proportion, and the used weights still add up to 100', () => {
    const s = scoreOf(row(), flow({ tasks: 10, late_tasks: 0 }), cfg, null, [cf({ weight: 20 })]);
    expect(s.factors.find((f) => f.factor === 'schedule')!.weight).toBe(20); // 25 x 0.8
    expect(s.factors.find((f) => f.factor === 'open_orders')!.weight).toBe(20);
    expect(s.factors.find((f) => f.factor === 'open_orders')!.source).toBe('custom');
    expect(s.factors.reduce((a, f) => a + f.used_weight, 0)).toBeCloseTo(100, 0);
  });
  it('a factor that is off, or for another company type, does not apply', () => {
    const base = scoreOf(row(), flow(), cfg, null).total;
    expect(scoreOf(row(), flow(), cfg, null, [cf({ enabled: false })]).total).toBe(base);
    const other = scoreOf(row(), flow(), cfg, null, [cf({ party_types: ['te_vendor'] })]);
    expect(other.factors.some((f) => f.factor === 'open_orders')).toBe(false);
    expect(other.total).toBe(base);
  });
});

describe('custom factors API', () => {
  const good = { code: 'k8_open_orders', label_en: 'Open orders', label_ar: 'الطلبات المفتوحة', measure: 'orders_open_pct', good: 0, bad: 100, weight: 20, party_types: [], enabled: true };

  it('a caller without the contractors view is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/settings/company-score/custom-factors')).status).toBe(403);
  });

  it('validates the list, needs a reason and If-Match, is audited, and shows in the score', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const g = await api.call('get', '/settings/company-score/custom-factors');
    expect(g.status).toBe(200);
    expect(g.body.measures).toContain('orders_open_pct');
    const h = { 'If-Match': `"${g.body.version}"` };
    const put = (factors: unknown[], reason = 'test k8') => api.call('put', '/settings/company-score/custom-factors', { reason, factors }, h);
    expect((await put([{ ...good, measure: 'select 1' }])).status).toBe(422);
    expect((await put([{ ...good, code: 'quality' }])).status).toBe(422);
    expect((await put([{ ...good, good: 5, bad: 5 }])).status).toBe(422);
    expect((await put([{ ...good, weight: 30 }, { ...good, code: 'k8_two', weight: 30 }])).status).toBe(422); // 60 over 50
    expect((await put([{ ...good, party_types: ['nope'] }])).status).toBe(422);
    const ok = await put([good]);
    expect(ok.status).toBe(200);
    expect(ok.body.factors).toHaveLength(1);
    const stale = await put([]);
    expect(stale.status).toBe(412);
    const p = await db.query(`INSERT INTO external_parties (name, type) VALUES ('K8 Test Co', 'cw_contractor') RETURNING id`);
    const s = await api.call('get', `/companies/${p.rows[0].id}/score`);
    expect(s.status).toBe(200);
    expect(s.body.factors.some((f: { factor: string }) => f.factor === 'k8_open_orders')).toBe(true);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'company_score_custom'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    const back = await api.call('put', '/settings/company-score/custom-factors', { reason: 'test restore', factors: [] }, { 'If-Match': `"${ok.body.version}"` });
    expect(back.status).toBe(200);
  });
});
