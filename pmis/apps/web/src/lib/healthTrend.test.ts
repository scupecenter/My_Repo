import { describe, expect, it } from 'vitest';
import { directionOf, isStale } from '@/lib/healthTrend';

/** C5-10 (v2): the trend helpers behind the health badge. */
describe('healthTrend', () => {
  it('directionOf reads the move against the previous day', () => {
    expect(directionOf(82, 78)).toBe('up');
    expect(directionOf(78, 82)).toBe('down');
    expect(directionOf(82, 82)).toBe('flat');
    expect(directionOf(82, null)).toBe('none');
    expect(directionOf(null, 82)).toBe('none');
    expect(directionOf(null, null)).toBe('none');
  });
  it('isStale flags a number computed more than the stale days ago', () => {
    const now = Date.now();
    expect(isStale(new Date(now).toISOString(), 7)).toBe(false);
    expect(isStale(new Date(now - 6 * 24 * 60 * 60 * 1000).toISOString(), 7)).toBe(false);
    expect(isStale(new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString(), 7)).toBe(true);
    expect(isStale(null, 7)).toBe(true);
    expect(isStale('not a date', 7)).toBe(true);
  });
});
