import { describe, expect, it } from 'vitest';
import { changeOf, compareRefDate, parseCompare } from './periodCompare';

describe('period compare', () => {
  it('goes 7 days or one month back and clamps short months', () => {
    expect(compareRefDate('2026-11-29', 'week')).toBe('2026-11-22');
    expect(compareRefDate('2026-03-03', 'week')).toBe('2026-02-24');
    expect(compareRefDate('2026-11-29', 'month')).toBe('2026-10-29');
    expect(compareRefDate('2026-03-31', 'month')).toBe('2026-02-28');
    expect(compareRefDate('2026-01-15', 'month')).toBe('2025-12-15');
  });
  it('reads only the known modes and computes the change', () => {
    expect(parseCompare('week')).toBe('week'); expect(parseCompare('x')).toBe(''); expect(parseCompare(null)).toBe('');
    expect(changeOf(12.5, 10)).toBe(2.5); expect(changeOf(null, 1)).toBeNull(); expect(changeOf(3, undefined)).toBeNull();
  });
});
