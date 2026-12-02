import { afterEach, describe, expect, it } from 'vitest';
import { FORMAT_DEFAULTS, formatDay, setFormatPrefs, weekStartDay } from './format';

describe('format prefs (2774)', () => {
  afterEach(() => setFormatPrefs(FORMAT_DEFAULTS));
  it('defaults keep each screen as it was', () => {
    expect(weekStartDay(6)).toBe(6);
    expect(weekStartDay(0)).toBe(0);
  });
  it('week_start overrides the former day', () => {
    setFormatPrefs({ week_start: 'mon' });
    expect(weekStartDay(6)).toBe(1);
    setFormatPrefs({ week_start: 'sat' });
    expect(weekStartDay(0)).toBe(6);
  });
  it('iso and numeric date styles', () => {
    setFormatPrefs({ date_style: 'iso', digits: 'latin' });
    expect(formatDay(new Date(Date.UTC(2026, 11, 2)), 'en')).toBe('2026-12-02');
    setFormatPrefs({ date_style: 'numeric', digits: 'latin' });
    expect(formatDay(new Date(Date.UTC(2026, 11, 2)), 'en')).toMatch(/02\/12\/2026|12\/02\/2026/);
  });
});
