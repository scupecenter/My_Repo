import { describe, expect, it } from 'vitest';
import { monthInZone } from './report-month';

describe('the month of the activity report (zone, not UTC)', () => {
  it('in the last two hours of a month in Region 1 (+2) the UTC month is still the old one, the report month is the new one', () => {
    const at = new Date('2026-11-30T22:45:00Z');
    expect(at.toISOString().slice(0, 7)).toBe('2026-11');
    expect(monthInZone(at, 'Africa/Tripoli')).toBe('2026-12');
  });
  it('just before the boundary and in the middle of a month both agree', () => {
    expect(monthInZone(new Date('2026-11-30T21:59:59Z'), 'Africa/Tripoli')).toBe('2026-11');
    expect(monthInZone(new Date('2026-12-15T12:00:00Z'), 'Africa/Tripoli')).toBe('2026-12');
  });
  it('a zone behind UTC is the other way round', () => {
    expect(monthInZone(new Date('2026-12-01T03:00:00Z'), 'America/Los_Angeles')).toBe('2026-11');
  });
  it('the year changes with the month', () => {
    expect(monthInZone(new Date('2026-12-31T22:30:00Z'), 'Africa/Tripoli')).toBe('2027-01');
  });
});
