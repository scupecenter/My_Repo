import { describe, expect, it } from 'vitest';
import { AI_PLATFORM_DEFAULTS, costBudget, estimateCallCost, normalizePlatform, platformGate } from '../src/ai/ai-platform';
import { EXCEL_SECURITY_DEFAULTS, normalizeExcelSecurity } from '../src/imports/excel-security';

/**
 * Security slice items 22-34, the defaults this carrier flips. Every bound stays a
 * setting an admin can raise or remove; these tests pin the safe starting point and
 * the removal path, positive and negative. Item 29 (gitleaks named-file allowlist) is
 * checked by the workflow scan and item 34 (idempotency on the announcement/invitation/
 * message/meeting creation routes, opt-in by header) by the route suites. Upload
 * concurrency/streaming is owned by the ARCH46-24 carrier (#4080 upload gate) and the
 * durable AI cost day total by main's ai_cost_today() ledger: neither is duplicated here.
 */
describe('security slice 22-34 defaults', () => {
  it('item 26: signed Excel templates are required and legacy unsigned refused by default', () => {
    expect(EXCEL_SECURITY_DEFAULTS.require_signed_template).toBe(true);
    expect(EXCEL_SECURITY_DEFAULTS.allow_legacy_unsigned).toBe(false);
    // Removal path: an admin setting re-allows legacy templates.
    const relaxed = normalizeExcelSecurity({ require_signed_template: false, allow_legacy_unsigned: true });
    expect(relaxed.require_signed_template).toBe(false);
    expect(relaxed.allow_legacy_unsigned).toBe(true);
  });

  it('items 25/32: AI governance is on with a finite daily cap an admin can raise or remove', () => {
    const p = normalizePlatform(undefined);
    expect(p.enabled).toBe(true);
    expect(p.classification.enabled).toBe(true);
    expect(p.security.enabled).toBe(true);
    expect(p.limits.max_cost_per_day).toBe(AI_PLATFORM_DEFAULTS.limits.max_cost_per_day);
    expect(p.limits.max_cost_per_day).toBeGreaterThan(0);
    expect(p.limits.estimated_cost_per_1k_tokens).toBeGreaterThan(0);
    // Negative: at the cap, new calls are refused (soft stop).
    const gate = platformGate(p, { capability: 'ask', text: 'hello', spent_today: p.limits.max_cost_per_day });
    expect(gate.allowed).toBe(false);
    expect(costBudget(p, p.limits.max_cost_per_day).state).toBe('soft_stop');
    // Positive: below the cap, and with the cap removed (0) or raised, calls pass.
    expect(platformGate(p, { capability: 'ask', text: 'hello', spent_today: 0 }).allowed).toBe(true);
    const removed = normalizePlatform({ limits: { max_cost_per_day: 0 } });
    expect(costBudget(removed, 999_999).state).toBe('unlimited');
    const raised = normalizePlatform({ limits: { max_cost_per_day: 10_000 } });
    expect(platformGate(raised, { capability: 'ask', text: 'hello', spent_today: 999 }).allowed).toBe(true);
  });

  it('item 25: the cost estimate feeding the durable ledger is exact and removable', () => {
    expect(estimateCallCost(4000, 4000, 0.01)).toBeCloseTo(0.02, 6);
    expect(estimateCallCost(4000, 0, 0)).toBe(0);
    expect(estimateCallCost(0, 0, 5)).toBe(0);
  });
});
