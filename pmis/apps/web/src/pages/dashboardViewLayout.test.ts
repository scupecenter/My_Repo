import { describe, expect, it } from 'vitest';
import { parseViewLayout, viewLayout } from './dashboardLayout';
import { DASH_TABS } from './dashboardTabs';
import { sanitizeDashPrefs } from '@/lib/dashPrefs';

describe('saved dashboard view keys (DB-P4)', () => {
  it('keeps the card order and hidden cards of the tab, as copies', () => {
    const l = { order: ['a', 'b'], hidden: ['c'] };
    const v = viewLayout(l)!;
    expect(v).toEqual(l);
    expect(v.order).not.toBe(l.order);
    expect(viewLayout(undefined)).toBeUndefined();
  });
  it('reads a saved layout only when it is two lists of codes', () => {
    expect(parseViewLayout({ order: ['a'], hidden: [] })).toEqual({ order: ['a'], hidden: [] });
    expect(parseViewLayout({ order: ['a'] })).toBeUndefined();
    expect(parseViewLayout({ order: [1], hidden: [] })).toBeUndefined();
    expect(parseViewLayout('x')).toBeUndefined();
  });
  it('the tab and the look of a view are checked before use', () => {
    expect(DASH_TABS.find((k) => k === 'cw')).toBe('cw');
    expect(DASH_TABS.find((k) => k === ('zz' as never))).toBeUndefined();
    expect(sanitizeDashPrefs({ density: 'compact', number_size: 'bogus' })).toMatchObject({ density: 'compact', number_size: 'standard' });
  });
});
