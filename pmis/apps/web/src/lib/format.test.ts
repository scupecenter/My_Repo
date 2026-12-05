import { afterEach, describe, expect, it } from 'vitest';
import { fmtNumber, fmtWhen, localeOf, setFormatPolicy } from './format';

describe('format policy (N-012, N-060)', () => {
  afterEach(() => setFormatPolicy(undefined));
  it('keeps Latin digits and the medium date by default', () => {
    expect(localeOf('ar')).toBe('ar-LY-u-nu-latn');
    expect(fmtNumber(1234.5, 'ar')).toMatch(/^[0-9٬,.]+$/);
    expect(fmtNumber(1234.5, 'en')).toBe('1,234.5');
    expect(fmtWhen('2026-11-29T10:00:00Z', 'en')).toContain('Nov');
  });
  it('native digits change the Arabic locale only', () => {
    setFormatPolicy({ digits: 'native' });
    expect(localeOf('ar')).toBe('ar-LY-u-nu-arab');
    expect(localeOf('en')).toBe('en-GB');
    expect(fmtNumber(12, 'ar')).toMatch(/[٠-٩]/);
  });
  it('the short date style is shorter than the medium one', () => {
    const medium = fmtWhen('2026-11-29T10:00:00Z', 'en');
    setFormatPolicy({ date_style: 'short' });
    expect(fmtWhen('2026-11-29T10:00:00Z', 'en').length).toBeLessThan(medium.length);
    expect(fmtWhen(null, 'en')).toBe('');
  });
});
