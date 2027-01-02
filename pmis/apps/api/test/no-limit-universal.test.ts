import { describe, expect, it } from 'vitest';
import { OPS_LIMIT_DEFAULTS, applyLimits, limit, resetLimits } from '../src/common/ops-limits';
import { parseSiteSearch } from '../src/common/site-search';
import { seatState } from '../src/sales-readiness/license-entitlements.rules';

/**
 * No limit on users, sites, companies, records, rows or list items
 * (migration 202701021500, joining #3783/9585 and #4688): every volume
 * setting defaults to 0 = no limit and stays adjustable, a pasted site list
 * past the old 1000 codes is accepted whole, and seats never block by
 * default (NULL limit, enforcement off). Pure/unit level; the SQL doors,
 * CHECK constraints and settings defaults are covered by the migration,
 * the db-security cases and tools/checks/check-no-limit.mjs in CI.
 */
const VOLUME_KEYS = [
  'assignments.max_rows', 'import.max_rows', 'master_import.max_rows',
  'register_import.max_rows', 'prefill.max_rows', 'prefill.max_sites',
  'export.max_rows', 'registers.custom_max', 'idempotency.max_entries',
] as const;

describe('no limit universal (202701021500)', () => {
  it('every volume setting defaults to 0 (no limit) and stays adjustable', () => {
    resetLimits();
    for (const key of VOLUME_KEYS) {
      expect(OPS_LIMIT_DEFAULTS[key], key).toBe(0);
      expect(limit(key), key).toBe(0);
    }
    applyLimits({ 'import.max_rows': 9000 }, ['import.max_rows']);
    expect(limit('import.max_rows')).toBe(9000);
    resetLimits();
    expect(limit('import.max_rows')).toBe(0);
  });

  it('security settings keep their shipped defaults (adjustable, not zeroed)', () => {
    resetLimits();
    expect(limit('login.lock_attempts')).toBe(5);
    expect(limit('password.min_length')).toBe(12);
    expect(limit('rate.global_per_minute')).toBeGreaterThan(0);
    // a stored 0 never removes a security floor
    applyLimits({ 'login.lock_attempts': 0, 'rate.global_per_minute': 0 },
      ['login.lock_attempts', 'rate.global_per_minute']);
    expect(limit('login.lock_attempts')).toBeGreaterThan(0);
    expect(limit('rate.global_per_minute')).toBeGreaterThan(0);
    resetLimits();
  });

  it('a pasted list past the old 1000 site codes is kept whole', () => {
    const codes = Array.from({ length: 5000 }, (_, i) => `SITE-${i}`);
    const parsed = parseSiteSearch(codes.join('\n'));
    expect(parsed.kind).toBe('list');
    if (parsed.kind === 'list') expect(parsed.codes).toHaveLength(5000);
  });

  it('seats never block by default: NULL limit, enforcement off', () => {
    expect(seatState(null, 1_000_000, false).allowed).toBe(true);
    expect(seatState(null, 1_000_000, true).allowed).toBe(true);
    expect(seatState(10, 11, false).allowed).toBe(true);
    // only an explicit commercial cap with enforcement on can block
    expect(seatState(10, 11, true).allowed).toBe(false);
  });
});
