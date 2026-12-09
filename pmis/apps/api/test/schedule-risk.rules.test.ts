import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chanceWithin, percentile, rng, seedOf, simulate, topoOrder, triangular, type RiskSettings, type RiskTask } from '../src/schedule-risk/schedule-risk.simulate';
import { configOf } from '../src/schedule-risk/schedule-risk.config';

const S: RiskSettings = { iterations: 2000, optimisticPct: 80, pessimisticPct: 150, seed: 7 };
const chain: RiskTask[] = [
  { id: 'a', days: 10, preds: [] },
  { id: 'b', days: 5, preds: ['a'] },
  { id: 'c', days: 2, preds: [] },
];

describe('schedule risk simulation (FT2-14)', () => {
  it('is deterministic for a seed and differs for another', () => {
    expect(simulate(chain, S).finish_wd).toEqual(simulate(chain, S).finish_wd);
    expect(simulate(chain, { ...S, seed: 8 }).mean_wd).not.toBe(simulate(chain, S).mean_wd);
    expect(seedOf('site-1')).toBe(seedOf('site-1'));
  });
  it('keeps every run between the best and the worst case of the longest path', () => {
    const r = simulate(chain, S);
    expect(r.min_wd).toBeGreaterThanOrEqual(12);
    expect(r.max_wd).toBeLessThanOrEqual(22.5);
    expect(r.most_likely_wd).toBe(15);
    expect(Number(r.finish_wd['50'])).toBeLessThanOrEqual(Number(r.finish_wd['80']));
    expect(Number(r.finish_wd['80'])).toBeLessThanOrEqual(Number(r.finish_wd['90']));
  });
  it('puts the long chain on the critical path and the short task off it', () => {
    const r = simulate(chain, S);
    const pct = (id: string) => r.criticality.find((c) => c.task_id === id)?.pct ?? 0;
    expect(pct('a')).toBe(100);
    expect(pct('b')).toBe(100);
    expect(pct('c')).toBe(0);
  });
  it('shares criticality between two parallel paths of equal length', () => {
    const r = simulate([{ id: 'x', days: 10, preds: [] }, { id: 'y', days: 10, preds: [] }], S);
    const x = r.criticality.find((c) => c.task_id === 'x')!.pct;
    const y = r.criticality.find((c) => c.task_id === 'y')!.pct;
    expect(x + y).toBeCloseTo(100, 0);
    expect(x).toBeGreaterThan(30);
  });
  it('a gate with no duration adds nothing, and no tasks give an empty result', () => {
    const r = simulate([{ id: 'a', days: 4, preds: [] }, { id: 'g', days: 0, preds: ['a'] }], S);
    expect(r.most_likely_wd).toBe(4);
    expect(simulate([], S).finish_wd['50']).toBe(0);
  });
  it('orders predecessors first and ignores unknown links and self links', () => {
    const o = topoOrder([{ id: 'b', days: 1, preds: ['a', 'zz', 'b'] }, { id: 'a', days: 1, preds: [] }]);
    expect(o.map((t) => t.id)).toEqual(['a', 'b']);
  });
  it('prices a target: all runs are within a late date, none within an impossible one', () => {
    const r = simulate(chain, S);
    expect(chanceWithin(r.sorted, 100)).toBe(100);
    expect(chanceWithin(r.sorted, 1)).toBe(0);
    const mid = chanceWithin(r.sorted, percentile(r.sorted, 80));
    expect(mid).toBeGreaterThanOrEqual(80);
  });
  it('helpers: triangular stays in range, percentile is nearest rank, rng is in [0,1)', () => {
    const u = rng(1);
    for (let i = 0; i < 200; i++) { const v = triangular(u(), 2, 5, 9); expect(v).toBeGreaterThanOrEqual(2); expect(v).toBeLessThanOrEqual(9); }
    expect(triangular(0.5, 3, 3, 3)).toBe(3);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([], 50)).toBe(0);
  });
  it('reads the settings with the catalogue defaults for a missing key', () => {
    expect(configOf([])).toMatchObject({ enabled: false, iterations: 2000, optimistic_pct: 80, pessimistic_pct: 150, default_duration_days: 5, confidence_pct: 80 });
    expect(configOf([{ key: 'schedule_risk.enabled', value: true, default: false }, { key: 'schedule_risk.iterations', value: 500, default: 2000 }])).toMatchObject({ enabled: true, iterations: 500 });
  });
});

describe('migration 8601 (schedule risk values)', () => {
  const root = join(__dirname, '..', '..', '..');
  const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '8601_schedule_risk_values', 'migration.sql'), 'utf8');
  const mirror = readFileSync(join(root, 'db', 'sql', '8601_schedule_risk_values.sql'), 'utf8');
  it('is byte-identical to its mirror', () => expect(mig).toBe(mirror));
  it('adds the six keys with the limits the service and the screen use, and touches no table, policy or grant on data', () => {
    for (const k of ['enabled', 'iterations', 'optimistic_pct', 'pessimistic_pct', 'default_duration_days', 'confidence_pct']) expect(mig).toContain(`"schedule_risk.${k}"`);
    expect(mig).toContain('"min": 200, "max": 20000, "default": 2000');
    expect(mig).not.toMatch(/CREATE TABLE|CREATE POLICY|GRANT |ALTER TABLE/i);
  });
});
