import { describe, expect, it } from 'vitest';
import { fmtCurrency, fmtMoment, fmtMomentDate, fmtMomentTime, fmtNum, fmtPercent } from './format';

const iso = '2026-11-29T21:45:30Z';
const date = new Date(iso);

describe('the one value formatter (E2) gives exactly the output of the raw calls it replaced', () => {
  it('moments: same text as toLocaleString, toLocaleDateString and toLocaleTimeString for each locale and option set the screens use', () => {
    const sets: [string | undefined, Intl.DateTimeFormatOptions | undefined][] = [
      [undefined, undefined], ['en', undefined], ['ar', undefined], ['en-GB', undefined], ['ar-LY', undefined], ['ar-LY-u-nu-latn', undefined],
      ['en-GB', { timeZone: 'Africa/Tripoli', dateStyle: 'medium', timeStyle: 'short' }], ['ar', { timeZone: 'Africa/Tripoli', hour: '2-digit', minute: '2-digit' }],
      ['en', { month: 'long', year: 'numeric' }], ['ar', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }], ['en', { weekday: 'short', timeZone: 'UTC' }],
    ];
    for (const [loc, opt] of sets) {
      expect(fmtMoment(iso, loc, opt)).toBe(date.toLocaleString(loc, opt));
      if (!opt || !('dateStyle' in opt)) { expect(fmtMomentDate(iso, loc, opt)).toBe(date.toLocaleDateString(loc, opt)); expect(fmtMomentTime(iso, loc, opt)).toBe(date.toLocaleTimeString(loc, opt)); }
      expect(fmtMoment(date, loc, opt)).toBe(date.toLocaleString(loc, opt));
    }
  });
  it('numbers: same text as toLocaleString (Arabic digits stay Arabic where the screen passes "ar")', () => {
    for (const loc of [undefined, 'en', 'ar', 'ar-LY-u-nu-latn', 'en-US']) {
      expect(fmtNum(1234567.891, loc)).toBe((1234567.891).toLocaleString(loc));
      expect(fmtNum(1234.5678, loc, { maximumFractionDigits: 2 })).toBe((1234.5678).toLocaleString(loc, { maximumFractionDigits: 2 }));
    }
  });
  it('percent and currency follow the language the caller passes', () => {
    expect(fmtPercent(12.34, 'en')).toBe('12.3%');
    expect(fmtCurrency(1500, 'LYD', 'en')).toBe((1500).toLocaleString('en', { style: 'currency', currency: 'LYD' }));
  });
});
