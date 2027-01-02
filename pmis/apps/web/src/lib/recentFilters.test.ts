import { afterEach, describe, expect, it } from 'vitest';
import { legacyRecentFilters, recentKind } from './recentFilters';

afterEach(() => localStorage.clear());
describe('legacy recent filters', () => {
  it('lists the non-empty browser lists by server kind', () => {
    localStorage.setItem('pmis.recentfilters.sites', JSON.stringify([{ q: 'a' }]));
    localStorage.setItem('pmis.recentfilters.logs.audit', JSON.stringify([{ q: 'b' }]));
    localStorage.setItem('pmis.recentfilters.empty', '[]');
    localStorage.setItem('pmis.other', '[1]');
    expect(Object.keys(legacyRecentFilters()).sort()).toEqual(['recent_filters.logs.audit', 'recent_filters.sites']);
    expect(recentKind('sites')).toBe('recent_filters.sites');
  });
});
