import { describe, expect, it } from 'vitest';
import { AI_PLATFORM_DEFAULTS, AiCostMeter, costBudget, estimateCallCost, normalizePlatform, platformGate } from '../src/ai/ai-platform';
import { UploadSlots, uploadMaxConcurrent } from '../src/common/upload-concurrency';
import { EXCEL_SECURITY_DEFAULTS, normalizeExcelSecurity } from '../src/imports/excel-security';

/**
 * Security slice items 22-34, the defaults this carrier flips. Every bound stays a
 * setting an admin can raise or remove; these tests pin the safe starting point and
 * the removal path, positive and negative. Items 25 (durable meter), 29 (gitleaks
 * named-file allowlist, checked by the workflow scan) and 34 (idempotency on the
 * announcement/invitation/message/meeting creation routes, opt-in by header).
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

  it('item 24: large in-memory uploads are concurrency-bounded, refusal is immediate', () => {
    const slots = new UploadSlots(() => 2);
    const a = slots.acquire();
    const b = slots.acquire();
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(slots.inUse).toBe(2);
    expect(slots.acquire()).toBeNull();
    a!();
    a!(); // release is idempotent, never frees another slot
    expect(slots.inUse).toBe(1);
    const c = slots.acquire();
    expect(c).not.toBeNull();
    b!();
    c!();
    expect(slots.inUse).toBe(0);
    // Removal path: a bound of 0 means unlimited.
    const open = new UploadSlots(() => 0);
    for (let i = 0; i < 50; i += 1) expect(open.acquire()).not.toBeNull();
    expect(uploadMaxConcurrent()).toBeGreaterThan(0);
  });

  it('item 25: the daily AI cost meter survives a restart (durable merge, never re-zeroes)', () => {
    const today = new Date().toISOString().slice(0, 10);
    // A fresh process starts at zero, then merges the database sum of the day.
    const restarted = new AiCostMeter();
    expect(restarted.spentToday()).toBe(0);
    expect(restarted.mergeDurable(today, 42.5, 17)).toBe(42.5);
    expect(restarted.spentToday()).toBe(42.5);
    // The merge only ever moves upward: a smaller or stale reading never lowers it.
    expect(restarted.mergeDurable(today, 1, 1)).toBe(42.5);
    expect(restarted.mergeDurable('2000-01-01', 9999, 9999)).toBe(42.5);
    // New calls in this process add on top of the durable figure.
    restarted.record(estimateCallCost(4000, 4000, 0.01));
    expect(restarted.spentToday()).toBeCloseTo(42.52, 6);
    // Negative: merged spend at the cap soft-stops the gate after the restart.
    const p = normalizePlatform(undefined);
    const atCap = new AiCostMeter();
    atCap.mergeDurable(today, p.limits.max_cost_per_day, 3);
    expect(platformGate(p, { capability: 'ask', text: 'hello', spent_today: atCap.spentToday() }).allowed).toBe(false);
    // Removal path: cap 0 stays unlimited however large the durable sum is.
    const removed = normalizePlatform({ limits: { max_cost_per_day: 0 } });
    expect(platformGate(removed, { capability: 'ask', text: 'hello', spent_today: atCap.spentToday() }).allowed).toBe(true);
    expect(estimateCallCost(4000, 0, 0)).toBe(0);
  });
});
