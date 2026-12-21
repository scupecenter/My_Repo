import { describe, expect, it } from 'vitest';
import { OPS_LIMIT_DEFAULTS, applyLimits, globalRatePlan, resetLimits } from '../src/common/ops-limits';
import { AI_PLATFORM_DEFAULTS, costBudget, normalizePlatform, validatePlatform } from '../src/ai/ai-platform';
import { hardCostRefusal } from '../src/ai/ai-platform-context';

/**
 * ARCH46-25: a general rate limit and AI cost caps that an admin can raise or
 * remove (0 = no limit) from Settings, with the exceedance refused before the
 * work runs. Pure/unit level; the guard and gate wiring is in session.guard /
 * ai.service and the durable counters are rate_limit_events / ai_calls.
 */
describe('general rate limit settings (ARCH46-25)', () => {
  it('ships safe general per-user and per-address defaults', () => {
    expect(OPS_LIMIT_DEFAULTS['rate.global_per_minute']).toBe(1200);
    expect(OPS_LIMIT_DEFAULTS['rate.global_ip_per_minute']).toBe(6000);
  });

  it('plans one durable window per identity, and 0 removes that limit', () => {
    resetLimits();
    expect(globalRatePlan('user-1', '203.0.113.7')).toEqual([
      { key: 'global:user:user-1', limit: 1200 },
      { key: 'global:ip:203.0.113.7', limit: 6000 },
    ]);
    applyLimits({ 'rate.global_per_minute': 0, 'rate.global_ip_per_minute': 50 },
      ['rate.global_per_minute', 'rate.global_ip_per_minute']);
    expect(globalRatePlan('user-1', '203.0.113.7')).toEqual([{ key: 'global:ip:203.0.113.7', limit: 50 }]);
    applyLimits({ 'rate.global_per_minute': 5, 'rate.global_ip_per_minute': 0 },
      ['rate.global_per_minute', 'rate.global_ip_per_minute']);
    expect(globalRatePlan(null, '203.0.113.7')).toEqual([]);
    expect(globalRatePlan('user-1', null)).toEqual([{ key: 'global:user:user-1', limit: 5 }]);
    resetLimits();
  });
});

describe('AI cost caps (ARCH46-25)', () => {
  it('daily and monthly caps default to removed (0) and normalize from settings', () => {
    expect(AI_PLATFORM_DEFAULTS.limits.max_cost_per_day).toBe(0);
    expect(AI_PLATFORM_DEFAULTS.limits.max_cost_per_month).toBe(0);
    const p = normalizePlatform({ limits: { max_cost_per_day: 10, max_cost_per_month: 100 } });
    expect(p.limits.max_cost_per_day).toBe(10);
    expect(p.limits.max_cost_per_month).toBe(100);
    expect(validatePlatform(p)).toEqual([]);
    const bad = normalizePlatform({ limits: { max_cost_per_month: -1 } });
    expect(validatePlatform(bad).join(' ')).toContain('max_cost_per_month');
  });

  it('refuses before exceedance for either period; 0 never refuses', () => {
    expect(hardCostRefusal(90, 5, 100, 'monthly')).toBeNull();
    expect(hardCostRefusal(96, 5, 100, 'monthly')).toContain('monthly');
    expect(hardCostRefusal(999, 999, 0, 'monthly')).toBeNull();
    expect(hardCostRefusal(9.6, 0.5, 10)).toContain('daily');
  });

  it('alert state fires at the configured percentage of a monthly cap', () => {
    const p = normalizePlatform({ limits: { max_cost_per_month: 100, alert_at_pct: 80 } });
    expect(costBudget(p, 79, 100).state).toBe('ok');
    expect(costBudget(p, 80, 100).state).toBe('alert');
    expect(costBudget(p, 100, 100).state).toBe('soft_stop');
    expect(costBudget(p, 500, 0).state).toBe('unlimited');
  });
});
