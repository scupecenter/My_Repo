import { describe, expect, it } from 'vitest';
import { fmtDateTime, fmtDay, fmtNumber } from './time';

describe('the one value formatter (E2)', () => {
  it('shows a moment in the project time zone (Tripoli, UTC+2)', () => {
    expect(fmtDay('2026-11-29T23:30:00Z', 'en')).toBe('30 Nov 2026');
    expect(fmtDateTime('2026-11-29T10:00:00Z', 'en')).toContain('12:00');
  });
  it('keeps Latin digits in Arabic and gives empty text for a missing or invalid date', () => {
    expect(fmtDay('2026-11-29T10:00:00Z', 'ar')).toMatch(/2026/);
    expect(fmtDay(null, 'en')).toBe('');
    expect(fmtDay('not a date', 'en')).toBe('');
  });
  it('formats numbers by language and shows a dash for a missing one', () => {
    expect(fmtNumber(1234.5, 'en')).toBe('1,234.5');
    expect(fmtNumber(1234.5, 'ar')).toMatch(/1.?234/);
    expect(fmtNumber(null, 'en')).toBe('—');
    expect(fmtNumber(0, 'en')).toBe('0');
  });
});
