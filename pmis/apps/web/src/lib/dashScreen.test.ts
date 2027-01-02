import { describe, expect, it } from 'vitest';
import { atDefaults, clearDashBrowserKeys, dashBrowserKeys, previewLine, resetSections } from './dashScreen';

describe('dashboard screen settings (DB-P16)', () => {
  it('knows when every option is at its default, and resets only the dashboard sections', () => {
    expect(atDefaults({})).toBe(true);
    const s = { other: { a: 1 }, dash_print: { filter_header: true, card_csv: false }, dash_keyboard: { card_keys: true, still: false } };
    expect(atDefaults(s)).toBe(false);
    const r = resetSections(s) as Record<string, Record<string, unknown>>;
    expect(atDefaults(r)).toBe(true);
    expect(r.other).toEqual({ a: 1 });
    expect(r.dash_print).toEqual({ filter_header: false, card_csv: false });
  });
  it('previews the saved options', () => {
    expect(previewLine({}, 'n/a')).toEqual({ count: '12,345.6', pct: '48.2%', na: '–' });
    const p = previewLine({ dash_number_format: { grouping: false, arabic_digits: false }, dash_empty_state: { na_label: true, empty_actions: false } }, 'n/a');
    expect(p).toEqual({ count: '12345.6', pct: '48.2%', na: 'n/a' });
    expect(previewLine({ dash_number_format: { grouping: true, arabic_digits: true } }, 'x').count).toMatch(/^[٠-٩٬٫]+$/);
  });
  it('clears only the dash.* keys of this browser', () => {
    localStorage.clear();
    localStorage.setItem('dash.filtersSticky', 'true'); localStorage.setItem('dash.defaultFilter.u1', '{}'); localStorage.setItem('workspace.locale', 'en');
    expect(dashBrowserKeys().sort()).toEqual(['dash.defaultFilter.u1', 'dash.filtersSticky']);
    expect(clearDashBrowserKeys()).toBe(2);
    expect(localStorage.getItem('workspace.locale')).toBe('en');
  });
});
